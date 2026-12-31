import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileObjectStore } from './FileObjectStore.js';

describe('createFileObjectStore', () => {
    let root: string;

    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'file-object-store-'));
    });

    afterEach(async () => {
        await rm(root, { recursive: true, force: true });
    }, 120_000);

    it('should list the keys that start with a prefix, whole segment or not', async () => {
        // Arrange
        const store = createFileObjectStore(root);
        for (const key of ['a/b/c', 'a/bc', 'ab/x', 'z']) await store.put(key, new Uint8Array([1]));

        // Act
        const partial = await store.list('a/b');
        const folder = await store.list('a/');
        const all = await store.list('');

        // Assert
        expect(partial.map((each) => each.key)).toEqual(['a/b/c', 'a/bc']);
        expect(folder.map((each) => each.key)).toEqual(['a/b/c', 'a/bc']);
        expect(all.map((each) => each.key)).toEqual(['a/b/c', 'a/bc', 'ab/x', 'z']);
    });

    it('should list a folder holding more files than one call can take as arguments', async () => {
        // Arrange
        const store = createFileObjectStore(root);
        const count = 130_000;
        const { mkdir, writeFile } = await import('node:fs/promises');
        await mkdir(join(root, 'many', 'deep'), { recursive: true });
        for (let start = 0; start < count; start += 1000) {
            await Promise.all(Array.from({ length: Math.min(1000, count - start) }, (_, index) => writeFile(join(root, 'many', 'deep', `f${start + index}`), '')));
        }

        // Act
        const listed = await store.list('many/');

        // Assert
        expect(listed).toHaveLength(count);
    }, 120_000);
});
