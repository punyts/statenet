import { describe, expect, it } from 'vitest';
import { patternModels, treeOf } from './partAppCheck.js';
import type { PatternCatalog, PatternEntry } from './ports/PatternCatalog.js';
import type { JsonObject } from '../domain/JsonValue.js';

const CHECKOUT: PatternEntry = Object.freeze({
    name: 'checkout',
    kind: 'screen',
    summary: 'Pay for the bag',
    purposes: ['checkout'],
    tree: Object.freeze({
        component: 'panel',
        _title: 'Checkout',
        children: Object.freeze({ pay: Object.freeze({ component: 'button', _label: 'Pay' }) })
    }),
    slots: Object.freeze({ extras: Object.freeze({ path: 'children', description: 'More views beside the button' }) }),
    params: Object.freeze({
        title: Object.freeze({ type: 'string', default: 'Checkout', paths: Object.freeze(['_title', 'children.pay._label']), description: 'The heading' })
    })
}) as unknown as PatternEntry;

/** Splits no look values: the pattern's tree as it is */
const AS_GIVEN = { suggestThemed: (tree: JsonObject) => tree };

const PATTERNS: PatternCatalog = Object.freeze({
    get: (name: string) => (name === CHECKOUT.name ? CHECKOUT : undefined),
    names: () => [CHECKOUT.name],
    search: () => ({ results: [], weak: true }),
    preset: () => undefined,
    presets: () => [],
    facets: () => [],
    entries: () => [CHECKOUT]
});

describe('treeOf', () => {
    it('should give a node tree as it is, with no slots', () => {
        // Arrange
        const node = Object.freeze({ component: 'panel' });

        // Act
        const outcome = treeOf({ node }, PATTERNS, '$.screens.pay', AS_GIVEN);

        // Assert
        expect(outcome).toEqual({ kind: 'tree', tree: node, slots: [] });
    });

    it('should copy the tree of a pattern with its defaults and give the slots as node paths in the app', () => {
        // Act
        const outcome = treeOf({ pattern: 'checkout' }, PATTERNS, '$.screens.pay', AS_GIVEN);

        // Assert
        expect(outcome).toEqual({
            kind: 'tree',
            tree: { component: 'panel', _title: 'Checkout', children: { pay: { component: 'button', _label: 'Checkout' } } },
            slots: [{ name: 'extras', path: '$.screens.pay.children', description: 'More views beside the button' }]
        });
        expect(outcome.kind === 'tree' && outcome.tree).not.toBe(CHECKOUT.tree);
    });

    it('should write a param value at every path of the param', () => {
        // Act
        const outcome = treeOf({ pattern: 'checkout', params: { title: 'Pay now' } }, PATTERNS, '$.screens.pay', AS_GIVEN);

        // Assert
        expect(outcome.kind === 'tree' && outcome.tree).toEqual({
            component: 'panel',
            _title: 'Pay now',
            children: { pay: { component: 'button', _label: 'Pay now' } }
        });
    });

    it('should refuse an unknown pattern with the nearest names', () => {
        // Act
        const unknown = treeOf({ pattern: 'chekout' }, PATTERNS, '$.screens.pay', AS_GIVEN);

        // Assert
        expect(unknown).toEqual({ kind: 'unknown-pattern', pattern: 'chekout', nearest: ['checkout'] });
    });

    it('should refuse an unknown param and a value of the wrong type, naming each param', () => {
        // Act
        const outcome = treeOf({ pattern: 'checkout', params: { title: 3, colour: 'red' } }, PATTERNS, '$.screens.pay', AS_GIVEN);

        // Assert
        expect(outcome.kind).toBe('pattern-params');
        expect(outcome.kind === 'pattern-params' && outcome.problems.map((problem) => problem.param).sort()).toEqual(['colour', 'title']);
    });
});

describe('patternModels', () => {
    it('should read a binding as its dataset model\'s fields, a code field with its reference\'s codes', async () => {
        // Arrange
        const bodies: Record<string, unknown> = {
            'data/runs': { model: 'run', records: {} },
            'models/run': { fields: { number: { type: 'string', label: 'Number', required: true }, status: { type: 'code', reference: 'runStatus', label: 'Status' } } },
            'references/runStatus': { values: { planned: { label: 'Planned' }, done: { label: 'Done' } } }
        };
        const parts = { findByName: async (kind: string, name: string) => (bodies[`${kind}/${name}`] === undefined ? undefined : { body: bodies[`${kind}/${name}`] }) };

        // Act
        const models = await patternModels(parts as never, { productionRuns: { dataset: 'runs' } });

        // Assert
        expect(models('$.data.productionRuns.mo1')).toEqual({ fields: {
            number: { type: 'string', label: 'Number', required: true },
            status: { type: 'code', label: 'Status', codes: { planned: 'Planned', done: 'Done' } }
        } });
        expect(models('$.data.other')).toBeUndefined();
    });
});
