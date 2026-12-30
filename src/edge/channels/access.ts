import { CallRefused, guardedCall } from '../connections/guard.js';
import type { GuardOptions } from '../connections/guard.js';
import { accessTokenOf } from '../connections/httpEffect.js';
import type { Connection, ConnectionSecrets, ConnectionStore } from '../stores/connections.js';
import type { ChannelLedger } from './ledger.js';

/** A call an adapter makes to its provider */
export interface ProviderRequest {
    readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    /** An absolute URL on the connection's host, or a path from its base URL */
    readonly url: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string | Buffer;
}

/** The provider's answer */
export interface ProviderAnswer {
    readonly status: number;
    readonly contentType: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly bytes: Buffer;
    readonly text: string;
}

/**
 * How an adapter reaches its provider with a connection's credentials: its secrets (the key and named secrets), an
 * OAuth bearer token (got or refreshed), calls with the outbound guards on the connection's own host, the address of
 * the connection's channel hook, and a cursor it keeps between requests (a mailbox's last history or state)
 */
export interface ProviderAccess {
    readonly baseUrl: string;
    /** A secret of the connection: `key`, or a named secret; refused, naming it, when it is not set */
    secret(name: string): string;
    /** A current OAuth access token of an OAuth connection */
    bearer(): Promise<string>;
    call(request: ProviderRequest): Promise<ProviderAnswer>;
    /** The connection's channel hook; a mailbox's (checked by `mail-token`) carries its secret as `token` in the query */
    hookUrl(): string | undefined;
    cursor(): Promise<string | undefined>;
    keepCursor(value: string): Promise<void>;
}

/** What `providerAccess` needs */
export interface AccessOptions {
    readonly connections: ConnectionStore;
    readonly connection: Connection;
    readonly ledger: ChannelLedger;
    readonly guard?: GuardOptions;
    /** The origin the providers post to */
    readonly origin: string;
    readonly signal?: AbortSignal;
}

/** The verifier whose senders prove themselves by the hook's secret in its address: a mailbox's pushes */
export const MAIL_TOKEN = 'mail-token';

/**
 * The URL of a connection's channel hook (its first). Only a hook checked by `mail-token` carries its secret, as
 * `token`: any other hook's secret (a Twilio auth token) never goes into an address a provider is given or logs
 */
export async function channelHookUrl(connections: ConnectionStore, connection: Connection, origin: string): Promise<string | undefined> {
    const hook = connection.hooks.find((each) => each.deliver.kind === 'channel');
    if (hook === undefined) return undefined;
    const url = new URL(`/hooks/${hook.id}`, origin);
    if (hook.secretSet && hook.check.kind === 'adapter' && hook.check.adapter === MAIL_TOKEN) {
        const found = await connections.hookById(hook.id);
        if (found?.secret !== undefined) url.searchParams.set('token', found.secret);
    }
    return url.toString();
}

/** A connection's provider access, its secrets opened once */
export async function providerAccess(options: AccessOptions): Promise<ProviderAccess> {
    const { connections, connection } = options;
    const secrets: ConnectionSecrets = await connections.secretsOf(connection.id);
    const hookUrl = await channelHookUrl(connections, connection, options.origin);
    const base = new URL(connection.baseUrl);
    return {
        baseUrl: connection.baseUrl,
        secret: (name) => {
            const value = name === 'key' ? secrets.key : secrets.named?.[name];
            if (value === undefined || value === '') throw new CallRefused(`The connection "${connection.name}" has no secret "${name}" yet.`);
            return value;
        },
        bearer: () => accessTokenOf(connections, connection, secrets, options.guard ?? {}, options.signal),
        call: async (request) => {
            const url = /^https?:\/\//i.test(request.url) ? new URL(request.url) : new URL(connection.baseUrl.replace(/\/+$/, '') + request.url);
            if (url.origin !== base.origin) throw new CallRefused('An adapter may only call its connection\'s own host.');
            const answer = await guardedCall(
                url.toString(),
                { method: request.method, ...(request.headers !== undefined && { headers: { ...request.headers } }), ...(request.body !== undefined && { body: request.body }), ...(options.signal !== undefined && { signal: options.signal }) },
                options.guard ?? {}
            );
            return { status: answer.status, contentType: answer.contentType, headers: answer.headers, bytes: answer.bytes ?? Buffer.from(answer.body), text: answer.body };
        },
        hookUrl: () => hookUrl,
        cursor: () => options.ledger.cursor(connection.id),
        keepCursor: (value) => options.ledger.keepCursor(connection.id, value)
    };
}

/** An answer's JSON, or a refusal that names the status and never the body */
export function jsonOf(answer: ProviderAnswer, what: string): unknown {
    if (answer.status < 200 || answer.status >= 300) throw new CallRefused(`${what}: the provider answered ${answer.status}.`);
    try {
        return answer.text.trim() === '' ? {} : (JSON.parse(answer.text) as unknown);
    } catch {
        throw new CallRefused(`${what}: the provider answered JSON that does not parse.`);
    }
}
