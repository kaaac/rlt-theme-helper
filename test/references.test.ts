import * as assert from 'assert';
import * as path from 'path';
import type * as vscode from 'vscode';
import { ThemeCodeLensProvider, ThemeReferenceProvider, ThemeRenameProvider } from '../src/providers/ReferencesProvider';
import { findThemeProblems } from '../src/core/diagnostics';
import { readFromDisk } from '../src/core/references';
import { expressionNames } from '../src/core/variableReferences';
import { configuration, WorkspaceEdit } from './mocks/vscode';
import { documentWithCursor, SAMPLE_THEME, themeDocument } from './helpers';
import * as fs from 'fs';

/** Document of a fixture file with a `|` cursor inserted before the first occurrence of `marker` */
function fixtureAt(relativePath: string, marker: string, occurrence = 0) {
    const text = fs.readFileSync(path.join(SAMPLE_THEME, relativePath), 'utf8');
    let index = -1;
    for (let i = 0; i <= occurrence; i++) {
        index = text.indexOf(marker, index + 1);
    }
    assert.ok(index >= 0, `${marker} not found in ${relativePath}`);
    return documentWithCursor(relativePath, text.slice(0, index + 1) + '|' + text.slice(index + 1));
}

/** Locations as "relative/path.json:line:text" */
function describeLocations(locations: vscode.Location[] | undefined): string[] {
    return (locations || []).map(location => {
        const fsPath = location.uri.fsPath;
        const range = location.range as vscode.Range;
        const line = readFromDisk(fsPath)!.split('\n')[range.start.line];
        return `${path.relative(SAMPLE_THEME, fsPath).replace(/\\/g, '/')}:${range.start.line + 1}:${line.substring(range.start.character, range.end.character)}`;
    }).sort();
}

function references(relativePath: string, marker: string, includeDeclaration = false, occurrence = 0): string[] {
    const { document, position } = fixtureAt(relativePath, marker, occurrence);
    return describeLocations(new ThemeReferenceProvider(readFromDisk).provideReferences(document, position, { includeDeclaration }));
}

describe('Find All References', () => {
    it('finds the references of a theme style from its definition, by name in any letter case', () => {
        assert.deepStrictEqual(references('styles/common.json', '"Header"'), [
            'layouts/results/layer2-labels.json:5:header',
            'styles/common.json:3:Header'
        ]);
    });

    it('finds the same references from a reference, and includes the declaration when asked', () => {
        assert.deepStrictEqual(references('layouts/results/layer2-labels.json', '"header"', true), [
            'layouts/results/layer2-labels.json:5:header',
            'styles/common.json:2:Header',
            'styles/common.json:3:Header'
        ]);
    });

    it('keeps a layout-level style separate from the theme style with the same name', () => {
        assert.deepStrictEqual(references('layouts/driver_session/styles/header.json', '"Header"'),
            ['layouts/driver_session/layer2-overlay/styles/overlay.json:3:Header']);
    });

    it('counts references by name and by path to the style file', () => {
        assert.deepStrictEqual(references('styles/text/base.json', '"TextBase"'), [
            'layouts/results/layer2-labels.json:6:/text/base',
            'styles/common.json:2:TextBase'
        ]);
    });

    it('finds components and image usages', () => {
        assert.deepStrictEqual(references('components/driver_row.json', '"DriverRow"'), [
            'layouts/results/layer1-main.json:11:DriverRow',
            'layouts/results/layer2-labels.json:9:DriverRow'
        ]);
        assert.deepStrictEqual(references('layouts/results/layer2-labels.json', '"logo.png"'),
            ['layouts/results/layer2-labels.json:8:logo.png']);
    });
});

