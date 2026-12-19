import * as fs from 'fs';
import * as path from 'path';
import * as jsonc from 'jsonc-parser';
import { ThemeContext } from './themeContext';
import { parseJsonTree } from './json';
import { allImagePaths, allLayoutImageFolders, ImageFolder } from './images';
import { findChildDirectory } from './resources';
import { TextReader, themeUsages } from './references';

/** Folders the renderer reads by itself, through object properties like LogotypePath (logotypes.md, liveries.md) */
const AUTOMATIC_FOLDERS = /^(flags|logotypes|driver_avatars|liveries)\//i;

export interface UnusedImage {
    fsPath: string;
    /** Path relative to its images folder, as a theme would reference it */
    relativePath: string;
    level: ImageFolder['level'];
    size: number;
}

export interface UnusedImages {
    images: UnusedImage[];
    /** Lower case paths of the unused images */
    paths: Set<string>;
    /** Folders (lower case paths) holding only unused images */
    folders: Set<string>;
}

/**
 * Images of the theme, layout and layer `images` folders that nothing in the theme refers to.
 * An image counts as used when:
 * - an image property resolves to it (`Source`, `ImageOptions.Path`, `BackgroundImage`, ...)
 * - any text in the theme equals its path, with or without the extension (e.g. a variable value)
 * - a path with expressions may produce it (`tyres/{Item.Tyres}.png` uses every `tyres/*.png`)
 * Folders the renderer reads by itself (flags, logotypes, driver_avatars, liveries) are skipped.
 */
export function findUnusedImages(theme: ThemeContext, read: TextReader): UnusedImages {
    const themeImages = findChildDirectory(theme.root, 'images');
    const folders: ImageFolder[] = [...(themeImages ? [{ level: 'Theme' as const, dir: themeImages }] : []), ...allLayoutImageFolders(theme)];

    const used = new Set(themeUsages(theme, read).flatMap(file => file.images).map(usage => normalize(usage.image)));
    const texts = new Set<string>();
    const patterns: RegExp[] = [];
    for (const fsPath of theme.getJsonFiles()) {
        const text = read(fsPath);
        if (text === null) continue;
        const strings = theme.cachedForText(fsPath, text, 'strings', () => collectStrings(text));
        for (const value of strings) {
            const pattern = pathPattern(value);
            if (pattern) {
                patterns.push(pattern);
            } else {
                texts.add(value.toLowerCase().replace(/\\/g, '/'));
            }
        }
    }

    const images: UnusedImage[] = [];
    const usedFolders = new Set<string>();
    const imageFolders = new Set<string>();
    for (const folder of folders) {
        for (const relativePath of allImagePaths([folder])) {
            const fsPath = path.join(folder.dir, relativePath);
            for (let dir = path.dirname(fsPath); normalize(dir).startsWith(normalize(folder.dir)) && dir !== folder.dir; dir = path.dirname(dir)) {
                imageFolders.add(normalize(dir));
            }
            if (isUsed(fsPath, relativePath)) {
                for (let dir = path.dirname(fsPath); dir !== path.dirname(dir); dir = path.dirname(dir)) {
                    usedFolders.add(normalize(dir));
                }
                continue;
            }
            let size = 0;
            try {
                size = fs.statSync(fsPath).size;
            } catch {
                // Deleted meanwhile
            }
            images.push({ fsPath, relativePath, level: folder.level, size });
        }
    }

    function isUsed(fsPath: string, relativePath: string): boolean {
        const relative = relativePath.toLowerCase();
        const withoutExtension = relative.replace(/\.(png|jpe?g)$/, '');
        return AUTOMATIC_FOLDERS.test(relative)
            || used.has(normalize(fsPath))
            || texts.has(relative) || texts.has(withoutExtension)
            || patterns.some(pattern => pattern.test(relative) || pattern.test(withoutExtension));
    }

    return {
        images,
        paths: new Set(images.map(image => normalize(image.fsPath))),
        folders: new Set([...imageFolders].filter(dir => !usedFolders.has(dir)))
    };
}

function normalize(fsPath: string): string {
    return path.normalize(fsPath).toLowerCase();
}

/** All string values of a JSON text */
function collectStrings(text: string): string[] {
    const strings: string[] = [];
    const visit = (node: jsonc.Node | undefined): void => {
        if (!node) return;
        if (node.type === 'string') {
            strings.push(node.value);
        }
        node.children?.forEach(visit);
    };
    visit(parseJsonTree(text));
    return strings;
}

/**
 * Pattern of the paths a value with expressions may produce: `tyres/{Item.Tyres}.png` → /^tyres\/[^/]*\.png$/.
 * Null for values without expressions, or with nothing fixed around them (`{Item.Team.LogotypePath}`):
 * those say nothing about which image is used.
 */
function pathPattern(value: string): RegExp | null {
    if (!/[{<]/.test(value)) {
        return null;
    }
    const parts = value.replace(/\\/g, '/').split(/\{[^}]*\}+|<[^>]*>/);
    if (!parts.some(part => /[A-Za-z0-9]/.test(part))) {
        return null;
    }
    return new RegExp(`^${parts.map(part => part.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);
}
