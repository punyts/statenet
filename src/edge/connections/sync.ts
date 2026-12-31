import { CallRefused, nextCronText, readFeed } from '@punyts/stateui-app/core';
import type { AddressRules, HttpTransport, JobInstance, JobStore, MediaStore } from '@punyts/stateui-app/core';
import type { Exclusive } from '../stores/storage.js';
import type { Connection, ConnectionStore, Endpoint } from '../stores/connections.js';
import type { DatasetWriter } from './hooks.js';
import { callEndpoint } from './httpEffect.js';

/** The app id feed jobs are kept under in the job store: no app has it, so the job runner hands them to `Feeds.run` */
export const FEEDS_APP = '~feeds';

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
    readonly guard?: AddressRules;
    /** How calls go out; default the pinned transport */
    readonly transport?: HttpTransport;
    readonly media?: (workspaceId: string) => MediaStore | undefined;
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
        if (endpoint?.sync === undefined) throw new CallRefused('SUI-HTTP-UNKNOWN', { target: `${connection.name} feed`, name });
        return this.options.exclusive(`feed:${connection.id}`, () => this.read(connection, endpoint));
    }

    private async read(connection: Connection, endpoint: Endpoint): Promise<FeedRun> {
        const started = this.options.now?.() ?? Date.now();
        const saved = await this.options.connections.cursorOf(connection.id, endpoint.name);
        let pages = 0;
        const media = this.options.media?.(connection.workspaceId);
        const options = { guard: this.options.guard ?? {}, ...(media !== undefined && { media }), ...(this.options.transport !== undefined && { transport: this.options.transport }) };
        try {
            const read = await readFeed(
                endpoint,
                saved,
                (page) => callEndpoint(this.options.connections, connection, endpoint, {}, options, page),
                (records) => this.options.writeDataset(connection.workspaceId, (endpoint.sync as NonNullable<Endpoint['sync']>).into, records),
                (done) => { pages = done; }
            );
            const cursor = read.cursor;
            const written = read.records;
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
