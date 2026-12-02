import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileStreamStore, sourceOf, STREAM_GRACE_MS, streamIndexKey } from '../../../index.js';
import type { StreamStore } from '../../../index.js';
import type { EpochStorage } from '@punyts/state-sync/authority';
import { StreamCollection } from './StreamCollection.js';

const OWNER = '7';

/** An epoch storage in memory, for the index alone */
function memoryStorage(): EpochStorage {
    const saved = new Map<string, unknown>();
    return {
        load: async (address: string) => saved.get(address) as never,
        save: async (address: string, stored: unknown) => {
            saved.set(address, stored);
        }
    } as unknown as EpochStorage;
}

const silent = { info: () => undefined };

describe('StreamCollection', () => {
    let dir = '';
    let store: StreamStore;

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'stream-collection-'));
        store = createFileStreamStore(dir);
    });

    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
    });

    it('should remove a stream no record held for the grace, and keep one a record holds', async () => {
        // Arrange
        const kept = await store.put(OWNER, new Uint8Array([1, 2, 3]), 100);
        const dropped = await store.put(OWNER, new Uint8Array([4, 5, 6]), 100);
        if (kept.kind !== 'stored' || dropped.kind !== 'stored') throw new Error('stored');
        const states = [{ data: { photo: { type: 'image/png', size: 3, source: sourceOf(kept.hash) } } }];
        let now = Date.now();
        const collection = new StreamCollection(store, OWNER, memoryStorage(), { states: async () => states }, silent, () => now);
        await collection.sweep();

        // Act
        now += 2 * STREAM_GRACE_MS;
        await collection.sweep();

        // Assert
        expect((await store.list(OWNER)).map((stream) => stream.hash)).toEqual([kept.hash]);
        expect(Object.keys(await collection.index())).toEqual([streamIndexKey(kept.hash)]);
    });

    it('should keep the references it last collected and remove nothing when the states cannot be listed', async () => {
        // Arrange
        const put = await store.put(OWNER, new Uint8Array([1, 2, 3]), 100);
        if (put.kind !== 'stored') throw new Error('stored');
        let listed = true;
        let now = Date.now();
        const states = [{ a: { type: 'image/png', size: 3, source: sourceOf(put.hash) } }, { b: { type: 'image/png', size: 3, source: sourceOf(put.hash) } }];
        const collection = new StreamCollection(store, OWNER, memoryStorage(), { states: async () => (listed ? states : undefined) }, silent, () => now);
        await collection.sweep();

        // Act
        listed = false;
        now += 2 * STREAM_GRACE_MS;
        await collection.sweep();

        // Assert
        expect((await collection.index())[streamIndexKey(put.hash)]).toEqual({ size: 3, type: 'image/png', references: 2 });
        expect(await store.list(OWNER)).toHaveLength(1);
    });

    it('should not sweep while another server holds the owner\'s streams', async () => {
        // Arrange
        const put = await store.put(OWNER, new Uint8Array([1, 2, 3]), 100);
        if (put.kind !== 'stored') throw new Error('stored');
        const held: StreamStore = { ...store, list: store.list.bind(store), remove: store.remove.bind(store), cleanUp: store.cleanUp.bind(store), exclusive: async () => undefined };
        const collection = new StreamCollection(held, OWNER, memoryStorage(), { states: async () => [] }, silent, () => Date.now() + 2 * STREAM_GRACE_MS);

        // Act
        await collection.sweep();

        // Assert
        expect(await store.list(OWNER)).toHaveLength(1);
        expect(await collection.index()).toEqual({});
    });
});
