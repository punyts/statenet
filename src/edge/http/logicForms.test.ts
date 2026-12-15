import { readFileSync } from 'node:fs';
import { readLogic } from '@punyts/stateui-app/core';
import { VIEWS_JS } from './views.js';
import { LOGIC_FORMS_JS, logicPlaces, unitAdded, unitChosen, unitForm, unitLines, unitMoved, unitRemoved, unitValue } from './logicForms.js';
import type { FormLine, LogicGroup, LogicScope, UnitForm } from './logicForms.js';

const SCOPE: LogicScope = {
    screens: [{ name: 'home', needs: [] }, { name: 'book', needs: ['id'] }, { name: 'done' }],
    datasets: [
        { path: '$.data.books', name: 'books', kind: 'dataset', fields: [{ name: 'title', type: 'string', required: true }, { name: 'pages', type: 'number' }, { name: 'read', type: 'boolean' }] },
        { path: '$.data.cart', name: 'cart', kind: 'model', fields: [{ name: 'total', type: 'number' }, { name: 'paid', type: 'boolean' }] }
    ],
    parts: [
        { name: 'title', component: 'textField', properties: [{ name: 'value', type: 'string' }, { name: 'error', type: 'string' }] },
        { name: 'total', component: 'text', properties: [{ name: '_text', type: 'string' }, { name: 'tone', type: 'string', values: ['plain', 'warn'] }] },
        { name: 'addBook', component: 'button', properties: [{ name: 'disabled', type: 'boolean' }] },
        { name: 'results', component: 'list', properties: [] },
        { name: 'box2', named: false, component: 'panel', properties: [{ name: 'hidden', type: 'boolean' }] }
    ],
    results: [{ name: 'bookSaved', unit: 'rules.addBookPressed' }],
    functions: [
        { path: '$.functions.shop.fee', kind: 'compute', summary: 'The fee of an order', inputs: { properties: { total: {}, country: {} } }, outputs: { properties: { fee: {} } } },
        { path: '$.functions.search.books', kind: 'effect', summary: 'Search books' }
    ]
};

/** The errors readLogic finds in one unit */
function problems(group: LogicGroup, unit: unknown): string[] {
    return readLogic({ [group]: { made: unit } }).errors.map((error) => `${error.code} ${error.statePath ?? ''}`);
}

/** The first line of a form with a key */
function line(form: UnitForm, key: string): FormLine {
    const found = form.lines.find((each) => each.key === key);
    if (!found) throw new Error(`no line ${key} in ${form.lines.map((each) => each.key).join(', ')}`);
    return found;
}

/** The form after typing a value into a line (no redraw) */
function typed(form: UnitForm, key: string, value: string | number | boolean): UnitForm {
    const id = line(form, key).id;
    return { ...form, lines: form.lines.map((each) => (each.id === id ? { ...each, value } : each)) };
}

/** The form after a choice */
function chose(form: UnitForm, key: string, value: string | number | boolean): UnitForm {
    return unitChosen(form, line(form, key).id, value, SCOPE);
}

