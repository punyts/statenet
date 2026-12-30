import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connection, ConnectionStore, FoundHook, Hook, HookForward, MediaBody } from '../stores/connections.js';
import { CallLimits } from './httpEffect.js';
import { evaluate, mapRecord, valueAt } from './mapping.js';
import { passes, type InboundRequest } from './signature.js';
import { renderReply, replyKeys } from './reply.js';
import type { ChannelHooks } from '../channels/communication.js';

/** The largest body a hook takes */
export const MAX_HOOK_BYTES = 256 * 1024;
/** How many requests each hook takes a minute */
export const HOOK_EVENTS_PER_MINUTE = 120;
/** How many records one request may deliver */
export const MAX_HOOK_RECORDS = 500;
/** How many times a delivery is tried before it is kept as failed */
export const MAX_DELIVERY_TRIES = 5;

export { passes, type InboundRequest } from './signature.js';

/**
 * A channel or phone adapter's own check of its provider's requests. Only the channels code uses it; a hook checks its
 * requests by its own scheme (`HookCheck`), as data
 */
export interface HookVerifier {
    readonly name: string;
    verify(request: InboundRequest, secret: string | undefined): boolean | Promise<boolean>;
}

/** A request a hook took, waiting to be handled */
export interface HookDeliveryEntry {
    readonly id: string;
    readonly workspaceId: string;
    readonly hookId: string;
    readonly contentType: string;
    readonly body: Buffer;
    readonly attempts: number;
    readonly receivedAt: Date;
    /** The worker's claim on it: `done` and `failed` change it only while the claim holds */
    readonly claim?: string;
}

/**
 * The headers providers name a delivery by, so a request sent again (a provider's retry, or a replay of a captured
 * one) is kept once; a request without one is named by the hash of its body
 */
const DELIVERY_ID_HEADERS = ['x-github-delivery', 'webhook-id', 'svix-id', 'x-shopify-webhook-id', 'x-delivery-id', 'idempotency-key'] as const;

/** The key a request is kept by within its hook: a provider's delivery id, or the hash of its body */
export function deliveryKey(headers: Readonly<Record<string, string>>, body: Buffer): string {
    for (const name of DELIVERY_ID_HEADERS) {
        const value = headers[name]?.trim();
        if (value !== undefined && value !== '') return `id:${value.slice(0, 200)}`;
    }
    return `sha256:${createHash('sha256').update(body).digest('hex')}`;
}

/**
 * Where hooks keep the requests that passed, before anything acts on them (statenet-pg's `hook_delivery`): a request
 * is kept first, answered, then handled; a failed handling is tried again later, up to `MAX_DELIVERY_TRIES`
 */
export interface HookInboxStore {
    /** Keeps a request by its key within the hook; undefined when one of that key is kept already (a request sent again) */
    keep(entry: { readonly workspaceId: string; readonly hookId: string; readonly key: string; readonly contentType: string; readonly body: Buffer }): Promise<string | undefined>;
    /**
     * The deliveries due now, oldest first, of every workspace, each claimed for a while long enough to handle it: the
     * worker takes one at a time, so a second server never takes one being handled
     */
    due(limit: number): Promise<HookDeliveryEntry[]>;
    /** Marks a delivery handled, while it is pending and the claim given holds */
    done(entry: HookDeliveryEntry): Promise<void>;
    /** A failed try: tried again at `retryAt`, or kept as failed without one, while the claim holds. The reason names no value */
    failed(entry: HookDeliveryEntry, reason: string, retryAt?: Date): Promise<void>;
    /** Deletes handled deliveries kept long enough; run now and then by the worker */
    purge?(): Promise<void>;
    /** The deliveries of a hook, newest first: their state and reason, never their bodies */
    recent(workspaceId: string, hookId: string, limit: number): Promise<Array<{ readonly id: string; readonly state: string; readonly reason?: string; readonly receivedAt: Date }>>;
}

/** Where a hook's records go: the records of a dataset of the workspace, each merged into the record of its key, through the workspace's tools */
export type DatasetWriter = (workspaceId: string, dataset: string, records: Readonly<Record<string, unknown>>) => Promise<void>;

/** Reads the records of keys of a dataset of the workspace: those that exist, by key */
export type DatasetReader = (workspaceId: string, dataset: string, keys: readonly string[]) => Promise<Record<string, unknown>>;

