import type { DataChange, DataChangeLog, DataChangeQuery, LoggedDataChange } from '../../application/ports/DataChangeLog.js';
import { DEFAULT_RETENTION_DAYS } from '../../application/ports/DataChangeLog.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import type { StampParties } from './stamps.js';

/** A change to a dataset as its authority ordered it: where, and who wrote it */
export interface OrderedChange {
    readonly path: string;
    readonly op: string;
    readonly actor?: string;
    readonly ephemeral?: boolean;
}

/** A change as the authority saw it, before the writer's party is known */
export type SeenChange = Omit<DataChange, 'party'>;

/** An agent's write as the change handlers let it through: where, the agent and the person it acts for */
export interface ActingFor {
    readonly path: string;
    readonly actor: string;
    readonly subject: string;
}

/**
 * The batch with each agent's write credited to the person it acts for, as the stamps name them: the writes the
 * handlers let through, in order, matched by path and agent; a write not matched keeps its actor
 */
export function withSubjects<T extends OrderedChange>(batch: readonly T[], acting: readonly ActingFor[]): T[] {
    let next = 0;
    return batch.map((change) => {
        if (change.actor === undefined) return change;
        for (let at = next; at < acting.length; at++) {
            const write = acting[at] as ActingFor;
            if (write.path !== change.path || write.actor !== change.actor) continue;
            next = at + 1;
            return { ...change, actor: write.subject };
        }
        return change;
    });
}

/** Who turned a dataset's change log on or off in a batch: the writer of its last change to the dataset's body or `$.audit` */
export function toggledBy(batch: readonly OrderedChange[]): { actor?: string } {
    const toggle = batch.filter((change) => change.path === '$' || change.path === '$.audit').at(-1);
    return toggle?.actor === undefined ? {} : { actor: toggle.actor };
}

/** What the diff remembers of one record: each field's value as JSON text, kept in memory only */
type Fingerprint = Map<string, string>;

function fingerprintOf(record: JsonValue | undefined): Fingerprint | undefined {
    if (!isJsonObject(record as JsonValue)) return undefined;
    return new Map(Object.entries(record as JsonObject).map(([field, value]) => [field, JSON.stringify(value)]));
}

/**
 * The records of one dataset as its change log last saw them (docs/design/stateui-hard-ip-gaps.md, G8), to tell what a
 * batch of changes added, changed or deleted, field by field. It is kept only while the dataset's log is on, so a
 * dataset without one costs nothing but a flag read per batch
 */
export class RecordChanges {
    private readonly records = new Map<string, Fingerprint>();

    /** `records`: the dataset's records now */
    constructor(records: JsonValue | undefined) {
        if (!isJsonObject(records as JsonValue)) return;
        for (const [key, record] of Object.entries(records as JsonObject)) {
            const print = fingerprintOf(record);
            if (print !== undefined) this.records.set(key, print);
        }
    }

    /**
     * What a batch of ordered changes did to the records, once applied. `base` is the path of the records map
     * (`$.data.records`), `record(key)` reads a record as it is now and `all()` the whole map, read only for a change
     * at or above the map. A record's entries name the writer of the batch's last change to it
     */
    changesOf(dataset: string, base: string, batch: readonly OrderedChange[], record: (key: string) => JsonValue | undefined, all: () => JsonValue | undefined, at: string): SeenChange[] {
        const writers = new Map<string, string | undefined>();
        let whole: { actor: string | undefined } | undefined;
        for (const change of batch) {
            if (change.ephemeral === true) continue;
            if (change.path === '$' || change.path === base || base.startsWith(`${change.path}.`)) {
                // the map, or the dataset above it: every record may have changed
                whole = { actor: change.actor };
                continue;
            }
            // the dataset's model or its own settings
            if (!change.path.startsWith(`${base}.`)) continue;
            const key = change.path.slice(base.length + 1).split('.')[0] ?? '';
            if (key !== '') writers.set(key, change.actor);
        }
        if (whole === undefined && writers.size === 0) return [];
        const now = new Map<string, Fingerprint | undefined>();
        if (whole !== undefined) {
            const map = all();
            const records = isJsonObject(map as JsonValue) ? (map as JsonObject) : {};
            for (const key of new Set([...this.records.keys(), ...Object.keys(records)])) {
                now.set(key, fingerprintOf(records[key]));
                if (!writers.has(key)) writers.set(key, whole.actor);
            }
        } else {
            for (const key of writers.keys()) now.set(key, fingerprintOf(record(key)));
        }
        const seen: SeenChange[] = [];
        for (const [key, after] of now) {
            const before = this.records.get(key);
            const actor = writers.get(key);
            const by = actor === undefined ? {} : { actor };
            if (before === undefined && after !== undefined) seen.push({ dataset, key, kind: 'added', ...by, at });
            else if (before !== undefined && after === undefined) seen.push({ dataset, key, kind: 'deleted', ...by, at });
            else if (before !== undefined && after !== undefined) {
                for (const field of new Set([...before.keys(), ...after.keys()])) {
                    if (before.get(field) !== after.get(field)) seen.push({ dataset, key, field, kind: 'changed', ...by, at });
                }
            }
            if (after === undefined) this.records.delete(key);
            else this.records.set(key, after);
        }
        return seen;
    }
}

