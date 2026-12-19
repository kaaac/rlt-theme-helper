import type * as vscode from 'vscode';
import * as jsonc from 'jsonc-parser';
import { getThemeContext } from './themeContext';
import { parseJsonTree } from './json';
import { availableNames, REFERENCE_KINDS } from './resources';
import { DocumentVariables, findVariableSource } from './variableScope';
import { definitionKeys, definitionsIn, dynamicMatches, readFromDisk, scanFileUsages, TextReader, themeUsages, themeVariables } from './references';
import { DATA_ROOTS, IMPLICIT_VARIABLES, MEMBER_PROPERTIES, scanFileVariables } from './variableReferences';
import { allImagePaths, allLayoutImageFolders, ImageFolder, imageFolders, imagePathOf, isStaticImagePath, resolveImage, withImageExtension } from './images';

export interface ThemeProblem {
    /** Offset and length of the unknown name in the document */
    offset: number;
    length: number;
    message: string;
    code: 'unknown-style' | 'unknown-component' | 'unknown-trigger' | 'unknown-variable' | 'missing-image' | 'image-extension'
        | 'unused-style' | 'unused-component' | 'unused-trigger' | 'unused-variable';
    /** Similar existing name, offered as a quick fix */
    suggestion?: string;
    /** Only a hint, the renderer may still work */
    isHint?: boolean;
    /** Definition without references, shown faded */
    isUnused?: boolean;
}

// A single variable name in braces (no dots, converters or nested expressions)
const VARIABLE = /\{([A-Za-z_][A-Za-z0-9_ ]*)\}/g;

const CODES: Record<string, ThemeProblem['code']> = {
    StyleName: 'unknown-style',
    ComponentName: 'unknown-component',
    TriggerName: 'unknown-trigger'
};

const UNUSED_CODES: Record<string, ThemeProblem['code']> = {
    StyleName: 'unused-style',
    ComponentName: 'unused-component',
    TriggerName: 'unused-trigger'
};

/**
 * Unknown style / component / trigger names, variables, missing images and unused definitions in a theme document.
 * Conservative: anything that might be defined at runtime (component parameters, trigger-set variables,
 * names differing only in letter case) is not reported.
 * @param read text of the other theme files (open documents may have unsaved changes)
 */
