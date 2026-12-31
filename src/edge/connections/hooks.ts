import { bodyValue, CallLimits, deliveredRecords, deliveryKey, HOOK_EVENTS_PER_MINUTE, MAX_DELIVERY_TRIES, MAX_HOOK_BYTES, renderReply, replyKeys, requestPasses } from '@punyts/stateui-app/core';
import type { HookAnswer, SignedRequest } from '@punyts/stateui-app/core';
import type { Connection, ConnectionStore, FoundHook, Hook, MediaBody } from '../stores/connections.js';
import { edgeCrypto } from '../hardip/crypto/index.js';
import { NodeHookListener } from '../hardip/http/listener.js';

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
    /** The origin the senders post to, for a scheme that signs the URL */
    readonly origin: () => string;
    readonly report: (message: string, fields: Record<string, unknown>) => void;
    readonly limits?: CallLimits;
    readonly now?: () => Date;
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

    const answer = (status: number, body: Record<string, unknown>, headers?: Record<string, string>): HookAnswer => ({ status, contentType: 'application/json', body: JSON.stringify(body), ...(headers !== undefined && { headers }) });

    /** Handles one delivery: the hook's dataset records, or its event */
    async function handle(entry: HookDeliveryEntry, found: FoundHook): Promise<void> {
        const value = bodyValue(entry.contentType, entry.body);
        const deliver = found.hook.deliver;
        if (deliver.kind === 'dataset') {
            const records = deliveredRecords(deliver, entry.id, value);
            if (Object.keys(records).length > 0) await context.writeDataset(entry.workspaceId, deliver.dataset, records);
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
    async function hookReply(found: FoundHook, inbound: SignedRequest): Promise<{ readonly contentType: string; readonly body: string }> {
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

    const crypto = edgeCrypto();
    /** Takes one request the listener read: checked, counted, kept once, answered, then handed to the worker */
    const take = async (id: string, inbound: SignedRequest | 'too-large'): Promise<HookAnswer> => {
        const found = await context.connections.hookById(id);
        if (found === undefined) return answer(404, { error: 'No such hook.' });
        const connection: Connection = found.connection;
        const fields = { workspace: connection.workspaceId, connection: connection.name, hook: found.hook.name };
        if (inbound === 'too-large') {
            context.report('Hook refused', { ...fields, why: 'too large' });
            return answer(413, { error: `A request has at most ${MAX_HOOK_BYTES / 1024} KB.` });
        }
        if (context.allowed !== undefined && !(await context.allowed(connection.workspaceId))) {
            context.report('Hook refused', { ...fields, why: 'connections off' });
            return answer(403, { error: 'Connections are off.' });
        }
        if (!(await requestPasses(crypto, found.hook.check, inbound, found.secret, context.now?.()))) {
            context.report('Hook refused', { ...fields, why: 'check' });
            return answer(401, { error: 'The request did not pass the hook\'s check.' });
        }
        // Counted only once checked, so requests that fail the check cannot spend the sender's minute
        if (!limits.take(id)) {
            context.report('Hook refused', { ...fields, why: 'rate' });
            return answer(429, { error: 'Too many requests this minute.' }, { 'Retry-After': '60' });
        }
        const body = Buffer.from(inbound.body.buffer, inbound.body.byteOffset, inbound.body.byteLength);
        const delivery = await context.inbox.keep({ workspaceId: connection.workspaceId, hookId: id, key: await deliveryKey(inbound.headers, body, crypto), contentType: inbound.headers['content-type'] ?? '', body });
        if (delivery === undefined) {
            // Sent again: answered as taken, kept and delivered once
            context.report('Hook request again', { ...fields });
            if (found.hook.reply === undefined) return answer(200, { received: true, again: true });
            const again = await hookReply(found, inbound);
            return { status: 200, ...again };
        }
        context.report('Hook received', { ...fields, delivery, bytes: body.length });
        const reply = found.hook.reply !== undefined ? await hookReply(found, inbound) : undefined;
        void deliver();
        return reply !== undefined ? { status: 200, ...reply } : answer(200, { received: true });
    };
    const listener = new NodeHookListener(context.origin);
    listener.listen(take);
    return Object.assign(listener.route.bind(listener), { deliver });
}
