import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { INSPECT_JS } from './inspect.js';
import { scopeOf } from '../inspector/editInfo.js';
import { LINK_CHOICES_JS } from './linkChoices.js';
import { COMMANDS_TEXT_JS, PRESS_ACTIONS_JS, actionChoices, actionKind, actionWrites, actionsOf, commandsText, placeValue, screenFits, tellWords, withName } from './pressActions.js';
import type { ActionChoices, WhereTarget } from './pressActions.js';
import { textsOf } from './text.js';
import { VIEWS_JS } from './views.js';

const P = '$.screens.home.children.go';
const about = { command: 'navigate', target: 'about' };
const home = { command: 'navigate', target: 'home' };

/** The shapes of the components the scope document places */
const SHAPES = {
    panel: { properties: { hidden: { type: 'boolean' } }, commands: ['expand', 'collapse', 'toggle'] },
    text: { properties: { _text: { type: 'string', kind: 'content' }, hidden: { type: 'boolean' }, tone: { type: 'string', values: ['plain', 'strong'] } }, commands: [] },
    switchField: { properties: { checked: { type: 'boolean' }, hidden: { type: 'boolean' }, _label: { type: 'string', kind: 'content' } }, commands: ['focus', 'clear', 'toggle'] },
    numberField: { properties: { value: { type: 'number' }, hidden: { type: 'boolean' }, _label: { type: 'string', kind: 'content' } }, commands: ['focus', 'clear'] },
    stepper: { properties: { steps: { type: 'map', default: {} }, hidden: { type: 'boolean' } }, commands: ['complete'], commandValues: { complete: 'steps' }, commandNeeds: { complete: 'value' } },
    recordList: { properties: { hidden: { type: 'boolean' } }, commands: ['scrollTo', 'scrollToEnd'], commandNeeds: { scrollTo: 'value' } },
    table: { properties: { hidden: { type: 'boolean' } }, commands: ['delete', 'clearSelection'], commandNeeds: { delete: 'row' } },
    toastRegion: { properties: { messages: { type: 'map', default: {} }, hidden: { type: 'boolean' } }, commands: ['show', 'dismissAll'], commandValues: { show: 'messages' }, commandNeeds: { show: 'value' } },
    app: { properties: {}, commands: [] }
};

/** A screen in a panel: a switch named done, a number field with no name, a stepper, a text, and the switch under test linked to done */
const SCOPE_DOCUMENT = {
    app: { component: 'app' },
    start: 'home',
    screens: {
        home: {
            root: {
                component: 'panel',
                children: {
                    done: { component: 'switchField', '@id': 'done', _label: 'Done' },
                    count: { component: 'numberField', _label: 'Count' },
                    steps: { component: 'stepper', '@id': 'steps', steps: { pay: {}, ship: {} } },
                    note: { component: 'text', '@id': 'note', _text: 'Hi' },
                    records: { component: 'recordList', '@id': 'records' },
                    grid: { component: 'table', '@id': 'grid' },
                    empty: { component: 'stepper', '@id': 'empty', steps: {} },
                    go: { component: 'switchField', _label: 'Go', '<-checked': '#done.checked' }
                }
            }
        }
    }
};

/** The scope of the switch under test, as GET /scope gives it */
function scopeOfGo(): Record<string, unknown> {
    return scopeOf(SCOPE_DOCUMENT, P, SHAPES, { uses: {}, datasets: {}, models: {} }) as unknown as Record<string, unknown>;
}

/** What the sentences of an event of the switch under test offer; it has a command named toggle too */
function choicesOf(event: string): ActionChoices {
    return actionChoices(scopeOfGo(), P, event);
}

