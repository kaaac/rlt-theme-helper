import * as fs from 'fs';
import * as path from 'path';
import * as jsonc from 'jsonc-parser';
import { ThemeContext } from './themeContext';
import { getIgnoringCase, parseJsonTree, positionAtOffset } from './json';
import { FileInfo, NameEntry } from './names';
import { levelNames, localNames, ReferenceKind, REFERENCE_KINDS } from './resources';
import { imageFolders, imagePathOf, isStaticImagePath, resolveImage } from './images';
import { FileVariables, scanFileVariables, VariableSpan } from './variableReferences';

/** Text of a theme file: the open document when there is one, otherwise the file on disk */
export type TextReader = (fsPath: string) => string | null;

export const readFromDisk: TextReader = fsPath => {
    try {
        return fs.readFileSync(fsPath, 'utf8');
    } catch {
        return null;
    }
};

/** A place in a theme file: offset and length of the text inside a string value (without quotes) */
export interface TextSpan {
    fsPath: string;
    offset: number;
    length: number;
}

/** Style / component / trigger name used in a theme file, with the definition it resolves to */
export interface NameUsage extends TextSpan {
    kind: ReferenceKind;
    name: string;
    /** Key of the definition (see definitionKey), null when not found */
    definition: string | null;
}

export interface ImageUsage extends TextSpan {
    /** Resolved image file */
    image: string;
}

export interface FileUsages {
    names: NameUsage[];
    images: ImageUsage[];
    /** Values that are expressions ("{Type}Card", "<RowStyle>") by property name (Style, Component, ...) */
    dynamic: { key: string, value: string }[];
}

/** Definition of a name, found at a reference or at the defining property itself */
export interface DefinitionTarget {
    kind: ReferenceKind;
    entry: NameEntry;
}

const DEFINING_PROPERTIES = new Map(REFERENCE_KINDS.map(kind => [kind.property, kind]));

/** Identity of a definition: the position of its name, or the file for path references */
export function definitionKey(entry: NameEntry): string {
    return entry.isPath ? `${entry.fsPath}|file` : `${entry.fsPath}|${entry.line}:${entry.character}`;
}

/**
 * Keys under which a definition can be referenced: by name, and by path (`/folder/file`)
 * when it's the only definition of its file
 */
export function definitionKeys(entry: NameEntry, kind: ReferenceKind, read: TextReader): string[] {
    const keys = [definitionKey(entry)];
    const text = read(entry.fsPath);
    const root = text === null ? undefined : parseJsonTree(text);
    const rootName = root?.type === 'object' ? jsonc.findNodeAtLocation(root, [kind.property]) : undefined;
    if (!text || !rootName || rootName.type !== 'string') {
        return keys;
    }
    const position = positionAtOffset(text, rootName.offset);
    if (entry.isPath) {
        keys.push(`${entry.fsPath}|${position.line}:${position.character}`);
    } else if (position.line === entry.line && position.character === entry.character) {
        keys.push(`${entry.fsPath}|file`);
    }
    return keys;
}

/**
 * Name references and image paths in one file, resolved in the renderer's lookup order
 */