describe('Rename', () => {
    const provider = new ThemeRenameProvider(readFromDisk);

    function rename(relativePath: string, marker: string, newName: string): WorkspaceEdit {
        const { document, position } = fixtureAt(relativePath, marker);
        return provider.provideRenameEdits(document, position, newName) as unknown as WorkspaceEdit;
    }

    it('renames the definition and every reference resolving to it', () => {
        const edit = rename('styles/common.json', '"Header"', 'Title');
        const changed = edit.replacements.map(replacement => {
            const line = readFromDisk(replacement.uri.fsPath)!.split('\n')[replacement.range.start.line];
            return `${path.relative(SAMPLE_THEME, replacement.uri.fsPath).replace(/\\/g, '/')}:${line.substring(replacement.range.start.character, replacement.range.end.character)}`;
        }).sort();
        assert.deepStrictEqual(changed, ['layouts/results/layer2-labels.json:header', 'styles/common.json:Header', 'styles/common.json:Header']);
        assert.ok(edit.replacements.every(replacement => replacement.text === 'Title' && !replacement.metadata));
    });

    it('asks for confirmation when expressions may produce the old name', () => {
        const edit = rename('styles/common.json', '"Small"', 'Tiny');
        assert.strictEqual(edit.replacements.length, 1);
        assert.ok(edit.replacements[0].metadata?.needsConfirmation);
        assert.ok(edit.replacements[0].metadata?.label.includes('{Size}Small'));
    });

    it('refuses path references, other values and invalid names', () => {
        const pathReference = fixtureAt('layouts/results/layer2-labels.json', '"/text/base"');
        assert.throws(() => provider.prepareRename(pathReference.document, pathReference.position), /rename the file/);
        const other = fixtureAt('layouts/results/layer2-labels.json', '"stack"');
        assert.throws(() => provider.prepareRename(other.document, other.position), /style, component, trigger and variable/);
        assert.throws(() => rename('styles/common.json', '"Header"', 'a/b'), /can't contain/);
        assert.throws(() => rename('styles/common.json', '"Header"', ' '), /can't be empty/);
    });

    it('selects the name without quotes', () => {
        const { document, position } = fixtureAt('styles/common.json', '"Header"');
        const range = provider.prepareRename(document, position) as vscode.Range;
        assert.strictEqual(document.getText(range), 'Header');
    });
});

describe('Reference CodeLens', () => {
    afterEach(() => delete configuration['rltThemeHelper.codeLens.enabled']);

    it('shows where definitions are used', () => {
        const lenses = new ThemeCodeLensProvider(readFromDisk).provideCodeLenses(themeDocument('styles/common.json'));
        assert.deepStrictEqual(lenses.map(lens => lens.command?.title), ['Used in 2 places · 2 files', 'Not used']);
        assert.strictEqual(lenses[0].command?.command, 'editor.action.showReferences');
        assert.strictEqual((lenses[0].command?.arguments?.[2] as unknown[]).length, 2);
    });

    it('can be turned off', () => {
        configuration['rltThemeHelper.codeLens.enabled'] = false;
        assert.deepStrictEqual(new ThemeCodeLensProvider(readFromDisk).provideCodeLenses(themeDocument('styles/common.json')), []);
    });
});

describe('Unused definitions', () => {
    function unused(relativePath: string, text?: string): string[] {
        const document = themeDocument(relativePath, text);
        return findThemeProblems(document)
            .filter(problem => problem.isUnused)
            .map(problem => `${problem.code} ${document.getText().substr(problem.offset, problem.length)}`);
    }

    it('reports definitions without references', () => {
        assert.deepStrictEqual(unused('triggers/highlight.json'), ['unused-trigger Highlight']);
        assert.deepStrictEqual(unused('components/driver_row.json'), ['unused-style RowInline']);
    });

    it('accepts names used by path, by expressions that may produce them, or in the document itself', () => {
        assert.deepStrictEqual(unused('styles/common.json'), []);
        assert.deepStrictEqual(unused('styles/text/base.json'), []);
        assert.deepStrictEqual(unused('layouts/results/new.json',
            '{ "Styles": [ { "StyleName": "Used" }, { "StyleName": "Unused" } ], "Items": [ { "Style": "Used" } ] }'),
            ['unused-style Unused']);
    });

    it('counts a name used anywhere for all its definitions, as it is unknown which duplicate wins', () => {
        assert.deepStrictEqual(unused('styles/new.json', '{ "StyleName": "TextBase" }'), []);
    });
});

describe('Variable references', () => {
    it('finds variable names in expressions, skipping members, data, quoted text and converter options', () => {
        const { names, dynamic } = expressionNames("{Colors.{Team}} {A > 3 && Item.B == 'C D'} {Value, Converter=NumberEquals, Parameter={Limit}} {{Prefix}Color} {TW-Re}");
        assert.deepStrictEqual(names.map(name => name.name).sort(), ['A', 'Colors', 'Limit', 'Prefix', 'TW-Re', 'Team', 'Value']);
        assert.deepStrictEqual(dynamic, ['.*Color']);
    });

    it('finds the usages of a global variable, not of the layout variable with the same name', () => {
        assert.deepStrictEqual(references('globals/global_vars.json', '"Primary"'), [
            'layouts/results/layer3-vars.json:4:Primary',
            'triggers/highlight.json:4:Primary'
        ]);
        assert.deepStrictEqual(references('layouts/driver_session/layer3-vars.json', '{Primary', true), [
            'layouts/driver_session/layer3-vars.json:6:Primary',
            'layouts/driver_session/vars/session.json:2:Primary'
        ]);
    });

    it('finds public properties used as {Name}, <Name> and in presets', () => {
        assert.deepStrictEqual(references('globals/public_properties.json', '"ShowWinner"'), [
            'globals/public_properties.json:16:ShowWinner',
            'layouts/driver_session/layer3-vars.json:7:ShowWinner',
            'layouts/driver_session/layer3-vars.json:7:ShowWinner'
        ]);
    });

    it('finds localization and block variables', () => {
        assert.deepStrictEqual(references('layouts/results/layer3-vars.json', '{LocVar', true), [
            'layouts/results/layer3-vars.json:5:LocVar',
            'localizations/polish.json:9:LocVar'
        ]);
        assert.deepStrictEqual(references('layouts/driver_session/layer3-vars.json', '"Local"'),
            ['layouts/driver_session/layer3-vars.json:6:Local']);
    });

    it('renames a variable everywhere it resolves to', () => {
        const { document, position } = fixtureAt('globals/global_vars.json', '"Primary"');
        const edit = new ThemeRenameProvider(readFromDisk).provideRenameEdits(document, position, 'Accent') as unknown as WorkspaceEdit;
        assert.deepStrictEqual(edit.replacements.map(replacement => path.relative(SAMPLE_THEME, replacement.uri.fsPath).replace(/\\/g, '/')).sort(),
            ['globals/global_vars.json', 'layouts/results/layer3-vars.json', 'triggers/highlight.json']);
        assert.throws(() => new ThemeRenameProvider(readFromDisk).provideRenameEdits(document, position, 'Two words'), /letters, digits/);
    });

    it('shows the number of references above variables', () => {
        const lenses = new ThemeCodeLensProvider(readFromDisk).provideCodeLenses(themeDocument('layouts/driver_session/vars/session.json'));
        assert.deepStrictEqual(lenses.map(lens => lens.command?.title), ['Used in 1 place', 'Used in 1 place']);
    });

    it('reports unused variables, but not those the renderer reads by itself', () => {
        const document = themeDocument('globals/global_vars.json', '{ "Primary": "#FF000000", "Unused": 1, "FontSizeDefault": 12 }');
        assert.deepStrictEqual(findThemeProblems(document).filter(problem => problem.isUnused).map(problem => `${problem.code} ${document.getText().substr(problem.offset, problem.length)}`),
            ['unused-variable Unused']);
    });
});
