import { libraryFromCatalog, validateDocument } from '@punyts/stateui-app/core';
import type { CatalogSource } from '@punyts/stateui-app/core';
import { testCatalog as loadCatalogFile } from '../../stateui/testing/library.js';
import { scopeOf } from '@punyts/stateui-app/document';
import type { ScopeParts, Shapes } from '@punyts/stateui-app/document';
import { actionChoices, actionKind, actionWrites, placeValue, withName } from '@punyts/stateui-app/document';
import type { ActionChoices, ActionKind, ActionOperation as NodeOperation } from '@punyts/stateui-app/document';

/**
 * The sweep of the When pressed sentences over the whole component library: every component with events or commands,
 * placed on a screen (inside a panel, which takes commands of its own) and in a list's row template, has every action
 * each of its events offers written as the inspector writes it (the name of a part it names in the same write), and
 * the document is validated as the server's node write validates it. An action may add no error and no warning, and
 * each is read back as the sentence it was made with. The component links its `hidden` to a switch, so on `change`
 * and `input` a set of what it links to (`SUI-ON-LINKED`) would be seen. A fixed button beside it is swept too, for
 * what it may tell and show of the component, so a component with commands and no events is written as a target; and
 * no command is offered without what it needs (`commandNeeds`).
 */

type Json = Record<string, unknown>;
type Shape = { properties: Record<string, unknown>; events?: string[]; commands?: string[]; commandValues?: Record<string, string>; commandNeeds?: Record<string, string> };

const catalog = await loadCatalogFile();
const library = libraryFromCatalog(catalog as unknown as CatalogSource);
const shapes: Shapes = Object.fromEntries(catalog.components.flatMap((component) => (component.shape ? [[component.name, component.shape]] : [])));
const shapeOf = (component: string): Shape => shapes[component] as unknown as Shape;
const components = catalog.components
    .filter((component) => component.shape !== undefined && component.name !== 'app')
    .map((component) => component.name)
    .filter((name) => (shapeOf(name).events ?? []).length > 0 || (shapeOf(name).commands ?? []).length > 0);

const MODEL = { fields: { title: { type: 'string', required: true }, pages: { type: 'integer', default: 0 }, read: { type: 'boolean' } } };
const PARTS: ScopeParts = { uses: { books: { dataset: 'books' }, draft: { model: 'book' } }, datasets: { books: { model: 'book' } }, models: { book: MODEL } };

const HOME = '$.screens.home.children';
const PLAIN = `${HOME}.target`;
const IN_ROW = `${HOME}.rows.row`;
const BUTTON = `${HOME}.card.children.press`;

/**
 * The document the sweep writes actions in: an app node with a named toast region; a list of the books that selects
 * one row and one that selects none, a text, a number and a switch field, a form with a field and a button in its
 * actions, a stepper and a toast region (commands whose value is a key of a map), and the component under test placed
 * plainly, linking its `hidden` to the switch, and as the row of the second list. Names that do not reach their part
 * alone: a field named `mail` while the form holds a field keyed `mail`, and a panel named `card` while the fixed
 * button lies in a panel keyed `card`
 */
function documentWith(component: string): Json {
    return {
        app: { component: 'app', toasts: { component: 'toastRegion', '@id': 'toasts', messages: { saved: { _text: 'Saved' } } } },
        start: 'home',
        screens: {
            home: {
                root: {
                    component: 'disclosure',
                    children: {
                        list: { component: 'list', '@id': 'list', '<-items': '$.data.books', selectable: 'single' },
                        title: { component: 'textField', '@id': 'title', _label: 'Title' },
                        count: { component: 'numberField', _label: 'Count' },
                        done: { component: 'switchField', '@id': 'done', _label: 'Done' },
                        entry: { component: 'form', children: { name: { component: 'textField', _label: 'Name' }, mail: { component: 'textField', _label: 'Other mail' } }, actions: { component: 'button', _title: 'Save' } },
                        email: { component: 'textField', '@id': 'mail', _label: 'Mail' },
                        steps: { component: 'stepper', steps: { pay: { _label: 'Pay' }, ship: { _label: 'Ship' } } },
                        toasts: { component: 'toastRegion', messages: { saved: { _text: 'Saved' } } },
                        target: { component, '<-hidden': '#done.checked' },
                        rows: { component: 'list', '<-items': '$.data.books', selectable: 'none', row: { component } },
                        card: { component: 'panel', children: { press: { component: 'button', _title: 'Press' } } },
                        other: { component: 'panel', '@id': 'card', children: { inner: { component: 'text', _text: 'Inner' } } }
                    }
                }
            }
        },
        data: { books: { b1: { title: 'Emma', pages: 474, read: true } }, draft: { title: '', pages: 0, read: false } }
    };
}

