import type { ComponentLibrary } from '@punyts/stateui-app/core';
import { componentPreviews, componentSettings, inertNode, MOST_PREVIEWS, previewNames, showcaseExamples } from './componentPreviews.js';
import type { PreviewSources } from './componentPreviews.js';

const ROOT_SHAPE = { properties: {}, events: [], commands: {}, slots: {} };
const LIBRARY = {
    panel: { tier: 'root', tag: 'ui-panel', shape: ROOT_SHAPE },
    text: { tier: 'root', tag: 'ui-text', shape: ROOT_SHAPE },
    rect: { tier: 'shape', shape: {} }
} as unknown as ComponentLibrary;
const SHAPES = {
    panel: { properties: { bordered: { type: 'boolean', default: false, description: 'A border' }, padding: { type: 'string', values: ['md', 'none'], default: 'md' }, count: { type: 'number', runtime: true }, content: { type: 'node' } } },
    text: { properties: { _text: { type: 'string', default: '' } } }
};
const OWN: Record<string, Record<string, unknown>> = {
    'price-card': { tree: { component: 'panel', children: { label: { component: 'price-label' } } }, exposes: [{ path: 'children.label.children.amount._text', description: 'the amount' }] },
    'price-label': { tree: { component: 'panel', children: { amount: { component: 'text', _text: '9 €' } } } },
    'blog-box': { tree: { component: 'panel' }, app: 'blog' }
};

const sources = (): PreviewSources => ({
    library: LIBRARY,
    shapes: SHAPES,
    examples: async () => ({ panel: { component: 'panel', bordered: true, on: { press: [] }, '<-hidden': '$.data.x', children: { t: { component: 'text', _text: '{{ $.data.name }}' } } } }),
    own: async (name) => OWN[name],
    universal: async (name) => (name === 'universal.frame' ? { tree: { component: 'panel', padding: 'none' } } : undefined)
});

describe('componentPreviews', () => {
    it('should take the names as a JSON list, each once, of at most the most previews', () => {
        // Arrange
        const many = JSON.stringify(Array.from({ length: MOST_PREVIEWS + 5 }, (_, index) => `c${index}`));

        // Act
        const names = previewNames(JSON.stringify(['panel', 'panel', 'price-card', 7, 'no spaces']));

        // Assert
        expect(names).toEqual(['panel', 'price-card']);
        expect(previewNames(many)).toHaveLength(MOST_PREVIEWS);
        expect(previewNames('not json')).toEqual([]);
        expect(previewNames(null)).toEqual([]);
    });

    it('should make a node inert: no events, names, links, own maps or state text, and no placement at the top', () => {
        // Arrange
        const node = { component: 'panel', placement: { x: '0px' }, on: { press: [] }, '@id': 'p', '<-hidden': '$.data.x', 'own:rows': {}, children: { t: { component: 'text', _text: 'Hi {{ $.data.name }}', placement: { grow: 1 } } } };

        // Act
        const inert = inertNode(node);

        // Assert
        expect(inert).toEqual({ component: 'panel', children: { t: { component: 'text', _text: '', placement: { grow: 1 } } } });
    });

    it('should take each built-in example from the showcase app, the child of its card that is the component', () => {
        // Arrange
        const showcase = { screens: { forms: { root: { children: { content: { children: { button: { component: 'card', children: { heading: { component: 'text' }, example: { component: 'button', _title: 'Buy' } } }, heading: { component: 'text' } } } } } } } };

        // Act
        const examples = showcaseExamples(showcase);

        // Assert
        expect(examples).toEqual({ button: { component: 'button', _title: 'Buy' } });
    });

    it('should draw a built-in from its example and a composed component resolved, nested ones too, leaving out shapes, unknown names and another app\'s components', async () => {
        // Arrange
        const names = ['panel', 'price-card', 'universal.frame', 'rect', 'nothing'];

        // Act
        const previews = await componentPreviews(names, sources());

        // Assert
        expect(Object.keys(previews)).toEqual(['panel', 'price-card', 'universal.frame']);
        expect(previews['panel']).toMatchObject({ component: 'panel', bordered: true, children: { t: { component: 'text', _text: '' } } });
        expect(JSON.stringify(previews['panel'])).not.toContain('<-');
        expect(JSON.stringify(previews['price-card'])).toContain('9 €');
        expect(JSON.stringify(previews['price-card'])).not.toContain('price-label');
        expect(previews['universal.frame']).toMatchObject({ component: 'panel', padding: 'none' });
    });

    it('should give a built-in\'s settable properties and a composed component\'s exposed paths as settings', async () => {
        // Arrange
        const all = sources();
        const previews = await componentPreviews(['panel', 'price-card'], all);

        // Act
        const panel = await componentSettings('panel', previews['panel'], all);
        const card = await componentSettings('price-card', previews['price-card'], all);

        // Assert
        expect(Object.values(panel).map((setting) => [setting.path, setting.kind, setting.value])).toEqual([['bordered', 'boolean', true], ['padding', 'choice', 'md']]);
        expect(panel['s1']).toMatchObject({ options: { md: { _label: 'md' }, none: { _label: 'none' } }, notChoice: false, notBoolean: true });
        expect(Object.values(card).map((setting) => [setting.path, setting.kind, setting.label])).toEqual([['children.label.children.amount._text', 'text', 'Text']]);
    });
});
