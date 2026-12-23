import { createAuthority } from '@punyts/state-sync/authority';
import type { Authority, EpochStorage } from '@punyts/state-sync/authority';
import type { JsonValue } from '@punyts/state-sync';
import type { JsonObject } from './lookups.js';
import type { ServerNamespaces } from '../../node/StatenetNode.js';
import type { OwnerNumbers } from '../../node/OwnerNumbers.js';
import { applyWrites } from './records.js';
import type { EdgeChange, EdgeRecords, OwnerKind } from './records.js';
import { edgeAddress, isEdgeAddress, lookupRowsOf, LookupTaken, uniqueRowsOf } from './lookups.js';
import type { LookupHit, LookupRow } from './lookups.js';

/** An edge namespace keeps a short catch-up log: no device syncs it, and `state_change` keeps every change */
const EDGE_LOG_LENGTH = 50;

/** A lookup row as the storage answers it: the edge address it is in and the registered owner (its id) of that address */
export interface StoredLookupHit {
    readonly address: string;
    readonly owner: string;
    readonly path: string;
    readonly value: JsonObject;
}

/**
 * What the edge's records need of the database: the stored state of an edge namespace, read without taking its
 * authority (every change is durable before it is answered, so storage is never behind a change the edge made), the
 * lookups the storage keeps in each save, and the registry of owners' numbers
 */
export interface EdgeRecordStorage {
    /** The stored state of an edge namespace, or undefined when it has none */
    read(address: string, workspaceId: string): Promise<JsonObject | undefined>;
    /** The live rows of a lookup with a key (folded as the lookup folds it) */
    find(lookup: string, key: string, now: Date): Promise<readonly StoredLookupHit[]>;
    /**
     * Claims unique lookup keys for an edge namespace atomically, all or none, while the change that gives them is
     * checked and written: answers the name of a lookup whose key another address claims. Two claims of one key at
     * once, from any server, never both succeed; a claim its server never releases lapses
     */
    claim(address: string, rows: readonly LookupRow[]): Promise<string | undefined>;
    /** Gives up an edge namespace's claims of these keys */
    release(address: string, rows: readonly LookupRow[]): Promise<void>;
    /** Registers an owner, answering its number: the one it has when it is registered */
    register(kind: OwnerKind, id: string, workspaceId: string): Promise<string>;
    /** Every registered owner of a kind, by id */
    owners(kind: OwnerKind): Promise<readonly string[]>;
}

/**
 * The owners' edge namespaces, `<owner>/edge`, which the server's owner node orders like a person's settings and the
 * aggregate saves in the owner's workspace (docs/design/edge-state.md). Only the edge writes them, with server writes:
 * every change a client submits is refused
 */
export class EdgeNamespaces implements ServerNamespaces {
    private readonly authorities = new Map<string, Promise<Authority>>();
    private closed = false;

    constructor(private readonly storage: (address: string) => Promise<EpochStorage>) {}

    holds(address: string): boolean {
        return isEdgeAddress(address);
    }

    hosted(address: string, epoch: number): Promise<Authority> {
        let authority = this.authorities.get(address);
        if (authority === undefined) {
            if (this.closed) return Promise.reject(new Error('The edge records are closed'));
            const made = (async () => {
                const store = await this.storage(address);
                const opened = await createAuthority({
                    namespace: address.replaceAll('/', '.'),
                    createParents: true,
                    logLength: EDGE_LOG_LENGTH,
                    storage: { load: () => store.load(address), save: (_namespace, stored) => store.save(address, stored, epoch) }
                });
                opened.onChange('$', () => ({ result: 'reject', reason: 'Only the edge writes its records' }));
                return opened;
            })();
            made.catch(() => {
                if (this.authorities.get(address) === made) this.authorities.delete(address);
            });
            this.authorities.set(address, made);
            authority = made;
        }
        return authority;
    }

    async release(address: string): Promise<void> {
        const authority = this.authorities.get(address);
        if (authority === undefined) return;
        this.authorities.delete(address);
        await closeOne(authority);
    }

    async close(): Promise<void> {
        this.closed = true;
        const open = [...this.authorities.values()];
        this.authorities.clear();
        await Promise.all(open.map(closeOne));
    }
}

async function closeOne(opening: Promise<Authority>): Promise<void> {
    const authority = await opening.catch(() => undefined);
    if (authority === undefined) return;
    await authority.flush().catch(() => undefined);
    authority.close();
}