/** The steps of a node path in the document: a screen's root is kept as `screens.<name>.root` */
function stepsOf(path: string): string[] {
    const steps = path.slice(2).split('.');
    return steps[0] === 'screens' ? ['screens', steps[1] as string, 'root', ...steps.slice(2)] : steps;
}

/** Applies a node write's operations to a copy of the document, as the tool does */
function applied(document: Json, operations: readonly NodeOperation[]): Json {
    const copy = structuredClone(document);
    for (const operation of operations) {
        const steps = stepsOf(operation.path);
        if (operation.op === 'merge') {
            let node = copy;
            for (const step of steps) node = node[step] as Json;
            Object.assign(node, operation.value as Json);
            continue;
        }
        const last = steps.pop() as string;
        let at = copy;
        for (const step of steps) at = at[step] as Json;
        if (operation.op === 'remove') delete at[last];
        else at[last] = operation.value;
    }
    return copy;
}

/** What validation says of a document: each error and warning by its code and its path */
function findings(document: Json): string[] {
    return validateDocument(document, library).errors.map((error) => `${error.severity ?? 'error'} ${error.code} ${error.statePath}`);
}

/** The node at a path of the document */
function nodeOf(document: Json, path: string): Json {
    let at = document;
    for (const step of stepsOf(path)) at = at[step] as Json;
    return at;
}

/** What the sentences of an event of the node at path offer, as the inspector reads them */
function choicesAt(document: Json, path: string, event: string): ActionChoices {
    const scope = scopeOf(document, path, shapes, PARTS) as unknown as Record<string, unknown>;
    return actionChoices(scope, path, event);
}

/** Every action the sentences offer, each with the sentence it is made with and the name it gives a part */
function offered(choices: ActionChoices): Offered[] {
    const all: Offered[] = [];
    for (const place of choices.where) {
        all.push({ action: { command: 'set', target: place.path, value: placeValue(place) }, kind: 'set', ...(place.name && { name: place.name }) });
        for (const value of place.values ?? []) all.push({ action: { command: 'set', target: place.path, value }, kind: 'set', ...(place.name && { name: place.name }) });
        if (place.type === 'boolean') all.push({ action: { command: 'toggle', target: place.path }, kind: 'toggle', ...(place.name && { name: place.name }) });
    }
    for (const part of choices.parts) {
        for (const action of [{ command: 'set', target: part.path, value: false }, { command: 'set', target: part.path, value: true }, { command: 'toggle', target: part.path }]) all.push({ action, kind: 'show', component: part.component, ...(part.name && { name: part.name }) });
    }
    for (const entry of choices.tell) {
        const target = entry.target === null ? {} : { target: entry.target };
        for (const command of entry.commands) {
            // A command whose value is a key of a map is written with one, as the inspector writes it
            const keys = entry.values[command];
            if (!keys) all.push({ action: { command, ...target }, kind: 'tell', component: entry.component, ...(entry.name && { name: entry.name }) });
            for (const value of keys ?? []) all.push({ action: { command, ...target, value }, kind: 'tell', component: entry.component, ...(entry.name && { name: entry.name }) });
        }
    }
    return all;
}

/** An action the sentences offer, with the sentence it is made with, the component it acts on and the name it gives a part */
type Offered = { action: Json; kind: ActionKind; component?: string; name?: { path: string; value: string } };

/**
 * Writes actions as one list of an event of the node at path, each part they name named as the inspector names it, and
 * says what is wrong: a new error or warning, an action read back as another sentence, or a command offered without
 * what it needs (a value, or the row through $row)
 */
function problemsOf(base: Json, path: string, event: string, actions: readonly Offered[]): string[] {
    const before = new Set(findings(base));
    const named = new Map(actions.flatMap((each) => (each.name ? [[each.name.path, each.name]] : [])));
    let writes = actionWrites(path, nodeOf(base, path)['on'], event, actions.map((each) => each.action));
    for (const name of named.values()) writes = withName(writes, name);
    const written = applied(base, writes.operations);
    const after = findings(written).filter((finding) => !before.has(finding));
    const read = choicesAt(written, path, event);
    const where = path.slice(HOME.length + 1);
    const problems: string[] = [];
    if (after.length > 0) problems.push(`${where} on ${event}: ${after.join('; ')}`);
    actions.forEach((each, index) => {
        const kind = actionKind(each.action, ['home'], read);
        if (kind !== each.kind) problems.push(`${where} on ${event}, action ${index} ${JSON.stringify(each.action)} reads as ${kind}`);
        const need = each.kind === 'tell' && each.component !== undefined ? shapeOf(each.component).commandNeeds?.[String(each.action['command'])] : undefined;
        if ((need === 'value' && !('value' in each.action)) || (need === 'row' && each.action['target'] !== '$row')) problems.push(`${where} on ${event}: ${JSON.stringify(each.action)} lacks the ${need} it needs`);
    });
    return problems;
}