describe('unitForm', () => {
    it.each<[string, LogicGroup, unknown]>([
        [
            'a rule on a change, with its conditions and the simple sentences',
            'rules',
            {
                when: { path: '$.data.books.{id}.pages', is: 300, was: 200, if: '$value > 0', debounce: 2000 },
                do: [
                    { command: 'set', target: '#total._text', value: '{{ sum($.data.books, \'pages\') }}' },
                    { command: 'set', target: '$.data.cart.total', value: 5 },
                    { command: 'set', target: '#total._text', value: '' },
                    { command: 'toggle', target: '$.data.cart.paid' },
                    { command: 'increment', target: '$.data.cart.total' },
                    { command: 'increment', target: '$.data.cart.total', value: 2 },
                    { command: 'reset', target: '#total.tone' },
                    { command: 'copy', from: '#title.value', target: '#total._text' },
                    { command: 'navigate', target: 'done' },
                    { command: 'notify', target: 'changed', value: '{{ $value }}' }
                ],
                runs: 'browser'
            }
        ],
        [
            'Save a record as the inspector writes it, and a removal',
            'rules',
            {
                when: { path: '#addBook.pressed', if: '!empty(#title.value)' },
                do: [
                    { command: 'save-data', into: '$.data.books', value: { title: '#title.value', pages: 10 }, as: 'bookSaved', await: 'applied' },
                    { command: 'delete-data', target: '$.data.books.b1', as: 'gone' }
                ]
            }
        ],
        ['a guard', 'rules', { when: { path: '$.data.books.{id}.pages', is: 0 }, do: [{ command: 'reject', reason: 'A book has pages' }] }],
        ['a rule on a save\'s result', 'rules', { when: { result: 'bookSaved', is: 'rejected' }, do: [{ command: 'set', target: '#title.error', value: 'Not saved' }] }],
        [
            'a machine',
            'machines',
            {
                state: '$.data.cart.status',
                initial: 'idle',
                transitions: [
                    { from: 'idle', when: { path: '#addBook.pressed' }, do: [{ command: 'set', target: '#total._text', value: 'Busy' }], to: 'busy' },
                    { from: 'busy', when: { after: 3000 }, to: 'idle' },
                    { when: { path: '$.data.cart.paid', is: true } }
                ]
            }
        ],
        [
            'a lookup table with each kind of input and typed rows',
            'tables',
            {
                inputs: {
                    country: { path: '$.data.cart.country', values: ['de', 'fr', '*'] },
                    total: { path: '$.data.cart.total', breaks: [50, 100] },
                    kind: { value: '{{ $.data.cart.kind }}', values: { keys: '$.data.books' } },
                    name: '$.data.cart.name'
                },
                outputs: { fee: '$.data.cart.fee', note: '#total._text' },
                rows: [
                    { country: 'de', total: '<50', fee: 5, note: 'Small' },
                    { country: 'de', total: '>=50 <100', fee: 3 },
                    { total: '>=100', fee: 0, note: '{{ $name }}' },
                    { fee: 7 }
                ]
            }
        ],
        ['a lookup table whose rows come from a dataset', 'tables', { inputs: { country: '$.data.cart.country' }, outputs: { fee: '$.data.cart.fee' }, rows: { from: '$.data.books' } }],
        ['a compute', 'computes', { inputs: { total: '$.data.cart.total', country: { value: '{{ $.data.cart.country }}' } }, run: '$.functions.shop.fee', outputs: { fee: '$.data.cart.fee' } }],
        ['an effect with every option', 'effects', { request: '$.data.cart.query', run: '$.functions.search.books', status: '$.data.cart.queryStatus', records: { into: '$.data.books', key: 'title' }, window: '#results', value: '$.data.cart.answer', cache: 5 }]
    ])('should write %s back as it read it', (_name, group, unit) => {
        // Act
        const made = unitForm(group, unit, SCOPE);

        // Assert
        expect(made.fitsNot).toBeNull();
        expect(unitValue(made.form)).toEqual(unit);
    });

    it.each<[string, LogicGroup, unknown, string]>([
        ['a query', 'rules', { when: { path: '$.data.cart.total' }, do: [{ command: 'query', from: '$.data.books', into: '$.data.cart.found' }] }, 'query'],
        ['a merge', 'rules', { when: { path: '$.data.cart.total' }, do: [{ command: 'merge', target: '$.data.cart', value: { total: 1 } }] }, 'merge'],
        ['a condition with several values', 'rules', { when: { path: '$.data.cart.total', is: [1, 2] }, do: [{ command: 'reset', target: '$.data.cart.total' }] }, 'listCondition'],
        ['an object value', 'rules', { when: { path: '$.data.cart.total' }, do: [{ command: 'set', target: '$.data.cart', value: { total: 1 } }] }, 'objectValue'],
        ['a delay of a second and a half', 'rules', { when: { path: '$.data.cart.total', debounce: 1500 }, do: [{ command: 'reset', target: '$.data.cart.total' }] }, 'delay'],
        ['a navigate with params', 'rules', { when: { path: '$.data.cart.total' }, do: [{ command: 'navigate', target: 'book', value: { id: 'b1' } }] }, 'navigateParams'],
        ['a durable wait', 'rules', { when: { path: '#addBook.pressed' }, do: [{ command: 'save-data', into: '$.data.books', value: { title: 'x' }, as: 'saved', await: 'durable' }] }, 'await'],
        ['a key the form has no line for', 'rules', { when: { path: '$.data.cart.total' }, do: [{ command: 'set', target: '$.data.cart.total', value: 1, sort: 'x' }] }, 'key'],
        ['a call in a machine', 'machines', { state: '$.data.cart.s', initial: 'a', transitions: [{ when: { path: '$.data.cart.total' }, do: [{ command: 'call', target: 'x', as: 'y' }] }] }, 'call'],
        ['a comparison that is not a bucket', 'tables', { inputs: { total: { path: '$.data.cart.total', breaks: [50, 100] } }, outputs: { fee: '$.data.cart.fee' }, rows: [{ total: '>=50', fee: 1 }] }, 'bucket'],
        ['too many rows', 'tables', { inputs: { total: '$.data.cart.total' }, outputs: { fee: '$.data.cart.fee' }, rows: Array.from({ length: 61 }, () => ({ fee: 1 })) }, 'tooMany']
    ])('should open %s as JSON, naming it', (_name, group, unit, part) => {
        // Act
        const made = unitForm(group, unit, SCOPE);

        // Assert
        expect(made.fitsNot).toBe(part);
    });

    it('should give a literal the type of its place, and a typed path to a place no group holds', () => {
        // Arrange
        const unit = { when: { path: '$.app.custom' }, do: [{ command: 'set', target: '$.data.cart.paid' }, { command: 'set', target: '#total.tone' }, { command: 'set', target: '$.data.cart.total' }] };

        // Act
        const { form } = unitForm('rules', unit, SCOPE);

        // Assert
        expect(line(form, 'when.path#group').value).toBe('typed');
        expect(line(form, 'when.path')).toMatchObject({ kind: 'text', value: '$.app.custom' });
        expect(line(form, 'do.0.value').kind).toBe('toggle');
        expect(line(form, 'do.1.value')).toMatchObject({ kind: 'choice', options: [{ value: 'plain' }, { value: 'warn' }] });
        expect(line(form, 'do.2.value').kind).toBe('number');
    });

    it('should hide Add on a guard and offer Refuse only as a rule\'s only command', () => {
        // Arrange
        const guard = { when: { path: '$.data.cart.total' }, do: [{ command: 'reject' }] };
        const two = { when: { path: '$.data.cart.total' }, do: [{ command: 'reset', target: '$.data.cart.total' }, { command: 'reset', target: '$.data.cart.paid' }] };

        // Act
        const guarded = unitForm('rules', guard, SCOPE).form;
        const listed = unitForm('rules', two, SCOPE).form;

        // Assert
        expect(line(guarded, 'do').add).toBeUndefined();
        expect(line(guarded, 'do.0.command').options?.map((option) => option.value)).toEqual(['reject']);
        expect(line(listed, 'do.0.command').options?.map((option) => option.value)).not.toContain('reject');
        expect(line(guarded, 'when#trigger').options?.map((option) => option.value)).toEqual(['change', 'press']);
    });

    it('should word a breaks input\'s rows as its buckets', () => {
        // Arrange
        const unit = { inputs: { total: { path: '$.data.cart.total', breaks: [50, 100] } }, outputs: { fee: '$.data.cart.fee' }, rows: [{ fee: 1 }] };

        // Act
        const { form } = unitForm('tables', unit, SCOPE);

        // Assert
        expect(line(form, 'rows.0.total').options?.map((option) => option.value)).toEqual(['<50', '>=50 <100', '>=100', '*']);
    });

    it('should draw a compute\'s inputs and outputs from its function\'s schema', () => {
        // Arrange
        const unit = { run: '$.functions.shop.fee' };

        // Act
        const { form } = unitForm('computes', unit, SCOPE);

        // Assert
        expect(form.lines.filter((each) => each.key.endsWith('.name')).map((each) => each.value)).toEqual(['total', 'country', 'fee']);
        expect(line(form, 'inputs').add).toBeUndefined();
    });
});

