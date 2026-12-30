import { createAuthority } from '@punyts/state-sync/authority';
import type { Authority, AuthorityOptions, ChangeVerdict, EpochStorage, GrantContext, RequestOptions, ServerWrite } from '@punyts/state-sync/authority';
import type { ModelPart } from '@punyts/stateui-app/core';
import type { JsonValue as SyncJson } from '@punyts/state-sync';
import type { PartNode } from '../../application/ports/PartNode.js';
import { datasetOfAddress, datasetStateAddress, OWNER_IDS } from '../../domain/StateAddress.js';
import type { OwnerNames } from '../../domain/StateAddress.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import { isAtOrBelow } from './dataWrites.js';
import type { PartNamespaces } from '../statenet/PartNamespaces.js';
import { recordsReason } from './DatasetModels.js';
import { PART_LOG_LENGTH } from '../statenet/PartNamespaces.js';
import type { DatasetModels } from './DatasetModels.js';
import { stampRecords } from './stamps.js';
import type { StampParties } from './stamps.js';
import { RecordChanges, toggledBy, withSubjects } from './dataChanges.js';
import type { SeenChange } from './dataChanges.js';

/** Where a dataset's namespace holds its records: `$.data.records.<key>` */
export const RECORDS_PATH = '$.data.records';

/** The records of a dataset's whole state */
function recordsOf(state: unknown): JsonValue {
    const data = typeof state === 'object' && state !== null ? (state as { data?: unknown }).data : undefined;
    const records = typeof data === 'object' && data !== null ? (data as { records?: unknown }).records : undefined;
    return (typeof records === 'object' && records !== null ? records : {}) as JsonValue;
}

/** The model a dataset's whole state names, if any */
function modelNamed(state: unknown): string | undefined {
    const model = typeof state === 'object' && state !== null ? (state as { model?: unknown }).model : undefined;
    return typeof model === 'string' ? model : undefined;
}

/** The reason a dataset refuses a write before its model was read (a read that failed); it is read again meanwhile */
export const MODEL_NOT_READ = "the dataset's model is being read; try again";

/** The reason a dataset refuses a replace naming a model that was not read first */
export function modelUnread(model: string): string {
    return `the model "${model}" was not read before the write that names it; try again`;
}

/** The sync namespace of a dataset's authority, its address with dots (`<owner>.data.<dataset>`), as a hello names it */
export function syncNamespaceOf(address: string): string {
    return address.replaceAll('/', '.');
}

export interface DatasetNamespacesOptions {
    readonly owners?: OwnerNames;
    /** The part namespaces: each dataset is a part, with the same stale check and its entry in the index */
    readonly parts?: PartNamespaces;
    /** The models records are checked with, by the authority's change handler, whoever writes */
    readonly models?: DatasetModels;
    /**
     * Checks each session's access (docs/design/statenet-requests.md, R3b): the grants' keys, the clock and revocations.
     * Without it sessions are not checked
     */
    readonly context?: () => GrantContext;
    /** Requests of sessions that may request and not write, with `context` */
    readonly requests?: RequestOptions;
    /** Where the datasets keep their byte values: the node's byte tier and the owner it keeps them for */
    readonly bytes?: AuthorityOptions['bytes'];
    /**
     * A record was added to a dataset by an actor (an owner number), once ordered: whoever adds a record may get a
     * right to change it (docs/design/statenet-record-field-rights.md)
     */
    readonly created?: (dataset: string, key: string, actor: string) => void;
    /**
     * The parties of the workspace's members, for fields stamped `actor` (docs/design/stateui-hard-ip-gaps.md, G1).
     * Without it a writer's party is their owner number
     */
    readonly parties?: StampParties;
    /** The time a field stamped `now` takes, an ISO string; the clock by default */
    readonly now?: () => string;
    /**
     * What each dataset that turns its change log on (`audit: true`) added, changed or deleted, once ordered
     * (docs/design/stateui-hard-ip-gaps.md, G8). Never values
     */
    readonly changes?: (changes: readonly SeenChange[]) => void;
}

/** Where a dataset's state says whether it keeps a change log: its body's `audit` */
export const AUDIT_PATH = '$.audit';

/** The keys of the records a state holds */
function recordKeys(state: unknown): Set<string> {
    const records = isJsonObject(state as JsonValue) ? (state as JsonObject).data : undefined;
    const map = isJsonObject(records as JsonValue) ? (records as JsonObject).records : undefined;
    return new Set(isJsonObject(map as JsonValue) ? Object.keys(map as JsonObject) : []);
}

