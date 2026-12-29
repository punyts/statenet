import { randomUUID } from 'node:crypto';
import { report } from '@punyts/core';
import { createAuthority } from '@punyts/state-sync/authority';
import type { Authority, AuthorityOptions, EpochStorage } from '@punyts/state-sync/authority';
import type { Change, JsonValue as SyncValue } from '@punyts/state-sync';
import type { PartNode } from '../../application/ports/PartNode.js';
import { VERSION_KEY } from '@punyts/stateui-app/core';
import type { ReleasedBodies, ReleasedBody } from '../../application/ports/ReleasedBodies.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import { PART_KEY, partBodyOf, partHeaderOf, partIndexOf, partIndexState } from '../../domain/PartNamespace.js';
import type { PartHeader, PartIndexEntry } from '../../domain/PartNamespace.js';
import { releasedBodyOf } from '../../domain/releasedBody.js';
import { isPartAddress, OWNER_IDS, PART_KEYS, parseAddress, partIndexAddress } from '../../domain/StateAddress.js';
import type { OwnerNames } from '../../domain/StateAddress.js';
import { syncNamespaceOf } from '../sync/DatasetNamespaces.js';
import { SEED_HASH_PATH } from '../../../seed.js';

/** How many changes a part's namespace keeps, for sync; a released body is kept apart, by version (`ReleasedBodies`) */
export const PART_LOG_LENGTH = 50;

/** The reason a part's authority refuses a replace made from a revision that moved on */
export const STALE_PART = 'the part changed since it was read';

/** The reason a part's authority refuses a change of its `@part` */
export const PART_HEADER_FIXED = 'a part keeps its @part: its id, kind and creation time';

/** The reason the index refuses a change: only the node derives it */
export const INDEX_DERIVED = 'the part index is derived by the owner node; nothing writes it';

/** The reason the index refuses a derived change made from an index that moved on: it is derived again */
const STALE_INDEX = 'the part index changed since it was read';

/** The category of the index's reports: an entry derived again, a derive retried or given up, the index rebuilt */
const INDEX_CATEGORY = 'statenet.index';

/** The category of the released bodies' reports: releases not kept */
const RELEASE_CATEGORY = 'statenet.releases';

/** How long a failed derive waits before each next try */
const RETRY_MS = [50, 250, 1_000, 4_000];

/**
 * Where the namespaces are saved, and, when the storage can list them, the addresses saved under a prefix, or each with
 * the revision it is saved at (`heads`, so a rebuild loads only the parts the index lacks or has at an older revision)
 */
export type PartStorage = EpochStorage & {
    addresses?(prefix: string): Promise<readonly string[]>;
    heads?(prefix: string): Promise<ReadonlyMap<string, number>>;
};

/**
 * The namespaces of an owner's parts on its node (docs/design/statenet-patterns.md, "Where parts are kept"): an authority
 * per part at `<owner>/<key>/<name>`, whose state is the part (`@part` and the body), and the index at
 * `<owner>/system/parts`, which this node derives from each part's `@part` as its changes land. A dataset's authority is
 * `DatasetNamespaces`', given the same handlers here (`attach`). A part's authority refuses a replace made from a
 * revision that moved on (`STALE_PART`) and any change of its `@part` (`PART_HEADER_FIXED`). The index refuses every
 * change but this node's own derived ones (`INDEX_DERIVED`), each a compare-and-set of one entry, so an older derive
 * never overwrites a newer entry; it is rebuilt from the stored parts before its first read. With `releases`, a part whose
 * state is a release (`@version` with the hash of its content) has its body kept under that version as it lands
 * (docs/design/statenet-library.md, "Released bodies")
 */
export class PartNamespaces {
    private readonly authorities = new Map<string, Promise<Authority>>();
    private deriving: Promise<void> = Promise.resolve();
    private readonly pending = new Set<string>();
    /** The ids of the index changes this node made, until the index took them */
    private readonly own = new Set<string>();
    private rebuilt: Promise<void> | undefined;
    /**
     * The index's entries as its authority holds them, kept up to date from its applied changes, and the revision they
     * are at: copying the whole index for every read made the reads after a seed's install quadratic
     */
    private entries: { readonly authority: Authority; readonly map: Map<string, PartIndexEntry>; revision: number } | undefined;
    private closed = false;
    private readonly owners: OwnerNames;
    private node: PartNode | undefined;
    /** The versions kept by this node, `<kind>/<id>/<version>`, so a part's later changes do not keep one again */
    private readonly kept = new Set<string>();
    /** Released bodies waiting for the next keep, and whether one is chained */
    private readonly toKeep: ReleasedBody[] = [];
    private keeping = false;

