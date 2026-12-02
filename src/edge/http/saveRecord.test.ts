import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { INSPECT_JS } from './inspect.js';
import { chosenSources, freeUnit, guardedParts, guardParts, leftOut, partFits, preselect, recordForm, requiredMarks, SAVE_RECORD_JS, saveGuard, saveReady, saveUnits, staleSave } from './saveRecord.js';
import type { SaveDataset, SaveMade, SavePart, SaveScope } from './saveRecord.js';

const HOME = '$.screens.home.root';

/** A field part of the home screen as `/scope` gives it, with its value's type as the component's shape declares it */
function fieldPart(key: string, component: string, type: unknown, label: string, at = `${HOME}.children.${key}`): SavePart {
    return { name: key, path: at, component, label, field: true, inRow: false, unique: true, properties: [{ name: 'value', type }] };
}

const TEXT = (key: string, label: string, at?: string): SavePart => fieldPart(key, 'textField', 'string', label, at);
const NUMBER = (key: string, label: string, at?: string): SavePart => fieldPart(key, 'numberField', ['number', 'string'], label, at);

/** Books: a required text title, an optional number pages */
const BOOKS: SaveDataset = {
    path: '$.data.books',
    name: 'Books',
    kind: 'dataset',
    fields: [
        { name: 'title', type: 'string', required: true },
        { name: 'pages', type: 'number', required: false }
    ]
};

function made(sources: Record<string, string> = {}, units: SaveMade['units'] = null, form = false): SaveMade {
    return { dataset: BOOKS.path, sources, form, units };
}