describe('The When pressed sentences over the component library', () => {
    it('should start from a document the validator takes with no error and no warning', () => {
        // Act and Assert
        expect(findings(documentWith('button'))).toEqual([]);
    });

    it('should offer a button every action the validator takes, the app node\'s parts and the parts whose names others hold included', () => {
        // Arrange
        const base = documentWith('text');
        const choices = choicesAt(base, BUTTON, 'press');
        const actions = offered(choices);

        // Act
        const problems = problemsOf(base, BUTTON, 'press', actions);

        // Assert: the app's toast region by its path, shown with a key; the parts named mail and card by their paths
        expect(problems).toEqual([]);
        expect(actions.map((each) => each.action)).toEqual(expect.arrayContaining([{ command: 'show', target: '$.app.toasts', value: 'saved' }, { command: 'toggle', target: '$.app.toasts.hidden' }]));
        expect(actions.map((each) => each.action)).toEqual(expect.arrayContaining([{ command: 'focus', target: `${HOME}.email` }, { command: 'toggle', target: `${HOME}.other.hidden` }]));
        expect(actions.some((each) => /^#(mail|card|toasts)\b/.test(String(each.action['target'])))).toBe(false);
    });

    it.each(components)('should offer only actions the validator takes with no new error or warning, each read back as its sentence: %s', (component) => {
        // Arrange
        const base = documentWith(component);
        const events = shapeOf(component).events ?? [];
        const problems: string[] = [];
        let count = 0;

        // Act: every action of each event in one list; then what the fixed button may tell and show of the component
        for (const path of [PLAIN, IN_ROW]) {
            for (const event of events) {
                const actions = offered(choicesAt(base, path, event));
                if (actions.length === 0) continue;
                count += actions.length;
                problems.push(...problemsOf(base, path, event, actions));
            }
        }
        const toward = offered(choicesAt(base, BUTTON, 'press')).filter((each) => each.component === component && each.kind !== 'set');
        count += toward.length;
        problems.push(...problemsOf(base, BUTTON, 'press', toward));

        // Assert (gathered, so one run names every event that fails)
        expect(problems).toEqual([]);
        // Every component is offered to the button at least to be shown or hidden
        expect(toward.length).toBeGreaterThan(0);
        expect(count).toBeGreaterThan(0);
    });

    it('should not offer what the validator refuses or warns of: what the part links to on change, a system-named command, the connection, a Selected that selects no row', () => {
        // Arrange
        const base = documentWith('switchField');
        const before = new Set(findings(base));
        const change = choicesAt(base, PLAIN, 'change');
        const valid = choicesAt(base, PLAIN, 'valid');
        const inRow = choicesAt(base, IN_ROW, 'change');
        const write = (event: string, action: Json): string[] =>
            findings(applied(base, actionWrites(PLAIN, undefined, event, [action]).operations)).filter((finding) => !before.has(finding));

        // Act
        const linked = write('change', { command: 'toggle', target: '#done.checked' });
        const systemNamed = write('change', { command: 'toggle', target: '$parent' });

        // Assert: on change the part's own link target is left out, and writing it is refused
        expect(change.where.map((place) => place.path)).not.toContain('#done.checked');
        expect(linked.some((finding) => finding.includes('SUI-ON-LINKED'))).toBe(true);
        // On another event it is offered
        expect(valid.where.map((place) => place.path)).toContain('#done.checked');
        // The disclosure around it has toggle, which on reads as the system's toggle: never offered, and refused
        expect(change.tell.find((entry) => entry.kind === 'parent')?.commands).toEqual(['open', 'close']);
        expect(systemNamed.length).toBeGreaterThan(0);
        // The connection and a list that selects no row are not places to set
        expect(change.where.some((place) => place.path.startsWith('$.runtime'))).toBe(false);
        expect(change.where.some((place) => place.group.kind === 'selected' && place.group.title !== undefined && place.path.startsWith('#rows'))).toBe(false);
        expect(change.where.some((place) => place.group.kind === 'selected' && place.path.startsWith('#list.'))).toBe(true);
        // A hidden is Show or hide a part's, not a place to set
        expect(change.where.some((place) => place.path.endsWith('.hidden'))).toBe(false);
        // The row it lies in is told by $row, and a row's fields are places to set
        expect(inRow.tell.map((entry) => entry.target)).toContain('$row');
        expect(inRow.where.map((place) => place.path)).toContain('$row.title');
    });
});