describe('what an event of a part does', () => {
    it('should read the actions of an event as a list: one command, a list of them, or none', () => {
        // Arrange
        const on = { press: about, change: [{ command: 'undo' }, home] };

        // Act and Assert
        expect(actionsOf(on, 'press')).toEqual([about]);
        expect(actionsOf(on, 'change')).toEqual([{ command: 'undo' }, home]);
        expect(actionsOf(on, 'input')).toEqual([]);
        expect(actionsOf(undefined, 'press')).toEqual([]);
        expect(actionsOf(on, 'constructor')).toEqual([]);
    });

    it('should name the sentence of an action, and call any action the sentences do not cover other', () => {
        // Arrange
        const screens = ['home', 'about'];

        // Act and Assert
        expect(actionKind(about, screens)).toBe('navigate');
        expect(actionKind({ command: 'undo' }, screens)).toBe('undo');
        expect(actionKind({ command: 'redo' }, screens)).toBe('redo');
        // A screen that is not there, route params, a value read from the event, a set and a component's command
        expect(actionKind({ command: 'navigate', target: 'gone' }, screens)).toBe('other');
        expect(actionKind({ command: 'navigate', target: 'about', value: { id: 'r1' } }, screens)).toBe('other');
        expect(actionKind({ command: 'navigate', target: 'about', from: 'key' }, screens)).toBe('other');
        expect(actionKind({ command: 'set', target: '#note.hidden', value: true }, screens)).toBe('other');
        expect(actionKind({ command: 'undo', target: '#note' }, screens)).toBe('other');
        expect(actionKind('navigate', screens)).toBe('other');
    });

    it('should give a node without on its first action by a merge, taken back by removing the on', () => {
        // Act
        const writes = actionWrites(P, undefined, 'press', [about]);

        // Assert
        expect(writes.operations).toEqual([{ op: 'merge', path: P, value: { on: { press: about } } }]);
        expect(writes.back).toEqual([{ op: 'remove', path: `${P}.on` }]);
    });

    it('should set the event of a node that has on: one action as the command, several as a list, each taken back to what it was', () => {
        // Arrange
        const on = { press: about };

        // Act
        const second = actionWrites(P, on, 'press', [about, { command: 'undo' }]);
        const changed = actionWrites(P, on, 'press', [home]);
        const other = actionWrites(P, on, 'change', [home]);
        const same = actionWrites(P, on, 'press', [about]);

        // Assert
        expect(second.operations).toEqual([{ op: 'set', path: `${P}.on.press`, value: [about, { command: 'undo' }] }]);
        expect(second.back).toEqual([{ op: 'set', path: `${P}.on.press`, value: about }]);
        expect(changed.operations).toEqual([{ op: 'set', path: `${P}.on.press`, value: home }]);
        expect(other.operations).toEqual([{ op: 'set', path: `${P}.on.change`, value: home }]);
        expect(other.back).toEqual([{ op: 'remove', path: `${P}.on.change` }]);
        expect(same).toEqual({ operations: [], back: [] });
    });

    it('should remove the event with its last action, the on when no event is left, and nothing the on does not hold', () => {
        // Arrange
        const both = { press: [about, home], change: home };

        // Act
        const one = actionWrites(P, both, 'press', [about]);
        const event = actionWrites(P, both, 'press', []);
        const whole = actionWrites(P, { press: about }, 'press', []);
        const absent = actionWrites(P, { press: about }, 'change', []);
        const none = actionWrites(P, undefined, 'press', []);

        // Assert
        expect(one.operations).toEqual([{ op: 'set', path: `${P}.on.press`, value: about }]);
        expect(one.back).toEqual([{ op: 'set', path: `${P}.on.press`, value: [about, home] }]);
        expect(event.operations).toEqual([{ op: 'remove', path: `${P}.on.press` }]);
        expect(event.back).toEqual([{ op: 'set', path: `${P}.on.press`, value: [about, home] }]);
        expect(whole.operations).toEqual([{ op: 'remove', path: `${P}.on` }]);
        expect(whole.back).toEqual([{ op: 'merge', path: P, value: { on: { press: about } } }]);
        expect(absent).toEqual({ operations: [], back: [] });
        expect(none).toEqual({ operations: [], back: [] });
    });

    it('should say commands in a line, each by its name and what it acts on', () => {
        // Act and Assert
        expect(commandsText([{ command: 'set', target: '#note.hidden', value: true }, about])).toBe('set #note.hidden, navigate about');
        expect(commandsText({ command: 'undo' })).toBe('undo');
        expect(commandsText(undefined)).toBe('—');
    });

    it('should offer a screen only with the route params it needs and declares: none for a Go to a screen, any for params known when it runs', () => {
        // Arrange
        const home = { params: [], needs: [] };
        const item = { params: ['id'], needs: ['id'] };
        const list = { params: ['page', 'sort'], needs: [] };

        // Act and Assert
        expect([home, item, list].map((screen) => screenFits(screen, []))).toEqual([true, false, true]);
        expect([home, item, list].map((screen) => screenFits(screen, ['id']))).toEqual([false, true, false]);
        expect(screenFits(list, ['sort'])).toBe(true);
        expect(screenFits(item, null)).toBe(true);
    });

    it('should offer places to set by kind, parts with hidden to show or hide, and parts with commands to tell, none named as a system command', () => {
        // Act
        const choices = choicesOf('press');

        // Assert: a place to set is a part's property of a text, a number or a yes or no, never a hidden
        expect(choices.where.map((place) => [place.path, place.type])).toEqual(expect.arrayContaining([['#done.checked', 'boolean'], ['#count.value', 'number'], ['#note.tone', 'text']]));
        expect(choices.where.some((place) => place.path.endsWith('.hidden'))).toBe(false);
        expect(choices.where.find((place) => place.path === '#note.tone')?.values).toEqual(['plain', 'strong']);
        // A part with no name is named in the same write
        expect(choices.where.find((place) => place.path === '#count.value')?.name).toEqual({ path: '$.screens.home.children.count.@id', value: 'count' });
        expect(choices.parts.map((part) => part.path)).toEqual(expect.arrayContaining(['#done.hidden', '#count.hidden', '#steps.hidden', '#note.hidden']));
        // The part itself and the panel around it without their toggle, and the other parts with commands
        // A command that needs a value is offered only with keys to choose from, one that needs a row only through $row
        expect(choices.tell.map((entry) => [entry.kind, entry.target, entry.commands])).toEqual([
            ['self', null, ['focus', 'clear']],
            ['parent', '$parent', ['expand', 'collapse']],
            ['part', '#home', ['expand', 'collapse']],
            ['part', '#done', ['focus', 'clear']],
            ['part', '#count', ['focus', 'clear']],
            ['part', '#steps', ['complete']],
            ['part', '#records', ['scrollToEnd']],
            ['part', '#grid', ['clearSelection']]
        ]);
        expect(choices.tell.find((entry) => entry.target === '#steps')?.values).toEqual({ complete: ['pay', 'ship'] });
    });

    it('should leave out what the part links to on change and input, and offer it on any other event', () => {
        // Act
        const change = choicesOf('change');
        const input = choicesOf('input');
        const press = choicesOf('press');

        // Assert
        expect(change.where.map((place) => place.path)).not.toContain('#done.checked');
        expect(input.where.map((place) => place.path)).not.toContain('#done.checked');
        expect(press.where.map((place) => place.path)).toContain('#done.checked');
    });

    it('should read each sentence back from what it writes, and any action with more or other than it writes as other', () => {
        // Arrange
        const choices = choicesOf('press');
        const kindOf = (action: unknown): string => actionKind(action, ['home'], choices);

        // Act and Assert
        expect(kindOf({ command: 'set', target: '#done.checked', value: false })).toBe('set');
        expect(kindOf({ command: 'set', target: '#count.value', value: 3 })).toBe('set');
        expect(kindOf({ command: 'set', target: '#note.tone', value: 'strong' })).toBe('set');
        expect(kindOf({ command: 'toggle', target: '#done.checked' })).toBe('toggle');
        expect(kindOf({ command: 'set', target: '#note.hidden', value: true })).toBe('show');
        expect(kindOf({ command: 'toggle', target: '#note.hidden' })).toBe('show');
        expect(kindOf({ command: 'focus' })).toBe('tell');
        expect(kindOf({ command: 'collapse', target: '$parent' })).toBe('tell');
        expect(kindOf({ command: 'complete', target: '#steps', value: 'ship' })).toBe('tell');
        expect(kindOf({ command: 'complete', target: '#steps' })).toBe('tell');
        // A value of another kind, a closed value not listed, a from, a key not in the map, a system-named command
        expect(kindOf({ command: 'set', target: '#count.value', value: '3' })).toBe('other');
        expect(kindOf({ command: 'set', target: '#note.tone', value: 'loud' })).toBe('other');
        expect(kindOf({ command: 'set', target: '#done.checked', from: '#go.checked' })).toBe('other');
        expect(kindOf({ command: 'toggle', target: '#count.value' })).toBe('other');
        expect(kindOf({ command: 'complete', target: '#steps', value: 'wrap' })).toBe('other');
        expect(kindOf({ command: 'toggle', target: '$parent' })).toBe('other');
        expect(kindOf({ command: 'set', target: '#note._text', value: 'Hi' })).toBe('other');
        expect(actionKind({ command: 'focus' }, ['home'])).toBe('other');
    });

    it('should give a value that fits a place: the one held when it fits, else on, 0, the first closed choice or an empty text', () => {
        // Arrange
        const place = (type: WhereTarget['type'], values?: string[]): WhereTarget => ({ path: '#x.y', type, ...(values && { values }), group: { kind: 'parts' }, target: {} });

        // Act and Assert
        expect(placeValue(place('boolean'))).toBe(true);
        expect(placeValue(place('boolean'), false)).toBe(false);
        expect(placeValue(place('number'), 'x')).toBe(0);
        expect(placeValue(place('number'), 4)).toBe(4);
        expect(placeValue(place('text', ['a', 'b']), 'b')).toBe('b');
        expect(placeValue(place('text', ['a', 'b']), 'c')).toBe('a');
        expect(placeValue(place('text'), 7)).toBe('');
        expect(placeValue(place('text'), '$row.title')).toBe('');
        expect(placeValue(place('text'), 'Hi')).toBe('Hi');
    });

    it('should name a part an action names in the same write, first, and take the name away last', () => {
        // Arrange
        const writes = actionWrites(P, undefined, 'press', [{ command: 'focus', target: '#count' }]);
        const name = { path: '$.screens.home.children.count.@id', value: 'count' };

        // Act
        const named = withName(writes, name);

        // Assert
        expect(named.operations).toEqual([{ op: 'set', path: name.path, value: 'count' }, ...writes.operations]);
        expect(named.back).toEqual([...writes.back, { op: 'remove', path: name.path }]);
        expect(withName(writes)).toBe(writes);
        expect(withName({ operations: [], back: [] }, name)).toEqual({ operations: [], back: [] });
    });

    it('should name a part of the app node by its path from a screen, named or not, with no name written', () => {
        // Arrange: the app holds a named toast region and one with no name
        const document = structuredClone(SCOPE_DOCUMENT) as Record<string, unknown>;
        document['app'] = {
            component: 'app',
            toasts: { component: 'toastRegion', '@id': 'toasts', messages: { saved: {} } },
            notices: { component: 'toastRegion', messages: { sent: {} } }
        };
        const scope = scopeOf(document, P, SHAPES, { uses: {}, datasets: {}, models: {} }) as unknown as Record<string, unknown>;

        // Act
        const choices = actionChoices(scope, P, 'press');

        // Assert
        expect(choices.tell.filter((entry) => entry.target?.startsWith('$.app')).map((entry) => [entry.target, entry.commands, entry.values, entry.name])).toEqual([
            ['$.app.toasts', ['show', 'dismissAll'], { show: ['saved'] }, undefined],
            ['$.app.notices', ['show', 'dismissAll'], { show: ['sent'] }, undefined]
        ]);
        expect(choices.parts.filter((part) => part.path.startsWith('$.app')).map((part) => [part.path, part.name])).toEqual([
            ['$.app.toasts.hidden', undefined],
            ['$.app.notices.hidden', undefined]
        ]);
        expect(choices.where.some((place) => place.path.startsWith('#toasts') || place.path.startsWith('#notices'))).toBe(false);
        expect(actionKind({ command: 'show', target: '$.app.toasts', value: 'saved' }, ['home'], choices)).toBe('tell');
        expect(actionKind({ command: 'set', target: '$.app.notices.hidden', value: true }, ['home'], choices)).toBe('show');
    });

    it('should name a part by its path when another node goes by its name, or an ancestor of the node does', () => {
        // Arrange: a field named mail beside a form whose child is keyed mail, and a panel named card beside the button's own panel keyed card
        const document = structuredClone(SCOPE_DOCUMENT) as Record<string, unknown>;
        const children = ((document['screens'] as Record<string, Record<string, Record<string, unknown>>>)['home'] as Record<string, Record<string, unknown>>)['root']?.['children'] as Record<string, unknown>;
        children['email'] = { component: 'numberField', '@id': 'mail', _label: 'Mail' };
        children['entry'] = { component: 'panel', children: { mail: { component: 'numberField', _label: 'Other' } } };
        children['other'] = { component: 'panel', '@id': 'card', children: {} };
        children['card'] = { component: 'panel', children: { press: { component: 'switchField', _label: 'Press' } } };
        const at = '$.screens.home.children.card.children.press';
        const scope = scopeOf(document, at, SHAPES, { uses: {}, datasets: {}, models: {} }) as unknown as Record<string, unknown>;

        // Act
        const choices = actionChoices(scope, at, 'press');

        // Assert: both are named by their paths, and the parts whose names are their own alone keep #name
        const paths = choices.parts.map((part) => part.path);
        expect(paths).toEqual(expect.arrayContaining(['$.screens.home.children.email.hidden', '$.screens.home.children.other.hidden', '#done.hidden']));
        expect(paths).not.toContain('#mail.hidden');
        expect(paths).not.toContain('#card.hidden');
        expect(choices.tell.map((entry) => entry.target)).toEqual(expect.arrayContaining(['$.screens.home.children.email', '$.screens.home.children.other']));
        expect(choices.where.map((place) => place.path)).toContain('$.screens.home.children.email.value');
        expect(choices.where.find((place) => place.path === '$.screens.home.children.email.value')?.name).toBeUndefined();
    });

    it('should say the part around it with the component as each language places it: lower case in a sentence, a capital first', () => {
        // Arrange
        const parent = { kind: 'parent', component: 'textField', label: '' };

        // Act and Assert
        expect(tellWords(parent, textsOf('en'))).toBe('The text field around it');
        expect(tellWords(parent, textsOf('de'))).toBe('Text field darum');
        expect(tellWords({ kind: 'part', component: 'form', label: 'Entry' }, textsOf('de'))).toBe('form · Entry');
        expect(tellWords({ kind: 'self', component: 'button', label: '' }, textsOf('de'))).toBe('Dieses Teil');
    });

    it('should be the same functions in the page scripts, which hold their text', () => {
        // Arrange
        // Vitest calls an imported function through its module (linkGroups); the built script calls it by its name
        const script = (PRESS_ACTIONS_JS + LINK_CHOICES_JS).replace(/__vite_ssr_import_[0-9]+__[.]/g, '');
        const page = runInNewContext(`${script}({ commandsText, actionsOf, actionKind, actionWrites, screenFits, actionChoices, tellWords })`) as {
            actionChoices: typeof actionChoices;
            tellWords: typeof tellWords;
            commandsText: typeof commandsText;
            actionsOf: typeof actionsOf;
            actionKind: typeof actionKind;
            actionWrites: typeof actionWrites;
            screenFits: typeof screenFits;
        };
        const on = { press: [about, { command: 'set', target: '#note.hidden', value: true }] };

        // Act
        const actions = page.actionsOf(on, 'press');
        const writes = page.actionWrites(P, on, 'press', [about]);

        // Assert
        expect(JSON.parse(JSON.stringify(actions))).toEqual(on.press);
        expect(actions.map((action) => page.actionKind(action, ['about']))).toEqual(['navigate', 'other']);
        expect(page.commandsText(actions[1])).toBe('set #note.hidden');
        expect(JSON.parse(JSON.stringify(writes))).toEqual(actionWrites(P, on, 'press', [about]));
        expect(page.screenFits({ params: ['id'], needs: ['id'] }, [])).toBe(false);
        expect(JSON.parse(JSON.stringify(page.actionChoices(scopeOfGo(), P, 'press')))).toEqual(actionChoices(scopeOfGo(), P, 'press'));
        expect(page.tellWords({ kind: 'parent', component: 'form', label: '' }, textsOf('de'))).toBe('Form darum');
        expect(INSPECT_JS).toContain(PRESS_ACTIONS_JS);
        expect(VIEWS_JS).toContain(COMMANDS_TEXT_JS);
    });
});