/** Raises an event on an app's server logic, loading it when it is not running (`AppWake`); absent until the server has one */
/**
 * Raises an event on an app's server logic, in the instance of `person` (the workspace's own when absent); the payload
 * carries the delivery's key (`delivery`) so logic can tell a request delivered twice
 */
export type EventRaiser = (workspaceId: string, app: string, event: string, payload: { readonly delivery: string; readonly body: unknown }, person?: string) => Promise<void>;

/** A body as a value: JSON, a form as its fields, or any other text as `{ text }` */
export function bodyValue(contentType: string, body: Buffer): unknown {
    const text = body.toString('utf8');
    if (/json/i.test(contentType) || /^\s*[[{]/.test(text)) {
        try {
            return JSON.parse(text) as unknown;
        } catch {
            return { text };
        }
    }
    if (/x-www-form-urlencoded/i.test(contentType)) return Object.fromEntries(new URLSearchParams(text));
    return { text };
}

/** A record key: letters, digits, dashes and underscores, never integer-like */
function keyOf(value: unknown, fallback: string): string {
    const text = typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) : '';
    if (text === '') return fallback;
    return /^\d+$/.test(text) ? `k${text}` : text;
}

/**
 * The records a hook's request delivers into its dataset: the items at the hook's `records` path (or the body as one
 * item) that its `when` is true for, each mapped by its `map`, keyed by its `key` expression or by the delivery. A
 * record is merged into the one of its key: a field mapped to null is left out, so it keeps what it was
 */
export function deliveredRecords(hook: Hook, deliveryId: string, value: unknown): Record<string, unknown> {
    if (hook.deliver.kind !== 'dataset') return {};
    const deliver = hook.deliver;
    const at = valueAt(value, deliver.records);
    const all = deliver.records === undefined ? [value] : Array.isArray(at) ? at : [];
    const items = deliver.when === undefined ? all : all.filter((item) => evaluate(deliver.when as string, item) === true);
    if (items.length > MAX_HOOK_RECORDS) throw new Error(`A request delivers at most ${MAX_HOOK_RECORDS} records.`);
    const records: Record<string, unknown> = {};
    items.forEach((item, index) => {
        const fallback = items.length === 1 ? `d${deliveryId}` : `d${deliveryId}-${index}`;
        const record = mapRecord(deliver.map, item);
        records[keyOf(deliver.key === undefined ? undefined : evaluate(deliver.key, item), fallback)] =
            record !== null && typeof record === 'object' && !Array.isArray(record) ? Object.fromEntries(Object.entries(record).filter(([, field]) => field !== null)) : record;
    });
    return records;
}

/**
 * The delivered records that move their state forward (a hook's `forward`): a record whose state is not ranked, or
 * ranks no higher than the stored record's, is dropped, so an event that comes late or again changes nothing
 */
export function forwardRecords(forward: HookForward, records: Readonly<Record<string, unknown>>, stored: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const rankOf = (record: unknown): number | undefined => {
        const state = record !== null && typeof record === 'object' ? (record as Record<string, unknown>)[forward.field] : undefined;
        return typeof state === 'string' && Object.hasOwn(forward.rank, state) ? forward.rank[state] : undefined;
    };
    return Object.fromEntries(
        Object.entries(records).filter(([key, record]) => {
            const next = rankOf(record);
            const now = rankOf(stored[key]);
            return next !== undefined && (now === undefined || next > now);
        })
    );
}

/** What the hook route and worker need */
export interface HookContext {
    readonly connections: ConnectionStore;
    readonly inbox: HookInboxStore;
    /** Whether a workspace's connections are on (an org's policy) */
    readonly allowed?: (workspaceId: string) => Promise<boolean>;
    readonly writeDataset: DatasetWriter;
    /** Reads records of a workspace dataset by key, for a hook's `forward`; absent, such a hook's deliveries fail */
    readonly readDataset?: DatasetReader;
    readonly raiseEvent?: EventRaiser;
    /** Makes a public link to a stored file of a workspace, a full URL, for a reply's `mediaLink`; absent, it gives '' */
    readonly link?: (workspaceId: string, place: MediaBody, minutes?: number) => string;
    /** Runs a feed endpoint of a connection (P4), for a hook that nudges it; absent, the nudge is skipped */
    readonly nudge?: (connection: Connection, endpoint: string) => Promise<void>;
    /** The channel and phone adapters' hooks (`channelHooks`); absent, a channel hook's requests fail */
    readonly channel?: Pick<ChannelHooks, 'deliver' | 'reply'>;
    /** The origin the senders post to, for a scheme that signs the URL */
    readonly origin: () => string;
    readonly report: (message: string, fields: Record<string, unknown>) => void;
    readonly limits?: CallLimits;
    readonly now?: () => Date;
}

/** Reads a body up to `max` bytes; undefined when it is larger */
function readBody(request: IncomingMessage, max: number): Promise<Buffer | undefined> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let over = false;
        request.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > max) over = true;
            else if (!over) chunks.push(chunk);
        });
        request.on('end', () => resolve(over ? undefined : Buffer.concat(chunks)));
        request.on('error', reject);
    });
}

