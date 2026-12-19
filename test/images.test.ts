import * as assert from 'assert';
import * as path from 'path';
import type * as vscode from 'vscode';
import { ImagePathCompletionProvider } from '../src/providers/ImagePathCompletionProvider';
import { ReferenceHoverProvider } from '../src/providers/ReferenceHoverProvider';
import { findDefinition } from '../src/providers/DefinitionProvider';
import { findThemeProblems } from '../src/core/diagnostics';
import { imagePathAt } from '../src/core/images';
import { findUnusedImages } from '../src/core/unusedImages';
import { readFromDisk } from '../src/core/references';
import { getThemeContext } from '../src/core/themeContext';
import { MarkdownString } from './mocks/vscode';
import { documentWithCursor, labels, SAMPLE_THEME, themeDocument, themeUri } from './helpers';

const LAYER = 'layouts/driver_session/layer2-overlay/new.json';

function complete(relativePath: string, text: string): vscode.CompletionItem[] {
    const { document, position } = documentWithCursor(relativePath, text);
    return new ImagePathCompletionProvider().provideCompletionItems(document, position) || [];
}

function sorted(items: vscode.CompletionItem[]): string[] {
    return [...items].sort((a, b) => (a.sortText ?? '').localeCompare(b.sortText ?? '')).map(item => item.label as string);
}

describe('Image paths', () => {
    it('are found in image blocks, ImageOptions and background properties only', () => {
        const at = (text: string) => imagePathAt(text.replace('|', ''), text.indexOf('|'))?.key ?? null;
        assert.strictEqual(at('{ "BlockType": "image", "Source": "a|" }'), 'Source');
        assert.strictEqual(at('{ "BlockType": "Image", "ImageOptions": { "Path": "a|" } }'), 'Path');
        assert.strictEqual(at('{ "ImageOptions": { "DefaultPath": "a|" } }'), 'DefaultPath');
        assert.strictEqual(at('{ "BlockType": "stack", "BackgroundImage": "a|" }'), 'BackgroundImage');
        assert.strictEqual(at('{ "ColorizeOptions": { "ColorImage": "a|" } }'), 'ColorImage');
        assert.strictEqual(at('{ "BlockType": "text", "Source": "a|" }'), null);
        assert.strictEqual(at('{ "TextOptions": { "Path": "a|" } }'), null);
    });
});

describe('ImagePathCompletionProvider', () => {
    it('suggests folders first, then images of the theme', () => {
        const items = complete('layouts/results/new.json', '{ "BlockType": "image", "Source": "|" }');
        assert.deepStrictEqual(sorted(items), ['bg', 'flags', 'media', 'tyres', 'logo.png']);
        const folder = items.find(item => item.label === 'bg');
        assert.strictEqual(folder?.insertText, 'bg/');
        assert.strictEqual(folder?.command?.command, 'editor.action.triggerSuggest');
        assert.strictEqual(items.find(item => item.label === 'logo.png')?.detail, 'Theme images');
    });

    it('lists the contents of the typed folder, ignoring letter case', () => {
        const items = complete('layouts/results/new.json', '{ "BackgroundImage": "BG/li|" }');
        assert.deepStrictEqual(labels(items), ['light_bg.png']);
        const range = items[0].range as vscode.Range;
        assert.deepStrictEqual([range.start.character, range.end.character], [25, 27]);
        assert.ok((items[0].documentation as unknown as MarkdownString).value.includes('light_bg.png|width='));
    });

    it('merges layer, layout and theme images, the nearest level winning', () => {
        const items = complete(LAYER, '{ "BlockType": "image", "ImageOptions": { "Path": "|" } }');
        assert.deepStrictEqual(sorted(items), ['bg', 'flags', 'media', 'tyres', 'logo.png', 'overlay.png']);
        assert.strictEqual(items.find(item => item.label === 'logo.png')?.detail, 'Layout images');
        assert.strictEqual(items.find(item => item.label === 'overlay.png')?.detail, 'Layer images');
    });

    it('works in an incomplete document and skips data bindings', () => {
        assert.deepStrictEqual(labels(complete('layouts/results/new.json', '{ "Items": [ { "BlockType": "image",\n "Source": "media/|')), ['stripes.png']);
        assert.deepStrictEqual(complete('layouts/results/new.json', '{ "BlockType": "image", "Source": "{Item.|" }'), []);
        assert.deepStrictEqual(complete('layouts/results/new.json', '{ "BlockType": "text", "Source": "|" }'), []);
    });
});