    constructor(
        private readonly store: PartStorage,
        private readonly ownerId: string,
        owners: OwnerNames = OWNER_IDS,
        private readonly now: () => Date = () => new Date(),
        private readonly releases?: ReleasedBodies,
        /** Where the parts keep their byte values: the node's byte tier and the owner it keeps them for */
        private readonly bytes?: AuthorityOptions['bytes']
    ) {
        this.owners = owners;
    }

    /** The node the index is written through; set once it exists, as it is made with this host */
    use(node: PartNode): void {
        this.node = node;
    }

    /** The address of the owner's part index */
    indexAddress(): string {
        return partIndexAddress(this.ownerId, this.owners);
    }

    /** The address of the hash of the seed a seed owner was last brought up to (`SEED_HASH_PATH`) */
    seedHashAddress(): string {
        return `${this.owners.of(this.ownerId)}/${SEED_HASH_PATH}`;
    }

    /** True for a namespace this host starts: a part of the owner (datasets aside), its index or its seed hash */
    holds(address: string): boolean {
        if (address === this.indexAddress() || address === this.seedHashAddress()) return true;
        return isPartAddress(address, this.ownerId, this.owners) && parseAddress(address)?.branch !== 'data';
    }

    /** The authority of a part or the index at an address, saving under `epoch`; undefined for another address */
    hosted(address: string, epoch: number): Promise<Authority | undefined> {
        if (!this.holds(address)) return Promise.resolve(undefined);
        let authority = this.authorities.get(address);
        if (authority === undefined) {
            if (this.closed) return Promise.reject(new Error('The parts are closed'));
            const index = address === this.indexAddress();
            // the seed hash is plain state, not a part: nothing is derived from it
            const plain = address === this.seedHashAddress();
            authority = createAuthority({
                namespace: syncNamespaceOf(address),
                createParents: true,
                logLength: index ? 10 : PART_LOG_LENGTH,
                storage: { load: () => this.store.load(address), save: (_namespace, stored) => this.store.save(address, stored, epoch) },
                ...(this.bytes !== undefined && { bytes: this.bytes })
            }).then((made) => {
                if (index) this.guardIndex(made);
                else if (!plain) this.attach(address, made);
                return made;
            });
            const made = authority;
            made.catch(() => {
                if (this.authorities.get(address) === made) this.authorities.delete(address);
            });
            this.authorities.set(address, made);
        }
        return authority;
    }

    /** Gives a part's authority the stale check, the fixed `@part` and the index derivation */
    attach(address: string, authority: Authority): void {
        authority.onChange('$', ({ change, stale, get }) => {
            if (change.path === '$' && stale) return { result: 'reject', reason: STALE_PART };
            return headerProblem(change, get(`$.${PART_KEY}`)) === undefined ? undefined : { result: 'reject', reason: PART_HEADER_FIXED };
        });
        // changes that land together are derived once, from the state after them
        authority.onChanges((changes) => {
            // a release always writes `@version`: the state is checked only after a change that could have
            if (changes.some((change) => change.path === '$' || change.path.startsWith(`$.${VERSION_KEY}`))) this.keepRelease(address, authority.state() as JsonObject);
            if (this.pending.has(address)) return;
            this.pending.add(address);
            this.deriving = this.deriving
                // a turn of the event loop before each: a seed lands thousands of parts at once, and their derives
                // would otherwise run as one chain of microtasks, so the node answered no link and no socket meanwhile
                .then(() => new Promise<void>((done) => setImmediate(done)))
                .then(() => {
                    this.pending.delete(address);
                    return this.deriveWithRetries(address, authority);
                })
                .catch(() => undefined);
        });
    }