/**
 * The hooks: `POST /hooks/<id>` checks the request (the hook's signature scheme or token), keeps it, answers 200 (or
 * the hook's reply, rendered from the request and the records it reads) and hands it to the worker, which maps it into records of a dataset or raises an event on an app's server logic.
 * Refused: an unknown hook (404), a body over `MAX_HOOK_BYTES` (413), a hook over its requests a minute (429), a
 * request that fails its check (401), a workspace whose connections are off (403). Each request is reported with its
 * workspace, connection, hook and outcome, never its body
 */
export function hookRoutes(context: HookContext) {
    const limits = context.limits ?? new CallLimits(HOOK_EVENTS_PER_MINUTE);
    let running: Promise<void> | undefined;
    let purged: number | undefined;
    let again = false;

    const answer = (response: ServerResponse, status: number, body: Record<string, unknown>): void => {
        response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
    };

    /** Handles one delivery: the hook's dataset records, or its event */
    async function handle(entry: HookDeliveryEntry, found: FoundHook): Promise<void> {
        const value = bodyValue(entry.contentType, entry.body);
        const deliver = found.hook.deliver;
        if (deliver.kind === 'dataset') {
            let records = deliveredRecords(found.hook, entry.id, value);
            if (deliver.forward !== undefined && Object.keys(records).length > 0) {
                if (context.readDataset === undefined) throw new Error('This server cannot read a dataset for a hook that moves states forward.');
                records = forwardRecords(deliver.forward, records, await context.readDataset(entry.workspaceId, deliver.dataset, Object.keys(records)));
            }
            if (Object.keys(records).length > 0) await context.writeDataset(entry.workspaceId, deliver.dataset, records);
            return;
        }
        if (deliver.kind === 'channel') {
            if (context.channel === undefined) throw new Error('This server has no channel adapters.');
            await context.channel.deliver(entry, found, value);
            return;
        }
        if (context.raiseEvent === undefined) throw new Error('This server cannot raise events on an app.');
        await context.raiseEvent(entry.workspaceId, deliver.app, deliver.event, { delivery: `d${entry.id}`, body: value }, found.connection.person);
    }

    /** Handles every due delivery, one at a time; a call while it runs makes it look again when done */
    async function work(): Promise<void> {
        for (;;) {
            // One at a time: a claim covers the one delivery being handled, however long its provider calls take
            if (context.inbox.purge !== undefined && (purged === undefined || Date.now() - purged > 3_600_000)) {
                purged = Date.now();
                await context.inbox.purge();
            }
            const due = await context.inbox.due(1);
            if (due.length === 0) return;
            for (const entry of due) {
                const found = await context.connections.hookById(entry.hookId);
                const fields = { workspace: entry.workspaceId, hook: entry.hookId, delivery: entry.id };
                if (found === undefined) {
                    await context.inbox.failed(entry, 'The hook is gone.');
                    continue;
                }
                try {
                    await handle(entry, found);
                    await context.inbox.done(entry);
                    for (const endpoint of found.hook.sync ?? []) {
                        // A nudged feed runs apart: its failure is its own, never the delivery's
                        void context.nudge?.(found.connection, endpoint).catch((error: unknown) => context.report('Feed nudge failed', { ...fields, endpoint, reason: error instanceof Error ? error.message.slice(0, 200) : 'failed' }));
                    }
                    context.report('Hook delivered', { ...fields, connection: found.connection.name, to: found.hook.deliver.kind });
                } catch (error) {
                    const reason = (error instanceof Error ? error.message : 'failed').slice(0, 300);
                    const tries = entry.attempts + 1;
                    const retryAt = tries >= MAX_DELIVERY_TRIES ? undefined : new Date((context.now?.() ?? new Date()).getTime() + 30_000 * 2 ** (tries - 1));
                    await context.inbox.failed(entry, reason, retryAt);
                    context.report('Hook delivery failed', { ...fields, connection: found.connection.name, tries, final: retryAt === undefined });
                }
            }
        }
    }

    /** Starts the worker, or asks it to look again when it is running; resolves when it is idle */
    function deliver(): Promise<void> {
        if (running !== undefined) {
            again = true;
            return running;
        }
        running = (async () => {
            do {
                again = false;
                await work().catch((error: unknown) => context.report('Hook worker failed', { reason: error instanceof Error ? error.message : 'failed' }));
            } while (again);
        })().finally(() => {
            running = undefined;
        });
        return running;
    }

    /** A hook's reply, from the request and the records it reads; a read that fails leaves its record out */
    async function hookReply(found: FoundHook, inbound: InboundRequest): Promise<{ readonly contentType: string; readonly body: string }> {
        const reply = found.hook.reply as NonNullable<Hook['reply']>;
        const records: Record<string, unknown> = {};
        for (const [name, read] of Object.entries(replyKeys(reply, inbound))) {
            if (context.readDataset === undefined) break;
            try {
                records[name] = (await context.readDataset(found.connection.workspaceId, read.dataset, [read.key]))[read.key];
            } catch {
                // Answered without it: the sender waits for no read
            }
        }
        const link = context.link;
        return renderReply(reply, inbound, records, link === undefined ? undefined : (place, minutes) => link(found.connection.workspaceId, place, minutes));
    }

    const route = async (request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        const match = /^\/hooks\/([A-Za-z0-9_-]{1,80})$/.exec(path);
        if (match === null) return false;
        if (method !== 'POST') {
            response.writeHead(405, { Allow: 'POST' }).end();
            return true;
        }
        const id = match[1] as string;
        const found = await context.connections.hookById(id);
        if (found === undefined) {
            request.resume();
            answer(response, 404, { error: 'No such hook.' });
            return true;
        }
        const connection: Connection = found.connection;
        const fields = { workspace: connection.workspaceId, connection: connection.name, hook: found.hook.name };
        const body = await readBody(request, MAX_HOOK_BYTES);
        if (body === undefined) {
            context.report('Hook refused', { ...fields, why: 'too large' });
            answer(response, 413, { error: `A request has at most ${MAX_HOOK_BYTES / 1024} KB.` });
            return true;
        }
        if (context.allowed !== undefined && !(await context.allowed(connection.workspaceId))) {
            context.report('Hook refused', { ...fields, why: 'connections off' });
            answer(response, 403, { error: 'Connections are off.' });
            return true;
        }
        const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value ?? '')]));
        const inbound: InboundRequest = { method, url: `${context.origin()}${request.url ?? path}`, headers, body };
        if (!passes(found.hook.check, inbound, found.secret, context.now?.())) {
            context.report('Hook refused', { ...fields, why: 'check' });
            answer(response, 401, { error: 'The request did not pass the hook\'s check.' });
            return true;
        }
        // Counted only once checked, so requests that fail the check cannot spend the sender's minute
        if (!limits.take(id)) {
            context.report('Hook refused', { ...fields, why: 'rate' });
            response.setHeader('Retry-After', '60');
            answer(response, 429, { error: 'Too many requests this minute.' });
            return true;
        }
        const delivery = await context.inbox.keep({ workspaceId: connection.workspaceId, hookId: id, key: deliveryKey(headers, body), contentType: headers['content-type'] ?? '', body });
        if (delivery === undefined) {
            // Sent again: answered as taken, kept and delivered once
            context.report('Hook request again', { ...fields });
            if (found.hook.reply !== undefined) {
                const again = await hookReply(found, inbound);
                response.writeHead(200, { 'Content-Type': again.contentType, 'Cache-Control': 'no-store' }).end(again.body);
            } else answer(response, 200, { received: true, again: true });
            return true;
        }
        context.report('Hook received', { ...fields, delivery, bytes: body.length });
        const reply = found.hook.reply !== undefined ? await hookReply(found, inbound) : context.channel?.reply(found, inbound);
        if (reply !== undefined) response.writeHead(200, { 'Content-Type': reply.contentType, 'Cache-Control': 'no-store' }).end(reply.body);
        else answer(response, 200, { received: true });
        void deliver();
        return true;
    };
    return Object.assign(route, { deliver });
}
