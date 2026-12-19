import * as vscode from 'vscode';
import * as path from 'path';
import { findThemeRoot, getThemeContext, onDidChangeTheme, ThemeContext } from '../core/themeContext';
import { IMAGE_FILE } from '../core/images';
import { findUnusedImages, UnusedImage, UnusedImages } from '../core/unusedImages';
import { readWorkspaceText } from './ReferencesProvider';

const REFRESH_MS = 1000;
const IMAGE_TOOLTIP = 'Possibly unused image - no reference found in the theme';
const FOLDER_TOOLTIP = 'All images in this folder are possibly unused';

function isEnabled(): boolean {
    return vscode.workspace.getConfiguration('rltThemeHelper').get<boolean>('diagnostics.enabled', true);
}

/**
 * Unused images per theme root, computed on demand and dropped when the theme changes
 */
class UnusedImagesCache {
    private readonly byRoot = new Map<string, UnusedImages>();

    get(theme: ThemeContext): UnusedImages {
        let unused = this.byRoot.get(theme.root);
        if (!unused) {
            unused = findUnusedImages(theme, readWorkspaceText);
            this.byRoot.set(theme.root, unused);
        }
        return unused;
    }

    clear(): void {
        this.byRoot.clear();
    }
}

/**
 * Greys out possibly unused images (and folders holding only those) in the Explorer, with a tooltip
 */
export class UnusedImageDecorations implements vscode.FileDecorationProvider {
    private readonly changeEmitter = new vscode.EventEmitter<undefined>();
    readonly onDidChangeFileDecorations = this.changeEmitter.event;

    constructor(private readonly cache: UnusedImagesCache) { }

    refresh(): void {
        this.cache.clear();
        this.changeEmitter.fire(undefined);
    }

    provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
        if (uri.scheme !== 'file' || !isEnabled() || !/[\\/]images([\\/]|$)/i.test(uri.fsPath)) {
            return undefined;
        }
        const theme = getThemeContext(uri);
        if (!theme.isTheme) {
            return undefined;
        }
        const unused = this.cache.get(theme);
        const key = path.normalize(uri.fsPath).toLowerCase();
        if (IMAGE_FILE.test(uri.fsPath)) {
            return unused.paths.has(key) ? decoration(IMAGE_TOOLTIP) : undefined;
        }
        return unused.folders.has(key) ? decoration(FOLDER_TOOLTIP) : undefined;
    }
}

function decoration(tooltip: string): vscode.FileDecoration {
    const result = new vscode.FileDecoration(undefined, tooltip, new vscode.ThemeColor('gitDecoration.ignoredResourceForeground'));
    result.propagate = false;
    return result;
}

/**
 * "RLT: Find Unused Images": list of possibly unused images with a preview, nothing is deleted
 */
async function showUnusedImages(cache: UnusedImagesCache, folder?: vscode.Uri): Promise<void> {
    const theme = await pickTheme(folder);
    if (!theme) {
        return;
    }
    const { images } = cache.get(theme);
    if (images.length === 0) {
        vscode.window.showInformationMessage('No unused images found in the theme');
        return;
    }

    const revealButton = { iconPath: new vscode.ThemeIcon('go-to-file'), tooltip: 'Reveal in Explorer' };
    const items = images
        .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
        .map(image => ({
            label: image.relativePath,
            description: image.level === 'Theme' ? undefined : `${image.level} · ${theme.relativePath(path.dirname(image.fsPath))}`,
            detail: formatSize(image.size),
            buttons: [revealButton],
            image
        }));
    const total = images.reduce((sum, image) => sum + image.size, 0);

    const quickPick = vscode.window.createQuickPick<typeof items[number]>();
    quickPick.title = `${images.length} possibly unused image${images.length === 1 ? '' : 's'} (${formatSize(total)})`;
    quickPick.placeholder = 'Images without a reference in the theme - paths built only from data (e.g. {Item.Team.LogotypePath}) can\'t be checked';
    quickPick.matchOnDescription = true;
    quickPick.items = items;

    const preview = (image: UnusedImage) => vscode.commands.executeCommand('vscode.open', vscode.Uri.file(image.fsPath),
        { preview: true, preserveFocus: true, viewColumn: vscode.ViewColumn.Beside });
    quickPick.onDidChangeActive(([item]) => item && preview(item.image));
    quickPick.onDidTriggerItemButton(({ item }) => vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(item.image.fsPath)));
    quickPick.onDidAccept(() => {
        const [item] = quickPick.selectedItems;
        if (item) {
            vscode.commands.executeCommand('vscode.open', vscode.Uri.file(item.image.fsPath));
        }
        quickPick.hide();
    });
    quickPick.onDidHide(() => quickPick.dispose());
    quickPick.show();
}

/** Theme of the clicked folder, the active editor, or the workspace (asks when there are several) */
async function pickTheme(folder?: vscode.Uri): Promise<ThemeContext | undefined> {
    // The theme lookup starts in the directory of a file: for the clicked folder, a file inside it
    const candidates = [
        folder && vscode.Uri.file(path.join(folder.fsPath, 'theme_description.json')),
        vscode.window.activeTextEditor?.document.uri
    ].filter((uri): uri is vscode.Uri => uri?.scheme === 'file');
    for (const uri of candidates) {
        const theme = getThemeContext(uri);
        if (theme.isTheme) {
            return theme;
        }
    }
    const descriptions = await vscode.workspace.findFiles('**/theme_description.json', '**/node_modules/**', 50);
    const roots = [...new Set(descriptions.map(uri => findThemeRoot(uri.fsPath)))];
    if (roots.length === 0) {
        vscode.window.showInformationMessage('No theme found (a folder with theme_description.json)');
        return undefined;
    }
    const root = roots.length === 1 ? roots[0] : await vscode.window.showQuickPick(roots.map(candidate => path.basename(candidate)), { placeHolder: 'Theme' })
        .then(name => roots.find(candidate => path.basename(candidate) === name));
    return root ? getThemeContext(vscode.Uri.file(path.join(root, 'theme_description.json'))) : undefined;
}

export function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function registerUnusedImages(context: vscode.ExtensionContext): void {
    const cache = new UnusedImagesCache();
    const decorations = new UnusedImageDecorations(cache);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = () => {
        clearTimeout(timer);
        timer = setTimeout(() => decorations.refresh(), REFRESH_MS);
    };

    context.subscriptions.push(
        vscode.window.registerFileDecorationProvider(decorations),
        vscode.commands.registerCommand('rlt-theme-helper.findUnusedImages', (folder?: vscode.Uri) => showUnusedImages(cache, folder)),
        // Theme files or images changed on disk, or a theme file is being edited
        onDidChangeTheme(scheduleRefresh),
        vscode.workspace.onDidChangeTextDocument(event => {
            if (event.contentChanges.length > 0 && event.document.languageId === 'json') scheduleRefresh();
        }),
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('rltThemeHelper.diagnostics')) decorations.refresh();
        }),
        { dispose: () => clearTimeout(timer) }
    );
}
