import type { JsonValue } from '@punyts/state-sync';
import type { JsonObject } from './lookups.js';
import { EDGE_LOOKUPS, lookupKey, lookupRowsOf, LookupTaken, uniqueRowsOf } from './lookups.js';
import type { LookupHit, LookupRow } from './lookups.js';

/** A write to an owner's edge namespace: a path below its root (`$.account.name`), set or deleted */
export interface EdgeWrite {
    readonly path: string;
    readonly op: 'set' | 'delete';
    readonly value?: JsonValue;
}

/** What a change of an owner's records writes, and what it answers */
export interface EdgeChange<T> {
    readonly writes: readonly EdgeWrite[];
    readonly result: T;
}

/** The kinds of owner the registry gives numbers to; system owners are registered by the server, never through `register` */
export type OwnerKind = 'user' | 'org' | 'system';

/**
 * The edge's records (docs/design/edge-state.md): every owner's in its own state namespace, `<owner>/edge`, found by
 * path or by a declared lookup. Owners are named by id (a person's, an org's or a workspace's); an org and its
 * workspace are one owner. Every change of one owner's records is applied in order, one at a time, and is durable when
 * `change` resolves
 */
export interface EdgeRecords {
    /** The owner's records; `{}` when it has none or is not registered */
    read(owner: string): Promise<JsonObject>;
    /**
     * Changes the owner's records: `work` reads them as they are now and answers the writes and the result. A write
     * that gives a unique lookup a key another owner holds is refused with `LookupTaken`, and nothing is written
     */
    change<T>(owner: string, work: (records: JsonObject) => EdgeChange<T> | Promise<EdgeChange<T>>): Promise<T>;
    /** The live records a lookup finds by key, in no order; an expired one is never found */
    find(lookup: string, key: string): Promise<readonly LookupHit[]>;
    /** Registers an owner, giving it a statenet number; one already registered keeps its number */
    register(kind: OwnerKind, id: string, workspaceId: string): Promise<string>;
    /** Every registered owner of a kind, by id */
    owners(kind: OwnerKind): Promise<readonly string[]>;
    /** Removes an owner's records whole (an org deleted) */
    remove(owner: string): Promise<void>;
}

/** Applies writes to a copy of a state, creating parents, as an authority's server writes do */
export function applyWrites(state: JsonObject, writes: readonly EdgeWrite[]): JsonObject {
    const next = structuredClone(state) as Record<string, JsonValue>;
    for (const write of writes) {
        const keys = write.path.split('.').slice(1);
        if (keys.length === 0) throw new Error('A write replaces a key, never the root');
        let level: Record<string, JsonValue> = next;
        for (const key of keys.slice(0, -1)) {
            const child = level[key];
            if (typeof child !== 'object' || child === null || Array.isArray(child)) {
                if (write.op === 'delete') {
                    level = {};
                    break;
                }
                level[key] = {};
            }
            level = level[key] as Record<string, JsonValue>;
        }
        const last = keys[keys.length - 1] as string;
        if (write.op === 'delete') delete level[last];
        else level[last] = structuredClone(write.value) as JsonValue;
    }
    return next;
}

/** Whether a row is live at a time */
const live = (row: LookupRow, now: string): boolean => row.expiresAt === undefined || row.expiresAt > now;

/**
 * The edge's records in memory, with their lookups: for tests, and as the reference of what a storage does. Owners are
 * numbered from 1000000000 in the order they register
 */
export class MemoryEdgeRecords implements EdgeRecords {
    private readonly states = new Map<string, JsonObject>();
    private readonly registry = new Map<string, { readonly kind: OwnerKind; readonly number: string; readonly workspaceId: string }>();
    private readonly queues = new Map<string, Promise<unknown>>();
    private next = 1_000_000_000;

    constructor(private readonly now: () => Date = () => new Date()) {}

    /** The owner whose records these are: a workspace id names its org's */
    private ownerOf(id: string): string {
        if (this.registry.has(id)) return id;
        for (const [owner, entry] of this.registry) if (entry.workspaceId === id) return owner;
        return id;
    }

