import { libraryFromCatalog, validateDocument } from '@punyts/stateui-app/core';
import type { CatalogSource } from '@punyts/stateui-app/core';
import { testCatalog as loadCatalogFile } from '../../stateui/testing/library.js';
import { slotsOf } from '../inspector/editInfo.js';
import type { Shapes } from '../inspector/editInfo.js';
import { INSPECT_JS } from './inspect.js';
import {
    columnKey,
    columnsOf,
    columnTitle,
    columnTitleWrites,
    columnWrites,
    DATA_CHOICES_JS,
    dataKind,
    itemsPath,
    knownFields,
    rowFields,
    rowMisfits,
    rowWrites,
    showsWrites
} from './dataChoices.js';
import type { DataField, DataOperation, DataSet, DataSlot } from './dataChoices.js';

type Json = Record<string, unknown>;

const BOOKS: DataSet = {
    path: '$.data.books',
    name: 'Books',
    fields: [
        { name: 'title', type: 'string' },
        { name: 'author', type: 'string' },
        { name: 'pages', type: 'integer' },
        { name: 'read', type: 'boolean' },
        { name: 'tags', type: 'array' }
    ]
};
const P = '$.screens.home.children.books';

describe('dataKind', () => {
    it('should name a list by its row slot and a table by its columns map', () => {
        // Arrange
        const list = { items: { type: 'array' }, row: { type: 'node', row: true } };
        const table = { items: { type: ['array', 'null'] }, columns: { type: 'map' } };

        // Act and Assert
        expect(dataKind(list)).toBe('list');
        expect(dataKind(table)).toBe('table');
        expect(dataKind({ items: { type: 'array' } })).toBeNull();
        expect(dataKind({ row: { type: 'node', row: true } })).toBeNull();
        expect(dataKind({ items: { type: 'string' }, row: { type: 'node', row: true } })).toBeNull();
    });
});

describe('rowFields, columnKey, columnTitle, itemsPath', () => {
    it('should offer the fields a text shows, key and title columns, and read the dataset a node links', () => {
        // Act and Assert
        expect(rowFields(BOOKS.fields).map((field) => field.name)).toEqual(['title', 'author', 'pages']);
        expect(columnKey('title')).toBe('title');
        expect(columnKey('2024')).toBe('c_2024');
        expect(columnKey('_id')).toBe('c__id');
        expect(columnTitle('pageCount')).toBe('Page count');
        expect(columnTitle('first_name')).toBe('First name');
        expect(itemsPath({ '<-items': '$.data.books' })).toBe('$.data.books');
        expect(itemsPath({ '<-items': '#other.items' })).toBeNull();
        expect(itemsPath({})).toBeNull();
    });
});

describe('showsWrites', () => {
    it('should link a list with no row and give it a one-text row of the first field, with the way back', () => {
        // Act
        const writes = showsWrites(P, 'list', { component: 'list', items: [] }, { row: null }, BOOKS);

        // Assert
        expect(writes.operations).toEqual([
            { op: 'remove', path: `${P}.items` },
            { op: 'set', path: `${P}.<-items`, value: '$.data.books' },
            { op: 'set', path: `${P}.row`, value: { component: 'text', '<-_text': '$row.title' } }
        ]);
        expect(writes.back).toEqual([
            { op: 'remove', path: `${P}.<-items` },
            { op: 'set', path: `${P}.items`, value: [] },
            { op: 'remove', path: `${P}.row` }
        ]);
    });

    it('should keep a row the list has and write nothing when it shows the dataset already', () => {
        // Arrange
        const slots = { row: { component: 'card', text: null, fields: ['title'] } };

        // Act
        const linked = showsWrites(P, 'list', { component: 'list', '<-items': '$.data.other' }, slots, BOOKS);
        const same = showsWrites(P, 'list', { component: 'list', '<-items': '$.data.books' }, slots, BOOKS);

        // Assert
        expect(linked.operations).toEqual([{ op: 'set', path: `${P}.<-items`, value: '$.data.books' }]);
        expect(linked.back).toEqual([{ op: 'set', path: `${P}.<-items`, value: '$.data.other' }]);
        expect(same.operations).toEqual([]);
    });

    it('should give a table with no columns up to six, numbers set to the end', () => {
        // Arrange
        const wide: DataSet = { path: '$.data.wide', fields: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => ({ name, type: name === 'b' ? 'number' : 'string' })) };

        // Act
        const writes = showsWrites(P, 'table', { component: 'table' }, {}, wide);

        // Assert
        const columns = writes.operations.find((operation) => operation.path === `${P}.columns`)?.value as Json;
        expect(Object.keys(columns)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
        expect(columns['b']).toEqual({ _title: 'B', field: 'b', align: 'end' });
        expect(writes.back).toContainEqual({ op: 'remove', path: `${P}.columns` });
    });

    it('should take the link away with Nothing and keep the row', () => {
        // Act
        const writes = showsWrites(P, 'list', { component: 'list', '<-items': '$.data.books', row: { component: 'text' } }, {}, null);
        const none = showsWrites(P, 'list', { component: 'list' }, {}, null);

        // Assert
        expect(writes).toEqual({ operations: [{ op: 'remove', path: `${P}.<-items` }], back: [{ op: 'set', path: `${P}.<-items`, value: '$.data.books' }] });
        expect(none.operations).toEqual([]);
    });
});

