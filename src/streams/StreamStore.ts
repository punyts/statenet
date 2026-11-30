/**
 * The owner's stream store (docs/design/statenet-media.md, "Stored media are streams"): the bytes of stored media, keyed
 * by owner and hash, never shared across owners. What state holds is the record; the store never knows a path or a
 * name. Two adapters: files (`createFileStreamStore`) and Postgres (statenet-pg's `PgStreamStore`).
 */

/** Largest stream in bytes (100 MiB). An empty upload is refused too */
export const MAX_STREAM_BYTES = 100 * 1024 * 1024;

/** Most bytes one owner's streams keep together (1 GiB) */
export const MAX_OWNER_STREAM_BYTES = 1024 * 1024 * 1024;

/**
 * How long a stream no record holds is kept (24 hours), counted both from when it was stored and from when the
 * collection first saw it unreferenced, so undo, a pending request and an upload whose change is still on its way keep it
 */
export const STREAM_GRACE_MS = 24 * 60 * 60 * 1000;

/** How long a put cut short (a crash, an aborted upload) may leave its partial bytes before `cleanUp` removes them (1 hour) */
export const STREAM_PARTIAL_MS = 60 * 60 * 1000;

/** How many bytes of the start of a stream `put` answers, for the type check by magic number */
export const STREAM_HEAD_BYTES = 4096;

/** A stream the store holds */
export interface StoredStream {
    readonly hash: string;
    readonly size: number;
    /** When it was stored, or last stored again (whole ms since the epoch) */
    readonly storedAt: number;
}

export type StreamPut =
    /**
     * `created` is false when the owner held the same bytes already; its `storedAt` is then now. `storedAt` is what
     * the put set, for a removal that keeps the bytes when another put stored them again since (`remove`)
     */
    | { readonly kind: 'stored'; readonly hash: string; readonly size: number; readonly head: Uint8Array; readonly created: boolean; readonly storedAt: number }
    | { readonly kind: 'too-large' }
    | { readonly kind: 'empty' };

/** A byte range, both ends included, as HTTP names it */
export interface StreamRange {
    readonly start: number;
    readonly end: number;
}

export interface StreamStore {
    /**
     * Stores bytes for an owner, hashing them as they arrive. More than `maxBytes` stops the put and keeps nothing
     * (`too-large`); none keeps nothing (`empty`). The same bytes stored twice are kept once
     */
    put(owner: string, content: AsyncIterable<Uint8Array> | Uint8Array, maxBytes: number): Promise<StreamPut>;
    stat(owner: string, hash: string): Promise<StoredStream | undefined>;
    /** The bytes of a stream, or of a range of it; undefined when the owner holds no such stream */
    open(owner: string, hash: string, range?: StreamRange): Promise<AsyncIterable<Uint8Array> | undefined>;
    /**
     * Removes a stream; false when there was none, or when `storedAtMost` is given and the stream was stored (again)
     * after it: a put of the same bytes since then keeps them
     */
    remove(owner: string, hash: string, storedAtMost?: number): Promise<boolean>;
    /** Every stream of an owner */
    list(owner: string): Promise<readonly StoredStream[]>;
    /** Removes what puts started before `before` (ms since the epoch) and never finished left behind; answers how many */
    cleanUp(owner: string, before: number): Promise<number>;
    /**
     * Runs `work` while no other server of the same store runs work for the owner (the collection), or answers
     * undefined at once when one does. Absent: one process uses the store
     */
    exclusive?<T>(owner: string, work: () => Promise<T>): Promise<T | undefined>;
}

/** The bytes an owner's streams keep together */
export const streamUsage = async (store: StreamStore, owner: string): Promise<number> => (await store.list(owner)).reduce((sum, stream) => sum + stream.size, 0);

/** Reads a whole stream into memory: for the type check of a body and for text imports, which are small */
export const readAll = async (content: AsyncIterable<Uint8Array>): Promise<Uint8Array> => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of content) {
        chunks.push(chunk);
        size += chunk.byteLength;
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes;
};

/** A put's content as chunks */
export const chunksOf = (content: AsyncIterable<Uint8Array> | Uint8Array): AsyncIterable<Uint8Array> =>
    content instanceof Uint8Array
        ? (async function* () {
              yield content;
          })()
        : content;

/** Whether a name is an owner a store keeps a folder or rows for: a safe name on every platform */
export const isStreamOwner = (owner: string): boolean => /^[A-Za-z0-9_-]{1,200}$/.test(owner);
