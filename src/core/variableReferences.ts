import type * as vscode from 'vscode';
import * as jsonc from 'jsonc-parser';
import { ThemeContext } from './themeContext';
import { parseJsonTree } from './json';
import { DocumentVariables, findVariableSource, VariableSource } from './variableScope';

/** A variable name in a theme file: a definition (key) or a usage, with the definition it resolves to */
export interface VariableSpan {
    fsPath: string;
    /** Offset and length of the name */
    offset: number;
    length: number;
    name: string;
    /** Identity of the definition (see variableIdentity), null when not found */
    identity: string | null;
}

export interface FileVariables {
    definitions: VariableSpan[];
    usages: VariableSpan[];
    /** Names that may be built at runtime, as patterns (`{{Prefix}Color}` → /^.*Color$/) */
    dynamic: string[];
    /** Names used anywhere, also unresolved ones (lower case) */
    usedNames: string[];
}

// Names that are data, not variables (expressions.md, data-objects.md)
export const DATA_ROOTS = new Set([
    'Item', 'ParentItem', 'ItemIndex', 'ParentItemIndex', 'ColumnIndex',
    'LayoutInfo', 'Season', 'Session', 'Event', 'Standings', 'Events', 'Lineups', 'Statistics', 'DriverInfo',
    'Penalty', 'Penalties', 'DeepRatings', 'Teammates', 'TeamStandingsMultiseason', 'TeamStatistics',
    'TeamsStatistics', 'DriverStatistics', 'DriversStatistics', 'TrackStatistics', 'TracksStatistics'
]);

// In these properties `{X}` is a member of the collection items, not a variable
export const MEMBER_PROPERTIES = /^(SortMember|OrderBy\d*|OrderByDescending\d*|FilterMember|ExcludeFilterMember|DistinctMember)$/;

/** Global variables the renderer reads by itself (block-types-and-block-options.md) */
export const IMPLICIT_VARIABLES = new Set(['fontnamedefault', 'fontsizedefault', 'foregrounddefault']);

// Names may contain '-' (e.g. "TW-Re" in published themes)
const IDENTIFIER = /[A-Za-z_](?:[A-Za-z0-9_]|-(?=[A-Za-z0-9_]))*/y;

/** Identity of a variable definition: the source it comes from and its top-level key */
export function variableIdentity(source: VariableSource, key: string): string {
    switch (source.level) {
        case 'Public': return `public|${key}`;
        // All localization files define the same variables
        case 'Localization': return `localization|${key}`;
        case 'Block': return `${source.fsPath}|vars@${source.offset}|${key}`;
        default: return `${source.fsPath}|${key}`;
    }
}

/**
 * Brace groups `{...}` of a string (nested ones included), with their content offsets
 */
function braceGroups(raw: string): { start: number, end: number }[] {
    const groups: { start: number, end: number }[] = [];
    const stack: number[] = [];
    let quote: string | null = null;
    for (let i = 0; i < raw.length; i++) {
        const char = raw[i];
        if (quote) {
            if (char === quote) quote = null;
        } else if (char === '\'' && stack.length > 0) {
            quote = char;
        } else if (char === '{') {
            stack.push(i + 1);
        } else if (char === '}' && stack.length > 0) {
            groups.push({ start: stack.pop()!, end: i });
        }
    }
    return groups;
}

/**
 * Variable names in the expressions of a string: identifiers not preceded by a dot (`{A}`, `{A.B}`, `{A > 3}`),
 * skipping quoted text, data roots and converter options after a comma. Also patterns of names built at runtime.
 */
