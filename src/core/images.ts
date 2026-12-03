import * as fs from 'fs';
import * as path from 'path';
import * as jsonc from 'jsonc-parser';
import { ThemeContext } from './themeContext';
import { parseJsonTree } from './json';
import { findChildDirectory, ResourceLevel, resourceLevels } from './resources';

/** Supported image files (theme-resources.md) */
export const IMAGE_FILE = /\.(png|jpe?g)$/i;
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg'];
const IMAGES_FOLDER = 'images';

// Block properties holding an image path, in any block
const BLOCK_IMAGE_PROPERTIES = new Set(['BackgroundImage', 'DefaultBackgroundImage', 'ColorImage']);
// ImageOptions properties holding an image path
const OPTIONS_IMAGE_PROPERTIES = new Set(['Path', 'DefaultPath']);

export interface ImagePathReference {
    key: string;
    /** Path typed so far (up to the end of the string, or of the document when the string is not closed) */
    value: string;
    /** Offset and length of the string value node (with quotes) */
    offset: number;
    length: number;
}

export interface ImageFolder {
    level: ResourceLevel;
    dir: string;
}

export interface ResolvedImage extends ImageFolder {
    fsPath: string;
}

export interface ImageFolderEntry {
    name: string;
    isDirectory: boolean;
    fsPath: string;
    level: ResourceLevel;
}

/**
 * Image path string under the cursor: `Source` of an image block, `ImageOptions.Path` / `DefaultPath`,
 * `BackgroundImage`, `DefaultBackgroundImage` or `ColorImage` of any block.
 */
export function imagePathAt(text: string, offset: number, tree = parseJsonTree(text)): ImagePathReference | null {
    const node = tree && (jsonc.findNodeAtOffset(tree, offset, true) || jsonc.findNodeAtOffset(tree, offset - 1, true));
    return node ? imagePathOf(node) : null;
}

/** Image path reference when `node` is the string value of an image property */
export function imagePathOf(node: jsonc.Node): ImagePathReference | null {
    const property = node.parent;
    const key = property?.children?.[0]?.value;
    const owner = property?.parent;
    if (node.type !== 'string' || property?.type !== 'property' || property.children?.[1] !== node || owner?.type !== 'object') {
        return null;
    }
    const ownerKey = owner.parent?.type === 'property' ? owner.parent.children?.[0]?.value : undefined;
    const isImagePath = BLOCK_IMAGE_PROPERTIES.has(key)
        || (key === 'Source' && isImageBlock(owner))
        || (OPTIONS_IMAGE_PROPERTIES.has(key) && ownerKey === 'ImageOptions');
    return isImagePath ? { key, value: node.value, offset: node.offset, length: node.length } : null;
}

function isImageBlock(object: jsonc.Node): boolean {
    const blockType = jsonc.findNodeAtLocation(object, ['BlockType'])?.value;
    return typeof blockType === 'string' && blockType.toLowerCase() === 'image';
}

/** True for paths that can be checked on disk (no expressions, variables or absolute paths) */
export function isStaticImagePath(value: string): boolean {
    return value.trim() !== '' && !/[{}<>[\]]/.test(value) && !/^([a-z]:|[\\/])/i.test(value);
}

/**
 * `images` folders available to a file, nearest first: layer folder → layout folder → theme root (layers.md, Asset Inheritance)
 */
export function imageFolders(theme: ThemeContext, fsPath: string): ImageFolder[] {
    return resourceLevels(theme, fsPath).flatMap(({ level, dir }) => {
        const images = findChildDirectory(dir, IMAGES_FOLDER);
        return images ? [{ level, dir: images }] : [];
    });
}

/**
 * Subfolders and image files in `subPath` (e.g. "bg/") of the images folders, the nearest level winning for equal names
 */