export function findThemeProblems(document: vscode.TextDocument, read: TextReader = readFromDisk): ThemeProblem[] {
    const theme = getThemeContext(document);
    if (!theme.isTheme) {
        return [];
    }
    const text = document.getText();
    const tree = parseJsonTree(text);
    if (!tree) {
        return [];
    }

    const problems: ThemeProblem[] = [];
    const variables = new DocumentVariables(document, tree);
    let declared: Set<string> | undefined;
    let images: ImageFolder[] | undefined;

    const visit = (node: jsonc.Node): void => {
        if (node.type === 'property') {
            const [keyNode, valueNode] = node.children || [];
            if (valueNode?.type === 'string') {
                checkReference(keyNode.value, valueNode);
                checkImage(valueNode);
                if (!MEMBER_PROPERTIES.test(keyNode.value)) {
                    checkVariables(valueNode);
                }
            }
        } else if (node.type === 'string' && node.parent?.type === 'array') {
            checkVariables(node);
        }
        node.children?.forEach(visit);
    };

    const checkReference = (key: string, valueNode: jsonc.Node) => {
        const kind = REFERENCE_KINDS.find(candidate => candidate.key === key);
        const name = valueNode.value as string;
        if (!kind || !name || /[{<]/.test(name)) {
            return;
        }
        const names = availableNames(document, kind, valueNode.offset, tree);
        if (names.has(name) || hasCaseInsensitive(names.keys(), name)) {
            return;
        }
        problems.push({
            offset: valueNode.offset + 1,
            length: name.length,
            message: `${kind.label} '${name}' not found in the enclosing blocks, layer, layout or theme ${kind.folder}`,
            code: CODES[kind.property],
            suggestion: closest(name, names.keys())
        });
    };

    const checkImage = (valueNode: jsonc.Node) => {
        const reference = imagePathOf(valueNode);
        if (!reference || !isStaticImagePath(reference.value)) {
            return;
        }
        if (!images) {
            images = imageFolders(theme, document.uri.fsPath);
            // Components and styles outside layouts may be rendered in any layout
            if (!theme.relativePath(document.uri.fsPath).startsWith('layouts/')) {
                images.push(...allLayoutImageFolders(theme));
            }
        }
        const { value } = reference;
        if (resolveImage(images, value)) {
            return;
        }
        const withExtension = withImageExtension(images, value);
        problems.push(withExtension
            ? {
                offset: valueNode.offset + 1,
                length: value.length,
                message: `Image path '${value}' has no file extension`,
                code: 'image-extension',
                suggestion: withExtension,
                isHint: true
            }
            : {
                offset: valueNode.offset + 1,
                length: value.length,
                message: `Image '${value}' not found in the layer, layout or theme images folder`,
                code: 'missing-image',
                suggestion: closest(value, allImagePaths(images))
            });
    };

    const checkVariables = (valueNode: jsonc.Node) => {
        const raw = text.substring(valueNode.offset + 1, valueNode.offset + valueNode.length - 1);
        for (const match of raw.matchAll(VARIABLE)) {
            const name = match[1];
            if (DATA_ROOTS.has(name) || match.index === undefined) {
                continue;
            }
            const offset = valueNode.offset + 1 + match.index + 1;
            const sources = variables.sourcesAt(offset);
            if (findVariableSource(sources, name)) {
                continue;
            }
            declared ??= theme.getDeclaredVariableNames();
            const known = [...Object.keys(variables.valuesAt(offset)), ...declared];
            if (declared.has(name) || hasCaseInsensitive(known, name)) {
                continue;
            }
            problems.push({
                offset,
                length: name.length,
                message: `Variable '${name}' is not defined (block Vars, public properties, localization Vars, vars/ folders or global_vars.json)`,
                code: 'unknown-variable',
                suggestion: closest(name, known)
            });
        }
    };

    const checkUnused = () => {
        const fsPath = document.uri.fsPath;
        const definitions = definitionsIn(theme, fsPath, text);
        if (definitions.length === 0) {
            return;
        }
        const readCurrent: TextReader = file => file === fsPath ? text : read(file);
        const files = themeUsages(theme, readCurrent);
        if (!theme.getJsonFiles().includes(fsPath)) {
            files.push(scanFileUsages(theme, fsPath, text));
        }
        const usages = files.flatMap(file => file.names);
        const usedKeys = new Set(usages.map(usage => usage.definition));
        // A name used anywhere counts for all its definitions: which one of duplicates wins isn't known
        const usedNames = new Set(usages.filter(usage => usage.definition).map(usage => `${usage.kind.property}|${usage.name.toLowerCase()}`));
        for (const { kind, entry, offset, length } of definitions) {
            if (usedNames.has(`${kind.property}|${entry.name.toLowerCase()}`)
                || definitionKeys(entry, kind, readCurrent).some(key => usedKeys.has(key))
                || dynamicMatches(theme, kind, entry.name, readCurrent).length > 0) {
                continue;
            }
            problems.push({
                offset,
                length,
                message: `${kind.label} '${entry.name}' is not used in the theme`,
                code: UNUSED_CODES[kind.property],
                isHint: true,
                isUnused: true
            });
        }
    };

    const checkUnusedVariables = () => {
        const fsPath = document.uri.fsPath;
        const definitions = scanFileVariables(theme, fsPath, text).definitions;
        if (definitions.length === 0) {
            return;
        }
        const files = themeVariables(theme, file => file === fsPath ? text : read(file));
        if (!theme.getJsonFiles().includes(fsPath)) {
            files.push(scanFileVariables(theme, fsPath, text));
        }
        // By name: a variable may be used where it can't be resolved statically (components rendered in any layout)
        const used = new Set(files.flatMap(file => file.usedNames));
        const dynamic = [...new Set(files.flatMap(file => file.dynamic))].map(pattern => new RegExp(`^${pattern}$`, 'i'));
        for (const definition of definitions) {
            const name = definition.name.toLowerCase();
            if (used.has(name) || IMPLICIT_VARIABLES.has(name) || dynamic.some(pattern => pattern.test(definition.name))) {
                continue;
            }
            problems.push({
                offset: definition.offset,
                length: definition.length,
                message: `Variable '${definition.name}' is not used in the theme`,
                code: 'unused-variable',
                isHint: true,
                isUnused: true
            });
        }
    };

    visit(tree);
    checkUnused();
    checkUnusedVariables();
    return problems;
}

function hasCaseInsensitive(names: Iterable<string>, name: string): boolean {
    const lower = name.toLowerCase();
    for (const candidate of names) {
        if (candidate.toLowerCase() === lower) {
            return true;
        }
    }
    return false;
}

/**
 * Most similar name (edit distance 1-2, ignoring case), for "did you mean" quick fixes
 */
export function closest(name: string, candidates: Iterable<string>): string | undefined {
    let best: string | undefined;
    let bestDistance = 3;
    for (const candidate of candidates) {
        if (candidate === name || candidate.startsWith('/')) continue;
        const distance = editDistance(name.toLowerCase(), candidate.toLowerCase(), bestDistance);
        if (distance < bestDistance) {
            best = candidate;
            bestDistance = distance;
        }
    }
    return best;
}

function editDistance(a: string, b: string, limit: number): number {
    if (Math.abs(a.length - b.length) >= limit) {
        return limit;
    }
    let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        for (let j = 1; j <= b.length; j++) {
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        previous = current;
    }
    return previous[b.length];
}
