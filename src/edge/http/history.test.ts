import { HISTORY_JS, effectWrite, linkBack, overlayPath, translationStep, undoOf, unitStep } from './history.js';
import { INSPECT_JS } from './inspect.js';
import { VIEWS_JS } from './views.js';

describe('effectWrite and undoOf', () => {
    it('should send a node write, logic units and translations through their write effects, with the app', () => {
        // Arrange
        const operations = [{ op: 'remove' as const, path: '$.app.title' }];
        const units = [{ unit: 'rules.flip', remove: true as const }];
        const writes = [{ tree: 'home', op: 'set' as const, path: 'root.title', value: 'Hallo' }];

        // Act
        const nodes = effectWrite('a1', { operations });
        const logic = effectWrite('a1', { units });
        const locale = effectWrite('a1', { language: 'de', writes });

        // Assert
        expect(nodes).toEqual({ effect: 'nodesWrite', request: { app: 'a1', operations } });
        expect(logic).toEqual({ effect: 'viewsWrite', request: { app: 'a1', what: 'logic', units } });
        expect(locale).toEqual({ effect: 'viewsWrite', request: { app: 'a1', what: 'locale', language: 'de', writes } });
    });

    it('should make the undo field of a step: what it is and its writes back, in order', () => {
        // Arrange
        const back = linkBack([{ op: 'set', path: '$.app.title', value: 'Hi' }], { de: 'Hallo' }, 'app', 'root.title');

        // Act
        const undo = undoOf('a1', 'Link title', back);

        // Assert
        expect(undo.what).toBe('Link title');
        expect(undo.back.map((write) => write.effect)).toEqual(['nodesWrite', 'viewsWrite']);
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

    it('should send the steps in the undo field of the writes, the Logic view its unit steps too', () => {
        // Act and Assert
        expect(INSPECT_JS).toContain("shell.send('nodes', { operations, ...(undo ? { undo } : {}) })");
        expect(INSPECT_JS).toContain("shell.stepHistory(event.shiftKey ? 'redo' : 'undo')");
        expect(VIEWS_JS).toContain(unitStep.toString());
        expect(VIEWS_JS).toContain('undo: undoOf(appId, step.what, step.back)');
    });
});
