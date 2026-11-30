import type { StreamReferences } from './records.js';
import { STREAM_GRACE_MS } from './StreamStore.js';
import type { StoredStream } from './StreamStore.js';

/** The key of the owner's stream index (`<owner>/system/streams`), under its root */
export const STREAM_INDEX_KEY = 'streams';

/** One stream in the owner's index: what its records say and how many hold it */
export interface StreamIndexEntry {
    readonly size: number;
    /** The type its records give; none when no record ever held it */
    readonly type?: string;
    readonly references: number;
    /** When the collection first saw it held by no record (ISO), while none holds it */
    readonly unreferencedSince?: string;
}

/** The owner's streams by `s<hash>`: a key never integer-like, so the index keeps its order */
export type StreamIndex = { readonly [key: string]: StreamIndexEntry };

/** The index key of a hash */
export const streamIndexKey = (hash: string): string => `s${hash}`;

export interface CollectStreamsInput {
    /** The index as the owner's node last wrote it */
    readonly previous: StreamIndex;
    /** The stream records held across the owner's state, by hash */
    readonly references: ReadonlyMap<string, StreamReferences>;
    /** What the store holds */
    readonly stored: readonly StoredStream[];
    readonly now: number;
    readonly graceMs?: number;
}

export interface CollectedStreams {
    readonly index: StreamIndex;
    /** The hashes to remove from the store: no record held them for the grace, and they were stored before it */
    readonly remove: readonly string[];
    /** The bytes the streams that stay keep together, for the owner's quota */
    readonly usage: number;
}

/**
 * The owner's next stream index and what to remove (docs/design/statenet-media.md, "Collection"): every stored stream
 * with how many records hold it; one held by none is removed once both its `unreferencedSince` and its `storedAt` are
 * older than the grace. Only the owner's node runs this, from its derived view of the owner's state
 */
export const collectStreams = (input: CollectStreamsInput): CollectedStreams => {
    const grace = input.graceMs ?? STREAM_GRACE_MS;
    const index: Record<string, StreamIndexEntry> = {};
    const remove: string[] = [];
    let usage = 0;
    for (const stream of [...input.stored].sort((a, b) => (a.hash < b.hash ? -1 : 1))) {
        const key = streamIndexKey(stream.hash);
        const held = input.references.get(stream.hash);
        const before = input.previous[key];
        if (held !== undefined) {
            index[key] = { size: stream.size, type: held.type, references: held.count };
            usage += stream.size;
            continue;
        }
        const since = before?.unreferencedSince !== undefined && before.references === 0 ? before.unreferencedSince : new Date(input.now).toISOString();
        if (input.now - Date.parse(since) >= grace && input.now - stream.storedAt >= grace) {
            remove.push(stream.hash);
            continue;
        }
        index[key] = { size: stream.size, ...(before?.type !== undefined && { type: before.type }), references: 0, unreferencedSince: since };
        usage += stream.size;
    }
    return { index, remove, usage };
};
