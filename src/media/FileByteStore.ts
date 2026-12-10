import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, mkdir, open, readdir, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { BYTES_HASH, BYTES_HEAD, chunksOf, isBytesOwner } from '@punyts/state-sync/authority';
import type { ByteRange, ByteStore, BytesPut, StoredBytes } from '@punyts/state-sync/authority';

const TEMPORARY = 'tmp';

const errorCode = (error: unknown): string | undefined =>
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined;

/** Errors Windows gives while another handle has a file open, or an antivirus holds it: tried again */
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** Runs a file operation, trying it again a few times while the file is busy */
const retried = async <T>(work: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
        try {
            return await work();
        } catch (error) {
            if (attempt >= 5 || !BUSY.has(errorCode(error) ?? '')) throw error;
            await new Promise((resolve) => setTimeout(resolve, 20 * 2 ** attempt));
        }
    }
};

const checked = (owner: string, hash?: string): void => {
    if (!isBytesOwner(owner)) throw new Error('A byte owner is letters, digits, _ and -');
    if (hash !== undefined && !BYTES_HASH.test(hash)) throw new Error('A byte hash is 64 lower-case hex digits');
};

/**
 * The warm byte store over files: `<dir>/<owner>/<hash[0..2]>/<hash>`, each written to `<dir>/<owner>/tmp/` first and
 * linked into place once its hash is known (the temporary name is then removed), so a stream is there whole or not at all. A stream's modification time is
 * when it was stored, set in whole milliseconds. Two puts of the same bytes at once both answer stored (the second as
 * not created); an operation on a file Windows holds busy is tried again. `cleanUp` removes what a put cut short left
 * in `tmp/`
 */
export const createFileByteStore = (dir: string): ByteStore => {
    const fileOf = (owner: string, hash: string): string => join(dir, owner, hash.slice(0, 2), hash);

    const statOf = async (owner: string, hash: string): Promise<StoredBytes | undefined> => {
        try {
            const found = await stat(fileOf(owner, hash));
            return { hash, size: found.size, storedAt: Math.floor(found.mtimeMs) };
        } catch (error) {
            if (errorCode(error) === 'ENOENT') return undefined;
            throw error;
        }
    };

    return {
        put: async (owner, content, maxBytes): Promise<BytesPut> => {
            checked(owner);
            const temporaryDir = join(dir, owner, TEMPORARY);
            await mkdir(temporaryDir, { recursive: true });
            const temporary = join(temporaryDir, randomUUID());
            const hasher = createHash('sha256');
            const head = new Uint8Array(BYTES_HEAD);
            let headLength = 0;
            let size = 0;
            const file = await open(temporary, 'w');
            try {
                for await (const chunk of chunksOf(content)) {
                    size += chunk.byteLength;
                    if (size > maxBytes) return { kind: 'too-large' };
                    if (headLength < BYTES_HEAD) {
                        const part = chunk.subarray(0, BYTES_HEAD - headLength);
                        head.set(part, headLength);
                        headLength += part.byteLength;
                    }
                    hasher.update(chunk);
                    await file.write(chunk);
                }
                if (size === 0) return { kind: 'empty' };
                // on disk before it is linked: a store moving bytes here (the cold tier) removes its own copy next
                await file.sync();
                await file.close();
                const hash = hasher.digest('hex');
                const target = fileOf(owner, hash);
                const storedAt = Date.now();
                const touch = (): Promise<void> => retried(() => utimes(target, new Date(storedAt), new Date(storedAt)));
                const again = { kind: 'stored', hash, size, head: head.slice(0, headLength), created: false, storedAt } as const;
                if ((await statOf(owner, hash)) !== undefined) {
                    await touch();
                    return again;
                }
                await mkdir(join(dir, owner, hash.slice(0, 2)), { recursive: true });
                try {
                    // a link fails when the file is there: of two puts of the same bytes at once, one creates it
                    await retried(() => link(temporary, target));
                } catch (error) {
                    if (errorCode(error) !== 'EEXIST') throw error;
                    await touch();
                    return again;
                }
                await touch();
                return { ...again, created: true };
            } finally {
                await file.close().catch(() => undefined);
                await retried(() => rm(temporary, { force: true })).catch(() => undefined);
            }
        },
        stat: async (owner, hash) => {
            checked(owner, hash);
            return statOf(owner, hash);
        },
        open: async (owner, hash, range?: ByteRange) => {
            checked(owner, hash);
            if ((await statOf(owner, hash)) === undefined) return undefined;
            return createReadStream(fileOf(owner, hash), range === undefined ? {} : { start: range.start, end: range.end });
        },
        remove: async (owner, hash, storedAtMost) => {
            checked(owner, hash);
            const found = await statOf(owner, hash);
            if (found === undefined || (storedAtMost !== undefined && found.storedAt > storedAtMost)) return false;
            await retried(() => rm(fileOf(owner, hash), { force: true }));
            return true;
        },
        cleanUp: async (owner, before) => {
            checked(owner);
            let names: string[];
            try {
                names = await readdir(join(dir, owner, TEMPORARY));
            } catch (error) {
                if (errorCode(error) === 'ENOENT') return 0;
                throw error;
            }
            let removed = 0;
            for (const name of names) {
                const file = join(dir, owner, TEMPORARY, name);
                try {
                    if ((await stat(file)).mtimeMs >= before) continue;
                    await retried(() => rm(file, { force: true }));
                    removed++;
                } catch (error) {
                    if (errorCode(error) !== 'ENOENT' && !BUSY.has(errorCode(error) ?? '')) throw error;
                }
            }
            return removed;
        },
        list: async (owner) => {
            checked(owner);
            let folders;
            try {
                folders = await readdir(join(dir, owner), { withFileTypes: true });
            } catch (error) {
                if (errorCode(error) === 'ENOENT') return [];
                throw error;
            }
            const streams: StoredBytes[] = [];
            for (const folder of folders) {
                if (!folder.isDirectory() || folder.name === TEMPORARY) continue;
                for (const name of await readdir(join(dir, owner, folder.name))) {
                    if (!BYTES_HASH.test(name)) continue;
                    const found = await statOf(owner, name);
                    if (found !== undefined) streams.push(found);
                }
            }
            return streams.sort((a, b) => (a.hash < b.hash ? -1 : 1));
        }
    };
};