    /**
     * Keeps the released bodies given (a seed's, installed as one batch) after the part changes made so far, so
     * `settled` waits for them too; the releases that land together are kept in one call
     */
    keepReleases(bodies: readonly ReleasedBody[]): Promise<void> {
        const releases = this.releases;
        if (releases === undefined) return this.deriving;
        for (const body of bodies) {
            if (this.kept.has(keptKey(body))) continue;
            this.kept.add(keptKey(body));
            this.toKeep.push(body);
        }
        if (this.toKeep.length === 0 || this.keeping) return this.deriving;
        this.keeping = true;
        this.deriving = this.deriving.then(() => {
            this.keeping = false;
            const fresh = this.toKeep.splice(0);
            return releases.keep(this.ownerId, fresh).catch((error: unknown) => {
                for (const body of fresh) this.kept.delete(keptKey(body));
                report(RELEASE_CATEGORY, 'Released bodies not kept', { count: fresh.length, error: error instanceof Error ? error.name : typeof error });
            });
        });
        return this.deriving;
    }

    /** Keeps the body of a part whose state is a release, unless this node kept that version already */
    private keepRelease(address: string, state: JsonObject): void {
        if (this.releases === undefined) return;
        const header = partHeaderOf(state);
        const name = parseAddress(address)?.key;
        if (header === undefined || name === undefined) return;
        const stamp = state[VERSION_KEY];
        // a part edited since its release keeps that release's `@version`: one kept here is not hashed again
        if (!isJsonObject(stamp) || typeof stamp['version'] !== 'string' || this.kept.has(`${header.kind}/${header.id}/${stamp['version']}`)) return;
        const released = releasedBodyOf(header.kind, header.id, name, partBodyOf(header.kind, state));
        if (released !== undefined) void this.keepReleases([released]);
    }

    /** Resolves when the index caught up with every part change made so far, and the released bodies are kept */
    settled(): Promise<void> {
        return this.deriving;
    }

    async release(address: string): Promise<void> {
        const authority = this.authorities.get(address);
        if (authority === undefined) return;
        this.authorities.delete(address);
        await this.closeOne(authority);
    }

    async close(): Promise<void> {
        this.closed = true;
        await this.deriving;
        const open = [...this.authorities.values()];
        this.authorities.clear();
        await Promise.all(open.map((authority) => this.closeOne(authority)));
    }

    /** A namespace's state as it is open here, or else as stored, without opening it */
    async peek(address: string): Promise<unknown> {
        const open = this.authorities.get(address);
        return open !== undefined ? (await open).state() : (await this.store.load(address))?.state;
    }

    /** The index entries now, by id; the first read rebuilds the index from the stored parts */
    async index(): Promise<ReadonlyMap<string, PartIndexEntry>> {
        const node = this.node;
        if (node === undefined) return new Map();
        this.rebuilt ??= this.rebuild(node).catch((error: unknown) => {
            this.rebuilt = undefined;
            report(INDEX_CATEGORY, 'Part index not rebuilt', { error: error instanceof Error ? error.name : typeof error });
        });
        await this.rebuilt;
        return this.entriesOf(await node.authority(this.indexAddress()));
    }

    /** The entries of the index authority given, read whole only when it is new or changed in a way not followed */
    private entriesOf(authority: Authority): ReadonlyMap<string, PartIndexEntry> {
        const kept = this.entries;
        if (kept?.authority === authority && kept.revision === authority.revision()) return kept.map;
        const map = partIndexOf(authority.state());
        if (kept?.authority === authority) {
            kept.map.clear();
            for (const [id, entry] of map) kept.map.set(id, entry);
            kept.revision = authority.revision();
            return kept.map;
        }
        const entries = { authority, map, revision: authority.revision() };
        this.entries = entries;
        authority.onChanges((changes) => {
            if (this.entries !== entries) return;
            for (const change of changes) {
                const id = /^\$\.[^.[\]]+$/.test(change.path) ? change.path.slice(2) : undefined;
                // a change of anything but one whole entry is read whole at the next read
                if (id === undefined || (change.op !== 'set' && change.op !== 'delete')) return;
                const entry = change.op === 'set' ? partIndexOf({ [id]: change.value ?? null }).get(id) : undefined;
                if (entry === undefined) entries.map.delete(id);
                else entries.map.set(id, entry);
                entries.revision = change.revision;
            }
        });
        return map;
    }

