import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { PreconditionFailedError, type ObjectStore } from '@punyts/state-sync/authority';

const tagOf = (bytes: Uint8Array): string => `"${createHash('md5').update(bytes).digest('hex')}"`;

/**
 * The statenet's record in a folder of this machine (docs/design/statenet-persistence.md), for development and a server
 * without a bucket: one file per key. A conditional put compares the content's hash, as S3's ETag does, and holds
 * within one process (puts to one key are taken in turn); two processes on one folder can race
 */
export function createFileObjectStore(root: string): ObjectStore {
    const pathOf = (key: string): string => {
        if (key.split('/').some((part) => part === '..' || part === '')) throw new Error(`Not an object key: ${key}`);
        return join(root, ...key.split('/'));
    };
    const turns = new Map<string, Promise<unknown>>();
    const inTurn = <T>(key: string, work: () => Promise<T>): Promise<T> => {
        const next = (turns.get(key) ?? Promise.resolve()).then(work, work);
        turns.set(key, next.catch(() => undefined));
        return next;
    };
    const readOrNone = async (path: string): Promise<Buffer | undefined> => readFile(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
    });
    /** Writes beside the file and renames over it, so a reader sees the old object or the new one whole */
    const replace = async (path: string, write: (temporary: string) => Promise<void>): Promise<void> => {
        await mkdir(dirname(path), { recursive: true });
        const temporary = `${path}.${process.pid}.${Date.now()}.part`;
        await write(temporary);
        await rename(temporary, path);
    };
    /** Every file under the folder, gathered into one list: a spread of a large folder's files would overflow the stack */
    const walk = async (folder: string, files: string[] = []): Promise<string[]> => {
        const entries = await readdir(folder, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return [];
            throw error;
        });
        for (const entry of entries) {
            const path = join(folder, entry.name);
            if (entry.isDirectory()) await walk(path, files);
            else if (!entry.name.endsWith('.part')) files.push(path);
        }
        return files;
    };
    return {
        async get(key) {
            const bytes = await readOrNone(pathOf(key));
            return bytes === undefined ? undefined : { bytes: new Uint8Array(bytes), etag: tagOf(bytes) };
        },
        put: (key, bytes, condition) =>
            inTurn(key, async () => {
                const path = pathOf(key);
                if (condition !== undefined) {
                    const found = await readOrNone(path);
                    const holds = 'ifMatch' in condition ? found !== undefined && tagOf(found) === condition.ifMatch : found === undefined;
                    if (!holds) throw new PreconditionFailedError(key);
                }
                await replace(path, (temporary) => writeFile(temporary, bytes));
                return tagOf(bytes);
            }),
        async write(key, content) {
            await replace(pathOf(key), (temporary) => pipeline(Readable.from(content), createWriteStream(temporary)));
        },
        async read(key, range) {
            const path = pathOf(key);
            const found = await stat(path).catch(() => undefined);
            if (found === undefined) return undefined;
            return createReadStream(path, range === undefined ? {} : { start: range.start, end: range.end }) as AsyncIterable<Uint8Array>;
        },
        async copy(from, to) {
            const target = pathOf(to);
            await mkdir(dirname(target), { recursive: true });
            await copyFile(pathOf(from), target);
        },
        async remove(key) {
            await rm(pathOf(key), { force: true });
        },
        async list(prefix) {
            // only the folder the prefix's whole segments name can hold its keys
            const folders = prefix.split('/').slice(0, -1);
            const files = await walk(folders.some((part) => part === '..' || part === '') ? root : join(root, ...folders));
            const listed: { key: string; writtenAt: number }[] = [];
            for (const file of files) {
                const key = relative(root, file).split(sep).join('/');
                if (!key.startsWith(prefix)) continue;
                const found = await stat(file).catch(() => undefined);
                if (found !== undefined) listed.push({ key, writtenAt: Math.floor(found.mtimeMs) });
            }
            return listed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        }
    };
}