describe('rowWrites and rowMisfits', () => {
    it('should change a one-text row in place, make one for a list with none and never replace a row of parts', () => {
        // Arrange
        const text: DataSlot = { component: 'text', text: 'title', fields: ['title'] };
        const card: DataSlot = { component: 'card', text: null, fields: ['title', 'author'] };

        // Act and Assert
        expect(rowWrites(P, text, 'author')).toEqual({ operations: [{ op: 'set', path: `${P}.row.<-_text`, value: '$row.author' }], back: [{ op: 'set', path: `${P}.row.<-_text`, value: '$row.title' }] });
        expect(rowWrites(P, text, 'title')).toEqual({ operations: [], back: [] });
        expect(rowWrites(P, null, 'title')?.operations).toEqual([{ op: 'set', path: `${P}.row`, value: { component: 'text', '<-_text': '$row.title' } }]);
        expect(rowWrites(P, card, 'title')).toBeNull();
    });

    it('should name the fields a row shows that the model lacks', () => {
        // Arrange
        const card: DataSlot = { component: 'card', text: null, fields: ['title', 'cover'] };

        // Act and Assert
        expect(rowMisfits(card, BOOKS.fields)).toEqual(['cover']);
        expect(rowMisfits(null, BOOKS.fields)).toEqual([]);
    });

    it('should name no misfit when the dataset is not held or its fields are unknown', () => {
        // Arrange
        const card: DataSlot = { component: 'card', text: null, fields: ['title', 'cover'] };
        const notHeld: DataSet = { ...BOOKS, owned: false };
        const noFields: DataSet = { path: '$.data.books', owned: true, fields: [] };

        // Act and Assert
        expect(knownFields(BOOKS)).toBe(BOOKS.fields);
        expect(knownFields(notHeld)).toBeNull();
        expect(knownFields(noFields)).toBeNull();
        expect(rowMisfits(card, knownFields(notHeld))).toEqual([]);
    });
});

