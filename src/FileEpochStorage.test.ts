import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BATCH_FILE, createFileEpochStorage, DataFolderLockedError, LOCK_FILE } from './FileEpochStorage.js';

const closers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
});

const folder = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'epoch-storage-'));
    closers.push(() => rm(dir, { recursive: true, force: true }));
    return dir;
};

const stored = (revision: number, state: Record<string, unknown>) => ({ state: state as never, revision, log: [], applied: [], serial: revision });

describe('createFileEpochStorage', () => {
    it('should finish a batch a crash cut short when it is next made, so a renamed part is never lost', async () => {
        // Arrange
        const dir = await folder();
        const first = createFileEpochStorage({ dataDir: dir });
        await first.save('alice/theme/old', stored(3, { '@part': { id: 'p1' } }), 1);
        const batch = [
            { address: 'alice/theme/new', stored: stored(1, { '@part': { id: 'p1' } }), epoch: 2 },
            { address: 'alice/theme/old', stored: stored(4, {}), epoch: 2 }
        ];
        // the batch was written down, and the process stopped before any namespace of it
        await writeFile(join(dir, BATCH_FILE), JSON.stringify(batch), 'utf8');

        // Act
        const second = createFileEpochStorage({ dataDir: dir });
        const renamed = await second.load('alice/theme/new');
        const emptied = await second.load('alice/theme/old');

        // Assert
        expect(renamed?.state).toEqual({ '@part': { id: 'p1' } });
        expect(emptied?.state).toEqual({});
        expect(await second.addresses('alice/theme/')).toEqual(['alice/theme/new', 'alice/theme/old']);
    });

    it('should refuse a second process on a locked data folder and take over a lock a stopped process left', async () => {
        // Arrange
        const held = await folder();
        const left = await folder();
        await writeFile(join(held, LOCK_FILE), String(process.ppid), 'utf8');
        await writeFile(join(left, LOCK_FILE), '999999999', 'utf8');

        // Act
        const refused = (() => {
            try {
                createFileEpochStorage({ dataDir: held, lock: true });
                return undefined;
            } catch (error) {
                return error;
            }
        })();
        const taken = createFileEpochStorage({ dataDir: left, lock: true });
        const again = createFileEpochStorage({ dataDir: left, lock: true });
        taken.close();

        // Assert
        expect(refused).toBeInstanceOf(DataFolderLockedError);
        expect(again).toBeDefined();
    });
});
