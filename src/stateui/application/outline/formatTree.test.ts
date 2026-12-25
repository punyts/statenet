import { formatTree } from './formatTree.js';
import type { JsonObject } from '../../domain/JsonValue.js';

describe('formatTree', () => {
    it('should end a node line with the themed values it leaves unset, given the nodes above it', () => {
        // Arrange
        const root: JsonObject = { component: 'form', titlePosition: 'left', children: { name: { component: 'textField' } } };
        const seen: number[] = [];

        // Act
        const tree = formatTree({
            root,
            rootKey: 'form',
            rootPath: '$.screens.home',
            depth: undefined,
            paths: false,
            themed: (node, above) => {
                seen.push(above.length);
                return node['component'] === 'textField' ? [{ name: 'titlePosition', value: 'left', from: 'ancestor' }] : [];
            }
        });

        // Assert
        expect(tree.text).toBe('- form (form)\n  * name (textField) [titlePosition="left" ancestor]');
        expect(seen).toEqual([0, 1]);
    });
});
