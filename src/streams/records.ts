/**
 * Stream records (docs/design/statenet-media.md, "Stored media are streams"): what state holds for stored media, never
 * the bytes. `{ type, size, source: 'sha256:<hex>', name?, duration?, width?, height? }`; the bytes are in the owner's
 * stream store under the hash. A record is read by the path that holds it: a hash alone is never an address.
 */

/** The hash of a stream: SHA-256 as 64 lower-case hex digits */
export const STREAM_HASH = /^[0-9a-f]{64}$/;

/** A record's `source`: `sha256:` and the hash */
export const STREAM_SOURCE = /^sha256:[0-9a-f]{64}$/;

export interface StreamRecord {
    readonly type: string;
    readonly size: number;
    readonly source: string;
    readonly name?: string;
    readonly duration?: number;
    readonly width?: number;
    readonly height?: number;
}

/** An imported text upload: the text as state, no stream kept (`importText`) */
export interface ImportedTextRecord {
    readonly type: string;
    readonly size: number;
    readonly name?: string;
    readonly content: unknown;
}

const RECORD_KEYS = new Set(['type', 'size', 'source', 'name', 'duration', 'width', 'height']);
const OPTIONAL_NUMBERS = ['duration', 'width', 'height'] as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The record's source for a hash */
export const sourceOf = (hash: string): string => `sha256:${hash}`;

/** The hash a source names, or undefined when it is not a stream's source */
export const hashOfSource = (source: unknown): string | undefined => (typeof source === 'string' && STREAM_SOURCE.test(source) ? source.slice(7) : undefined);

/** Whether a value is a stream record: the keys above and no other, a size that is a whole number of bytes */
export const isStreamRecord = (value: unknown): value is StreamRecord => {
    if (!isObject(value)) return false;
    if (Object.keys(value).some((key) => !RECORD_KEYS.has(key))) return false;
    if (typeof value['type'] !== 'string' || value['type'] === '') return false;
    if (typeof value['size'] !== 'number' || !Number.isSafeInteger(value['size']) || value['size'] < 0) return false;
    if (hashOfSource(value['source']) === undefined) return false;
    if (value['name'] !== undefined && typeof value['name'] !== 'string') return false;
    return OPTIONAL_NUMBERS.every((key) => value[key] === undefined || (typeof value[key] === 'number' && Number.isFinite(value[key]) && (value[key] as number) >= 0));
};

/** What one hash is held as across a state: the type and size of its records and how many there are */
export interface StreamReferences {
    readonly type: string;
    readonly size: number;
    readonly count: number;
}

/**
 * Adds every stream record held anywhere in a JSON value to `into`, by hash: the references the collection counts.
 * Visits arrays and objects; a record is not looked inside
 */
export const addStreamReferences = (value: unknown, into: Map<string, StreamReferences>): Map<string, StreamReferences> => {
    const visit = (node: unknown): void => {
        if (Array.isArray(node)) {
            for (const item of node) visit(item);
            return;
        }
        if (!isObject(node)) return;
        if (isStreamRecord(node)) {
            const hash = hashOfSource(node.source) as string;
            const known = into.get(hash);
            into.set(hash, { type: known?.type ?? node.type, size: known?.size ?? node.size, count: (known?.count ?? 0) + 1 });
            return;
        }
        for (const child of Object.values(node)) visit(child);
    };
    visit(value);
    return into;
};

/** The stream records held in a JSON value, by hash */
export const streamReferencesIn = (...values: readonly unknown[]): Map<string, StreamReferences> => {
    const found = new Map<string, StreamReferences>();
    for (const value of values) addStreamReferences(value, found);
    return found;
};