describe('columnsOf, columnWrites and columnTitleWrites', () => {
    it('should list a switch per field, on with its key, then each column the model lacks', () => {
        // Arrange
        const settings = { columns: { title: { _title: 'Title', field: 'title' }, cover: { _title: 'Cover', field: 'cover' } } };

        // Act
        const columns = columnsOf(settings, BOOKS.fields);

        // Assert
        expect(columns.map((column) => [column.field, column.key, column.misfit])).toEqual([
            ['title', 'title', false],
            ['author', null, false],
            ['pages', null, false],
            ['read', null, false],
            ['tags', null, false],
            ['cover', 'cover', true]
        ]);
        expect(columns[0]?.title).toBe('Title');
    });

    it('should list a column with no field, a dotted field and a second column of a field without calling them misfits', () => {
        // Arrange
        const fields: DataField[] = [...BOOKS.fields, { name: 'meta', type: 'object' }];
        const settings = {
            columns: {
                name: { _title: 'Title', field: 'title' },
                act: { _title: 'Actions', cell: { component: 'button' } },
                deep: { field: 'meta.x' },
                name2: { field: 'title', cell: { component: 'text' } },
                gone: { field: 'cover.url' }
            }
        };

        // Act
        const extra = columnsOf(settings, fields).filter((column) => column.key !== null && column.key !== 'name');

        // Assert
        expect(extra.map((column) => [column.key, column.field, column.misfit, column.title])).toEqual([
            ['act', '', false, 'Actions'],
            ['deep', 'meta.x', false, ''],
            ['name2', 'title', false, ''],
            ['gone', 'cover.url', true, '']
        ]);
    });

    it('should list every column as it is, with no misfit, when the fields are unknown', () => {
        // Arrange
        const settings = { columns: { title: { _title: 'Title', field: 'title' }, pages: { _title: 'Pages', field: 'pages' } } };

        // Act
        const columns = columnsOf(settings, null);

        // Assert
        expect(columns).toEqual([
            { field: 'title', type: 'any', key: 'title', title: 'Title', misfit: false },
            { field: 'pages', type: 'any', key: 'pages', title: 'Pages', misfit: false }
        ]);
    });

    it('should put a column turned off back where it was with its way back', () => {
        // Arrange
        const columns = { title: { field: 'title' }, pages: { field: 'pages' }, author: { field: 'author' } };
        const settings = { columns };

        // Act
        const removed = columnWrites(AT, settings, { name: 'title', type: 'string' }, false, 'title');
        const document = applied(applied(documentWith('table'), [{ op: 'set', path: AT + '.columns', value: columns }]), removed.operations);
        const undone = applied(document, removed.back);

        // Assert
        expect(Object.keys(nodeOf(document, AT)['columns'] as Json)).toEqual(['pages', 'author']);
        expect(Object.keys(nodeOf(undone, AT)['columns'] as Json)).toEqual(['title', 'pages', 'author']);
    });

    it('should add a column last with a number on a clash, take one away whole and title it', () => {
        // Arrange
        const pages: DataField = { name: 'pages', type: 'integer' };
        const settings = { columns: { pages: { _title: 'Other', field: 'other' } } };

        // Act
        const added = columnWrites(P, settings, pages, true, null);
        const first = columnWrites(P, {}, pages, true, null);
        const removed = columnWrites(P, settings, pages, false, 'pages');
        const titled = columnTitleWrites(P, settings, 'pages', 'Pages');

        // Assert
        expect(added).toEqual({ operations: [{ op: 'set', path: `${P}.columns.pages2`, value: { _title: 'Pages', field: 'pages', align: 'end' } }], back: [{ op: 'remove', path: `${P}.columns.pages2` }] });
        expect(first.operations).toEqual([{ op: 'set', path: `${P}.columns`, value: { pages: { _title: 'Pages', field: 'pages', align: 'end' } } }]);
        expect(first.back).toEqual([{ op: 'remove', path: `${P}.columns` }]);
        expect(removed.back).toEqual([{ op: 'set', path: `${P}.columns`, value: { pages: { _title: 'Other', field: 'other' } } }]);
        expect(titled).toEqual({ operations: [{ op: 'set', path: `${P}.columns.pages._title`, value: 'Pages' }], back: [{ op: 'set', path: `${P}.columns.pages._title`, value: 'Other' }] });
        expect(columnTitleWrites(P, settings, 'pages', 'Other').operations).toEqual([]);
    });

    it('should be the page script\'s own', () => {
        // Act and Assert
        expect(INSPECT_JS).toContain(DATA_CHOICES_JS);
    });
});

/**
 * The sweep of the Data section over the component library: every list and table, linked to a dataset with a field of
 * each type, with each row field chosen and each column switched on and titled, as the inspector writes it, is a
 * document the validator takes with no error and no warning
 */
const catalog = await loadCatalogFile();
const library = libraryFromCatalog(catalog as unknown as CatalogSource);
const shapes: Shapes = Object.fromEntries(catalog.components.flatMap((component) => (component.shape ? [[component.name, component.shape]] : [])));
const dataParts = catalog.components.filter((component) => component.shape !== undefined && dataKind((component.shape as { properties: Record<string, unknown> }).properties) !== null).map((component) => component.name);

