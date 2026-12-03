import * as vscode from 'vscode';
import { getThemeContext } from '../core/themeContext';
import { ImageFolderEntry, imageFolders, imagePathAt, listImageEntries } from '../core/images';

const PREVIEW_WIDTH = 240;

/**
 * Completion for image paths (`Source` of image blocks, `ImageOptions.Path`, `BackgroundImage`, ...):
 * folders and image files of the layer, layout and theme `images` folders, one folder level at a time.
 */
export class ImagePathCompletionProvider implements vscode.CompletionItemProvider {
    provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
        const offset = document.offsetAt(position);
        const reference = imagePathAt(document.getText(), offset);
        if (!reference || offset <= reference.offset) {
            return undefined;
        }
        const typed = document.getText().substring(reference.offset + 1, offset);
        if (/[{<[]/.test(typed)) {
            // Data binding or variable, completed by other providers
            return undefined;
        }

        const folder = typed.substring(0, typed.lastIndexOf('/') + 1);
        const range = new vscode.Range(document.positionAt(reference.offset + 1 + folder.length), position);
        const folders = imageFolders(getThemeContext(document), document.uri.fsPath);
        return listImageEntries(folders, folder).map(entry => createItem(entry, folder, range));
    }
}

function createItem(entry: ImageFolderEntry, folder: string, range: vscode.Range): vscode.CompletionItem {
    const item = new vscode.CompletionItem(entry.name, entry.isDirectory ? vscode.CompletionItemKind.Folder : vscode.CompletionItemKind.File);
    item.range = range;
    item.detail = `${entry.level} images`;
    // Folders first, like in the explorer
    item.sortText = `${entry.isDirectory ? 0 : 1}${entry.name.toLowerCase()}`;
    if (entry.isDirectory) {
        item.insertText = `${entry.name}/`;
        item.command = { title: 'Suggest', command: 'editor.action.triggerSuggest' };
    } else {
        item.documentation = imagePreview(entry.fsPath, `${folder}${entry.name}`);
    }
    return item;
}

/** Markdown with an image thumbnail */
export function imagePreview(fsPath: string, caption: string): vscode.MarkdownString {
    const markdown = new vscode.MarkdownString();
    markdown.appendMarkdown(`![${caption}](${vscode.Uri.file(fsPath).toString()}|width=${PREVIEW_WIDTH})`);
    return markdown;
}
