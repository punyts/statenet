import { describe, expect, it } from 'vitest';
import { componentNames, partReferences } from './partReferences.js';
import type { UiPartBodies } from './UiPart.js';

const PATTERN = Object.freeze({
    kind: 'screen',
    tree: Object.freeze({ component: 'stack', children: Object.freeze([Object.freeze({ component: 'card' }), Object.freeze({ component: 'card' })]) })
}) as unknown as UiPartBodies['patterns'];

describe('partReferences', () => {
    it('should find the components of a pattern tree once each, through arrays, each also as an asset', () => {
        // Act, Assert
        expect(partReferences('patterns', PATTERN)).toEqual([
            { kind: 'components', name: 'stack' },
            { kind: 'assets', name: 'stack' },
            { kind: 'components', name: 'card' },
            { kind: 'assets', name: 'card' }
        ]);
    });

    it('should give nothing for kinds that name no parts and for bodies that do not read as their kind', () => {
        // Act, Assert
        expect(partReferences('themes', { tokens: {} } as UiPartBodies['themes'])).toEqual([]);
        expect(partReferences('models', { fields: {} } as UiPartBodies['models'])).toEqual([]);
        expect(partReferences('data', { records: {} } as UiPartBodies['data'])).toEqual([]);
        expect(partReferences('logic', { needs: 'x' } as unknown as UiPartBodies['logic'])).toEqual([]);
        expect(partReferences('apps', { uses: { themes: 'store', data: { a: 1 } } } as unknown as UiPartBodies['apps'])).toEqual([]);
    });

    it('should not take a component key that holds no string as a name', () => {
        // Act, Assert
        expect(componentNames({ component: 3, children: { a: { component: 'text' } } })).toEqual(['text']);
    });
});

describe('partReferences of a bundle', () => {
    it('should name every part a bundle names, by kind, and never a bundle', () => {
        // Arrange
        const bundle = {
            title: 'Orders',
            summary: 'Customer orders',
            sources: [],
            parts: { models: ['business.order.order'], references: ['business.order.status'], data: ['business.order.orders'], bundles: ['business.party.bundle'] }
        } as unknown as UiPartBodies['bundles'];

        // Act
        const refs = partReferences('bundles', bundle);

        // Assert
        expect(refs).toEqual([
            { kind: 'models', name: 'business.order.order' },
            { kind: 'references', name: 'business.order.status' },
            { kind: 'data', name: 'business.order.orders' }
        ]);
    });
});
