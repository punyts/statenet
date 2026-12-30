import { nextCronText } from '@punyts/stateui-app/core';
import type { JobInstance, JobStore } from '../../stateui/application/ports/JobStore.js';
import type { Exclusive } from '../stores/storage.js';
import { type Connection, type ConnectionStore, type Endpoint, MAX_PAGES } from '../stores/connections.js';
import { CallRefused, type GuardOptions } from './guard.js';
import type { DatasetWriter } from './hooks.js';
import { callEndpoint, pageValue, type MediaAccess } from './httpEffect.js';
import { mapRecord, valueAt } from './mapping.js';

/** The app id feed jobs are kept under in the job store: no app has it, so the job runner hands them to `Feeds.run` */
export const FEEDS_APP = '~feeds';
/** The most records one run of a feed writes */
export const MAX_FEED_RECORDS = 5_000;
/** The fewest minutes between two runs of a feed's `every` */
export const MIN_FEED_MINUTES = 5;

/** A record key from a provider id: letters, digits, dashes and underscores, never integer-like */
export function feedKey(value: unknown): string | undefined {
    const text = typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) : '';
    if (text === '') return undefined;
    return /^\d+$/.test(text) ? `k${text}` : text;
}

/** Whether a cron text runs at most once each `MIN_FEED_MINUTES`: its next two runs are that far apart */
export function feedEveryProblem(every: string, now = Date.now()): string | undefined {
    const first = nextCronText(every, now);
    if (typeof first !== 'number') return 'every is a cron text, such as */15 * * * *.';
    const second = nextCronText(every, first);
    if (typeof second === 'number' && second - first < MIN_FEED_MINUTES * 60_000) return `A feed runs at most once each ${MIN_FEED_MINUTES} minutes.`;
    return undefined;
}

/** What a run of a feed did */
export interface FeedRun {
    readonly records: number;
    readonly pages: number;
    /** The cursor saved; unchanged when the run read nothing new */
    readonly cursor?: string;
}

export interface FeedsOptions {
    readonly connections: ConnectionStore;
    readonly writeDataset: DatasetWriter;
    /** One run per connection across the servers (statenet-pg's advisory lock) */
    readonly exclusive: Exclusive;
    readonly jobs?: JobStore;
    readonly guard?: GuardOptions;
    readonly media?: (workspaceId: string) => MediaAccess | undefined;
    readonly report: (message: string, fields: Record<string, unknown>) => void;
    readonly now?: () => number;
}

/** The job-store instance of a connection's feeds */
export const feedInstance = (connection: Pick<Connection, 'id' | 'workspaceId'>): JobInstance => ({ workspaceId: connection.workspaceId, appId: FEEDS_APP, person: connection.id });

/**
 * A connection's endpoints read as feeds (P4, docs/design/stateui-hard-ip-gaps.md, "Providers are templates"): a run
 * follows the pages from the saved cursor, writes each item into the dataset `into` keyed by its provider id (`key`),
 * and saves the cursor only after every record landed, under a lock per connection. A run that fails saves nothing,
 * so the next one reads the same pages again and writes the same keys. An endpoint with `every` runs as a job of the
 * job store; a hook that names it (`sync`) nudges it
 */
export class Feeds {
    constructor(private readonly options: FeedsOptions) {}

    /** Runs one feed endpoint of a connection now */
    async run(connection: Connection, name: string): Promise<FeedRun> {
        const endpoint = connection.endpoints.find((each) => each.name === name);
        if (endpoint?.sync === undefined) throw new CallRefused(`The connection "${connection.name}" has no feed "${name}".`);
        return this.options.exclusive(`feed:${connection.id}`, () => this.read(connection, endpoint));
    }

    private async read(connection: Connection, endpoint: Endpoint): Promise<FeedRun> {
        const sync = endpoint.sync as NonNullable<Endpoint['sync']>;
        const started = this.options.now?.() ?? Date.now();
        const saved = await this.options.connections.cursorOf(connection.id, endpoint.name);
        let cursor = saved;
        let pages = 0;
        let written = 0;
        const media = this.options.media?.(connection.workspaceId);
        try {
            while (pages < MAX_PAGES) {
                const answer = await callEndpoint(this.options.connections, connection, endpoint, {}, { guard: this.options.guard ?? {}, ...(media !== undefined && { media }) }, cursor === undefined ? {} : { query: { [sync.param ?? 'cursor']: cursor } });
                pages += 1;
                const value = pageValue(endpoint, answer);
                const items = valueAt(value, sync.items);
                if (!Array.isArray(items)) throw new CallRefused(`The answer has no list at "${sync.items}".`);
                const records: Record<string, unknown> = {};
                for (const item of items) {
                    const key = feedKey(valueAt(item, sync.key));
                    if (key !== undefined) records[key] = mapRecord(sync.map, item);
                }
                written += Object.keys(records).length;
                if (written > MAX_FEED_RECORDS) throw new CallRefused(`A run of a feed writes at most ${MAX_FEED_RECORDS} records.`);
                if (Object.keys(records).length > 0) await this.options.writeDataset(connection.workspaceId, sync.into, records);
                const next = valueAt(value, sync.cursor);
                if (next === undefined || next === null || next === '' || next === false || String(next) === cursor) break;
                cursor = String(next);
            }
            // Every record landed: only now does the next run start after them
            if (cursor !== undefined && cursor !== saved) await this.options.connections.saveCursor(connection.id, endpoint.name, cursor);
            this.options.report('Feed read', { workspace: connection.workspaceId, connection: connection.name, endpoint: endpoint.name, pages, records: written, ms: (this.options.now?.() ?? Date.now()) - started });
            return { records: written, pages, ...(cursor !== undefined && { cursor }) };
        } catch (error) {
            this.options.report('Feed failed', { workspace: connection.workspaceId, connection: connection.name, endpoint: endpoint.name, pages, reason: error instanceof Error ? error.message.slice(0, 200) : 'failed' });
            throw error;
        }
    }

    /** Keeps a connection's feed jobs as its endpoints say: one `every` job per feed endpoint with `every`, the rest dropped */
    async schedule(connection: Connection | undefined, removed?: Pick<Connection, 'id' | 'workspaceId' | 'endpoints'>): Promise<void> {
        const jobs = this.options.jobs;
        if (jobs === undefined) return;
        const gone = removed ?? connection;
        if (gone === undefined) return;
        const instance = feedInstance(gone);
        const now = this.options.now?.() ?? Date.now();
        const live = new Set<string>();
        for (const endpoint of connection?.endpoints ?? []) {
            const every = endpoint.sync?.every;
            if (every === undefined) continue;
            const due = nextCronText(every, now);
            if (typeof due !== 'number') continue;
            live.add(endpoint.name);
            await jobs.set(instance, { id: endpoint.name, kind: 'every', every, due, spec: `feed:${every}` });
        }
        for (const endpoint of gone.endpoints) if (!live.has(endpoint.name)) await jobs.drop(instance, endpoint.name);
    }

    /** The job runner's handler for `FEEDS_APP`: runs the feed of the job's connection and endpoint */
    async job(job: { readonly id: string; readonly instance: JobInstance }): Promise<'fired' | 'missing' | 'failed'> {
        const connection = await this.options.connections.byId(job.instance.person);
        const name = job.id.split('@')[0] as string;
        if (connection === undefined || connection.endpoints.find((each) => each.name === name)?.sync === undefined) return 'missing';
        try {
            await this.run(connection, name);
            return 'fired';
        } catch {
            return 'failed';
        }
    }
}