const MODEL_FIELDS: DataField[] = [
    { name: 'title', type: 'string' },
    { name: 'pages', type: 'integer' },
    { name: 'rating', type: 'number' },
    { name: 'read', type: 'boolean' },
    { name: 'cover', type: 'url' },
    { name: 'tags', type: 'array' }
];
const SWEPT: DataSet = { path: '$.data.books', name: 'books', fields: MODEL_FIELDS };
const HOME = '$.screens.home.children';
const AT = `${HOME}.target`;

function documentWith(component: string): Json {
    return {
        app: { component: 'app' },
        start: 'home',
        screens: { home: { root: { component: 'panel', children: { target: { component } } } } },
        data: { books: { b1: { title: 'Emma', pages: 474, rating: 4.5, read: true, cover: 'https://example.com/emma.png', tags: [] } } }
    };
}

function stepsOf(path: string): string[] {
    const steps = path.slice(2).split('.');
    return steps[0] === 'screens' ? ['screens', steps[1] as string, 'root', ...steps.slice(2)] : steps;
}

function applied(document: Json, operations: readonly DataOperation[]): Json {
    const copy = structuredClone(document);
    for (const operation of operations) {
        const steps = stepsOf(operation.path);
        const last = steps.pop() as string;
        let at = copy;
        for (const step of steps) at = at[step] as Json;
        if (operation.op === 'remove') delete at[last];
        else at[last] = operation.value;
    }
    return copy;
}

function nodeOf(document: Json, path: string): Json {
    let at = document;
    for (const step of stepsOf(path)) at = at[step] as Json;
    return at;
}

function findings(document: Json): string[] {
    return validateDocument(document, library).errors.map((error) => `${error.severity ?? 'error'} ${error.code} ${error.statePath}`);
}

describe('The Data section over the component library', () => {
    it('should find the list and the table', () => {
        // Act and Assert
        expect(dataParts).toEqual(expect.arrayContaining(['list', 'table']));
    });

    it.each(dataParts)('should write only what the validator takes with no error or warning: %s', (component) => {
        // Arrange
        const properties = (shapes[component] as { properties: Record<string, unknown> }).properties;
        const kind = dataKind(properties) as 'list' | 'table';
        const base = documentWith(component);
        const found: string[] = [];
        const check = (document: Json, step: string): void => {
            const after = findings(document);
            if (after.length > 0) found.push(`${step}: ${after.join('; ')}`);
        };

        // Act
        let document = applied(base, showsWrites(AT, kind, nodeOf(base, AT), slotsOf(nodeOf(base, AT), shapes) as Record<string, unknown>, SWEPT).operations);
        check(document, 'shows');
        if (kind === 'list') {
            for (const field of rowFields(MODEL_FIELDS)) {
                const slot = (slotsOf(nodeOf(document, AT), shapes) as Record<string, DataSlot | null>)['row'] ?? null;
                const writes = rowWrites(AT, slot, field.name);
                if (writes !== null) document = applied(document, writes.operations);
                check(document, `row shows ${field.name}`);
            }
        } else {
            for (const column of columnsOf(nodeOf(document, AT), MODEL_FIELDS)) {
                if (column.key === null) document = applied(document, columnWrites(AT, nodeOf(document, AT), { name: column.field, type: column.type }, true, null).operations);
                check(document, `column ${column.field} on`);
            }
            for (const column of columnsOf(nodeOf(document, AT), MODEL_FIELDS)) {
                document = applied(document, columnTitleWrites(AT, nodeOf(document, AT), column.key as string, `The ${column.field}`).operations);
                check(document, `column ${column.field} titled`);
            }
            const first = columnsOf(nodeOf(document, AT), MODEL_FIELDS)[0];
            if (first !== undefined) document = applied(document, columnWrites(AT, nodeOf(document, AT), { name: first.field, type: first.type }, false, first.key).operations);
            check(document, 'column off');
        }
        document = applied(document, showsWrites(AT, kind, nodeOf(document, AT), {}, null).operations);
        check(document, 'shows nothing');

        // Assert
        expect(found).toEqual([]);
    });
});
