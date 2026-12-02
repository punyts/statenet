import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileUiErrorLog } from './FileUiErrorLog.js';
import { KeyedLock } from './KeyedLock.js';
import { MAX_PREVIEW_ERRORS } from '../../domain/limits.js';
import { PartFolders } from './PartFolders.js';
import { writeFileAtomic } from './atomicFile.js';

let dir: string;
let folders: PartFolders;
let lock: KeyedLock;
/** The ids of the apps the owner has */
let apps: Set<string>;
const appStored = async (appId: string): Promise<boolean> => apps.has(appId);

/** Makes an app of the owner and returns its id, which names the side folder of its files and errors */
async function createApp(): Promise<string> {
    const id = randomUUID();
    apps.add(id);
    return id;
}

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'stateui-mcp-'));
    folders = new PartFolders(dir);
    lock = new KeyedLock();
    apps = new Set();
});

afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
});

describe('writeFileAtomic', () => {
    it('should replace the content and leave no temporary file behind', async () => {
        const target = join(dir, 'a', 'value.json');

        await writeFileAtomic(target, '1');
        await writeFileAtomic(target, '2');

        expect(await readFile(target, 'utf8')).toBe('2');
        expect(await readdir(join(dir, 'a'))).toEqual(['value.json']);
    });

    it('should never show a reader a half-written file while writes race', async () => {
        const target = join(dir, 'race.json');
        const big = (n: number): string => JSON.stringify({ n, filler: 'x'.repeat(200_000) });
        await writeFileAtomic(target, big(0));

        const writes = Array.from({ length: 20 }, (_, n) => writeFileAtomic(target, big(n)));
        const reads = Array.from({ length: 40 }, async () => JSON.parse(await readFile(target, 'utf8')) as { n: number });
        await Promise.all(writes);
        const seen = await Promise.all(reads);

        expect(seen.every((value) => typeof value.n === 'number')).toBe(true);
        expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    });
});

describe('PartFolders', () => {
    it('should refuse an id that is not a UUID', () => {
        expect(() => folders.dir('../escape')).toThrow('UUID');
        expect(() => folders.dir('..')).toThrow('UUID');
    });
});

describe('FileUiErrorLog', () => {
    it('should keep the newest errors up to the cap, oldest first', async () => {
        const id = await createApp();
        const log = new FileUiErrorLog(folders, lock, appStored);

        for (let n = 0; n < MAX_PREVIEW_ERRORS + 5; n++) await log.append(id, { code: 'SUI-RUN-BINDING', message: `e${n}` });

        const kept = await log.list(id);
        expect(kept).toHaveLength(MAX_PREVIEW_ERRORS);
        expect(kept[0]?.message).toBe('e5');
        expect(kept.at(-1)?.message).toBe(`e${MAX_PREVIEW_ERRORS + 4}`);
    });

    it('should keep only the errors of the view load a view rendered from', async () => {
        // Arrange
        const id = await createApp();
        const log = new FileUiErrorLog(folders, lock, appStored);
        await log.append(id, { code: 'A', message: 'no source' });
        await log.append(id, { code: 'B', message: 'other view' }, { viewId: 'v2', load: 5 });
        await log.append(id, { code: 'C', message: 'first load' }, { viewId: 'v1', load: 1 });
        await log.append(id, { code: 'D', message: 'second load' }, { viewId: 'v1', load: 2 });

        // Act
        const kept = await log.keepFrom(id, { viewId: 'v1', load: 2 });

        // Assert
        expect(kept).toBe(true);
        expect((await log.list(id)).map((error) => error.code)).toEqual(['D']);
    });

    it('should read a log written before errors kept their source', async () => {
        const id = await createApp();
        await writeFileAtomic(folders.errorsFile(id), JSON.stringify([{ code: 'OLD', message: 'm' }]));
        const log = new FileUiErrorLog(folders, lock, appStored);

        expect(await log.list(id)).toEqual([{ code: 'OLD', message: 'm' }]);
        await log.keepFrom(id, { viewId: 'v1', load: 1 });
        expect(await log.list(id)).toEqual([]);
    });

    it('should not create a folder for an app that does not exist', async () => {
        const log = new FileUiErrorLog(folders, lock, appStored);

        expect(await log.append('11111111-1111-4111-8111-111111111111', { code: 'X', message: 'm' })).toBe(false);
        expect(await readdir(dir)).toEqual([]);
    });
});
