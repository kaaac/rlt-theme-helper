import * as vscode from 'vscode';
import * as jsonc from 'jsonc-parser';
import { getThemeContext } from '../core/themeContext';
import { positionAtOffset, parseJsonTree } from '../core/json';
import { imageFolders, imagePathAt, isStaticImagePath, resolveImage } from '../core/images';
import {
    definitionAt, definitionKeys, definitionsIn, DefinitionTarget, dynamicMatches, dynamicVariableMatches, findImageReferences,
    findNameReferences, findVariableReferences, readFromDisk, TextReader, TextSpan, themeUsages, themeVariables, variableTargetAt
} from '../core/references';
import { isVariableFile, scanFileVariables } from '../core/variableReferences';

/** Theme file text, taking unsaved changes of open documents into account */
export const readWorkspaceText: TextReader = fsPath => {
    const open = (vscode.workspace.textDocuments ?? []).find(document => document.uri.fsPath === fsPath);
    return open ? open.getText() : readFromDisk(fsPath);
};

/** Converts spans to locations, reading each file once */
function locator(read: TextReader): (span: TextSpan) => vscode.Location[] {
    const texts = new Map<string, string | null>();
    return span => {
        if (!texts.has(span.fsPath)) {
            texts.set(span.fsPath, read(span.fsPath));
        }
        const text = texts.get(span.fsPath);
        if (text === null || text === undefined) {
            return [];
        }
        const start = positionAtOffset(text, span.offset);
        const end = positionAtOffset(text, span.offset + span.length);
        return [new vscode.Location(vscode.Uri.file(span.fsPath), new vscode.Range(new vscode.Position(start.line, start.character), new vscode.Position(end.line, end.character)))];
    };
}

function variableAt(document: vscode.TextDocument, position: vscode.Position) {
    return variableTargetAt(getThemeContext(document), document.uri.fsPath, document.getText(), document.offsetAt(position));
}

function targetAt(document: vscode.TextDocument, position: vscode.Position): DefinitionTarget | null {
    return definitionAt(getThemeContext(document), document.uri.fsPath, document.getText(), document.offsetAt(position));
}

/** Span of a definition's name value */
function definitionSpan(target: DefinitionTarget, read: TextReader): TextSpan | null {
    const text = read(target.entry.fsPath);
    if (text === null || target.entry.isPath) {
        return null;
    }
    const lines = text.split('\n');
    const offset = lines.slice(0, target.entry.line).reduce((sum, line) => sum + line.length + 1, 0) + target.entry.character;
    return { fsPath: target.entry.fsPath, offset: offset + 1, length: target.entry.name.length };
}

/**
 * Find All References (Shift+F12) for styles, components, triggers, variables (at a reference or at the definition) and image paths
 */
export class ThemeReferenceProvider implements vscode.ReferenceProvider {
    constructor(private readonly read: TextReader = readWorkspaceText) { }

    provideReferences(document: vscode.TextDocument, position: vscode.Position, context: { includeDeclaration: boolean }): vscode.Location[] | undefined {
        const theme = getThemeContext(document);
        const toLocations = locator(this.read);
        const target = targetAt(document, position);
        if (target) {
            const spans: TextSpan[] = findNameReferences(theme, target, this.read);
            const declaration = context.includeDeclaration ? definitionSpan(target, this.read) : null;
            return [...(declaration ? [declaration] : []), ...spans].flatMap(toLocations);
        }

        const variable = variableAt(document, position);
        if (variable) {
            const { definitions, usages } = findVariableReferences(theme, variable.identity, this.read);
            return [...(context.includeDeclaration ? definitions : []), ...usages].flatMap(toLocations);
        }

        const image = imagePathAt(document.getText(), document.offsetAt(position));
        if (image && isStaticImagePath(image.value)) {
            const resolved = resolveImage(imageFolders(theme, document.uri.fsPath), image.value);
            return resolved ? findImageReferences(theme, resolved.fsPath, this.read).flatMap(toLocations) : [];
        }
        return undefined;
    }
}

const RENAME_TARGETS = 'Rename works on style, component, trigger and variable names';

/**
 * Rename (F2) of a style, component, trigger or variable: the definition and every reference resolving to it
 */
export class ThemeRenameProvider implements vscode.RenameProvider {
    constructor(private readonly read: TextReader = readWorkspaceText) { }

    prepareRename(document: vscode.TextDocument, position: vscode.Position): vscode.Range {
        const target = targetAt(document, position);
        if (target) {
            if (target.entry.isPath) {
                throw new Error('This is a path to a file: rename the file instead');
            }
            // The string value under the cursor, without quotes
            const tree = parseJsonTree(document.getText());
            const node = tree && jsonc.findNodeAtOffset(tree, document.offsetAt(position), true);
            if (node) {
                return new vscode.Range(document.positionAt(node.offset + 1), document.positionAt(node.offset + node.length - 1));
            }
        }
        const variable = variableAt(document, position);
        if (variable) {
            return new vscode.Range(document.positionAt(variable.span.offset), document.positionAt(variable.span.offset + variable.span.length));
        }
        throw new Error(RENAME_TARGETS);
    }

