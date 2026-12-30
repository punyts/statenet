import { stampedFields } from '@punyts/stateui-app/core';
import type { ModelPart } from '@punyts/stateui-app/core';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';

/** The parties of a workspace's members, for the actor stamp; read ahead, since a change handler cannot wait */
export interface StampParties {
    /** The party of a person (an owner number) in this workspace: undefined when not read yet, null when they have none */
    party(person: string): string | null | undefined;
    /** Reads a person's party, so a change tried again finds it */
    load(person: string): Promise<void>;
}

/** The reason a write is refused while the writer's party is read */
export const PARTY_NOT_READ = "the writer's account is being read; try again";

/** A change to a dataset's records as its handler sees it */
interface RecordsChange {
    readonly path: string;
    readonly op: string;
    readonly value?: unknown;
}

/** What stamping a change gives: nothing to do, the value with its stamps, or why it is refused */
export type StampVerdict = undefined | { readonly value: JsonValue } | { readonly reason: string };

/** Whether two JSON values are the same */
function same(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

/** A shallow merge of an object value into what is there, as the authority applies a merge */
function merged(current: JsonValue | undefined, value: unknown): unknown {
    return isJsonObject(current ?? null) && isJsonObject(value as JsonValue) ? { ...(current as JsonObject), ...(value as JsonObject) } : value;
}

/**
 * Stamps the records a change adds and keeps the stamps of those it changes (docs/design/stateui-hard-ip-gaps.md, G1):
 * a field stamped `actor` takes the writer's party, one stamped `now` the time. A writer that names another party is
 * refused, and no change alters a stamp once set. The change may replace the whole namespace (`$`, how the part store
 * writes a dataset) or its data (`$.data`), the records map, a record or a field; a merge is stamped as the value it
 * leaves, and adjusted to that whole value only when stamping changed it. A write that names no writer, and the
 * owner's replacing the namespace whole (the part store's write, under hooks and the agent's tools), is never adjusted:
 * a record it adds carries its time stamps (`stampAdded`) and any actor the owner gives, and it changes no stamp either.
 * `party` is the writer's party, or null when they have none (refused unless they own the dataset, `owner`)
 */
export function stampRecords(
    model: ModelPart | undefined,
    base: string,
    change: RecordsChange,
    get: (path: string) => JsonValue | undefined,
    writer: { readonly party: string | null | undefined; readonly owner: boolean } | undefined,
    now: string
): StampVerdict {
    if (model === undefined) return undefined;
    const stamps = stampedFields(model);
    if (Object.keys(stamps).length === 0) return undefined;

    // the namespace replaced whole (the part store's write) is never adjusted: it brings the stamps of what it adds
    const fixed = writer === undefined || change.path === '$';
    if (change.path === '$' && writer !== undefined && !writer.owner) return { reason: `only the dataset's owner replaces it whole` };
    const stamped = (key: string, record: unknown): { record: JsonValue } | { reason: string } => {
        // a record of a stamped dataset is an object, so its stamps cannot be dropped through another value
        if (!isJsonObject(record as JsonValue)) return { reason: `record ${key} has stamped fields and must be an object` };
        const before = get(`${base}.${key}`);
        const next = { ...(record as JsonObject) };
        if (before !== undefined) {
            // a change keeps every stamp as it was
            const old = isJsonObject(before) ? before : {};
            for (const field of Object.keys(stamps)) {
                if (!same(next[field], old[field])) return { reason: `the field ${field} of record ${key} is stamped by the authority and never changes` };
            }
            return { record: next };
        }
        for (const [field, stamp] of Object.entries(stamps)) {
            if (fixed || writer === undefined) {
                // a write that cannot be adjusted brings its stamps; the actor it names is the owner's to give
                if (stamp === 'now' && typeof next[field] !== 'string') return { reason: `the field ${field} of record ${key} is stamped with the time it is added` };
                continue;
            }
            if (stamp === 'now') next[field] = now;
            else {
                if (writer.party === undefined) return { reason: PARTY_NOT_READ };
                const party = writer.party ?? (writer.owner ? (typeof next[field] === 'string' ? (next[field] as string) : null) : null);
                if (party === null) return { reason: `the field ${field} of record ${key} takes the writer's party, and the writer has none in this workspace` };
                if (next[field] !== undefined && next[field] !== party) return { reason: `the field ${field} of record ${key} takes the writer's party, not another` };
                next[field] = party;
            }
        }
        return { record: next };
    };

    /** The records map a change leaves stamped: undefined when unchanged, or why it is refused */
    const stampedMap = (records: unknown): { map: JsonObject; changed: boolean } | { reason: string } => {
        if (!isJsonObject(records as JsonValue)) return { map: {}, changed: false };
        const next: Record<string, JsonValue> = {};
        let changed = false;
        for (const [key, record] of Object.entries(records as JsonObject)) {
            const outcome = stamped(key, record);
            if ('reason' in outcome) return outcome;
            next[key] = outcome.record;
            if (!same(outcome.record, record)) changed = true;
        }
        return { map: next, changed };
    };

    const data = base.slice(0, base.lastIndexOf('.'));
    if (change.path === '$' || change.path === data) {
        // the whole namespace or its data: the records inside it are stamped, and the value written back with them
        if (change.op === 'delete') return undefined;
        // the records are never replaced by a value other than an object, which would drop their stamps unchecked
        if (!isJsonObject(change.value as JsonValue)) return { reason: `the records of a stamped dataset are written at ${base} or below` };
        const value = change.op === 'merge' ? merged(get(change.path), change.value) : change.value;
        const holder = change.path === '$' ? (value as JsonObject)['data'] : value;
        const records = isJsonObject((holder ?? null) as JsonValue) ? (holder as JsonObject)['records'] : undefined;
        const outcome = stampedMap(records);
        if ('reason' in outcome) return outcome;
        if (!outcome.changed || change.path === '$') return undefined;
        const withRecords = { ...(holder as JsonObject), records: outcome.map };
        return { value: withRecords };
    }
    if (change.path !== base && !change.path.startsWith(`${base}.`)) {
        // a path beside the records (the dataset's model) holds none
        return undefined;
    }
    const rest = change.path === base ? [] : change.path.slice(base.length + 1).split('.');
    if (rest.length === 0) {
        // the whole records map: each record in it is stamped or kept; a merge as the map it leaves
        if (change.op === 'delete') return undefined;
        if (change.op === 'merge') {
            if (!isJsonObject(change.value as JsonValue)) return undefined;
            const partial = stampedMap(change.value);
            if ('reason' in partial) return partial;
            return partial.changed ? { value: { ...(isJsonObject(get(base) ?? null) ? (get(base) as JsonObject) : {}), ...partial.map } } : undefined;
        }
        if (!isJsonObject(change.value as JsonValue)) return { reason: `the records of a stamped dataset are an object of records` };
        const outcome = stampedMap(change.value);
        if ('reason' in outcome) return outcome;
        return outcome.changed ? { value: outcome.map } : undefined;
    }
    const key = rest[0] as string;
    if (rest.length === 1) {
        if (change.op === 'delete') return undefined;
        const value = change.op === 'merge' ? merged(get(`${base}.${key}`), change.value) : change.value;
        const outcome = stamped(key, value);
        if ('reason' in outcome) return outcome;
        return same(outcome.record, value) ? undefined : { value: outcome.record };
    }
    // a field of a record: a stamp is never written alone, and a record with stamps is added whole
    const field = rest[1] as string;
    if (stamps[field] !== undefined) return { reason: `the field ${field} of record ${key} is stamped by the authority and never changes` };
    if (get(`${base}.${key}`) === undefined) return { reason: `record ${key} has stamped fields: add it whole` };
    return undefined;
}

/**
 * Gives the records a writer that cannot be adjusted adds (the part store's write of a dataset) the time stamps they
 * lack: the records of `next` not in `before`. Stamps of records already there are left for the authority to check
 */
export function stampAdded(model: ModelPart | undefined, before: JsonObject, next: JsonObject, now: string): JsonObject {
    const stamps = model === undefined ? {} : stampedFields(model);
    const times = Object.entries(stamps).filter(([, stamp]) => stamp === 'now').map(([field]) => field);
    if (times.length === 0) return next;
    const out: Record<string, JsonValue> = {};
    for (const [key, record] of Object.entries(next)) {
        if (before[key] !== undefined || !isJsonObject(record)) out[key] = record;
        else out[key] = { ...record, ...Object.fromEntries(times.filter((field) => typeof record[field] !== 'string').map((field) => [field, now])) };
    }
    return out;
}