    private guardIndex(authority: Authority): void {
        authority.onChange('$', ({ change, stale }) => {
            if (!this.own.delete(change.id)) return { result: 'reject', reason: INDEX_DERIVED };
            return stale ? { result: 'reject', reason: STALE_INDEX } : undefined;
        });
    }

    private async closeOne(opening: Promise<Authority>): Promise<void> {
        const authority = await opening.catch(() => undefined);
        if (authority === undefined) return;
        await authority.flush().catch(() => undefined);
        authority.close();
    }

    /** One entry change of the index, made from the index at `base`; false when the index moved on (derive again) */
    private async writeIndex(node: PartNode, change: Omit<Change, 'id' | 'base'>, base: number): Promise<boolean> {
        const id = randomUUID();
        this.own.add(id);
        try {
            const outcome = await node.write(this.indexAddress(), { ...change, id, base } as Change);
            if (outcome.result !== 'rejected') return true;
            if (outcome.reason === STALE_INDEX) return false;
            throw new Error('The part index refused a derived entry');
        } finally {
            this.own.delete(id);
        }
    }

    /** Derives the index entry of a part, tried again after a failure, and reported when it still fails */
    private async deriveWithRetries(address: string, authority: Authority): Promise<void> {
        for (let attempt = 0; ; attempt++) {
            try {
                if (await this.derive(address, authority.state(), authority.revision())) return;
            } catch (error) {
                if (attempt >= RETRY_MS.length || this.closed) {
                    report(INDEX_CATEGORY, 'Part index entry not derived', { error: error instanceof Error ? error.name : typeof error });
                    return;
                }
                report(INDEX_CATEGORY, 'Part index entry derived again after a failure', { attempt: attempt + 1 });
                await new Promise((done) => setTimeout(done, RETRY_MS[attempt]));
                continue;
            }
            // the index moved on between the read and the write: derive from it again
            if (attempt >= RETRY_MS.length * 4) {
                report(INDEX_CATEGORY, 'Part index entry not derived: the index kept moving', {});
                return;
            }
        }
    }

    /**
     * Sets the index entry of the part at an address from its state, or removes it once the namespace holds no part.
     * An entry of the same namespace at a revision as new or newer stays (an older derive never overwrites it). False
     * when the index moved on meanwhile
     */
    private async derive(address: string, state: { [key: string]: SyncValue }, revision: number): Promise<boolean> {
        const node = this.node;
        const parsed = parseAddress(address);
        if (node === undefined || parsed === undefined) return true;
        const index = await node.authority(this.indexAddress());
        const header = partHeaderOf(state);
        if (header !== undefined) {
            // the part's own entry only: copying the whole index for each part made a seed's install quadratic
            const was = partIndexOf({ [header.id]: index.get(`$.${header.id}`) ?? null }).get(header.id);
            if (was !== undefined && was.kind === header.kind && was.name === parsed.key && was.revision >= revision) return true;
            return this.writeIndex(node, { path: `$.${header.id}`, op: 'set', value: this.entryOf(header, parsed.key, revision) as unknown as SyncValue }, index.revision());
        }
        // the part went from here (deleted, or renamed away): its entry goes, unless it names the part's new place
        for (const [id, entry] of [...this.entriesOf(index)]) {
            if (PART_KEYS[entry.kind] === parsed.branch && entry.name === parsed.key && !(await this.writeIndex(node, { path: `$.${id}`, op: 'delete' }, index.revision()))) return false;
        }
        return true;
    }

    private entryOf(header: PartHeader, name: string, revision: number): PartIndexEntry {
        return { kind: header.kind, name, revision, createdAt: header.createdAt, updatedAt: this.now().toISOString() };
    }

    /**
     * The owner's addresses whose stored state holds a part header (`@part` of any kind, one no longer known too), or
     * none when the storage cannot list its addresses
     */
    async partAddresses(): Promise<string[]> {
        if (this.store.addresses === undefined) return [];
        const found: string[] = [];
        for (const address of await this.store.addresses(`${this.owners.of(this.ownerId)}/`)) {
            const open = this.authorities.get(address);
            const state = open !== undefined ? (await open).state() : (await this.store.load(address))?.state;
            const header = typeof state === 'object' && state !== null ? (state as Record<string, unknown>)['@part'] : undefined;
            if (typeof header === 'object' && header !== null) found.push(address);
        }
        return found;
    }