describe('logicPlaces', () => {
    it('should list the datasets, each record of them, the app\'s own record, the named parts, the screen shown and a typed path', () => {
        // Act
        const read = logicPlaces(SCOPE, 'read');
        const write = logicPlaces(SCOPE, 'write');
        const record = logicPlaces(SCOPE, 'record');

        // Assert
        expect(read.map((group) => group.key)).toEqual(['dataset:$.data.books', 'each:$.data.books', 'model:$.data.cart', 'parts', 'screen', 'typed']);
        expect(read.find((group) => group.key === 'parts')?.places.map((place) => place.path)).toEqual(['#title.value', '#title.error', '#total._text', '#total.tone', '#addBook.disabled', '#addBook.pressed']);
        expect(write.map((group) => group.key)).toEqual(['each:$.data.books', 'model:$.data.cart', 'parts', 'typed']);
        expect(write.find((group) => group.key === 'parts')?.places.map((place) => place.path)).not.toContain('#addBook.pressed');
        expect(record.map((group) => group.key)).toEqual(['each:$.data.books', 'typed']);
        expect(record[0]?.places).toEqual([{ path: '$.data.books.{id}', type: 'record' }]);
    });
});

describe('a form filled in', () => {
    it('should keep a line\'s id when lines come before it, and never give it to another line', () => {
        // Arrange
        const { form } = unitLines('rules', undefined, SCOPE);
        const pressed = unitChosen(form, form.lines.find((line) => line.role === 'trigger')!.id, 'press', SCOPE);
        const doId = pressed.lines.find((line) => line.label === 'views.logic.do')!.id;

        // Act
        const added = unitAdded(pressed, doId, SCOPE);
        const changed = unitChosen(added, added.lines.find((line) => line.role === 'trigger')!.id, 'change', SCOPE);

        // Assert
        expect(added.lines.find((line) => line.label === 'views.logic.do')!.id).toBe(doId);
        const ids = changed.lines.map((line) => line.id);
        expect(new Set(ids).size).toBe(ids.length);
        const byId = new Map(added.lines.map((line) => [line.id, line.key]));
        for (const line of changed.lines) if (byId.has(line.id)) expect(line.key).toBe(byId.get(line.id));
    });

    it('should make a rule that sets a part to an expression when a value changes, which readLogic takes', () => {
        // Arrange
        let form = unitLines('rules', undefined, SCOPE).form;

        // Act
        form = chose(form, 'when#trigger', 'change');
        form = chose(form, 'when.path#group', 'each:$.data.books');
        form = chose(form, 'when.path', '$.data.books.{id}.pages');
        form = unitAdded(form, line(form, 'do').id, SCOPE);
        form = chose(form, 'do.0.target#group', 'parts');
        form = chose(form, 'do.0.target', '#total._text');
        form = chose(form, 'do.0.value#mode', 'expression');
        form = typed(form, 'do.0.value', "{{ sum($.data.books, 'pages') }}");
        form = chose(form, 'when#addCondition', 'if');
        form = typed(form, 'when.if', '$value > 0');
        const unit = unitValue(form);

        // Assert
        expect(unit).toEqual({ when: { path: '$.data.books.{id}.pages', if: '$value > 0' }, do: [{ command: 'set', target: '#total._text', value: "{{ sum($.data.books, 'pages') }}" }] });
        expect(problems('rules', unit)).toEqual([]);
    });

    it('should change a sentence, keeping its target, and move and remove sentences', () => {
        // Arrange
        let form = unitForm('rules', { when: { path: '$.data.cart.total' }, do: [{ command: 'set', target: '$.data.cart.paid', value: true }, { command: 'navigate', target: 'home' }] }, SCOPE).form;

        // Act
        form = chose(form, 'do.0.command', 'toggle');
        const toggled = unitValue(form);
        form = unitMoved(form, line(form, 'do.1').id, SCOPE);
        const moved = unitValue(form);
        form = unitRemoved(form, line(form, 'do.0').id, SCOPE);

        // Assert
        expect(toggled['do']).toEqual([{ command: 'toggle', target: '$.data.cart.paid' }, { command: 'navigate', target: 'home' }]);
        expect(moved['do']).toEqual([{ command: 'navigate', target: 'home' }, { command: 'toggle', target: '$.data.cart.paid' }]);
        expect(unitValue(form)['do']).toEqual([{ command: 'toggle', target: '$.data.cart.paid' }]);
        expect(problems('rules', unitValue(form))).toEqual([]);
    });

    it('should make a machine of two states, which readLogic takes', () => {
        // Arrange
        let form = unitLines('machines', undefined, SCOPE).form;

        // Act
        form = chose(form, 'state#group', 'model:$.data.cart');
        form = chose(form, 'state', '$.data.cart.total');
        form = typed(form, 'initial', 'idle');
        form = unitAdded(form, line(form, 'transitions').id, SCOPE);
        form = chose(form, 'transitions.0.when#trigger', 'press');
        form = chose(form, 'transitions.0.when.path', '#addBook.pressed');
        form = typed(form, 'transitions.0.to', 'busy');
        form = unitAdded(form, line(form, 'transitions').id, SCOPE);
        form = chose(form, 'transitions.1.from', 'busy');
        form = chose(form, 'transitions.1.when#trigger', 'after');
        form = typed(form, 'transitions.1.when.after', 2);
        form = typed(form, 'transitions.1.to', 'idle');
        const unit = unitValue(form);

        // Assert
        expect(unit).toEqual({
            state: '$.data.cart.total',
            initial: 'idle',
            transitions: [
                { when: { path: '#addBook.pressed' }, to: 'busy' },
                { from: 'busy', when: { after: 2000 }, to: 'idle' }
            ]
        });
        expect(problems('machines', unit)).toEqual([]);
    });

    it('should make a table whose added row covers what no row does, which readLogic takes', () => {
        // Arrange
        let form = unitLines('tables', undefined, SCOPE).form;

        // Act
        form = unitAdded(form, line(form, 'inputs').id, SCOPE);
        form = chose(form, 'inputs.0.source#group', 'model:$.data.cart');
        form = chose(form, 'inputs.0.source', '$.data.cart.total');
        form = chose(form, 'inputs.0#kind', 'ranges');
        form = unitAdded(form, line(form, 'inputs.0.breaks').id, SCOPE);
        form = typed(form, 'inputs.0.breaks.0', 50);
        form = unitAdded(form, line(form, 'outputs').id, SCOPE);
        form = chose(form, 'outputs.0.source#group', 'model:$.data.cart');
        form = chose(form, 'outputs.0.source', '$.data.cart.paid');
        form = unitAdded(form, line(form, 'rows').id, SCOPE);
        form = chose(form, 'rows.0.input1', '<50');
        form = typed(form, 'rows.0.output1', true);
        form = unitAdded(form, line(form, 'rows').id, SCOPE);
        form = typed(form, 'rows.1.output1', false);
        const unit = unitValue(form);

        // Assert
        expect(unit).toEqual({ inputs: { input1: { path: '$.data.cart.total', breaks: [50] } }, outputs: { output1: '$.data.cart.paid' }, rows: [{ input1: '<50', output1: true }, { output1: false }] });
        expect(problems('tables', unit)).toEqual([]);
    });

    it('should make a compute from its function\'s schema, which readLogic takes', () => {
        // Arrange
        let form = unitLines('computes', undefined, SCOPE).form;

        // Act
        form = chose(form, 'run', '$.functions.shop.fee');
        form = chose(form, 'inputs.0.source#group', 'model:$.data.cart');
        form = chose(form, 'inputs.0.source', '$.data.cart.total');
        form = chose(form, 'inputs.1.source#mode', 'expression');
        form = typed(form, 'inputs.1.source', "{{ 'de' }}");
        form = chose(form, 'outputs.0.source#group', 'parts');
        form = chose(form, 'outputs.0.source', '#total._text');
        const unit = unitValue(form);

        // Assert
        expect(unit).toEqual({ run: '$.functions.shop.fee', inputs: { total: '$.data.cart.total', country: { value: "{{ 'de' }}" } }, outputs: { fee: '#total._text' } });
        expect(problems('computes', unit)).toEqual([]);
    });

    it('should open an option of a save and an effect only when asked, and remove it again', () => {
        // Arrange
        let form = unitForm('effects', { request: '$.data.cart.query', run: '$.functions.search.books', status: '$.data.cart.queryStatus' }, SCOPE).form;

        // Act
        form = chose(form, '#open', 'cache');
        form = typed(form, 'cache', 3);
        form = chose(form, '#open', 'records');
        form = chose(form, 'records.into', '$.data.books');
        form = chose(form, 'records.key', 'title');
        const opened = unitValue(form);
        form = unitRemoved(form, line(form, 'cache').id, SCOPE);

        // Assert
        expect(opened).toEqual({ request: '$.data.cart.query', run: '$.functions.search.books', status: '$.data.cart.queryStatus', cache: 3, records: { into: '$.data.books', key: 'title' } });
        expect(problems('effects', opened)).toEqual([]);
        expect(unitValue(form)).not.toHaveProperty('cache');
    });
});

