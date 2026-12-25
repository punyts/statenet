import { drawnDocument } from './drawWrite.js';

const document = {
    app: { component: 'appFrame' },
    screens: { home: { title: 'Home', root: { component: 'panel', children: { title: { component: 'text', _text: 'Hi' } } } } }
};

describe('a node write drawn before the server answers', () => {
    it("should apply a write's operations to its screen's tree, name the node an add made, and leave the document given as it was", () => {
        // Act
        const drawn = drawnDocument(document, [
            { op: 'set', path: '$.screens.home.children.title._text', value: 'Hello' },
            { op: 'add', path: '$.screens.home', key: 'go', value: { component: 'button', _label: 'Go' } }
        ]);

        // Assert
        expect(drawn?.document).toEqual({
            app: { component: 'appFrame' },
            screens: { home: { title: 'Home', root: { component: 'panel', children: { title: { component: 'text', _text: 'Hello' }, go: { component: 'button', _label: 'Go' } } } } }
        });
        expect(drawn?.added).toEqual(['$.screens.home.children.go']);
        expect(document.screens.home.root.children.title._text).toBe('Hi');
    });

    it('should draw nothing for a write over two trees, of a screen the document lacks, or that does not apply', () => {
        // Act
        const twoTrees = drawnDocument(document, [
            { op: 'set', path: '$.screens.home.children.title._text', value: 'A' },
            { op: 'set', path: '$.app._title', value: 'B' }
        ]);
        const missing = drawnDocument(document, [{ op: 'set', path: '$.screens.other.children.title._text', value: 'A' }]);
        const refused = drawnDocument(document, [{ op: 'add', path: '$.screens.home.children.nothing', value: { component: 'text' } }]);

        // Assert
        expect([twoTrees, missing, refused]).toEqual([undefined, undefined, undefined]);
    });
});