    async read(owner: string): Promise<JsonObject> {
        return structuredClone(this.states.get(this.ownerOf(owner)) ?? {});
    }

    change<T>(owner: string, work: (records: JsonObject) => EdgeChange<T> | Promise<EdgeChange<T>>): Promise<T> {
        const id = this.ownerOf(owner);
        const run = async (): Promise<T> => {
            const { writes, result } = await work(structuredClone(this.states.get(id) ?? {}));
            if (writes.length === 0) return result;
            const next = applyWrites(this.states.get(id) ?? {}, writes);
            const now = this.now().toISOString();
            for (const row of uniqueRowsOf(lookupRowsOf(next))) {
                if (!live(row, now)) continue;
                for (const [other, state] of this.states) {
                    if (other === id) continue;
                    if (lookupRowsOf(state).some((held) => held.name === row.name && held.key === row.key && live(held, now))) throw new LookupTaken(row.name);
                }
            }
            this.states.set(id, next);
            return result;
        };
        const queued = (this.queues.get(id) ?? Promise.resolve()).then(run, run);
        this.queues.set(id, queued.catch(() => undefined));
        return queued;
    }

    async find(lookup: string, key: string): Promise<LookupHit[]> {
        if (!EDGE_LOOKUPS.some((declaration) => declaration.name === lookup)) throw new Error(`No lookup is declared as ${lookup}`);
        const wanted = lookupKey(lookup, key);
        const now = this.now().toISOString();
        const hits: LookupHit[] = [];
        for (const [owner, state] of this.states) {
            for (const row of lookupRowsOf(state)) if (row.name === lookup && row.key === wanted && live(row, now)) hits.push({ owner, path: row.path, value: row.value ?? {} });
        }
        return hits;
    }

    async register(kind: OwnerKind, id: string, workspaceId: string): Promise<string> {
        const known = this.registry.get(id);
        if (known !== undefined) return known.number;
        const number = String(this.next++);
        this.registry.set(id, { kind, number, workspaceId });
        return number;
    }

    async owners(kind: OwnerKind): Promise<string[]> {
        return [...this.registry].filter(([, entry]) => entry.kind === kind).map(([id]) => id);
    }

    async remove(owner: string): Promise<void> {
        this.states.delete(this.ownerOf(owner));
    }
}

/** The value at a path of an owner's records (`['members', userId]`), or undefined */
export function recordAt(records: JsonObject, ...keys: readonly string[]): JsonValue | undefined {
    let value: JsonValue | undefined = records;
    for (const key of keys) {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
        value = (value as JsonObject)[key];
    }
    return value;
}

/** The records of a collection (`members`), by key; `{}` for none */
export function collection(records: JsonObject, ...keys: readonly string[]): Record<string, JsonObject> {
    const value = recordAt(records, ...keys);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, JsonObject>) : {};
}

/** The path of a record: `$.members.<id>` */
export const pathOf = (...keys: readonly string[]): string => ['$', ...keys].join('.');

/** A set write */
export const set = (value: JsonValue, ...keys: readonly string[]): EdgeWrite => ({ path: pathOf(...keys), op: 'set', value });

/** A delete write */
export const remove = (...keys: readonly string[]): EdgeWrite => ({ path: pathOf(...keys), op: 'delete' });

/** The deletes of a collection's records whose `field` (an ISO time) is past: an expired session, link or code */
export function expiredIn(records: JsonObject, field: string, now: Date, ...keys: readonly string[]): EdgeWrite[] {
    const at = now.toISOString();
    return Object.entries(collection(records, ...keys))
        .filter(([, record]) => typeof record[field] === 'string' && (record[field] as string) <= at)
        .map(([key]) => remove(...keys, key));
}

/** A record key from a token's hash: never integer-like, so the collection keeps its order */
export const hashKey = (hash: string): string => `k${hash}`;

/** The hash a record key holds */
export const keyHash = (key: string): string => key.slice(1);