describe('Image path hover and definition', () => {
    it('opens the resolved image, the nearest level first', () => {
        const target = (relativePath: string, text: string) => {
            const { document, position } = documentWithCursor(relativePath, text);
            const found = findDefinition(document, position);
            return found && path.relative(SAMPLE_THEME, found.fsPath).replace(/\\/g, '/');
        };
        assert.strictEqual(target('layouts/results/new.json', '{ "BlockType": "image", "Source": "lo|go.png" }'), 'images/logo.png');
        assert.strictEqual(target(LAYER, '{ "BlockType": "image", "Source": "LO|GO.png" }'), 'layouts/driver_session/images/logo.png');
        assert.strictEqual(target('layouts/results/new.json', '{ "BackgroundImage": "mis|sing.png" }'), null);
    });

    it('shows a preview or that the image is missing', () => {
        const hover = (text: string) => {
            const { document, position } = documentWithCursor('layouts/results/new.json', text);
            return (new ReferenceHoverProvider().provideHover(document, position)?.contents as unknown as MarkdownString | undefined)?.value;
        };
        const found = hover('{ "BackgroundImage": "bg/li|ght_bg.png" }') ?? '';
        assert.ok(found.includes('Theme images') && found.includes('images/bg/light_bg.png') && found.includes('|width='), found);
        assert.ok(hover('{ "BackgroundImage": "no|pe.png" }')?.includes('not found'));
        assert.strictEqual(hover('{ "BackgroundImage": "{Item.|Logo}" }'), undefined);
    });
});

describe('Image diagnostics', () => {
    function problems(relativePath: string, text: string): string[] {
        const document = themeDocument(relativePath, text);
        return findThemeProblems(document).map(problem =>
            `${problem.code}${problem.isHint ? ' (hint)' : ''} ${document.getText().substr(problem.offset, problem.length)}${problem.suggestion ? ` -> ${problem.suggestion}` : ''}`);
    }

    it('reports missing images with a similar existing path', () => {
        assert.deepStrictEqual(problems('layouts/results/new.json', JSON.stringify([
            { BlockType: 'image', Source: 'bg/ligth_bg.png' },
            { BlockType: 'image', ImageOptions: { Path: 'logo.png', DefaultPath: 'nothing/here.png' } },
            { BackgroundImage: 'overlay.png' }
        ])), [
            'missing-image bg/ligth_bg.png -> bg/light_bg.png',
            'missing-image nothing/here.png',
            'missing-image overlay.png'
        ]);
    });

    it('accepts images of every level, any letter case and paths that are expressions', () => {
        assert.deepStrictEqual(problems(LAYER, JSON.stringify([
            { BlockType: 'image', Source: 'Overlay.PNG' },
            { BackgroundImage: 'MEDIA/stripes.png' },
            { BlockType: 'image', Source: '{Item.Team.LogotypePath}' },
            { BlockType: 'image', ImageOptions: { Path: 'tyres/{Item.Tyres}.png', DefaultPath: '' } },
            { BlockType: 'text', Source: 'whatever.png' }
        ])), []);
    });

    it('hints at paths without a file extension', () => {
        assert.deepStrictEqual(problems('layouts/results/new.json', '{ "BackgroundImage": "media/stripes" }'),
            ['image-extension (hint) media/stripes -> media/stripes.png']);
    });

    it('checks components against the images of every layout and layer', () => {
        assert.deepStrictEqual(problems('components/new.json', JSON.stringify([
            { BlockType: 'image', Source: 'overlay.png' },
            { BlockType: 'image', Source: 'missing.png' }
        ])), ['missing-image missing.png']);
    });
});

describe('Unused images', () => {
    it('finds images nothing refers to, and folders holding only those', () => {
        const unused = findUnusedImages(getThemeContext(themeUri('theme_description.json')), readFromDisk);
        const relative = (fsPath: string) => path.relative(SAMPLE_THEME, fsPath).replace(/\\/g, '/');
        // Used: logo.png (by path, and as text also the layout's logo.png), bg/light_bg.png (variable value without
        // extension), tyres/soft.png (tyres/{Item.Tyres}.png), flags/pl.png (read by the renderer itself)
        assert.deepStrictEqual(unused.images.map(image => relative(image.fsPath)).sort(), [
            'images/media/stripes.png',
            'layouts/driver_session/layer2-overlay/images/overlay.png'
        ]);
        assert.deepStrictEqual([...unused.folders].map(relative), ['images/media']);
        assert.strictEqual(unused.images.find(image => image.relativePath === 'media/stripes.png')?.level, 'Theme');
    });
});