/**
 * Writes a workspace's dataset changes to its change log: each writer's party is read (G1's parties, loaded when not
 * read yet) and the entries appended in the order seen. A failed append is reported with the dataset and the count,
 * never a value
 */
export class DataChangeRecorder {
    private queue: Promise<void> = Promise.resolve();

    constructor(
        private readonly log: Pick<DataChangeLog, 'append'>,
        private readonly workspaceId: string,
        private readonly parties: StampParties | undefined,
        private readonly report: (message: string, fields: Record<string, unknown>) => void
    ) {}

    record(changes: readonly SeenChange[]): void {
        if (changes.length === 0) return;
        this.queue = this.queue.then(async () => {
            try {
                const parties = new Map<string, string | null>();
                for (const actor of new Set(changes.flatMap((change) => (change.actor === undefined ? [] : [change.actor])))) parties.set(actor, await this.partyOf(actor));
                await this.log.append(
                    this.workspaceId,
                    changes.map((change) => ({ ...change, party: change.actor === undefined ? null : (parties.get(change.actor) ?? null) }))
                );
            } catch (error) {
                this.report('A dataset change was not logged', { dataset: changes[0]?.dataset, count: changes.length, error: error instanceof Error ? error.message : 'unknown' });
            }
        });
    }

    /** Resolves once every change recorded so far is appended or reported */
    settled(): Promise<void> {
        return this.queue;
    }

    private async partyOf(actor: string): Promise<string | null> {
        if (this.parties === undefined) return null;
        const known = this.parties.party(actor);
        if (known !== undefined) return known;
        await this.parties.load(actor);
        return this.parties.party(actor) ?? null;
    }
}

/** True when an entry holds for a query's filters */
export function matchesQuery(change: LoggedDataChange, query: DataChangeQuery): boolean {
    return (
        change.dataset === query.dataset &&
        (query.key === undefined || change.key === query.key) &&
        (query.party === undefined || change.party === query.party) &&
        (query.from === undefined || change.at >= query.from) &&
        (query.to === undefined || change.at < query.to) &&
        (query.before === undefined || change.seq < query.before)
    );
}

/** The change logs in memory, for tests and a server without Postgres */
export class MemoryDataChangeLog implements DataChangeLog {
    private readonly entries = new Map<string, LoggedDataChange[]>();
    private readonly retentions = new Map<string, number>();
    private seq = 0;

    append(workspaceId: string, changes: readonly DataChange[]): Promise<void> {
        const list = this.entries.get(workspaceId) ?? [];
        for (const change of changes) list.push({ ...change, seq: ++this.seq });
        this.entries.set(workspaceId, list);
        return Promise.resolve();
    }

    read(workspaceId: string, query: DataChangeQuery): Promise<LoggedDataChange[]> {
        const list = (this.entries.get(workspaceId) ?? []).filter((change) => matchesQuery(change, query));
        return Promise.resolve(list.reverse().slice(0, query.limit));
    }

    retention(workspaceId: string): Promise<number> {
        return Promise.resolve(this.retentions.get(workspaceId) ?? DEFAULT_RETENTION_DAYS);
    }

    setRetention(workspaceId: string, days: number): Promise<void> {
        this.retentions.set(workspaceId, days);
        return Promise.resolve();
    }

    purge(now: Date): Promise<number> {
        let removed = 0;
        for (const [workspaceId, list] of this.entries) {
            const cut = new Date(now.getTime() - (this.retentions.get(workspaceId) ?? DEFAULT_RETENTION_DAYS) * 86_400_000).toISOString();
            const kept = list.filter((change) => change.at >= cut);
            removed += list.length - kept.length;
            this.entries.set(workspaceId, kept);
        }
        return Promise.resolve(removed);
    }
}

/** Purges the change logs past each workspace's retention, once at start and then every `intervalMs` (default 1 h) */
export class DataChangePurge {
    private timer: ReturnType<typeof setInterval> | undefined;
    private running: Promise<void> | undefined;

    constructor(
        private readonly log: Pick<DataChangeLog, 'purge'>,
        private readonly report: (message: string, fields: Record<string, unknown>) => void,
        private readonly intervalMs = 3_600_000,
        private readonly now: () => Date = () => new Date()
    ) {}

    start(): void {
        if (this.timer !== undefined) return;
        void this.tick();
        this.timer = setInterval(() => void this.tick(), this.intervalMs);
        this.timer.unref?.();
    }

    async stop(): Promise<void> {
        if (this.timer !== undefined) clearInterval(this.timer);
        this.timer = undefined;
        await this.running;
    }

    /** One purge; a purge while one runs waits for it */
    tick(): Promise<void> {
        if (this.running !== undefined) return this.running;
        this.running = (async () => {
            try {
                const removed = await this.log.purge(this.now());
                if (removed > 0) this.report('Dataset change logs purged', { removed });
            } catch (error) {
                this.report('Dataset change logs were not purged', { error: error instanceof Error ? error.message : 'unknown' });
            } finally {
                this.running = undefined;
            }
        })();
        return this.running;
    }
}