export function listImageEntries(folders: ImageFolder[], subPath: string): ImageFolderEntry[] {
    const segments = subPath.split('/').filter(Boolean);
    const entries = new Map<string, ImageFolderEntry>();
    for (const folder of folders) {
        const dir = findPath(folder.dir, segments);
        if (!dir) continue;
        let children: fs.Dirent[];
        try {
            children = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const child of children) {
            const isDirectory = isDirectoryEntry(dir, child);
            if (!isDirectory && !IMAGE_FILE.test(child.name)) continue;
            const key = child.name.toLowerCase();
            if (!entries.has(key)) {
                entries.set(key, { name: child.name, isDirectory, fsPath: path.join(dir, child.name), level: folder.level });
            }
        }
    }
    return [...entries.values()];
}

/**
 * Image file for a path relative to the images folders, following the lookup order.
 * Letter case is ignored, like the renderer does on Windows.
 */
export function resolveImage(folders: ImageFolder[], relativePath: string): ResolvedImage | null {
    const segments = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
    for (const folder of folders) {
        const fsPath = findPath(folder.dir, segments);
        if (fsPath && !isDirectory(fsPath)) {
            return { ...folder, fsPath };
        }
    }
    return null;
}

/**
 * `relativePath` with the extension of an existing image when it has none ("bg/light" → "bg/light.png"), or null
 */
export function withImageExtension(folders: ImageFolder[], relativePath: string): string | null {
    if (path.extname(relativePath)) {
        return null;
    }
    const extension = IMAGE_EXTENSIONS.find(candidate => resolveImage(folders, relativePath + candidate));
    return extension ? relativePath + extension : null;
}

/** Relative paths of all images in the folders, for "did you mean" suggestions */
export function allImagePaths(folders: ImageFolder[]): string[] {
    const paths = new Set<string>();
    const scan = (dir: string, prefix: string) => {
        let children: fs.Dirent[];
        try {
            children = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const child of children) {
            if (isDirectoryEntry(dir, child)) {
                scan(path.join(dir, child.name), `${prefix}${child.name}/`);
            } else if (IMAGE_FILE.test(child.name)) {
                paths.add(prefix + child.name);
            }
        }
    };
    folders.forEach(folder => scan(folder.dir, ''));
    return [...paths];
}

/**
 * `images` folders of every layout and layer of the theme. Used for files outside layouts (components, styles),
 * which may be rendered inside any layout.
 */
export function allLayoutImageFolders(theme: ThemeContext): ImageFolder[] {
    const layouts = findChildDirectory(theme.root, 'layouts');
    if (!layouts) return [];
    const folders: ImageFolder[] = [];
    for (const layout of subdirectories(layouts)) {
        for (const child of subdirectories(layout)) {
            if (child.toLowerCase().endsWith(`${path.sep}${IMAGES_FOLDER}`)) {
                folders.push({ level: 'Layout', dir: child });
            } else {
                const images = findChildDirectory(child, IMAGES_FOLDER);
                if (images) folders.push({ level: 'Layer', dir: images });
            }
        }
    }
    return folders;
}

function subdirectories(dir: string): string[] {
    try {
        return fs.readdirSync(dir, { withFileTypes: true })
            .filter(child => isDirectoryEntry(dir, child))
            .map(child => path.join(dir, child.name));
    } catch {
        return [];
    }
}

/** Path below `dir` matching `segments` ignoring letter case, or null */
function findPath(dir: string, segments: string[]): string | null {
    let current = dir;
    for (const segment of segments) {
        let names: string[];
        try {
            names = fs.readdirSync(current);
        } catch {
            return null;
        }
        const name = names.find(candidate => candidate.toLowerCase() === segment.toLowerCase());
        if (!name) return null;
        current = path.join(current, name);
    }
    return current;
}

// Theme folders are often linked, so follow symbolic links
function isDirectoryEntry(dir: string, entry: fs.Dirent): boolean {
    return entry.isDirectory() || (entry.isSymbolicLink() && isDirectory(path.join(dir, entry.name)));
}

function isDirectory(fsPath: string): boolean {
    try {
        return fs.statSync(fsPath).isDirectory();
    } catch {
        return false;
    }
}