/**
 * The namespaces of an owner's datasets (docs/design/statenet-patterns.md, "Where parts are kept"): each dataset is the
 * part at `<owner>/data/<dataset>`, its `@part` and `model` beside its records at `$.data.records`. The owner's
 * node orders it: `authority` reaches it through the node (claimed here when another server orders it), and the node
 * starts and releases it by address (`hosted`, `release`). Each authority checks records against the dataset's
 * model, and, given a context, each session's access (R3b)
 */
export class DatasetNamespaces {
    /** By address */
    private readonly authorities = new Map<string, Promise<Authority>>();
    private closed = false;

    private readonly owners: OwnerNames;
    private node: PartNode | undefined;

    constructor(
        private readonly store: EpochStorage,
        private readonly ownerId: string,
        private readonly options: DatasetNamespacesOptions = {}
    ) {
        this.owners = options.owners ?? OWNER_IDS;
    }

    /** The node datasets are reached through; set once it exists, as it is made with this host */
    use(node: PartNode): void {
        this.node = node;
    }

    /** The address of a dataset of this owner */
    address(name: string): string {
        return datasetStateAddress(this.ownerId, name, this.owners);
    }

    /** The dataset an address of this owner names, or undefined */
    datasetAt(address: string): string | undefined {
        return datasetOfAddress(address, this.ownerId, this.owners);
    }

    /** The dataset's authority, through the owner's node */
    async authority(name: string): Promise<Authority> {
        if (this.node === undefined) throw new Error('The datasets have no node');
        return this.node.authority(this.address(name));
    }

    /** The authority of a dataset at an address of this owner, saving under `epoch`, for the owner's node */
    hosted(address: string, epoch: number): Promise<Authority | undefined> {
        return this.datasetAt(address) === undefined ? Promise.resolve(undefined) : this.opened(address, epoch);
    }

    /** The owner node let a dataset's namespace go: its authority closes here once its saves are done */
    async release(address: string): Promise<void> {
        const authority = this.authorities.get(address);
        if (authority === undefined) return;
        this.authorities.delete(address);
        await this.closeOne(authority);
    }

    /** Closes every dataset's authority once its saves are done */
    async close(): Promise<void> {
        this.closed = true;
        const open = [...this.authorities.values()];
        this.authorities.clear();
        await Promise.all(open.map((authority) => this.closeOne(authority)));
    }

    private async closeOne(opening: Promise<Authority>): Promise<void> {
        const authority = await opening.catch(() => undefined);
        if (authority === undefined) return;
        await authority.flush().catch(() => undefined);
        authority.close();
    }

    /** The stamps of the records a change adds, as the handler's verdict (docs/design/stateui-hard-ip-gaps.md, G1) */
    private stamp(model: ModelPart | undefined, change: { path: string; op: string; value?: unknown }, get: (path: string) => JsonValue | undefined, subject: string | undefined): ChangeVerdict {
        const parties = this.options.parties;
        const party = subject === undefined ? undefined : parties === undefined ? subject : parties.party(subject);
        if (subject !== undefined && party === undefined) void parties?.load(subject).catch(() => undefined);
        const writer = subject === undefined ? undefined : { party, owner: subject === this.owners.of(this.ownerId) };
        const verdict = stampRecords(model, RECORDS_PATH, change, get, writer, (this.options.now ?? (() => new Date().toISOString()))());
        if (verdict === undefined) return undefined;
        return 'reason' in verdict ? { result: 'reject', reason: verdict.reason } : { result: 'adjust', value: verdict.value as SyncJson };
    }

