import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BYTES_GRACE_MS, readAll } from '@punyts/state-sync/authority';
import type { ByteStore } from '@punyts/state-sync/authority';
import { collectBytes } from './collection.js';
import { createFileByteStore } from './FileByteStore.js';
import { importCsv, importedJsonProblem, importParagraphs, importText, parseCsv } from './textImport.js';

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
    for (const close of closers.splice(0)) await close();
});

const fileStore = async (): Promise<{ store: ByteStore; dir: string }> => {
    const dir = await mkdtemp(join(tmpdir(), 'bytes-'));
    closers.push(() => rm(dir, { recursive: true, force: true }));
    return { store: createFileByteStore(dir), dir };
};

const usageOf = async (store: ByteStore, owner: string): Promise<number> => (await store.list(owner)).reduce((sum, stored) => sum + stored.size, 0);

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

async function* chunked(data: Uint8Array, size: number): AsyncIterable<Uint8Array> {
    for (let offset = 0; offset < data.length; offset += size) yield data.subarray(offset, offset + size);
}

describe('file byte store', () => {
    it('should put, stat, read and list bytes by owner and hash', async () => {
        // Arrange
        const { store } = await fileStore();
        const data = bytes('hello streams');

        // Act
        const put = await store.put('1000000001', chunked(data, 3), 100);

        // Assert
        expect(put).toMatchObject({ kind: 'stored', hash: sha(data), size: data.length, created: true });
        expect((await store.stat('1000000001', sha(data)))?.size).toBe(data.length);
        expect(new TextDecoder().decode(await readAll((await store.open('1000000001', sha(data)))!))).toBe('hello streams');
        expect((await store.list('1000000001')).map((stream) => stream.hash)).toEqual([sha(data)]);
        expect(await store.list('1000000002')).toEqual([]);
        expect(await store.open('1000000002', sha(data))).toBeUndefined();
    });

    it('should read a range, both ends included', async () => {
        // Arrange
        const { store } = await fileStore();
        const put = await store.put('7', bytes('0123456789'), 100);
        const hash = put.kind === 'stored' ? put.hash : '';

        // Act
        const range = await readAll((await store.open('7', hash, { start: 2, end: 5 }))!);

        // Assert
        expect(new TextDecoder().decode(range)).toBe('2345');
    });

    it('should keep the same bytes once and answer created false the second time', async () => {
        // Arrange
        const { store, dir } = await fileStore();
        await store.put('7', bytes('same'), 100);

        // Act
        const again = await store.put('7', bytes('same'), 100);

        // Assert
        expect(again).toMatchObject({ kind: 'stored', created: false });
        expect(await store.list('7')).toHaveLength(1);
        expect(await usageOf(store, '7')).toBe(4);
        expect(await readdir(join(dir, '7', 'tmp'))).toEqual([]);
    });

    it('should keep nothing of bytes over the limit or of an empty one', async () => {
        // Arrange
        const { store, dir } = await fileStore();

        // Act
        const large = await store.put('7', chunked(new Uint8Array(50), 10), 20);
        const empty = await store.put('7', new Uint8Array(0), 20);

        // Assert
        expect(large).toEqual({ kind: 'too-large' });
        expect(empty).toEqual({ kind: 'empty' });
        expect(await store.list('7')).toEqual([]);
        expect(await readdir(join(dir, '7', 'tmp'))).toEqual([]);
    });

    it('should remove bytes and refuse an owner or hash that is not a safe name', async () => {
        // Arrange
        const { store } = await fileStore();
        const put = await store.put('7', bytes('gone'), 100);
        const hash = put.kind === 'stored' ? put.hash : '';

        // Act
        const removed = await store.remove('7', hash);

        // Assert
        expect(removed).toBe(true);
        expect(await store.remove('7', hash)).toBe(false);
        await expect(store.open('../7', hash)).rejects.toThrow();
        await expect(store.open('7', '../x')).rejects.toThrow();
    });
});

describe('file byte store under contention', () => {
    it('should keep bytes a later put stored again when a removal names the earlier put', async () => {
        // Arrange
        const { store } = await fileStore();
        const first = await store.put('7', bytes('shared'), 100);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const second = await store.put('7', bytes('shared'), 100);
        const hash = first.kind === 'stored' ? first.hash : '';

        // Act
        const removed = await store.remove('7', hash, first.kind === 'stored' ? first.storedAt : 0);

        // Assert
        expect(second).toMatchObject({ kind: 'stored', created: false });
        expect(removed).toBe(false);
        expect(await store.stat('7', hash)).toMatchObject({ storedAt: second.kind === 'stored' ? second.storedAt : -1 });
        expect(await store.remove('7', hash, second.kind === 'stored' ? second.storedAt : 0)).toBe(true);
    });

    it('should answer both of two puts of the same bytes at once as stored, one of them created', async () => {
        // Arrange
        const { store } = await fileStore();

        // Act
        const puts = await Promise.all([store.put('7', chunked(bytes('twice at once'), 2), 100), store.put('7', chunked(bytes('twice at once'), 3), 100)]);

        // Assert
        expect(puts.map((put) => put.kind)).toEqual(['stored', 'stored']);
        expect(puts.filter((put) => put.kind === 'stored' && put.created)).toHaveLength(1);
        expect(await store.list('7')).toHaveLength(1);
    });

    it('should clean up what a put cut short left behind, and only what is older than asked', async () => {
        // Arrange
        const { store, dir } = await fileStore();
        await mkdir(join(dir, '7', 'tmp'), { recursive: true });
        await writeFile(join(dir, '7', 'tmp', 'old'), 'partial');
        await writeFile(join(dir, '7', 'tmp', 'new'), 'partial');
        const hourAgo = new Date(Date.now() - 3_600_000);
        await utimes(join(dir, '7', 'tmp', 'old'), hourAgo, hourAgo);

        // Act
        const removed = await store.cleanUp('7', Date.now() - 60_000);

        // Assert
        expect(removed).toBe(1);
        expect(await readdir(join(dir, '7', 'tmp'))).toEqual(['new']);
        expect(await store.cleanUp('8', Date.now())).toBe(0);
    });
});