describe('the demo apps\' logic', () => {
    it('should hold units that each fit and write themselves back, or name what the form does not hold', () => {
        // Arrange
        const apps = ['tide-store', 'tide-admin', 'northwind-ops', 'lumen-desktop'].map((app) => ({
            app,
            logic: (JSON.parse(readFileSync(new URL(`../../../seed/2/component/${app}.json`, import.meta.url), 'utf8')) as { logic: Record<string, Record<string, unknown>> }).logic
        }));
        const groups: LogicGroup[] = ['rules', 'machines', 'tables', 'computes', 'effects'];

        // Act
        const results = apps.flatMap(({ app, logic }) => groups.flatMap((group) => Object.entries(logic[group] ?? {}).map(([name, unit]) => ({ name: `${app} ${group}.${name}`, unit, group, made: unitForm(group, unit, SCOPE) }))));

        // Assert
        expect(results.length).toBeGreaterThan(10);
        for (const { name, unit, made } of results) {
            if (made.fitsNot === null) expect(unitValue(made.form), name).toEqual(unit);
            else expect(made.fitsNot, name).not.toBe('shape');
        }
    });
});

/**
 * A form with every line it needs filled: a choice by its first option that is not a typed path or a field of each record
 * (whose capture only a trigger on each record has), a text and a number by a sample
 */