export function expressionNames(raw: string): { names: { offset: number, name: string }[], dynamic: string[] } {
    const names: { offset: number, name: string }[] = [];
    const dynamic: string[] = [];
    const seen = new Set<number>();
    for (const group of braceGroups(raw)) {
        const content = raw.substring(group.start, group.end);
        // Name built from other variables, e.g. {{Prefix}Color} or {{{Type}}}
        const head = content.match(/^((?:[A-Za-z0-9_]|\{[^}]*\}+)+)/)?.[1];
        if (head?.includes('{')) {
            dynamic.push(head.split(/\{[^}]*\}+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'));
        }
        let quote: string | null = null;
        for (let i = group.start; i < group.end; i++) {
            const char = raw[i];
            if (quote) {
                if (char === quote) quote = null;
                continue;
            }
            if (char === '\'') {
                quote = char;
                continue;
            }
            if (char === ',') {
                // Converter options follow: ", Converter=NumberEquals, Parameter=3"
                break;
            }
            if (char === '{') {
                // Nested group: handled on its own
                let depth = 0;
                for (; i < group.end; i++) {
                    depth += raw[i] === '{' ? 1 : raw[i] === '}' ? -1 : 0;
                    if (depth === 0) break;
                }
                continue;
            }
            IDENTIFIER.lastIndex = i;
            const match = IDENTIFIER.exec(raw);
            if (!match) continue;
            const previous = raw[i - 1];
            const isMember = previous === '.' || previous === '}' || /[A-Za-z0-9_]/.test(previous ?? '');
            const isCall = raw[i + match[0].length] === '(';
            if (!isMember && !isCall && !DATA_ROOTS.has(match[0]) && !seen.has(i)) {
                seen.add(i);
                names.push({ offset: i, name: match[0] });
            }
            i += match[0].length - 1;
        }
    }
    return { names, dynamic };
}

/** True for files whose root object holds variables: globals/global_vars.json and files in vars/ folders */
export function isVariableFile(theme: ThemeContext, fsPath: string): boolean {
    const relative = theme.relativePath(fsPath).toLowerCase();
    return relative === 'globals/global_vars.json' || /(^|\/)vars\//.test(relative);
}

function isLocalizationFile(theme: ThemeContext, fsPath: string): boolean {
    return /^localizations\/[^/]+\.json$/i.test(theme.relativePath(fsPath));
}

/**
 * Variable definitions and usages of one file, resolved in the renderer's lookup order
 */
