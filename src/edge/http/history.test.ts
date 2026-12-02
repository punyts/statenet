import { HISTORY_JS, UNDO_STEPS, linkBack, overlayPath, recorded, redone, translationStep, undone, unitStep } from './history.js';
import type { History, HistoryStep } from './history.js';
import { INSPECT_JS } from './inspect.js';
import { VIEWS_JS } from './views.js';

/** A step that sets a part's title, and sets it back */
function step(what: string): HistoryStep {
    return { what, forward: [{ operations: [{ op: 'set', path: '$.app.' + what, value: 1 }] }], back: [{ operations: [{ op: 'remove', path: '$.app.' + what }] }] };
}

const EMPTY: History = { undo: [], redo: [] };

describe('recorded, undone and redone', () => {
    it('should make a step written the next Undo and leave nothing to redo', () => {
        // Arrange
        const before: History = { undo: [step('a')], redo: [step('b')] };

        // Act
        const after = recorded(before, step('c'), UNDO_STEPS);

        // Assert
        expect(after.undo.map((each) => each.what)).toEqual(['a', 'c']);
        expect(after.redo).toEqual([]);
    });

    it('should keep only the last steps up to the most it keeps', () => {
        // Arrange
        let history = EMPTY;

        // Act
        for (let index = 0; index < 22; index++) history = recorded(history, step('s' + index), UNDO_STEPS);

        // Assert
        expect(UNDO_STEPS).toBe(20);
        expect(history.undo).toHaveLength(20);
        expect(history.undo[0]?.what).toBe('s2');
        expect(history.undo[19]?.what).toBe('s21');
    });

    it('should move three Undos to Redo, the last first, and a Redo back', () => {
        // Arrange
        const written = ['a', 'b', 'c', 'd'].reduce((history, what) => recorded(history, step(what), UNDO_STEPS), EMPTY);

        // Act
        const three = undone(undone(undone(written)));
        const again = redone(three);

        // Assert
        expect(three.undo.map((each) => each.what)).toEqual(['a']);
        expect(three.redo.map((each) => each.what)).toEqual(['d', 'c', 'b']);
        expect(again.undo.map((each) => each.what)).toEqual(['a', 'b']);
        expect(again.redo.map((each) => each.what)).toEqual(['d', 'c']);
    });

    it('should leave the stacks as they are when there is nothing to undo or redo', () => {
        // Act and Assert
        expect(undone(EMPTY)).toBe(EMPTY);
        expect(redone(EMPTY)).toBe(EMPTY);
    });
});

describe('overlayPath', () => {
    it('should name a node by its path below its tree, the app tree from $.app', () => {
        // Act and Assert
        expect(overlayPath('$.app.children.banner', 'app')).toBe('root.children.banner');
        expect(overlayPath('$.screens.home.children.title', 'home')).toBe('root.children.title');
    });
});

describe('translationStep', () => {
    it('should write the translation back to what the app held, or remove one it did not hold', () => {
        // Arrange
        const write = { tree: 'home', op: 'set' as const, path: 'root.children.title._text', value: 'Bücher' };

        // Act
        const changed = translationStep('Title in German', 'de', write, 'Buch');
        const added = translationStep('Title in German', 'de', write, undefined);

        // Assert
        expect(changed).toEqual({ what: 'Title in German', forward: [{ language: 'de', writes: [write] }], back: [{ language: 'de', writes: [{ tree: 'home', op: 'set', path: 'root.children.title._text', value: 'Buch' }] }] });
        expect(added.back).toEqual([{ language: 'de', writes: [{ tree: 'home', op: 'remove', path: 'root.children.title._text' }] }]);
    });
});

describe('linkBack', () => {
    it('should write the node back first, then each translation the text held, one write per language', () => {
        // Arrange
        const operations = [{ op: 'remove' as const, path: '$.screens.home.children.echo.<-_text' }, { op: 'set' as const, path: '$.screens.home.children.echo._text', value: 'Echo' }];

        // Act
        const back = linkBack(operations, { de: 'Widerhall', fr: 'Écho', es: '' }, 'home', 'root.children.echo._text');

        // Assert
        expect(back).toEqual([
            { operations },
            { language: 'de', writes: [{ tree: 'home', op: 'set', path: 'root.children.echo._text', value: 'Widerhall' }] },
            { language: 'fr', writes: [{ tree: 'home', op: 'set', path: 'root.children.echo._text', value: 'Écho' }] }
        ]);
    });

    it('should be the node write alone for a text with no translations', () => {
        // Act and Assert
        expect(linkBack([], undefined, 'app', 'root._text')).toEqual([{ operations: [] }]);
    });
});

describe('unitStep', () => {
    it('should set a unit saved again to what it was, and remove a unit that was new', () => {
        // Arrange
        const before = { when: { path: '$.data.a' }, do: [{ command: 'reset', target: '$.data.b' }] };
        const after = { when: { path: '$.data.a' }, do: [{ command: 'toggle', target: '$.data.b' }] };

        // Act
        const changed = unitStep('rules.flip', 'rules.flip', after, before);
        const made = unitStep('rules.flip', 'rules.flip', after, undefined);
        const removed = unitStep('rules.flip', 'rules.flip', null, before);

        // Assert
        expect(changed).toEqual({ what: 'rules.flip', forward: [{ units: [{ unit: 'rules.flip', value: after }] }], back: [{ units: [{ unit: 'rules.flip', value: before }] }] });
        expect(made.back).toEqual([{ units: [{ unit: 'rules.flip', remove: true }] }]);
        expect(removed.forward).toEqual([{ units: [{ unit: 'rules.flip', remove: true }] }]);
        expect(removed.back).toEqual([{ units: [{ unit: 'rules.flip', value: before }] }]);
    });
});

describe('HISTORY_JS', () => {
    it("should be part of the inspector's page script", () => {
        // Act and Assert
        expect(INSPECT_JS).toContain(HISTORY_JS);
    });

    it('should replay a unit step through the logic route, and the Logic view keep its saves as steps', () => {
        // Act and Assert
        expect(INSPECT_JS).toContain('write.units ? sendUnits(write.units, revision, REPLAY)');
        expect(INSPECT_JS).toContain('shell.keepLogicStep = (step, revision)');
        expect(VIEWS_JS).toContain(unitStep.toString());
        expect(VIEWS_JS).toContain('shell.keepLogicStep(step, answer.appRevision)');
    });
});
