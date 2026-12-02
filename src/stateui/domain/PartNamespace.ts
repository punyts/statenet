import { isJsonObject } from './JsonValue.js';
import type { JsonObject } from './JsonValue.js';
import type { PartKind } from './partName.js';
import { isPartKind } from './UiPart.js';

/**
 * The one reserved key of a part's namespace, first in its state: the part's id, kind and when it was made
 * (docs/design/statenet-patterns.md, "Where parts are kept")
 */
export const PART_KEY = '@part';

/** Where a dataset's namespace holds its records, beside its `@part` and `model`: `$.data.records` */
const DATA_KEY = 'data';
const RECORDS_KEY = 'records';

/** What `@part` holds */
export interface PartHeader {
    readonly id: string;
    readonly kind: PartKind;
    /** ISO 8601 */
    readonly createdAt: string;
}

/** The reason a repository gives for a body that uses the reserved key */
export const PART_KEY_PROBLEM = `a part body must not have the key "${PART_KEY}"`;

/**
 * The state of a part's namespace: `@part`, then the body as written, so an app's namespace is its component tree. A
 * dataset keeps its records at `$.data.records`, after the rest of its body (its `model`)
 */
export function partState(header: PartHeader, body: object): JsonObject {
    const at = { [PART_KEY]: { id: header.id, kind: header.kind, createdAt: header.createdAt } };
    if (header.kind !== 'data') return { ...at, ...(body as JsonObject) };
    const { [RECORDS_KEY]: records, ...rest } = body as JsonObject;
    return { ...at, ...rest, [DATA_KEY]: { [RECORDS_KEY]: isJsonObject(records) ? records : {} } };
}

/** The `@part` of a namespace's state, or undefined when it is not a part's */
export function partHeaderOf(state: unknown): PartHeader | undefined {
    const header = isJsonObject(state) ? state[PART_KEY] : undefined;
    if (!isJsonObject(header) || typeof header['id'] !== 'string' || !isPartKind(header['kind']) || typeof header['createdAt'] !== 'string') return undefined;
    return { id: header['id'], kind: header['kind'], createdAt: header['createdAt'] };
}

/** The body of a part as its namespace holds it: everything but `@part`, a dataset's records back in `records` */
export function partBodyOf(kind: PartKind, state: JsonObject): JsonObject {
    const { [PART_KEY]: _header, ...body } = state;
    if (kind !== 'data') return body;
    const { [DATA_KEY]: data, ...rest } = body;
    const records = isJsonObject(data) ? data[RECORDS_KEY] : undefined;
    return { ...rest, [RECORDS_KEY]: isJsonObject(records) ? records : {} };
}

/** The definition of a part without its records: the body, and for a dataset everything but `data` (its model) */
export function partDefinitionOf(kind: PartKind, state: JsonObject): JsonObject {
    const { [PART_KEY]: _header, ...body } = state;
    if (kind !== 'data') return body;
    const { [DATA_KEY]: _data, ...rest } = body;
    return rest;
}

/** One part in the owner's index (`<owner>/system/parts`, by id) */
export interface PartIndexEntry {
    readonly kind: PartKind;
    readonly name: string;
    readonly revision: number;
    /** ISO 8601 */
    readonly createdAt: string;
    /** ISO 8601 */
    readonly updatedAt: string;
}

/** The entries of an index namespace's state, by id; what is not an entry is skipped */
export function partIndexOf(state: unknown): Map<string, PartIndexEntry> {
    const entries = new Map<string, PartIndexEntry>();
    if (!isJsonObject(state)) return entries;
    for (const [id, entry] of Object.entries(state)) {
        if (!isJsonObject(entry) || !isPartKind(entry['kind']) || typeof entry['name'] !== 'string' || typeof entry['revision'] !== 'number' || typeof entry['createdAt'] !== 'string' || typeof entry['updatedAt'] !== 'string') continue;
        entries.set(id, { kind: entry['kind'], name: entry['name'], revision: entry['revision'], createdAt: entry['createdAt'], updatedAt: entry['updatedAt'] });
    }
    return entries;
}

/** The state of an index namespace: an entry per id, in id order */
export function partIndexState(entries: ReadonlyMap<string, PartIndexEntry>): JsonObject {
    return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, entry]) => [id, { ...entry }]));
}