    /**
     * Rebuilds the index from the stored parts (a node that starts, or an index lost or behind): an entry for each part
     * the storage holds, unless the index has it at that revision or newer, and no entry for a part whose namespace
     * holds no part with its id, written as one replace of the index (one durable write however many parts changed).
     * A storage that cannot list its addresses keeps the index as it is. With `heads` only the namespaces whose saved
     * revision the index lacks are loaded (a part made or changed while its derive was lost), not every part
     */
    private async rebuild(node: PartNode): Promise<void> {
        if (this.store.addresses === undefined && this.store.heads === undefined) return;
        const prefix = `${this.owners.of(this.ownerId)}/`;
        const heads = this.store.heads === undefined ? undefined : await this.store.heads(prefix);
        const listed = heads !== undefined ? [...heads.keys()] : await (this.store.addresses as (prefix: string) => Promise<readonly string[]>)(prefix);
        const addressOf = (entry: PartIndexEntry): string => `${prefix}${PART_KEYS[entry.kind]}/${entry.name}`;
        // the revision the index has each part's address at; a saved revision at or below it needs no load
        const indexed = new Map<string, number>();
        for (const entry of partIndexOf((await node.authority(this.indexAddress())).state()).values()) indexed.set(addressOf(entry), Math.max(entry.revision, indexed.get(addressOf(entry)) ?? 0));
        const current = (address: string): boolean => heads !== undefined && this.authorities.get(address) === undefined && (heads.get(address) ?? Infinity) <= (indexed.get(address) ?? -1);
        const stateAt = async (address: string): Promise<{ state: unknown; revision: number }> => {
            const open = this.authorities.get(address);
            if (open !== undefined) {
                const authority = await open;
                return { state: authority.state(), revision: authority.revision() };
            }
            const stored = await this.store.load(address);
            return { state: stored?.state, revision: stored?.revision ?? 0 };
        };
        const found = new Map<string, { header: PartHeader; name: string; revision: number }>();
        let loaded = 0;
        for (const address of listed) {
            const parsed = parseAddress(address);
            if (parsed === undefined || !isPartAddress(address, this.ownerId, this.owners) || current(address)) continue;
            loaded++;
            const { state, revision } = await stateAt(address);
            const header = partHeaderOf(state);
            if (header !== undefined) found.set(header.id, { header, name: parsed.key, revision });
        }
        let changed = 0;
        // the derived index lands as one change (a replace of the whole index), not one write per entry
        for (let attempt = 0; attempt < 5; attempt++) {
            const index = await node.authority(this.indexAddress());
            const entries = partIndexOf(index.state());
            const next = new Map(entries);
            let differs = 0;
            for (const [id, part] of found) {
                const was = entries.get(id);
                if (was !== undefined && was.kind === part.header.kind && was.name === part.name && was.revision >= part.revision) continue;
                next.set(id, this.entryOf(part.header, part.name, part.revision));
                differs++;
            }
            for (const [id, entry] of entries) {
                if (found.has(id)) continue;
                const address = addressOf(entry);
                if (current(address) || partHeaderOf((await stateAt(address)).state)?.id === id) continue;
                next.delete(id);
                differs++;
            }
            if (differs === 0) break;
            if (await this.writeIndex(node, { path: '$', op: 'replace', value: partIndexState(next) as unknown as SyncValue }, index.revision())) {
                changed = differs;
                break;
            }
        }
        report(INDEX_CATEGORY, 'Part index rebuilt', { listed: listed.length, loaded, changed });
    }
}

function keptKey(body: ReleasedBody): string {
    return `${body.kind}/${body.id}/${body.version}`;
}

/** Why a change would alter a part's `@part`, given the stored one; undefined when it keeps it */
function headerProblem(change: Change, stored: unknown): string | undefined {
    if (change.path === `$.${PART_KEY}` || change.path.startsWith(`$.${PART_KEY}.`)) return PART_HEADER_FIXED;
    if (change.path !== '$' || partHeaderOf({ [PART_KEY]: stored }) === undefined) return undefined;
    const value = change.value;
    // a delete empties the namespace; any other state keeps the stored header exactly
    if (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0) return undefined;
    const next = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[PART_KEY] : undefined;
    return JSON.stringify(next) === JSON.stringify(stored) ? undefined : PART_HEADER_FIXED;
}