function filled(start: UnitForm): UnitForm {
    let form = start;
    for (let round = 0; round < 60; round += 1) {
        const open = form.lines.find((each) => each.kind === 'choice' && each.value === null && each.role !== 'addCondition' && each.role !== 'addOption' && (each.options ?? []).length > 0);
        if (open) {
            const options = open.options ?? [];
            const option = options.find((each) => each.value !== 'typed' && !String(each.value).startsWith('each:')) ?? options.find((each) => each.value !== 'typed') ?? options[0];
            form = unitChosen(form, open.id, option?.value ?? null, SCOPE);
            continue;
        }
        const blank = form.lines.find((each) => (each.kind === 'text' || each.kind === 'number') && (each.value === null || each.value === ''));
        if (!blank) return form;
        let value: string | number = 1;
        if (blank.kind === 'text') value = blank.key.endsWith('.if') ? '$value > 0' : blank.role === 'expression' ? '{{ 1 }}' : blank.key.endsWith('.as') ? 'saved' : 'idle';
        form = { ...form, lines: form.lines.map((each) => (each.id === blank.id ? { ...each, value } : each)) };
    }
    throw new Error('the form did not fill');
}

/** Every error and warning readLogic finds in one unit, beside the rule whose result the scope names, with its message */
function findings(group: LogicGroup, unit: unknown): string[] {
    const saves = { when: { path: '#addBook.pressed' }, do: [{ command: 'save-data', into: '$.data.books', value: { title: 'x' }, as: 'bookSaved' }] };
    const logic = group === 'rules' ? { rules: { addBookPressed: saves, made: unit } } : { rules: { addBookPressed: saves }, [group]: { made: unit } };
    return readLogic(logic).errors.map((error) => `${error.code} ${error.statePath ?? ''} ${error.message}`);
}

