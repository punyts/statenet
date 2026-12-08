import { describe, expect, it } from 'vitest';
import type { ServerWrite } from '@punyts/state-sync/authority';
import { checkRecord } from '@punyts/stateui-app/core';
import type { ModelPart } from '@punyts/stateui-app/core';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import type { PartKind } from '../../domain/partName.js';
import type { UiPart } from '../../domain/UiPart.js';
import { DatasetModels, recordsReason } from './DatasetModels.js';

const HABIT = { fields: { name: { type: 'string' }, done: { type: 'boolean' } } };

describe('DatasetModels', () => {
    it("should prime a dataset's model while a read of its part waits for the authority being started", async () => {
        // Arrange: the dataset's part is read only once its authority has started, and that authority waits for prime,
        // as when a model change reloads a dataset whose namespace is not open on this server
        let started!: () => void;
        const authorityStarted = new Promise<void>((resolve) => (started = resolve));
        const parts = {
            findByName: async (kind: PartKind, name: string) => {
                if (kind === 'data') {
                    await authorityStarted;
                    return { kind, name, body: { model: 'habit', records: {} } } as unknown as UiPart<'data'>;
                }
                return name === 'habit' ? ({ kind, name, body: HABIT } as unknown as UiPart<'models'>) : undefined;
            }
        };
        const models = new DatasetModels(parts as never);
        const reading = models.load('habits');

        // Act
        const primed = await Promise.race([models.prime('habits', 'habit').then(() => 'primed'), new Promise((resolve) => setTimeout(() => resolve('waited'), 1_000))]);
        started();
        await reading;

        // Assert
        expect(primed).toBe('primed');
        expect(models.loaded('habits')).toBe(true);
        expect(Object.keys(models.fields('habits')?.fields ?? {})).toEqual(['name', 'done']);
    });
});

describe('recordsReason', () => {
    const RIG = {
        fields: {
            name: { type: 'string', required: true },
            geometry: { type: 'object', validators: { polyMesh: true } },
            pose: { type: 'object' },
            fromDate: { type: 'date' },
            thruDate: { type: 'date' }
        }
    } as unknown as ModelPart;
    const BASE = '$.data.rigs';

    /** A custom geometry of 4,000 vertices and 3,998 triangles, about 170 KB of JSON; `face` replaces the first face */
    const geometry = (shift: number, face: number[] = [0, 1, 2]) => ({
        kind: 'custom',
        vertices: Array.from({ length: 4_000 }, (_, index) => [index + shift, index * 0.5, 1.2345]),
        faces: [face, ...Array.from({ length: 3_997 }, (_, index) => [index + 1, index + 2, index + 3])]
    });

    /** A store of rigs whose reads copy, as the authority's do, and count the characters each copy took */
    const rigs = (records: JsonObject) => {
        const state = { data: { rigs: records } } as unknown as JsonObject;
        const copied: { path: string; size: number }[] = [];
        const get = (path: string): JsonValue | undefined => {
            const value = path.split('.').slice(1).reduce<JsonValue | undefined>((current, segment) => (isJsonObject(current) ? current[segment] : undefined), state);
            if (value === undefined) return undefined;
            const text = JSON.stringify(value);
            copied.push({ path, size: text.length });
            return JSON.parse(text) as JsonValue;
        };
        return { get, copied };
    };

    it('should rewrite a 4,000-vertex geometry and write a pose without copying the record or the records', () => {
        // Arrange
        const { get, copied } = rigs({ rex: { name: 'Rex', geometry: geometry(0), pose: {} }, ada: { name: 'Ada', geometry: geometry(1) } });
        const writes: ServerWrite[] = [
            { path: `${BASE}.rex.geometry`, op: 'set', value: geometry(2) },
            ...Array.from({ length: 50 }, (_, frame): ServerWrite => ({ path: `${BASE}.rex.pose.head`, op: 'set', value: [frame, 0, 0] }))
        ];

        // Act
        const reasons = writes.map((write) => recordsReason(RIG, 'rigs', BASE, get, [write]));

        // Assert
        expect(reasons.every((reason) => reason === undefined)).toBe(true);
        expect(copied.map((copy) => copy.path)).not.toContain(BASE);
        expect(copied.map((copy) => copy.path)).not.toContain(`${BASE}.rex`);
        expect(copied.map((copy) => copy.path)).not.toContain(`${BASE}.rex.geometry`);
        expect(Math.max(...copied.map((copy) => copy.size))).toBeLessThan(100);
    });

    it('should refuse a field write that leaves a record invalid with the message a whole check gives', () => {
        // Arrange
        const { get } = rigs({ rex: { name: 'Rex', geometry: geometry(0) } });
        const broken = geometry(2, [0, 1, 4_000]);
        const whole = checkRecord(RIG, { name: 'Rex', geometry: broken } as never, 'rex').map((error) => error.message).join('; ');

        // Act
        const reason = recordsReason(RIG, 'rigs', BASE, get, [{ path: `${BASE}.rex.geometry`, op: 'set', value: broken }]);
        const unknown = recordsReason(RIG, 'rigs', BASE, get, [{ path: `${BASE}.rex.tail`, op: 'set', value: 1 }]);
        const dates = recordsReason(RIG, 'rigs', BASE, get, [
            { path: `${BASE}.rex.fromDate`, op: 'set', value: '2026-12-07' },
            { path: `${BASE}.rex.thruDate`, op: 'set', value: '2026-12-01' }
        ]);

        // Assert
        expect(whole).not.toBe('');
        expect(reason).toBe(whole);
        expect(unknown).toBe('Field "tail" of record "rex" does not fit its model: is not a field of the model');
        expect(dates).toBe('Field "thruDate" of record "rex" does not fit its model: is before fromDate');
    });

    it('should check a record whole when a field write makes it', () => {
        // Arrange
        const { get, copied } = rigs({});

        // Act
        const reason = recordsReason(RIG, 'rigs', BASE, get, [{ path: `${BASE}.rex.pose`, op: 'set', value: {} }]);

        // Assert
        expect(reason).toBe('Field "name" of record "rex" does not fit its model: is required');
        expect(copied).toEqual([]);
    });
});
