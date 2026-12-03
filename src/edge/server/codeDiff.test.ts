import { CodeRefusal, MOST_OPERATIONS, batches, codePath, componentsOf, logicOperations, modelOperations, themeOperations, treeOperations } from './codeDiff.js';

describe('treeOperations', () => {
    it('should set each changed value and remove each removed key, deepest first', () => {
        // Arrange
        const before = { component: 'panel', children: { a: { component: 'text', _text: 'Hi' }, b: { component: 'button' } } };
        const after = { component: 'panel', children: { a: { component: 'text', _text: 'Hello' }, c: { component: 'badge' } } };

        // Act
        const operations = treeOperations(before, after);

        // Assert
        expect(operations).toEqual([
            { op: 'remove', path: 'root.children.b' },
            { op: 'set', path: 'root.children.a._text', value: 'Hello' },
            { op: 'set', path: 'root.children.c', value: { component: 'badge' } }
        ]);
    });

    it('should set an object whole when its keys were reordered, and write nothing for the same tree', () => {
        // Arrange
        const before = { children: { a: { component: 'text' }, b: { component: 'text' } } };
        const after = { children: { b: { component: 'text' }, a: { component: 'text' } } };

        // Act
        const operations = treeOperations(before, after);

        // Assert
        expect(operations).toEqual([{ op: 'set', path: 'root.children', value: after.children }]);
        expect(treeOperations(before, before)).toEqual([]);
    });

    it('should take the difference at a higher level when it would be more than one write holds', () => {
        // Arrange
        const many = (text: string): Record<string, { _text: string }> => Object.fromEntries(Array.from({ length: MOST_OPERATIONS + 5 }, (_, index) => [`n${index}`, { _text: text }]));
        const before = { children: many('a') };
        const after = { children: many('b') };

        // Act
        const operations = treeOperations(before, after);

        // Assert
        expect(operations.length).toBeLessThanOrEqual(MOST_OPERATIONS);
        expect(operations).toEqual([{ op: 'set', path: 'root.children', value: after.children }]);
    });
});

describe('logicOperations, themeOperations and modelOperations', () => {
    it('should set changed and new units and remove gone ones, and refuse a key logic does not have', () => {
        // Arrange
        const before = { rules: { a: { when: 'x' }, b: { when: 'y' } } };
        const after = { rules: { a: { when: 'z' } }, computes: { c: { value: '1' } } };

        // Act
        const items = logicOperations(before, after);

        // Assert
        expect(items).toEqual([
            { op: 'remove', unit: 'rules.b' },
            { op: 'set', unit: 'rules.a', value: { when: 'z' } },
            { op: 'set', unit: 'computes.c', value: { value: '1' } }
        ]);
        expect(() => logicOperations(before, { nope: {} })).toThrow(CodeRefusal);
    });

    it('should write a theme token by token and an overlay added, removed or of another kind', () => {
        // Arrange
        const before = { tokens: { color: { accent: { base: '#111' } }, radius: { sm: '2px' } }, overlays: { dark: { kind: 'mode', tokens: { color: { text: { base: '#fff' } } } }, gone: { kind: 'brand', tokens: {} } } };
        const after = { tokens: { color: { accent: { base: '#222' } } }, overlays: { dark: { kind: 'mode', tokens: { color: { text: { base: '#eee' } } } }, calm: { kind: 'motion', tokens: { motion: { fast: '0ms' } } } } };

        // Act
        const items = themeOperations(before, after);

        // Assert
        expect(items).toEqual([
            { op: 'remove', path: 'radius' },
            { op: 'set', path: 'color.accent.base', value: '#222' },
            { op: 'remove-overlay', overlay: 'gone' },
            { op: 'set', path: 'color.text.base', value: '#eee', overlay: 'dark' },
            { op: 'add-overlay', overlay: 'calm', kind: 'motion' },
            { op: 'set', path: 'motion.fast', value: '0ms', overlay: 'calm' }
        ]);
    });

    it('should write a model field by field, its subtypes and the header keys that changed', () => {
        // Arrange
        const before = { summary: 'A', fields: { name: { type: 'string' }, age: { type: 'number' } }, subtypes: { old: { fields: {} } } };
        const after = { summary: 'B', fields: { name: { type: 'string', required: true } }, subtypes: { pro: { summary: 'Pro', fields: { level: { type: 'number' } } } } };

        // Act
        const written = modelOperations(before, after);

        // Assert
        expect(written.header).toEqual({ summary: 'B' });
        expect(written.operations).toEqual([
            { op: 'remove', field: 'age' },
            { op: 'set', field: 'name', type: 'string', required: true },
            { op: 'removeSubtype', subtype: 'old' },
            { op: 'subtype', subtype: 'pro', summary: 'Pro' },
            { op: 'set', field: 'level', subtype: 'pro', type: 'number' }
        ]);
    });
});

describe('batches, componentsOf and codePath', () => {
    it('should cut operations into writes, name the components a tree places and map an error path into the part', () => {
        // Arrange and Act
        const cut = batches(Array.from({ length: MOST_OPERATIONS * 2 + 1 }, (_, index) => index));
        const components = componentsOf({ component: 'panel', children: { a: { component: 'myCard' } } });

        // Assert
        expect(cut.map((batch) => batch.length)).toEqual([MOST_OPERATIONS, MOST_OPERATIONS, 1]);
        expect([...components]).toEqual(['panel', 'myCard']);
        expect(codePath('$.screens.home.root.children.a', ['$.screens.home'])).toBe('$.root.children.a');
        expect(codePath('$.screens.other.root', ['$.screens.home'])).toBeUndefined();
        expect(codePath('$.screens.home.children.a', ['$.screens.home'], true)).toBe('$.root.children.a');
        expect(codePath('$.screens.home.title', ['$.screens.home'], true)).toBe('$.title');
        expect(codePath('$.screens.home', ['$.screens.home'], true)).toBe('$.root');
        expect(codePath('$.logic', ['$.logic'])).toBe('$');
    });
});
