import { recordLabel, RECORD_LABEL_JS } from './recordLabel.js';

describe('recordLabel', () => {
    it('should call a record by the first string field of its model that has a value', () => {
        // Arrange
        const fields = { pages: { type: 'number' }, title: { type: 'string' }, author: { type: 'string' } };

        // Act
        const named = recordLabel('r8f3k2', { pages: 412, title: 'Dune', author: 'Herbert' }, fields);
        const untitled = recordLabel('r9a1', { pages: 10, title: '  ', author: 'Le Guin' }, fields);

        // Assert
        expect(named).toBe('Dune');
        expect(untitled).toBe('Le Guin');
    });

    it('should fall back to the first text value without a model, and to the key without text', () => {
        // Arrange
        const record = { count: 3, name: 'Bolt' };

        // Act
        const noModel = recordLabel('k1', record, undefined);
        const noText = recordLabel('k2', { pages: 3 }, { pages: { type: 'number' } });
        const notRecord = recordLabel('k3', 'text', undefined);

        // Assert
        expect(noModel).toBe('Bolt');
        expect(noText).toBe('k2');
        expect(notRecord).toBe('k3');
    });

    it('should be self-contained text the page script can hold', () => {
        // Arrange
        const source = RECORD_LABEL_JS;

        // Act
        const named = source.trim().startsWith('function recordLabel(');

        // Assert: one function declaration, naming nothing it would need imported
        expect(named).toBe(true);
        expect(source).not.toMatch(/\bimport\b|require\(/);
    });
});