describe('collectBytes', () => {
    const stored = (hash: string, storedAt: number) => ({ hash, size: 10, storedAt });
    const now = Date.parse('2026-11-30T12:00:00.000Z');

    it('should keep referenced bytes and count them in the usage', () => {
        // Arrange
        const hash = 'a'.repeat(64);

        // Act
        const collected = collectBytes({ unreferencedSince: new Map(), referenced: new Set([hash]), stored: [stored(hash, now - 5 * BYTES_GRACE_MS)], now });

        // Assert
        expect(collected.remove).toEqual([]);
        expect(collected.unreferencedSince.size).toBe(0);
        expect(collected.usage).toBe(10);
    });

    it('should keep unreferenced bytes through the grace and remove them after', () => {
        // Arrange
        const hash = 'b'.repeat(64);
        const first = collectBytes({ unreferencedSince: new Map(), referenced: new Set(), stored: [stored(hash, now - 2 * BYTES_GRACE_MS)], now });

        // Act
        const within = collectBytes({ unreferencedSince: first.unreferencedSince, referenced: new Set(), stored: [stored(hash, now - 2 * BYTES_GRACE_MS)], now: now + BYTES_GRACE_MS - 1 });
        const after = collectBytes({ unreferencedSince: within.unreferencedSince, referenced: new Set(), stored: [stored(hash, now - 2 * BYTES_GRACE_MS)], now: now + BYTES_GRACE_MS });

        // Assert
        expect(first.unreferencedSince.get(hash)).toBe(now);
        expect(within.remove).toEqual([]);
        expect(after.remove).toEqual([hash]);
    });

    it('should keep bytes stored within the grace even when they were unreferenced long before', () => {
        // Arrange
        const hash = 'c'.repeat(64);

        // Act
        const collected = collectBytes({ unreferencedSince: new Map([[hash, now - 3 * BYTES_GRACE_MS]]), referenced: new Set(), stored: [stored(hash, now - 1000)], now });

        // Assert
        expect(collected.remove).toEqual([]);
    });
});

describe('text imports', () => {
    it('should parse quoted CSV fields with commas, quotes and line breaks', () => {
        // Arrange
        const text = 'name,note\r\n"Smith, Ann","said ""hi""\nthen left"\r\nBob,\n';

        // Act
        const rows = parseCsv(text);

        // Assert
        expect(rows).toEqual([['name', 'note'], ['Smith, Ann', 'said "hi"\nthen left'], ['Bob', '']]);
    });

    it('should import a CSV as columns and records with keys that are never integer-like', () => {
        // Arrange
        const text = 'First Name,2024,first name\nAnn,10,x\n';

        // Act
        const imported = importCsv(text);

        // Assert
        expect(imported).toEqual({ columns: { first_name: 'First Name', c_2024: '2024', first_name_2: 'first name' }, records: { r1: { first_name: 'Ann', c_2024: '10', first_name_2: 'x' } } });
    });

    it('should import Markdown and text as paragraphs and JSON as it is', () => {
        // Arrange
        const markdown = '# Title\r\n\r\nOne line\nnext line\n\n\n- item';

        // Act
        const paragraphs = importParagraphs(markdown);

        // Assert
        expect(paragraphs).toEqual({ paragraphs: { p1: '# Title', p2: 'One line\nnext line', p3: '- item' } });
        expect(importText('application/json', '{"b":1,"a":[2]}')).toEqual({ b: 1, a: [2] });
        expect(importText('text/plain', 'just text')).toEqual({ paragraphs: { p1: 'just text' } });
    });

    it('should refuse imported JSON that forges a byte reference or has keys that reorder or reach a prototype', () => {
        // Arrange
        const forged = JSON.parse(`{"photo":{"type":"image/png","init":{"@bytes":"${'a'.repeat(64)}","size":4}}}`);

        // Act
        const problem = importedJsonProblem(forged);

        // Assert
        expect(problem).toBe('$.photo.init holds a byte reference');
        expect(importedJsonProblem(JSON.parse('{"list":[{"__proto__":{"x":1}}]}'))).toBe('$.list[0] has a key that is not allowed');
        expect(importedJsonProblem({ items: { '1': 'one' } })).toBe('$.items has an integer-like key');
        expect(importedJsonProblem({ constructor: 1 })).toBe('$ has a key that is not allowed');
        expect(importedJsonProblem({ ok: { r1: 'x', source: 'a book' }, list: [1, 2] })).toBeUndefined();
    });
});