export function scanFileUsages(theme: ThemeContext, fsPath: string, text: string): FileUsages {
    return theme.cachedForText(fsPath, text, 'usages', () => {
        const usages: FileUsages = { names: [], images: [], dynamic: [] };
        const tree = parseJsonTree(text);
        if (!tree) {
            return usages;
        }
        const file: FileInfo = { fsPath, source: theme.relativePath(fsPath), text };
        const levels = new Map<ReferenceKind, Map<string, NameEntry>>();
        const folders = imageFolders(theme, fsPath);

        const resolve = (kind: ReferenceKind, name: string, offset: number): NameEntry | undefined => {
            let level = levels.get(kind);
            if (!level) {
                level = levelNames(theme, fsPath, kind);
                levels.set(kind, level);
            }
            const local = localNames(tree, kind, file, offset);
            return getIgnoringCase(local, name) ?? getIgnoringCase(level, name);
        };

        const visit = (node: jsonc.Node): void => {
            if (node.type === 'property') {
                const [keyNode, valueNode] = node.children || [];
                const kind = REFERENCE_KINDS.find(candidate => candidate.key === keyNode?.value);
                if (kind && valueNode?.type === 'string' && valueNode.value) {
                    const name: string = valueNode.value;
                    if (/[{<]/.test(name)) {
                        usages.dynamic.push({ key: kind.key, value: name });
                    } else {
                        const entry = resolve(kind, name, valueNode.offset);
                        usages.names.push({
                            fsPath, offset: valueNode.offset + 1, length: valueNode.length - 2, kind, name,
                            definition: entry ? definitionKey(entry) : null
                        });
                    }
                }
                const image = valueNode && imagePathOf(valueNode);
                if (image && isStaticImagePath(image.value)) {
                    const resolved = resolveImage(folders, image.value);
                    if (resolved) {
                        usages.images.push({ fsPath, offset: image.offset + 1, length: image.length - 2, image: resolved.fsPath });
                    }
                }
            }
            node.children?.forEach(visit);
        };
        visit(tree);
        return usages;
    });
}

/** Usages in every JSON file of the theme */
export function themeUsages(theme: ThemeContext, read: TextReader): FileUsages[] {
    return theme.getJsonFiles().flatMap(fsPath => {
        const text = read(fsPath);
        return text === null ? [] : [scanFileUsages(theme, fsPath, text)];
    });
}

/** References to a definition anywhere in the theme */
export function findNameReferences(theme: ThemeContext, target: DefinitionTarget, read: TextReader): NameUsage[] {
    const keys = new Set(definitionKeys(target.entry, target.kind, read));
    return themeUsages(theme, read).flatMap(file => file.names.filter(usage => usage.definition !== null && keys.has(usage.definition)));
}

/** Usages of an image file anywhere in the theme */
export function findImageReferences(theme: ThemeContext, image: string, read: TextReader): ImageUsage[] {
    const target = path.normalize(image).toLowerCase();
    return themeUsages(theme, read).flatMap(file => file.images.filter(usage => path.normalize(usage.image).toLowerCase() === target));
}

/**
 * Expression values of a reference property that could produce `name` at runtime,
 * e.g. "{Type}Card" for the component "DriverCard"
 */
export function dynamicMatches(theme: ThemeContext, kind: ReferenceKind, name: string, read: TextReader): string[] {
    const keys = new Set(REFERENCE_KINDS.filter(candidate => candidate.property === kind.property).map(candidate => candidate.key));
    return themeUsages(theme, read)
        .flatMap(file => file.dynamic)
        .filter(usage => keys.has(usage.key) && expressionPattern(usage.value).test(name))
        .map(usage => usage.value);
}

/** Expression as a pattern: `{...}` and `<...>` match any text */
function expressionPattern(value: string): RegExp {
    const parts = value.split(/\{[^}]*\}+|<[^>]*>/);
    return new RegExp(`^${parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
}

/**
 * Definition targeted at `offset`: a Style / StyleBasedOn / Component / Trigger value
 * or the defining StyleName / ComponentName / TriggerName value
 */
export function definitionAt(theme: ThemeContext, fsPath: string, text: string, offset: number, tree = parseJsonTree(text)): DefinitionTarget | null {
    const node = tree && jsonc.findNodeAtOffset(tree, offset, true);
    const property = node?.parent;
    const key = property?.children?.[0]?.value;
    if (!node || node.type !== 'string' || property?.type !== 'property' || property.children?.[1] !== node || !node.value) {
        return null;
    }

    const definingKind = DEFINING_PROPERTIES.get(key);
    if (definingKind) {
        return { kind: definingKind, entry: definitionEntry(theme, fsPath, text, node) };
    }

    const kind = REFERENCE_KINDS.find(candidate => candidate.key === key);
    if (!kind || /[{<]/.test(node.value)) {
        return null;
    }
    const file: FileInfo = { fsPath, source: theme.relativePath(fsPath), text };
    const entry = getIgnoringCase(localNames(tree, kind, file, node.offset), node.value) ?? getIgnoringCase(levelNames(theme, fsPath, kind), node.value);
    return entry ? { kind, entry } : null;
}

function definitionEntry(theme: ThemeContext, fsPath: string, text: string, node: jsonc.Node): NameEntry {
    return { name: node.value, details: '', source: theme.relativePath(fsPath), fsPath, ...positionAtOffset(text, node.offset) };
}

/** Defining StyleName / ComponentName / TriggerName values of a file */
export function definitionsIn(theme: ThemeContext, fsPath: string, text: string): (DefinitionTarget & { offset: number, length: number })[] {
    const definitions: (DefinitionTarget & { offset: number, length: number })[] = [];
    const visit = (node: jsonc.Node): void => {
        if (node.type === 'property') {
            const [keyNode, valueNode] = node.children || [];
            const kind = DEFINING_PROPERTIES.get(keyNode?.value);
            if (kind && valueNode?.type === 'string' && valueNode.value) {
                definitions.push({ kind, entry: definitionEntry(theme, fsPath, text, valueNode), offset: valueNode.offset + 1, length: valueNode.length - 2 });
            }
        }
        node.children?.forEach(visit);
    };
    const tree = parseJsonTree(text);
    if (tree) {
        visit(tree);
    }
    return definitions;
}

/** Variable definitions and usages in every JSON file of the theme */
export function themeVariables(theme: ThemeContext, read: TextReader): FileVariables[] {
    return theme.getJsonFiles().flatMap(fsPath => {
        const text = read(fsPath);
        return text === null ? [] : [scanFileVariables(theme, fsPath, text)];
    });
}

export interface VariableTarget {
    name: string;
    identity: string;
    /** Span of the name under the cursor */
    span: VariableSpan;
}

/** Variable definition or usage at `offset` (resolved to its definition) */
export function variableTargetAt(theme: ThemeContext, fsPath: string, text: string, offset: number): VariableTarget | null {
    const file = scanFileVariables(theme, fsPath, text);
    const span = [...file.definitions, ...file.usages].find(candidate => offset >= candidate.offset && offset <= candidate.offset + candidate.length);
    return span?.identity ? { name: span.name, identity: span.identity, span } : null;
}

/** Definitions (e.g. the same variable in every localization file) and usages of a variable */
export function findVariableReferences(theme: ThemeContext, identity: string, read: TextReader): { definitions: VariableSpan[], usages: VariableSpan[] } {
    const files = themeVariables(theme, read);
    return {
        definitions: files.flatMap(file => file.definitions.filter(span => span.identity === identity)),
        usages: files.flatMap(file => file.usages.filter(span => span.identity === identity))
    };
}

/** Expressions that may build the variable name at runtime */
export function dynamicVariableMatches(theme: ThemeContext, name: string, read: TextReader): string[] {
    return [...new Set(themeVariables(theme, read).flatMap(file => file.dynamic))]
        .filter(pattern => new RegExp(`^${pattern}$`, 'i').test(name));
}
