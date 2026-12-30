import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BYTES_GRACE_MS, ByteTier } from '@punyts/state-sync/authority';
import type { ByteStore } from '@punyts/state-sync/authority';
import { createFileByteStore } from '../../../index.js';
import { ByteCollection } from './ByteCollection.js';

const OWNER = '7';

const silent = { info: () => undefined };

describe('ByteCollection', () => {
    let dir = '';
    let store: ByteStore;

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'byte-collection-'));
        store = createFileByteStore(dir);
    });

    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
    });

    it('should remove bytes no reference held for the grace, and keep bytes a reference holds', async () => {
        // Arrange
        const kept = await store.put(OWNER, new Uint8Array([1, 2, 3]), 100);
        const dropped = await store.put(OWNER, new Uint8Array([4, 5, 6]), 100);
        if (kept.kind !== 'stored' || dropped.kind !== 'stored') throw new Error('stored');
        const states = [{ data: { photo: { type: 'image/png', codec: '', size: 3, segments: { s0: { at: 0, bytes: { '@bytes': kept.hash, size: 3 } } } } } }];
        let now = Date.now();
        const tier = new ByteTier(store);
        await tier.load(OWNER);
        const collection = new ByteCollection(store, tier, OWNER, { states: async () => states }, silent, () => now);
        await collection.sweep();

        // Act
        now += 2 * BYTES_GRACE_MS;
        await collection.sweep();

        // Assert
        expect((await store.list(OWNER)).map((bytes) => bytes.hash)).toEqual([kept.hash]);
        expect(tier.knows(OWNER, dropped.hash)).toBe(false);
    });

    it('should remove nothing when the storage cannot list every state', async () => {
        // Arrange
        const put = await store.put(OWNER, new Uint8Array([7, 8, 9]), 100);
        if (put.kind !== 'stored') throw new Error('stored');
        let now = Date.now();
        const collection = new ByteCollection(store, new ByteTier(store), OWNER, { states: async () => undefined }, silent, () => now);
        await collection.sweep();

        // Act
        now += 2 * BYTES_GRACE_MS;
        await collection.sweep();

        // Assert
        expect(await store.list(OWNER)).toHaveLength(1);
    });

    it('should not schedule a sweep where the storage says another process sweeps', async () => {
        // Arrange
        vi.useFakeTimers();
        let read = 0;
        const collection = new ByteCollection(store, new ByteTier(store), OWNER, { sweeps: false, states: async () => (read++, []) }, silent);

        // Act
        collection.schedule();
        await vi.advanceTimersByTimeAsync(10_000);
        vi.useRealTimers();

        // Assert
        expect(read).toBe(0);
    });
});
