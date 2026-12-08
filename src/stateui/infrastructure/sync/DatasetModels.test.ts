import { describe, expect, it } from 'vitest';
import type { PartKind } from '../../domain/partName.js';
import type { UiPart } from '../../domain/UiPart.js';
import { DatasetModels } from './DatasetModels.js';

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