export function scanFileVariables(theme: ThemeContext, fsPath: string, text: string): FileVariables {
    return theme.cachedForText(fsPath, text, 'variables', () => {
        const result: FileVariables = { definitions: [], usages: [], dynamic: [], usedNames: [] };
        const tree = parseJsonTree(text);
        if (!tree) {
            return result;
        }
        const document = { uri: { fsPath }, getText: () => text } as unknown as vscode.TextDocument;
        const variables = new DocumentVariables(document, tree);
        const publicNames = Object.keys(theme.getPublicPropertyDefaults());
        const isPublicFile = fsPath === theme.publicPropertiesPath;

        const define = (keyNode: jsonc.Node, identity: string) => {
            result.definitions.push({ fsPath, offset: keyNode.offset + 1, length: keyNode.length - 2, name: keyNode.value, identity });
        };
        const use = (offset: number, name: string, identity: string | null) => {
            result.usages.push({ fsPath, offset, length: name.length, name, identity });
            result.usedNames.push(name.toLowerCase());
        };
        const usePublic = (offset: number, name: string) => {
            const key = publicNames.find(candidate => candidate.toLowerCase() === name.toLowerCase());
            use(offset, name, key !== undefined ? `public|${key}` : null);
        };
        const resolve = (offset: number, name: string): string | null => {
            const found = findVariableSource(variables.sourcesAt(offset), name);
            return found ? variableIdentity(found.source, found.jsonPath[0]) : null;
        };

        // Definitions held by the file itself
        if (tree.type === 'object' && isVariableFile(theme, fsPath)) {
            for (const property of tree.children || []) {
                define(property.children![0], `${fsPath}|${property.children![0].value}`);
            }
        }
        if (tree.type === 'object' && isLocalizationFile(theme, fsPath)) {
            const vars = jsonc.findNodeAtLocation(tree, ['Vars']);
            for (const property of vars?.type === 'object' ? vars.children || [] : []) {
                define(property.children![0], `localization|${property.children![0].value}`);
            }
        }
        if (isPublicFile) {
            const properties = jsonc.findNodeAtLocation(tree, ['Properties']);
            for (const item of properties?.type === 'array' ? properties.children || [] : []) {
                const name = item.type === 'object' ? jsonc.findNodeAtLocation(item, ['Name']) : undefined;
                if (name?.type === 'string') {
                    result.definitions.push({ fsPath, offset: name.offset + 1, length: name.length - 2, name: name.value, identity: `public|${name.value}` });
                }
            }
            // Presets set public properties by name
            for (const preset of jsonc.findNodeAtLocation(tree, ['Presets'])?.children || []) {
                const defined = preset.type === 'object' ? jsonc.findNodeAtLocation(preset, ['DefinedProperties']) : undefined;
                for (const property of defined?.type === 'object' ? defined.children || [] : []) {
                    const keyNode = property.children![0];
                    const key = publicNames.find(candidate => candidate.toLowerCase() === String(keyNode.value).toLowerCase());
                    result.usages.push({ fsPath, offset: keyNode.offset + 1, length: keyNode.length - 2, name: keyNode.value, identity: key !== undefined ? `public|${key}` : null });
                }
            }
        }

        const scanString = (node: jsonc.Node) => {
            const raw = text.substring(node.offset + 1, node.offset + node.length - 1);
            const start = node.offset + 1;
            const { names, dynamic } = expressionNames(raw);
            result.dynamic.push(...dynamic);
            for (const { offset, name } of names) {
                use(start + offset, name, resolve(start + offset, name));
                if (name.includes('-')) {
                    // Could also be a subtraction of two variables
                    result.usedNames.push(...name.toLowerCase().split('-'));
                }
            }
            for (const match of raw.matchAll(/<([A-Za-z0-9_]+)>/g)) {
                usePublic(start + match.index! + 1, match[1]);
            }
        };

        const scanProperty = (property: jsonc.Node, key: string, valueNode: jsonc.Node, containerKey: string | undefined) => {
            if (key === 'Vars' && valueNode.type === 'object') {
                if (containerKey === 'ComponentOptions') {
                    // Component parameters are used inside the component file: passing one counts as using the name
                    for (const variable of valueNode.children || []) {
                        result.usedNames.push(String(variable.children![0].value).toLowerCase());
                    }
                } else if (!(isLocalizationFile(theme, fsPath) && property.parent === tree)) {
                    for (const variable of valueNode.children || []) {
                        define(variable.children![0], `${fsPath}|vars@${valueNode.offset}|${variable.children![0].value}`);
                    }
                }
            }
            // Variables set by triggers
            if ((key === 'Var' || key === 'ComponentVar') && valueNode.type === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(valueNode.value)) {
                use(valueNode.offset + 1, valueNode.value, resolve(valueNode.offset + 1, valueNode.value));
            }
        };

        /** @param containerKey key of the property holding `node` (for array items: holding the array) */
        const walk = (node: jsonc.Node, containerKey: string | undefined): void => {
            if (node.type === 'object') {
                for (const property of node.children || []) {
                    const [keyNode, valueNode] = property.children || [];
                    const key: string = keyNode?.value;
                    if (!valueNode) continue;
                    scanProperty(property, key, valueNode, containerKey);
                    if (valueNode.type === 'string') {
                        if (!MEMBER_PROPERTIES.test(key)) scanString(valueNode);
                    } else {
                        walk(valueNode, key);
                    }
                }
            } else if (node.type === 'array') {
                for (const child of node.children || []) {
                    if (child.type === 'string') {
                        scanString(child);
                    } else {
                        walk(child, containerKey);
                    }
                }
            }
        };

        // Variable files hold definitions only at the root, their values may still use other variables
        walk(tree, undefined);
        return result;
    });
}