describe('every choice of the forms', () => {
    const rule = (): UnitForm => unitAdded(unitLines('rules', undefined, SCOPE).form, line(unitLines('rules', undefined, SCOPE).form, 'do').id, SCOPE);
    const choices = (form: UnitForm, key: string): (string | number | boolean)[] => (line(form, key).options ?? []).map((each) => each.value);

    it.each(choices(rule(), 'when#trigger'))('should make a rule on the trigger %s that readLogic takes with no error or warning', (trigger) => {
        // Act
        const unit = unitValue(filled(chose(rule(), 'when#trigger', trigger)));

        // Assert
        expect(findings('rules', unit)).toEqual([]);
    });

    it.each(choices(chose(rule(), 'when#trigger', 'change'), 'when#addCondition'))('should make a rule with the condition %s that readLogic takes with no error or warning', (condition) => {
        // Act
        const unit = unitValue(filled(chose(chose(rule(), 'when#trigger', 'change'), 'when#addCondition', condition)));

        // Assert
        expect(findings('rules', unit)).toEqual([]);
    });

    it.each(choices(rule(), 'do.0.command'))('should make a rule with the sentence %s that readLogic takes with no error or warning', (command) => {
        // Act
        const onEach = chose(chose(chose(rule(), 'when#trigger', 'change'), 'when.path#group', 'each:$.data.books'), 'when.path', '$.data.books.{id}.pages');
        const unit = unitValue(filled(chose(onEach, 'do.0.command', command)));

        // Assert
        expect(findings('rules', unit)).toEqual([]);
    });

    it('should make a table that Add a row leaves with no gap', () => {
        // Arrange
        let form = unitLines('tables', undefined, SCOPE).form;
        form = unitAdded(form, line(form, 'inputs').id, SCOPE);
        form = chose(form, 'inputs.0.source#group', 'model:$.data.cart');
        form = chose(form, 'inputs.0.source', '$.data.cart.paid');
        form = unitAdded(form, line(form, 'outputs').id, SCOPE);
        form = chose(form, 'outputs.0.source#group', 'model:$.data.cart');
        form = chose(form, 'outputs.0.source', '$.data.cart.total');

        // Act
        form = unitAdded(form, line(form, 'rows').id, SCOPE);
        const unit = unitValue(filled(form));

        // Assert
        expect(findings('tables', unit)).toEqual([]);
    });
});

describe('LOGIC_FORMS_JS', () => {
    it("should be part of the views' page script, with the command shapes it reads", () => {
        // Act and Assert
        expect(VIEWS_JS).toContain(LOGIC_FORMS_JS);
        expect(LOGIC_FORMS_JS).toContain('const LOGIC_COMMAND_SHAPES = ');
    });
});