/** Whether a value is a JSON object */
const isObject = (value: JsonValue | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The edge's records in the statenet: reads from storage, changes through the authority of the owner's edge namespace
 * (taken by the owner node), lookups from the rows the storage keeps
 */
export class StateEdgeRecords implements EdgeRecords {
    private readonly queues = new Map<string, Promise<unknown>>();

    constructor(
        private readonly storage: EdgeRecordStorage,
        private readonly numbers: Pick<OwnerNumbers, 'ensure' | 'nameOf' | 'idOfName'>,
        /** The authority of an address this server orders, taken by its owner node; undefined when it cannot be taken */
        private readonly authorityAt: (address: string) => Promise<Authority | undefined>,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** The owner's edge address and workspace; undefined for an owner with no number */
    private async place(owner: string): Promise<{ readonly address: string; readonly workspaceId: string } | undefined> {
        const name = await this.numbers.nameOf(owner);
        if (!/^[0-9]+$/.test(name)) return undefined;
        return { address: edgeAddress(name), workspaceId: await this.numbers.idOfName(name) };
    }

    async read(owner: string): Promise<JsonObject> {
        const place = await this.place(owner);
        if (place === undefined) return {};
        return (await this.storage.read(place.address, place.workspaceId)) ?? {};
    }

    async change<T>(owner: string, work: (records: JsonObject) => EdgeChange<T> | Promise<EdgeChange<T>>): Promise<T> {
        const place = await this.place(owner);
        if (place === undefined) throw new Error(`No owner number is known for ${owner}`);
        const { address } = place;
        const run = async (): Promise<T> => {
            const authority = await this.authorityAt(address);
            if (authority === undefined) throw new Error(`The records of ${address} cannot be reached now`);
            const current = authority.get('$');
            const before = isObject(current) ? current : {};
            const { writes, result } = await work(structuredClone(before));
            if (writes.length === 0) return result;
            const after = applyWrites(before, writes);
            const claimed = await this.claimUnique(address, before, after);
            try {
                await this.checkUnique(address, claimed);
                // a delete of what is not there is nothing to write, and the authority refuses a missing parent
                const effective = writes.filter((write) => write.op !== 'delete' || authority.get(write.path) !== undefined);
                if (effective.length > 0) {
                    authority.writeAll(effective.map((write) => (write.op === 'delete' ? { path: write.path, op: 'delete' as const } : { path: write.path, op: 'set' as const, value: write.value as JsonValue })));
                    await authority.whenDurable();
                }
            } finally {
                // the saved rows hold the keys from here on
                if (claimed.length > 0) await this.storage.release(address, claimed).catch(() => undefined);
            }
            return result;
        };
        const queued = (this.queues.get(address) ?? Promise.resolve()).then(run, run);
        const settled = queued.catch(() => undefined);
        this.queues.set(address, settled);
        void settled.then(() => {
            if (this.queues.get(address) === settled) this.queues.delete(address);
        });
        return queued;
    }

    /**
     * Claims the unique keys a change gives its owner (live, and not held before it), so that no other change takes
     * one until this one is saved: refuses the change when another owner's change claims one. Answers the rows claimed
     */
    private async claimUnique(address: string, before: JsonObject, after: JsonObject): Promise<LookupRow[]> {
        const held = new Set(uniqueRowsOf(lookupRowsOf(before)).map((row) => `${row.name}\n${row.key}`));
        const now = this.now().toISOString();
        const fresh = uniqueRowsOf(lookupRowsOf(after)).filter((row) => !held.has(`${row.name}\n${row.key}`) && (row.expiresAt === undefined || row.expiresAt > now));
        if (fresh.length === 0) return [];
        const taken = await this.storage.claim(address, fresh);
        if (taken !== undefined) throw new LookupTaken(taken);
        return fresh;
    }

    /** Refuses a change whose claimed keys another owner's live record holds */
    private async checkUnique(address: string, claimed: readonly LookupRow[]): Promise<void> {
        const now = this.now();
        for (const row of claimed) {
            const hits = await this.storage.find(row.name, row.key, now);
            if (hits.some((hit) => hit.address !== address)) throw new LookupTaken(row.name);
        }
    }

    async find(lookup: string, key: string): Promise<LookupHit[]> {
        const hits = await this.storage.find(lookup, key, this.now());
        return hits.map((hit) => ({ owner: hit.owner, path: hit.path, value: hit.value }));
    }

    async register(kind: OwnerKind, id: string, workspaceId: string): Promise<string> {
        const number = await this.storage.register(kind, id, workspaceId);
        await this.numbers.ensure(id, workspaceId);
        return number;
    }

    async owners(kind: OwnerKind): Promise<readonly string[]> {
        return this.storage.owners(kind);
    }

    async remove(owner: string): Promise<void> {
        await this.change(owner, (records) => ({ writes: Object.keys(records).map((key) => ({ path: `$.${key}`, op: 'delete' as const })), result: undefined }));
    }
}
