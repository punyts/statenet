import { LOGIC_FUNCTIONS, libraryFromCatalog, validateDocument } from '@punyts/stateui-app/core';
import type { CatalogSource } from '@punyts/stateui-app/core';
import { testCatalog as loadCatalogFile } from '../../stateui/testing/library.js';
import { scopeOf } from '@punyts/stateui-app/document';
import type { ScopeParts, Shapes } from '@punyts/stateui-app/document';
import { computedChoices, computedOf, computedRule, computedTakes, expressionCalls, expressionFieldMiss, expressionPaths, expressionProblem, expressionTrigger } from '@punyts/stateui-app/document';
import type { ComputedChoice } from '@punyts/stateui-app/document';

type Json = Record<string, unknown>;

const catalog = await loadCatalogFile();
const library = libraryFromCatalog(catalog as unknown as CatalogSource);
const shapes: Shapes = Object.fromEntries(catalog.components.flatMap((component) => (component.shape ? [[component.name, component.shape]] : [])));
/** The components whose Text takes a computed value */
const texts = catalog.components
    .filter((component) => component.name !== 'app' && component.shape !== undefined)
    .filter((component) => {
        const property = (component.shape as { properties?: Record<string, { type?: unknown }> }).properties?.['_text'];
        return property !== undefined && computedTakes('_text', property);
    })
    .map((component) => component.name);

const MODEL = { fields: { title: { type: 'string', required: true }, pages: { type: 'integer', default: 0 }, rating: { type: 'number' }, read: { type: 'boolean' } } };
const PARTS: ScopeParts = { uses: { books: { dataset: 'books' }, draft: { model: 'book' } }, datasets: { books: { model: 'book' } }, models: { book: MODEL } };
const PATH = '$.screens.home.children.count';

/** A screen with the component under test named `count`, the books, and the given rules */
function documentWith(component: string, rules: Json = {}): Json {
    return {
        app: { component: 'app' },
        start: 'home',
        screens: { home: { root: { component: 'panel', children: { count: { component, '@id': 'count' } } } } },
        data: { books: { b1: { title: 'Emma', pages: 474, rating: 4.5, read: true } }, draft: { title: '', pages: 0 } },
        logic: { rules }
    };
}

function findings(document: Json): string[] {
    return validateDocument(document, library).errors.map((error) => `${error.severity ?? 'error'} ${error.code} ${error.statePath}`);
}