    provideRenameEdits(document: vscode.TextDocument, position: vscode.Position, newName: string): vscode.WorkspaceEdit {
        const theme = getThemeContext(document);
        const target = targetAt(document, position);
        if (target && !target.entry.isPath) {
            validateName(newName);
            const declaration = definitionSpan(target, this.read);
            const references = findNameReferences(theme, target, this.read).filter(usage => !usage.name.startsWith('/'));
            const dynamic = dynamicMatches(theme, target.kind, target.entry.name, this.read);
            return this.edit([...(declaration ? [declaration] : []), ...references], newName, target.kind.label, target.entry.name, dynamic);
        }

        const variable = variableAt(document, position);
        if (variable) {
            if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(newName)) {
                throw new Error('A variable name has letters, digits, _ and - only (no spaces or dots)');
            }
            const { definitions, usages } = findVariableReferences(theme, variable.identity, this.read);
            const dynamic = dynamicVariableMatches(theme, variable.name, this.read);
            return this.edit([...definitions, ...usages], newName, 'Variable', variable.name, dynamic);
        }
        throw new Error(RENAME_TARGETS);
    }

    private edit(spans: TextSpan[], newName: string, label: string, oldName: string, dynamic: string[]): vscode.WorkspaceEdit {
        // Expressions that may produce the old name can't be updated: show the preview so the user sees the rename
        const metadata = dynamic.length > 0
            ? { needsConfirmation: true, label: `Not updated: ${label} expressions that may produce '${oldName}' (${unique(dynamic).join(', ')})` }
            : undefined;
        const edit = new vscode.WorkspaceEdit();
        const toLocations = locator(this.read);
        for (const where of spans.flatMap(toLocations)) {
            edit.replace(where.uri, where.range as vscode.Range, newName, metadata);
        }
        return edit;
    }
}

function validateName(name: string): void {
    if (!name.trim()) {
        throw new Error('The name can\'t be empty');
    }
    if (/["{}<>[\]\\/]/.test(name)) {
        throw new Error('The name can\'t contain quotes, slashes, {}, <> or []');
    }
}

function unique(values: string[]): string[] {
    return [...new Set(values)];
}

/** "Not used", "Used in 1 place", "Used in 12 places · 4 files" */
export function usageTitle(locations: vscode.Location[]): string {
    if (locations.length === 0) {
        return 'Not used';
    }
    const files = new Set(locations.map(location => location.uri.fsPath)).size;
    const places = locations.length === 1 ? 'Used in 1 place' : `Used in ${locations.length} places`;
    return files > 1 ? `${places} · ${files} files` : places;
}

/**
 * "Used in N places" above style, component, trigger and variable definitions
 */
export class ThemeCodeLensProvider implements vscode.CodeLensProvider {
    private readonly changeEmitter = new vscode.EventEmitter<void>();
    readonly onDidChangeCodeLenses = this.changeEmitter.event;

    constructor(private readonly read: TextReader = readWorkspaceText) { }

    refresh(): void {
        this.changeEmitter.fire();
    }

    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
        if (!vscode.workspace.getConfiguration('rltThemeHelper').get<boolean>('codeLens.enabled', true)) {
            return [];
        }
        const theme = getThemeContext(document);
        if (!theme.isTheme) {
            return [];
        }
        const toLocations = locator(this.read);
        const lens = (offset: number, length: number, locations: vscode.Location[]) => {
            const range = new vscode.Range(document.positionAt(offset), document.positionAt(offset + length));
            return new vscode.CodeLens(range, {
                title: usageTitle(locations),
                command: locations.length > 0 ? 'editor.action.showReferences' : '',
                arguments: [document.uri, range.start, locations]
            });
        };

        const usages = themeUsages(theme, this.read).flatMap(file => file.names);
        const names = definitionsIn(theme, document.uri.fsPath, document.getText()).map(definition => {
            const keys = new Set(definitionKeys(definition.entry, definition.kind, this.read));
            return lens(definition.offset, definition.length, usages.filter(usage => usage.definition !== null && keys.has(usage.definition)).flatMap(toLocations));
        });

        // Variables: in variable files, localizations and public properties (block Vars would clutter layers)
        const fsPath = document.uri.fsPath;
        if (!isVariableFile(theme, fsPath) && fsPath !== theme.publicPropertiesPath && !/^localizations\//i.test(theme.relativePath(fsPath))) {
            return names;
        }
        const variableUsages = themeVariables(theme, this.read).flatMap(file => file.usages);
        const variables = scanFileVariables(theme, fsPath, document.getText()).definitions
            .filter(definition => definition.identity !== null)
            .map(definition => lens(definition.offset, definition.length, variableUsages.filter(usage => usage.identity === definition.identity).flatMap(toLocations)));
        return [...names, ...variables];
    }
}