    private opened(address: string, epoch: number): Promise<Authority> {
        let authority = this.authorities.get(address);
        if (authority === undefined) {
            if (this.closed) return Promise.reject(new Error('The datasets are closed'));
            const name = this.datasetAt(address) ?? '';
            const { models, context, requests } = this.options;
            authority = (async () => {
                const made = await createAuthority({
                    namespace: syncNamespaceOf(address),
                    createParents: true,
                    logLength: PART_LOG_LENGTH,
                    storage: { load: () => this.store.load(address), save: (_namespace, stored) => this.store.save(address, stored, epoch) },
                    ...(this.options.bytes !== undefined && { bytes: this.options.bytes }),
                    ...(context === undefined ? {} : { access: { address, context, addAt: `${RECORDS_PATH}.*` }, ...(requests === undefined ? {} : { requests }) })
                });
                // whether the dataset keeps a change log (`audit: true`), and the agents' writes ordered since the last batch,
                // each with the person it acts for (a write the change handlers refused is never matched)
                const auditing = (): boolean => this.options.changes !== undefined && made.get(AUDIT_PATH) === true;
                let actingFor: { readonly path: string; readonly actor: string; readonly subject: string }[] = [];
                made.onChange(RECORDS_PATH, ({ change, get, by }) => {
                    // a replace of the whole dataset writes its records too, and may name another model they are checked with
                    const write = change.path === '$' ? { path: RECORDS_PATH, op: 'set', value: recordsOf(change.value) } : change;
                    const named = change.path === '$' ? modelNamed(change.value) : undefined;
                    let model = models?.fields(name);
                    // a handler cannot wait for a read: the part store reads the model a replace names before it writes
                    // (`prepare`), from the same step when it writes the model too, so that read is what the records are
                    // checked with, even when the model's name is the dataset's own
                    const prepared = models !== undefined && named !== undefined ? models.fieldsOfModel(named) : 'unread';
                    if (prepared !== 'unread') model = prepared;
                    else if (models !== undefined && named !== undefined && named !== models.modelOf(name)) {
                        // another model not read yet is a writer that did not prepare, refused rather than left unchecked
                        return { result: 'reject', reason: modelUnread(named) };
                    } else if (models !== undefined && !models.loaded(name)) {
                        void models.load(name);
                        return { result: 'reject', reason: MODEL_NOT_READ };
                    }
                    const reason = recordsReason(model, name, RECORDS_PATH, (path) => get(path) as JsonValue | undefined, [write as ServerWrite]);
                    if (reason === undefined) {
                        // an agent's write is logged as the person's it acts for, as the stamps name it
                        if (by?.subject !== undefined && by.actor !== undefined && by.actor !== by.subject && auditing()) actingFor.push({ path: change.path, actor: by.actor, subject: by.subject });
                        return this.stamp(model, change, (path) => get(path) as JsonValue | undefined, by?.subject);
                    }
                    // the model as read before may be one another server just changed: it is read again, so a write tried
                    // again is checked with the stored one
                    const cached = prepared === 'unread' ? models?.modelOf(name) : undefined;
                    if (cached !== undefined) void models?.refresh(cached).catch(() => undefined);
                    return { result: 'reject', reason };
                });
                const created = this.options.created;
                if (created !== undefined) {
                    let known = recordKeys(made.state());
                    made.onChanges((changes) => {
                        const now = recordKeys(made.state());
                        for (const change of changes) {
                            if (change.actor === undefined || change.op === 'delete' || !isAtOrBelow(change.path, RECORDS_PATH)) continue;
                            const keys = change.path === RECORDS_PATH ? Object.keys(isJsonObject(change.value as JsonValue) ? (change.value as JsonObject) : {}) : [change.path.slice(RECORDS_PATH.length + 1).split('.')[0] ?? ''];
                            for (const key of keys) if (key !== '' && !known.has(key) && now.has(key)) created(name, key, change.actor);
                        }
                        known = now;
                    });
                }
                const record = this.options.changes;
                if (record !== undefined) {
                    // the records as last seen, kept only while the dataset's log is on: off, a batch costs one flag read
                    let seen = auditing() ? new RecordChanges(made.get(RECORDS_PATH)) : undefined;
                    const now = this.options.now ?? (() => new Date().toISOString());
                    made.onChanges((batch) => {
                        const pending = actingFor;
                        actingFor = [];
                        const changes = withSubjects(batch, pending);
                        if (!auditing()) {
                            // turned off by this batch: the log says so, and by whom
                            if (seen !== undefined) record([{ dataset: name, key: '', kind: 'stopped', ...toggledBy(changes), at: now() }]);
                            seen = undefined;
                            return;
                        }
                        // turned on by this batch: the log says so and starts from the records as they are now
                        if (seen === undefined) {
                            seen = new RecordChanges(made.get(RECORDS_PATH));
                            record([{ dataset: name, key: '', kind: 'started', ...toggledBy(changes), at: now() }]);
                            return;
                        }
                        record(seen.changesOf(name, RECORDS_PATH, changes, (key) => made.get(`${RECORDS_PATH}.${key}`) as JsonValue | undefined, () => made.get(RECORDS_PATH) as JsonValue | undefined, now()));
                    });
                }
                this.options.parts?.attach(address, made);
                // the model its state names is read before any write is ordered; the dataset's own part is not read here,
                // since that read would wait for this authority
                await models?.prime(name, modelNamed(made.state()));
                return made;
            })();
            const made = authority;
            made.catch(() => {
                if (this.authorities.get(address) === made) this.authorities.delete(address);
            });
            this.authorities.set(address, made);
        }
        return authority;
    }
}
