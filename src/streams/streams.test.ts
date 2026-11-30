import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { collectStreams, streamIndexKey } from './collection.js';
import { createFileStreamStore } from './FileStreamStore.js';
import { hashOfSource, isStreamRecord, sourceOf, streamReferencesIn } from './records.js';
import { readAll, STREAM_GRACE_MS, streamUsage } from './StreamStore.js';
import type { StreamStore } from './StreamStore.js';
import { importCsv, importedJsonProblem, importParagraphs, importText, parseCsv } from './textImport.js';

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
    for (const close of closers.splice(0)) await close();
});

const fileStore = async (): Promise<{ store: StreamStore; dir: string }> => {
    const dir = await mkdtemp(join(tmpdir(), 'streams-'));
    closers.push(() => rm(dir, { recursive: true, force: true }));
    return { store: createFileStreamStore(dir), dir };
};

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const sha = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

async function* chunked(data: Uint8Array, size: number): AsyncIterable<Uint8Array> {
    for (let offset = 0; offset < data.length; offset += size) yield data.subarray(offset, offset + size);
}

describe('stream records', () => {
    it('should accept a record and refuse an old file reference, a bad source and extra keys', () => {
        // Arrange
        const hash = 'a'.repeat(64);
        const record = { type: 'image/png', size: 10, source: sourceOf(hash), name: 'a.png', width: 2, height: 2 };

        // Act
        const accepted = isStreamRecord(record);

        // Assert
        expect(accepted).toBe(true);
        expect(hashOfSource(record.source)).toBe(hash);
        expect(isStreamRecord({ id: 'f1', name: 'a.png', size: 10, type: 'image/png' })).toBe(false);
        expect(isStreamRecord({ ...record, source: `sha256:${'A'.repeat(64)}` })).toBe(false);
        expect(isStreamRecord({ ...record, url: 'https://example.com' })).toBe(false);
        expect(isStreamRecord({ ...record, size: -1 })).toBe(false);
    });

    it('should count the records that hold each hash anywhere in state', () => {
        // Arrange
        const one = { type: 'audio/mpeg', size: 4, source: sourceOf('1'.repeat(64)) };
        const two = { type: 'model/gltf-binary', size: 8, source: sourceOf('2'.repeat(64)) };

        // Act
        const found = streamReferencesIn({ data: { media: { records: { r1: { clip: one }, r2: { clip: one } } } } }, { screens: { home: { children: { m: { src: two, list: [one] } } } } });

        // Assert
        expect(found.get('1'.repeat(64))).toEqual({ type: 'audio/mpeg', size: 4, count: 3 });
        expect(found.get('2'.repeat(64))).toEqual({ type: 'model/gltf-binary', size: 8, count: 1 });
    });
});

describe('file stream store', () => {
    it('should put, stat, read and list a stream by owner and hash', async () => {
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
        expect(await streamUsage(store, '7')).toBe(4);
        expect(await readdir(join(dir, '7', 'tmp'))).toEqual([]);
    });

    it('should keep nothing of a stream over the limit or of an empty one', async () => {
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

    it('should remove a stream and refuse an owner or hash that is not a safe name', async () => {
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

describe('file stream store under contention', () => {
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

describe('collectStreams', () => {
    const stored = (hash: string, storedAt: number) => ({ hash, size: 10, storedAt });
    const now = Date.parse('2026-11-30T12:00:00.000Z');

    it('should index held streams with their references and type', () => {
        // Arrange
        const references = new Map([['a'.repeat(64), { type: 'audio/mpeg', size: 10, count: 2 }]]);

        // Act
        const collected = collectStreams({ previous: {}, references, stored: [stored('a'.repeat(64), now)], now });

        // Assert
        expect(collected.index).toEqual({ [streamIndexKey('a'.repeat(64))]: { size: 10, type: 'audio/mpeg', references: 2 } });
        expect(collected.remove).toEqual([]);
        expect(collected.usage).toBe(10);
    });

    it('should keep an unreferenced stream through the grace and remove it after', () => {
        // Arrange
        const hash = 'b'.repeat(64);
        const first = collectStreams({ previous: {}, references: new Map(), stored: [stored(hash, now - 2 * STREAM_GRACE_MS)], now });

        // Act
        const within = collectStreams({ previous: first.index, references: new Map(), stored: [stored(hash, now - 2 * STREAM_GRACE_MS)], now: now + STREAM_GRACE_MS - 1 });
        const after = collectStreams({ previous: within.index, references: new Map(), stored: [stored(hash, now - 2 * STREAM_GRACE_MS)], now: now + STREAM_GRACE_MS });

        // Assert
        expect(first.index[streamIndexKey(hash)]).toEqual({ size: 10, references: 0, unreferencedSince: new Date(now).toISOString() });
        expect(within.remove).toEqual([]);
        expect(after.remove).toEqual([hash]);
        expect(after.index).toEqual({});
    });

    it('should keep a stream stored within the grace even when it was unreferenced long before', () => {
        // Arrange
        const hash = 'c'.repeat(64);
        const previous = { [streamIndexKey(hash)]: { size: 10, references: 0, unreferencedSince: new Date(now - 3 * STREAM_GRACE_MS).toISOString() } };

        // Act
        const collected = collectStreams({ previous, references: new Map(), stored: [stored(hash, now - 1000)], now });

        // Assert
        expect(collected.remove).toEqual([]);
    });

    it('should start the grace again when a stream is held again and then let go', () => {
        // Arrange
        const hash = 'd'.repeat(64);
        const previous = { [streamIndexKey(hash)]: { size: 10, references: 1, type: 'video/mp4' } };

        // Act
        const collected = collectStreams({ previous, references: new Map(), stored: [stored(hash, now - 5 * STREAM_GRACE_MS)], now });

        // Assert
        expect(collected.remove).toEqual([]);
        expect(collected.index[streamIndexKey(hash)]).toEqual({ size: 10, type: 'video/mp4', references: 0, unreferencedSince: new Date(now).toISOString() });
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

    it('should refuse imported JSON that forges a stream record or has keys that reorder or reach a prototype', () => {
        // Arrange
        const forged = JSON.parse(`{"photo":{"type":"image/png","size":4,"source":"sha256:${'a'.repeat(64)}"}}`);

        // Act
        const problem = importedJsonProblem(forged);

        // Assert
        expect(problem).toBe('$.photo holds a stream source');
        expect(importedJsonProblem(JSON.parse('{"list":[{"__proto__":{"x":1}}]}'))).toBe('$.list[0] has a key that is not allowed');
        expect(importedJsonProblem({ items: { '1': 'one' } })).toBe('$.items has an integer-like key');
        expect(importedJsonProblem({ constructor: 1 })).toBe('$ has a key that is not allowed');
        expect(importedJsonProblem({ ok: { r1: 'x', source: 'a book' }, list: [1, 2] })).toBeUndefined();
    });
});