describe('Save a record', () => {
    it('should offer a part for a field only when its value can hold the field type', () => {
        // Arrange
        const text = TEXT('note', 'Note');
        const number = NUMBER('count', 'Count');
        const toggle = fieldPart('done', 'switchField', 'boolean', 'Done');

        // Act and Assert: a text value for a text or url field, a number value for a number field, a yes or no for a yes or no
        expect(partFits({ name: 'title', type: 'string', required: true }, text)).toBe(true);
        expect(partFits({ name: 'title', type: 'string', required: true }, number)).toBe(true);
        expect(partFits({ name: 'site', type: 'url', required: false }, text)).toBe(true);
        expect(partFits({ name: 'pages', type: 'number', required: true }, text)).toBe(false);
        expect(partFits({ name: 'pages', type: 'integer', required: true }, number)).toBe(true);
        expect(partFits({ name: 'read', type: 'boolean', required: false }, text)).toBe(false);
        expect(partFits({ name: 'read', type: 'boolean', required: false }, toggle)).toBe(true);
        expect(partFits({ name: 'tags', type: 'array', required: false }, text)).toBe(false);
        expect(partFits({ name: 'extra', type: 'any', required: false }, text)).toBe(true);
    });

    it('should leave out an optional number, a list and an object, and save a required number', () => {
        // Act and Assert
        expect(leftOut({ name: 'pages', type: 'number', required: false })).toBe('number');
        expect(leftOut({ name: 'pages', type: 'integer', required: false })).toBe('number');
        expect(leftOut({ name: 'pages', type: 'number', required: true })).toBeNull();
        expect(leftOut({ name: 'tags', type: 'array', required: false })).toBe('kind');
        expect(leftOut({ name: 'meta', type: 'object', required: true })).toBe('kind');
        expect(leftOut({ name: 'title', type: 'string', required: true })).toBeNull();
    });

    it('should not preselect a text field labelled as a number field of the model, nor one labelled as a list', () => {
        // Arrange: Pages is required, and the screen's field labelled Pages takes text; Tags is an optional list
        const dataset: SaveDataset = { ...BOOKS, fields: [{ name: 'title', type: 'string', required: true }, { name: 'pages', type: 'number', required: true }, { name: 'tags', type: 'array', required: false }] };
        const scope: SaveScope = { datasets: [dataset], parts: [TEXT('title', 'Title'), TEXT('pagesText', 'Pages'), TEXT('tagsText', 'Tags')] };
        const form = made();

        // Act
        preselect(form, scope);

        // Assert: only the title has a source, and Save this waits for a source of pages that holds a number
        expect(form.sources).toEqual({ title: `${HOME}.children.title` });
        expect(saveReady(scope, form)).toBe(false);
    });

    it('should preselect a number field for a required number by its label', () => {
        // Arrange
        const dataset: SaveDataset = { ...BOOKS, fields: [{ name: 'title', type: 'string', required: true }, { name: 'pages', type: 'number', required: true }] };
        const scope: SaveScope = { datasets: [dataset], parts: [TEXT('title', 'Title'), NUMBER('pagesCount', 'Pages')] };
        const form = made();

        // Act
        preselect(form, scope);

        // Assert
        expect(form.sources).toEqual({ title: `${HOME}.children.title`, pages: `${HOME}.children.pagesCount` });
        expect(saveReady(scope, form)).toBe(true);
    });

    it('should not write a source that does not fit its field, such as one read back after the model changed', () => {
        // Arrange: pages became a required number, and the save read back gives it a text field
        const dataset: SaveDataset = { ...BOOKS, fields: [{ name: 'title', type: 'string', required: true }, { name: 'pages', type: 'number', required: true }] };
        const scope: SaveScope = { datasets: [dataset], parts: [TEXT('title', 'Title'), TEXT('pagesText', 'Pages')] };
        const form = made({ title: `${HOME}.children.title`, pages: `${HOME}.children.pagesText`, gone: `${HOME}.children.title` });

        // Act
        const sources = chosenSources(scope, form);

        // Assert: the text field and the field the model no longer has are dropped, so Save this waits for a number source
        expect(sources).toEqual([['title', `${HOME}.children.title`]]);
        expect(saveReady(scope, form)).toBe(false);
    });

    it('should not be ready while a required field is a list, which no part gives', () => {
        // Arrange
        const dataset: SaveDataset = { ...BOOKS, fields: [{ name: 'title', type: 'string', required: true }, { name: 'tags', type: 'array', required: true }] };
        const scope: SaveScope = { datasets: [dataset], parts: [TEXT('title', 'Title')] };

        // Act and Assert
        expect(saveReady(scope, made({ title: `${HOME}.children.title` }))).toBe(false);
    });

    it('should take the form as the record only when every field child fits its field when empty and every required field has one', () => {
        // Arrange: a form entry around the button, holding the fields its keys name
        const entry = `${HOME}.children.entry`;
        const formPart: SavePart = { name: 'entry', path: entry, component: 'form', label: '', field: false, inRow: false, unique: true, properties: [] };
        const scopeWith = (children: SavePart[], dataset: SaveDataset = BOOKS): SaveScope => ({
            datasets: [dataset],
            parts: [formPart, ...children],
            parent: { path: entry, component: 'form', fields: children.map((child) => child.name) }
        });
        const title = TEXT('title', 'Title', `${entry}.children.title`);
        const requiredPages: SaveDataset = { ...BOOKS, fields: [{ name: 'title', type: 'string', required: true }, { name: 'pages', type: 'number', required: true }] };

        // Act and Assert: text only is the record
        expect(recordForm(scopeWith([title]), BOOKS)?.path).toBe(entry);
        // an optional number field would put "" into the record once it was reset, which the model refuses
        expect(recordForm(scopeWith([title, NUMBER('pages', 'Pages', `${entry}.children.pages`)]), BOOKS)).toBeNull();
        // a required number field is the person's to fill
        expect(recordForm(scopeWith([title, NUMBER('pages', 'Pages', `${entry}.children.pages`)], requiredPages), requiredPages)?.path).toBe(entry);
        // a text field for a number field never fits
        expect(recordForm(scopeWith([title, TEXT('pages', 'Pages', `${entry}.children.pages`)], requiredPages), requiredPages)).toBeNull();
        // a required field with no field in the form leaves the record incomplete
        expect(recordForm(scopeWith([title], requiredPages), requiredPages)).toBeNull();
    });

    it('should pick unit names no unit of the app holds for a new save, and keep the names of the save it rewrites', () => {
        // Arrange: the agent's rule on the press and an unrelated rule hold the default names
        const scope: SaveScope = { datasets: [BOOKS], unitNames: ['rules.addBookPressed', 'rules.addBookSaved', 'rules.addBookSaved2'] };

        // Act
        const fresh = saveUnits(scope, made(), 'addBook');
        const rewritten = saveUnits(scope, made({}, { press: 'rules.addBookPressed', result: 'rules.addBookSaved', required: null }), 'addBook');
        const resultAdded = saveUnits({ ...scope, unitNames: ['rules.addBookPressed', 'rules.addBookSaved'] }, made({}, { press: 'rules.addBookPressed', result: null, required: 'rules.addBookRequired' }), 'addBook');
        const free = saveUnits({ datasets: [BOOKS], unitNames: [] }, made(), 'addBook');

        // Assert
        expect(fresh).toEqual({ press: 'rules.addBookPressed2', result: 'rules.addBookSaved3', required: 'rules.addBookRequired' });
        expect(rewritten).toEqual({ press: 'rules.addBookPressed', result: 'rules.addBookSaved', required: 'rules.addBookRequired' });
        expect(resultAdded).toEqual({ press: 'rules.addBookPressed', result: 'rules.addBookSaved2', required: 'rules.addBookRequired' });
        expect(free).toEqual({ press: 'rules.addBookPressed', result: 'rules.addBookSaved', required: 'rules.addBookRequired' });
        expect(freeUnit(['a', 'a2'], 'a')).toBe('a3');
    });

    it('should guard the source of each required text or number field, and read the guard back', () => {
        // Arrange: a required title and a required pages from parts, an optional note, and a form whose children are the record
        const dataset: SaveDataset = {
            ...BOOKS,
            fields: [
                { name: 'title', type: 'string', required: true },
                { name: 'pages', type: 'number', required: true },
                { name: 'note', type: 'string', required: false },
                { name: 'read', type: 'boolean', required: true }
            ]
        };
        const parts = [TEXT('title', 'Title'), NUMBER('pages', 'Pages'), TEXT('note', 'Note')];
        const scope: SaveScope = { datasets: [dataset], parts };
        const entry = `${HOME}.children.entry`;
        const formScope: SaveScope = {
            datasets: [{ ...BOOKS, fields: [{ name: 'title', type: 'string', required: true }, { name: 'pages', type: 'number', required: true }] }],
            parts: [TEXT('title', 'Title', `${entry}.children.title`), NUMBER('pages', 'Pages', `${entry}.children.pages`), { name: 'entry', path: entry, component: 'form', unique: true }],
            parent: { path: entry, component: 'form', fields: ['title', 'pages'] }
        };
        const names = (path: string): string => path.slice(path.lastIndexOf('.') + 1);

        // Act
        const guarded = guardedParts(scope, made({ title: `${HOME}.children.title`, pages: `${HOME}.children.pages`, note: `${HOME}.children.note` }), names);
        const formGuarded = guardedParts(formScope, made({}, null, true), names);

        // Assert
        expect(guarded).toEqual(['#title', '#pages']);
        expect(formGuarded).toEqual(['#entry.children.title', '#entry.children.pages']);
        expect(saveGuard(guarded)).toBe('!empty(#title.value) && !empty(#pages.value)');
        expect(requiredMarks(['#title'])).toEqual([{ command: 'set', target: '#title.error', value: "{{ empty(#title.value) ? 'required' : '' }}" }]);
        expect(guardParts(saveGuard(guarded))).toEqual(['#title', '#pages']);
        expect(guardParts(saveGuard(formGuarded))).toEqual(['#entry.children.title', '#entry.children.pages']);
        expect(guardParts("#title.value != ''")).toBeNull();
        expect(guardParts('!empty(#title.value) && !empty(#title.value)')).toBeNull();
    });

    it('should say a save read back is stale when its model lost a field it names or its dataset is gone', () => {
        // Arrange
        const scope: SaveScope = { datasets: [BOOKS, { path: '$.data.shared', kind: 'dataset', fields: [] }] };

        // Act and Assert
        expect(staleSave({ into: BOOKS.path, fields: { title: 'title' } }, scope)).toBe(false);
        expect(staleSave({ into: BOOKS.path, fields: { name: 'title' } }, scope)).toBe(true);
        expect(staleSave({ into: '$.data.gone', fields: { title: 'title' } }, scope)).toBe(true);
        expect(staleSave({ into: BOOKS.path, fields: {} }, scope)).toBe(false);
        // A model the person does not hold has no fields to judge by
        expect(staleSave({ into: '$.data.shared', fields: { anything: 'title' } }, scope)).toBe(false);
    });

    it('should be the same functions in the inspector script, which holds their text', () => {
        // Arrange
        const page = runInNewContext(`${SAVE_RECORD_JS}({ saveUnits, saveReady, recordForm })`) as { saveUnits: typeof saveUnits; saveReady: typeof saveReady; recordForm: typeof recordForm };
        const scope: SaveScope = { datasets: [BOOKS], parts: [TEXT('title', 'Title')], unitNames: ['rules.addBookPressed'] };

        // Act and Assert
        expect(JSON.parse(JSON.stringify(page.saveUnits(scope, made(), 'addBook')))).toEqual({ press: 'rules.addBookPressed2', result: 'rules.addBookSaved', required: 'rules.addBookRequired' });
        expect(page.saveReady(scope, made({ title: `${HOME}.children.title` }))).toBe(true);
        expect(INSPECT_JS).toContain(SAVE_RECORD_JS);
    });
});