describe('Shows a computed value', () => {
    it("should offer a dataset's count, then the sum, smallest and largest of each number field, and an expression last; none without a dataset", () => {
        // Arrange
        const scope = scopeOf(documentWith('text'), PATH, shapes, PARTS);

        // Act
        const choices = computedChoices(scope);
        const none = computedChoices({ datasets: [{ path: '$.data.draft', kind: 'model', fields: [] }] });

        // Assert
        expect(choices).toEqual([
            { kind: 'count', into: '$.data.books', dataset: 'books' },
            { kind: 'sum', into: '$.data.books', dataset: 'books', field: 'pages' },
            { kind: 'min', into: '$.data.books', dataset: 'books', field: 'pages' },
            { kind: 'max', into: '$.data.books', dataset: 'books', field: 'pages' },
            { kind: 'sum', into: '$.data.books', dataset: 'books', field: 'rating' },
            { kind: 'min', into: '$.data.books', dataset: 'books', field: 'rating' },
            { kind: 'max', into: '$.data.books', dataset: 'books', field: 'rating' },
            { kind: 'expression' }
        ]);
        expect(none).toEqual([]);
    });

    it("should let a stat's value, a text or a number, show a computed value, and no property of another type", () => {
        // Arrange
        const value = (shapes['stat'] as { properties: Record<string, { type?: unknown }> }).properties['value']!;

        // Act
        const taken = [computedTakes('value', value), computedTakes('value', { type: 'number' }), computedTakes('label', { type: ['string', 'object'] })];

        // Assert
        expect(taken).toEqual([true, false, false]);
    });

    it('should write the rule of the design: the dataset as its trigger and the value wrapped in string()', () => {
        // Act
        const count = computedRule('count', '_text', { kind: 'count', into: '$.data.books' });
        const sum = computedRule('total', '_text', { kind: 'sum', into: '$.data.books', field: 'pages' });

        // Assert
        expect(count).toEqual({ when: { path: '$.data.books' }, onLoad: true, do: [{ command: 'set', target: '#count._text', value: '{{ string(size($.data.books)) }}' }] });
        expect(sum?.do[0]?.['value']).toBe("{{ string(sum($.data.books, 'pages')) }}");
    });

    it('should listen to the path an expression reads, the steps its paths share, and refuse one with no path, two roots or braces', () => {
        // Act and Assert
        expect(expressionTrigger("size($.data.books) * 2")).toBe('$.data.books');
        expect(expressionTrigger("sum($.data.books, 'pages') + size($.data.notes)")).toBe('$.data');
        expect(expressionTrigger("concat('$.data.x', $.route.screen)")).toBe('$.route.screen');
        expect(expressionTrigger('1 + 2')).toBeNull();
        expect(expressionTrigger('size($.data.books) + size($.route.params)')).toBeNull();
        expect(expressionTrigger('$.server.secret')).toBeNull();
        expect(expressionProblem('  ')).toBe('empty');
        expect(expressionProblem('{{ size($.data.books) }}')).toBe('braces');
        expect(expressionProblem('2')).toBe('reads');
        expect(computedRule('count', '_text', { kind: 'expression' }, '2')).toBeNull();
        expect(computedRule('count', '_text', { kind: 'expression' }, ' size($.data.books) * 2 ')?.do[0]?.['value']).toBe('{{ string(size($.data.books) * 2) }}');
    });

    it('should read back each rule it writes, and a rule of another shape that sets the part with no choice', () => {
        // Arrange
        const choices: [ComputedChoice, string | undefined][] = [
            [{ kind: 'count', into: '$.data.books' }, undefined],
            [{ kind: 'max', into: '$.data.books', field: 'pages' }, undefined],
            [{ kind: 'expression' }, 'size($.data.books) * 2']
        ];
        const other = { when: { path: '$.data.books' }, do: [{ command: 'set', target: '#count._text', value: 'three' }] };

        // Act
        const read = choices.map(([choice, expression]) => computedOf(computedRule('count', '_text', choice, expression), 'count')?.choice);

        // Assert
        expect(read).toEqual([{ kind: 'count', into: '$.data.books' }, { kind: 'max', into: '$.data.books', field: 'pages' }, { kind: 'expression' }]);
        expect(computedOf(other, 'count')).toEqual({ property: '_text', choice: null, expression: null });
        expect(computedOf(other, 'title')).toBeUndefined();
    });

    it('should not read as a computed value a rule that sets a part once: on a result, a press, a condition, or beside other commands', () => {
        // Arrange: Save a record's clear rule, a press that hides the part, a condition on the data, and a set beside a save
        const clear = { when: { result: 'rules.saveBookPressed', is: 'accepted' }, do: [{ command: 'set', target: '#title.value', value: '' }] };
        const pressed = { when: { path: '#hide.pressed' }, do: [{ command: 'set', target: '#title.hidden', value: true }] };
        const condition = { when: { path: '$.data.books', is: 3 }, do: [{ command: 'set', target: '#title.value', value: 'three' }] };
        const mixed = { when: { path: '$.data.books' }, do: [{ command: 'set', target: '#title.value', value: '' }, { command: 'navigate', screen: 'home' }] };

        // Act
        const read = [clear, pressed, condition, mixed].map((rule) => computedOf(rule, 'title'));

        // Assert
        expect(read).toEqual([undefined, undefined, undefined, undefined]);
    });

    it('should keep a linked Value of a field that Save a record clears out of its computed values', () => {
        // Arrange: a textField whose value is linked and the clear rule Save a record writes
        const document = documentWith('textField', { saveCountResult: { when: { result: 'rules.saveCountPressed', is: 'accepted' }, do: [{ command: 'set', target: '#count.value', value: '' }] } });
        ((((document['screens'] as Json)['home'] as Json)['root'] as Json)['children'] as Json)['count'] = { component: 'textField', '@id': 'count', '<-value': '$.data.draft.title' };

        // Act
        const scope = scopeOf(document, PATH, shapes, PARTS);

        // Assert
        expect(scope?.computed).toEqual([]);
    });

    it('should offer no computed value for a text inside a list row, which a rule cannot name', () => {
        // Arrange: a list of the books whose row is a text
        const document = documentWith('text');
        ((((document['screens'] as Json)['home'] as Json)['root'] as Json)['children'] as Json)['list'] = { component: 'list', '<-items': '$.data.books', row: { component: 'text', _text: 'x' } };

        // Act
        const scope = scopeOf(document, '$.screens.home.children.list.row', shapes, PARTS);

        // Assert
        expect(scope?.row).not.toBeNull();
        expect(computedChoices(scope)).toEqual([]);
    });

    it('should refuse an expression whose brackets do not pair up, which would close string() early, and one that calls an unknown function or reads unbound data', () => {
        // Arrange
        const known = { functions: ['size', 'sum', 'string'], data: ['$.data.books', '$.data.draft'] };

        // Act and Assert
        expect(expressionProblem('size($.data.books)) * (1')).toBe('brackets');
        expect(expressionProblem("size($.data.books[0]")).toBe('brackets');
        expect(expressionProblem("size($.data.books) + ')'")).toBeNull();
        expect(computedRule('count', '_text', { kind: 'expression' }, 'size($.data.books)) * (1')).toBeNull();
        expect(expressionProblem('length($.data.books)', known)).toBe('function');
        expect(expressionCalls('$.functions.text.slug($.data.books)')).toEqual([]);
        expect(expressionProblem('size($.data.bookz)', known)).toBe('data');
        expect(expressionProblem("sum($.data.books, 'pages') * 2", known)).toBeNull();
        expect(expressionCalls("sum($.data.books, 'size(') + string(1)")).toEqual(['sum', 'string']);
    });

    it("should catch a field a dataset's records lack, in a path after a record's key and as the field of sum, min, max or count", () => {
        // Arrange: the books' records are known, the draft binds a model whose records are the person's
        const fields = { '$.data.books': ['title', 'pages'] };
        const known = { functions: ['size', 'sum', 'max', 'string'], data: ['$.data.books', '$.data.draft'], fields };

        // Act and Assert
        expect(expressionProblem("sum($.data.books, 'pagse')", known)).toBe('field');
        expect(expressionFieldMiss("max($.data.books, 'pagse') + 1", fields)).toEqual({ path: '$.data.books', field: 'pagse' });
        expect(expressionFieldMiss('size($.data.books.b1.titel)', fields)).toEqual({ path: '$.data.books', field: 'titel' });
        expect(expressionProblem("sum($.data.books, 'pages')", known)).toBeNull();
        expect(expressionProblem('size($.data.books.b1.title)', known)).toBeNull();
        expect(expressionProblem('size($.data.draft.anything.at)', known)).toBeNull();
        expect(expressionFieldMiss("sum($.data.books, 'pages') + size('$.data.books.b1.x')", fields)).toBeNull();
    });

    it('should read a dash in a path as a subtraction, except in a screen name right after $.screens', () => {
        // Act and Assert
        expect(expressionTrigger('$.data.stats.total-5')).toBe('$.data.stats.total');
        expect(computedRule('t', '_text', { kind: 'expression' }, '$.data.stats.total-5')?.when.path).toBe('$.data.stats.total');
        expect(expressionPaths('$.screens.new-order.total + 1')).toEqual(['$.screens.new-order.total']);
    });

    it('should show a dash for the smallest and the largest of no record, and read that rule back', () => {
        // Arrange
        const min = computedRule('count', '_text', { kind: 'min', into: '$.data.books', field: 'pages' });
        const max = computedRule('count', '_text', { kind: 'max', into: '$.data.books', field: 'pages' });
        const call = (name: string, ...args: unknown[]): unknown => (LOGIC_FUNCTIONS[name] as (...each: unknown[]) => unknown)(...args);

        // Act
        const read = [computedOf(min, 'count')?.choice, computedOf(max, 'count')?.choice];
        const empty = call('string', call('coalesce', call('min', {}, 'pages'), '-'));

        // Assert
        expect(min?.do[0]?.['value']).toBe("{{ string(coalesce(min($.data.books, 'pages'), '-')) }}");
        expect(read).toEqual([{ kind: 'min', into: '$.data.books', field: 'pages' }, { kind: 'max', into: '$.data.books', field: 'pages' }]);
        expect(empty).toBe('-');
    });

    it("should answer the rules that set the node in its scope", () => {
        // Arrange
        const rule = computedRule('count', '_text', { kind: 'count', into: '$.data.books' });
        const document = documentWith('text', { countText: rule, other: { when: { path: '$.data.books' }, do: [{ command: 'set', target: '$.data.draft.title', value: 'x' }] } });

        // Act
        const scope = scopeOf(document, PATH, shapes, PARTS);

        // Assert
        expect(scope?.computed).toEqual([{ unit: 'rules.countText', property: '_text', choice: { kind: 'count', into: '$.data.books' }, expression: 'size($.data.books)' }]);
    });

    it.each(texts)("should offer only computed values the validator takes with no error or warning: %s", (component) => {
        // Arrange
        const base = documentWith(component);
        const before = new Set(findings(base));
        const scope = scopeOf(base, PATH, shapes, PARTS);
        const choices = computedChoices(scope);
        const added: string[] = [];

        for (const choice of choices) {
            // Act
            const rule = computedRule('count', '_text', choice, choice.kind === 'expression' ? 'size($.data.books) * 2' : undefined);
            const after = findings(documentWith(component, { countText: rule })).filter((finding) => !before.has(finding));

            // Assert (gathered)
            if (after.length > 0) added.push(`${JSON.stringify(choice)}: ${after.join('; ')}`);
        }
        expect(added).toEqual([]);
        expect(choices.length).toBeGreaterThan(0);
    });
});
