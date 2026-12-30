import type { FunctionCode, LogicEffectAnswer, LogicEffectFunction } from '@punyts/stateui-app/core';
import type { InstanceCatalog, LogicInstance } from '../../stateui/index.js';
import type { ConnectionStore } from '../stores/connections.js';
import { CallRefused, guardedCall } from './guard.js';
import { APP_PAGE, type Connection, type ConnectionSecrets, type Endpoint, MAX_PAGES, type MediaBody } from '../stores/connections.js';
import type { LeavePages } from './leave.js';
import type { GuardedAnswer, GuardOptions } from './guard.js';
import { parseCsv } from '../../media/textImport.js';
import { mapRecord, valueAt } from './mapping.js';

/** Its name in the host's catalog */
const HTTP_NAME = 'http';
/** The path apps run it by: `logic.effects.<name>: { request, run: "$.functions.host.http", ... }` */
export const HTTP_EFFECT = `$.functions.host.${HTTP_NAME}`;
/** Its GUID, kept for its life */
const HTTP_EFFECT_ID = '60871aeb-9cfa-4205-beba-9895049d94bb';
/** The path apps make a public link to a stored file by: `request { dataset, key, field, minutes? }`, its value `{ url }` */
export const MEDIA_LINK_EFFECT = '$.functions.host.mediaLink';
const MEDIA_LINK_ID = 'b2d4c7a0-5f0e-4b8e-9a51-3c6f0d2e7a14';

/** How many calls each app may make a minute, through all its connections */
export const CALLS_PER_MINUTE = 60;

/** What an app asks for: an endpoint of a connection of its workspace, with the values of its `{params}` */
export interface HttpRequest {
    readonly connection: string;
    readonly endpoint: string;
    readonly params?: Readonly<Record<string, string | number | boolean>>;
}

/** Where calls are reported: one line each, with no secret and no body */
export type CallReport = (message: string, fields: Record<string, unknown>) => void;

/** Calls per app in the last minute, by `<workspace>/<app>` */
export class CallLimits {
    private readonly calls = new Map<string, number[]>();
    constructor(
        private readonly perMinute = CALLS_PER_MINUTE,
        private readonly now: () => number = () => Date.now()
    ) {}

    /** Counts a call; false when the app has used its calls for this minute */
    take(key: string): boolean {
        const now = this.now();
        const recent = (this.calls.get(key) ?? []).filter((at) => at > now - 60_000);
        if (recent.length >= this.perMinute) {
            this.calls.set(key, recent);
            return false;
        }
        recent.push(now);
        this.calls.set(key, recent);
        return true;
    }
}

/** A `{param}` template filled from the params; a missing one is an error the app's owner can read */
export function fill(template: string, params: Readonly<Record<string, unknown>>, encode: (value: string) => string = (value) => value): string {
    if (template.includes(`{${APP_PAGE}}`)) return fillPage(template, params, encode);
    return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_mark, name: string) => {
        const value = params[name];
        if (value === undefined || value === null || typeof value === 'object') throw new CallRefused(`The request has no param "${name}".`);
        return encode(String(value));
    });
}

/**
 * A value that starts with `{app.page}`: the running app's page (the request's `APP_PAGE` param, which only the effect
 * sets), then the rest filled, which must stay on that page: `/screens/<name>`, a query or nothing
 */
function fillPage(template: string, params: Readonly<Record<string, unknown>>, encode: (value: string) => string): string {
    const mark = `{${APP_PAGE}}`;
    const page = params[APP_PAGE];
    if (typeof page !== 'string') throw new CallRefused(`Only an app that runs has a page to come back to: ${mark} is filled when an app calls.`);
    if (!template.startsWith(mark) || template.indexOf(mark, 1) >= 0) throw new CallRefused(`${mark} starts a value, once.`);
    const rest = fill(template.slice(mark.length), params, encode);
    const base = new URL(page);
    let url: URL | undefined;
    try {
        url = new URL(page + rest);
    } catch {
        url = undefined;
    }
    if (url === undefined || !/^([/?#]|$)/.test(rest) || url.origin !== base.origin || !(url.pathname === base.pathname || url.pathname.startsWith(`${base.pathname}/`))) {
        throw new CallRefused(`What follows ${mark} stays on the app's page: /screens/<name>, a query or nothing.`);
    }
    return url.href;
}

/** A body template filled: a string that is one `{param}` becomes the param's own value, other strings are filled */
function fillBody(template: unknown, params: Readonly<Record<string, unknown>>): unknown {
    if (typeof template === 'string') {
        const whole = /^\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(template);
        if (whole !== null) {
            const value = params[whole[1] as string];
            if (value === undefined) throw new CallRefused(`The request has no param "${whole[1]}".`);
            return value;
        }
        return fill(template, params);
    }
    if (Array.isArray(template)) return template.map((item) => fillBody(item, params));
    if (template !== null && typeof template === 'object') return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fillBody(value, params)]));
    return template;
}

/** The URL of an endpoint's call: the base URL, the path with its params, the query with its params */
export function urlOf(connection: Pick<Connection, 'baseUrl'>, endpoint: Endpoint, params: Readonly<Record<string, unknown>>): URL {
    const base = new URL(connection.baseUrl);
    // A param of `.` or `..` would climb out of the endpoint's path (encoding leaves dots as they are): refused
    const path = fill(endpoint.path, params, (value) => {
        const encoded = encodeURIComponent(value);
        if (/^\.{1,2}$/.test(encoded)) throw new CallRefused('A path param may not be . or ..');
        return encoded;
    });
    const basePath = base.pathname.replace(/\/+$/, '');
    const url = new URL(base.origin + basePath + path + base.search);
    if (url.origin !== base.origin) throw new CallRefused('An endpoint may only call its connection\'s own host.');
    if (basePath !== '' && url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) throw new CallRefused('An endpoint may only call under its connection\'s base path.');
    for (const [key, value] of Object.entries(endpoint.query ?? {})) url.searchParams.set(key, fill(value, params));
    return url;
}

/** A header value filled: `{param}` from the params, `{secret.<name>}` from the connection's named secrets */
export function fillHeader(template: string, params: Readonly<Record<string, unknown>>, secrets: ConnectionSecrets, connection: Pick<Connection, 'name'>): string {
    const withSecrets = template.replace(/\{secret\.([A-Za-z0-9_-]+)\}/g, (_mark, name: string) => {
        const value = name === 'key' ? secrets.key : secrets.named?.[name];
        if (value === undefined) throw new CallRefused(`The connection "${connection.name}" has no secret "${name}" yet.`);
        // A secret's braces must not be read as a param
        return value.replace(/[{}]/g, (brace) => (brace === '{' ? '\u0000' : '\u0001'));
    });
    return fill(withSecrets, params).replace(/\u0000/g, '{').replace(/\u0001/g, '}');
}

/**
 * The workspace's media store as a call sees it (P3): the bytes of a media record a dataset holds, for a media body,
 * and an answer's bytes kept as a media record, for a media answer
 */
export interface MediaAccess {
    /** The bytes and type of the media record at `field` of the record `key` of `dataset`; undefined when there is none */
    file(place: MediaBody): Promise<{ readonly bytes: Uint8Array; readonly type: string } | undefined>;
    /** Keeps bytes in the media store: their media record, or why it was refused (a type it does not take, the quota) */
    keep(name: string, bytes: Uint8Array): Promise<Record<string, unknown> | string>;
}

/** The value of one page's answer: JSON, text or CSV records by the endpoint's `answer` */
export function pageValue(endpoint: Endpoint, answer: GuardedAnswer): unknown {
    if (answer.status < 200 || answer.status >= 300) throw new CallRefused(`The API answered ${answer.status}.`);
    const kind = endpoint.answer ?? 'json';
    if (kind === 'text' || kind === 'media') return answer.body;
    if (kind === 'csv') {
        const rows = parseCsv(answer.body).filter((row) => row.some((cell) => cell !== ''));
        const head = rows[0] ?? [];
        return rows.slice(1).map((row) => Object.fromEntries(head.map((name, index) => [name, row[index] ?? ''])));
    }
    if (/json/i.test(answer.contentType) || /^\s*[[{]/.test(answer.body)) {
        try {
            return answer.body.trim() === '' ? null : JSON.parse(answer.body);
        } catch {
            throw new CallRefused('The API answered JSON that does not parse.');
        }
    }
    return answer.body;
}

/** The records of one page's value: at the endpoint's `records` path (a CSV answer is its records) */
function pageRecords(endpoint: Endpoint, value: unknown): unknown[] {
    const at = endpoint.answer === 'csv' && (endpoint.records ?? '') === '' ? value : valueAt(value, endpoint.records);
    if (!Array.isArray(at)) throw new CallRefused(`The answer has no list at "${endpoint.records ?? ''}".`);
    return at;
}

/** Whether an endpoint answers records: it names where they are, reads pages or answers CSV (never a media answer) */
export const answersRecords = (endpoint: Endpoint): boolean => endpoint.answer !== 'media' && ((endpoint.records ?? '') !== '' || endpoint.answer === 'csv' || endpoint.pages !== undefined);

/**
 * The answer as the effect gives it, from the pages read: the records of every page (at the endpoint's path, each
 * mapped by its `map`) with their total, or the first page's whole value
 */
export function answerOf(endpoint: Endpoint, answers: GuardedAnswer | readonly GuardedAnswer[]): LogicEffectAnswer {
    const pages = Array.isArray(answers) ? (answers as readonly GuardedAnswer[]) : [answers as GuardedAnswer];
    if (!answersRecords(endpoint)) {
        // A value: mapped as one record, or as records when it is a list and the endpoint maps them
        const value = pageValue(endpoint, pages[0] as GuardedAnswer);
        if (endpoint.map !== undefined && Array.isArray(value)) {
            const records = value.map((item) => mapRecord(endpoint.map, item));
            return { first: 0, records: records as never, total: records.length };
        }
        return { value: mapRecord(endpoint.map, value) as never };
    }
    const records = pages.flatMap((answer) => pageRecords(endpoint, pageValue(endpoint, answer))).map((item) => mapRecord(endpoint.map, item));
    return { first: 0, records: records as never, total: records.length };
}

/** The OAuth token endpoint's answer, kept as the connection's tokens */
async function tokenCall(connections: ConnectionStore, connection: Connection, form: Record<string, string>, guard: GuardOptions, signal?: AbortSignal): Promise<string> {
    const auth = connection.auth as Extract<Connection['auth'], { tokenUrl: string }>;
    const answer = await guardedCall(
        auth.tokenUrl,
        { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(), ...(signal !== undefined && { signal }) },
        guard
    );
    let body: Record<string, unknown> = {};
    try {
        body = JSON.parse(answer.body) as Record<string, unknown>;
    } catch {
        // Not JSON: the status says what went wrong
    }
    if (answer.status !== 200 || typeof body['access_token'] !== 'string') throw new CallRefused(`The sign-in was refused (${typeof body['error'] === 'string' ? body['error'] : answer.status}).`);
    const expiresIn = typeof body['expires_in'] === 'number' ? body['expires_in'] : undefined;
    await connections.saveTokens(connection.id, {
        accessToken: body['access_token'],
        ...(typeof body['refresh_token'] === 'string' && { refreshToken: body['refresh_token'] }),
        ...(expiresIn !== undefined && { expiresAt: new Date(Date.now() + Math.max(0, expiresIn - 30) * 1000).toISOString() })
    });
    return body['access_token'];
}

/** A current access token of an OAuth connection: the kept one, or one got (client credentials) or refreshed (code) */
export async function accessTokenOf(connections: ConnectionStore, connection: Connection, secrets: ConnectionSecrets, guard: GuardOptions, signal?: AbortSignal): Promise<string> {
    const fresh = secrets.accessToken !== undefined && (secrets.expiresAt === undefined || Date.parse(secrets.expiresAt) > Date.now());
    if (fresh) return secrets.accessToken as string;
    const auth = connection.auth;
    if (auth.kind === 'oauth-client') {
        if (secrets.clientSecret === undefined) throw new CallRefused(`The connection "${connection.name}" has no client secret yet.`);
        return tokenCall(connections, connection, { grant_type: 'client_credentials', client_id: auth.clientId, client_secret: secrets.clientSecret, ...(auth.scope !== undefined && { scope: auth.scope }) }, guard, signal);
    }
    if (auth.kind === 'oauth-code') {
        if (secrets.refreshToken === undefined) throw new CallRefused(`The connection "${connection.name}" is not signed in: press Connect on its page.`);
        return tokenCall(
            connections,
            connection,
            { grant_type: 'refresh_token', refresh_token: secrets.refreshToken, client_id: auth.clientId, ...(secrets.clientSecret !== undefined && { client_secret: secrets.clientSecret }) },
            guard,
            signal
        );
    }
    throw new CallRefused('This connection does not sign in with OAuth.');
}

/** Methods a retry may send again: they change nothing more the second time */
const IDEMPOTENT = new Set(['GET', 'PUT', 'DELETE']);
/** How many times an idempotent call is tried at most, and the longest wait between tries */
export const MAX_TRIES = 3;
export const MAX_RETRY_WAIT_MS = 10_000;
/** The wait before the first retry, doubled for each after it */
const BACKOFF_MS = 500;

/** How a call waits between tries: a timer, or a test's own clock */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;
const sleep: Sleep = (ms, signal) =>
    new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new CallRefused('The call was replaced by a newer one.'));
        }, { once: true });
    });

/** The wait a `Retry-After` header asks for, in ms: seconds or an HTTP date; undefined without one */
export function retryAfterMs(value: string | undefined, now = Date.now()): number | undefined {
    if (value === undefined || value.trim() === '') return undefined;
    if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
    const at = Date.parse(value);
    return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/**
 * Sends a call, and sends an idempotent one (GET, PUT, DELETE) again on 429 or a 5xx: after 0.5 s, then 1 s, or after
 * what `Retry-After` asks; at most `MAX_TRIES` tries. An answer that asks for a longer wait than `MAX_RETRY_WAIT_MS`
 * is given back as it is
 */
export async function withRetry(method: string, send: () => Promise<GuardedAnswer>, options: { readonly sleep?: Sleep; readonly signal?: AbortSignal } = {}): Promise<GuardedAnswer> {
    let answer = await send();
    for (let tried = 1; tried < MAX_TRIES && IDEMPOTENT.has(method) && (answer.status === 429 || answer.status >= 500); tried++) {
        const wait = retryAfterMs(answer.headers['retry-after']) ?? BACKOFF_MS * 2 ** (tried - 1);
        if (wait > MAX_RETRY_WAIT_MS) return answer;
        await (options.sleep ?? sleep)(wait, options.signal);
        answer = await send();
    }
    return answer;
}

/** How one call is made: the guards, and for tests the clock retries wait on */
export interface CallOptions {
    readonly guard: GuardOptions;
    readonly signal?: AbortSignal;
    readonly sleep?: Sleep;
    /** The workspace's media store, for a media body; absent, such an endpoint is refused */
    readonly media?: MediaAccess;
}

/** A media body's bytes: the file its place names, the key filled from the params */
async function mediaBodyOf(body: MediaBody, params: Readonly<Record<string, unknown>>, media: MediaAccess | undefined): Promise<{ readonly body: Buffer; readonly type: string }> {
    if (media === undefined) throw new CallRefused('This server cannot send a stored file.');
    const key = fill(body.key, params);
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(key)) throw new CallRefused('The key of the file to send is not a record key.');
    const file = await media.file({ dataset: body.dataset, key, field: body.field });
    if (file === undefined) throw new CallRefused(`There is no file at ${body.dataset}.${key}.${body.field}.`);
    return { body: Buffer.from(file.bytes), type: file.type };
}

/** The body of a call, by the endpoint's kind, and the content type it goes with */
async function bodyOf(endpoint: Endpoint, params: Readonly<Record<string, unknown>>, media: MediaAccess | undefined): Promise<{ readonly body: string | Buffer; readonly type: string } | undefined> {
    if (endpoint.body === undefined) return undefined;
    const kind = endpoint.bodyKind ?? 'json';
    if (kind === 'media') return mediaBodyOf(endpoint.body as MediaBody, params, media);
    if (kind === 'text') return { body: fill(typeof endpoint.body === 'string' ? endpoint.body : JSON.stringify(endpoint.body), params), type: 'text/plain; charset=utf-8' };
    const filled = fillBody(endpoint.body, params);
    if (kind === 'form') {
        if (filled === null || typeof filled !== 'object' || Array.isArray(filled)) throw new CallRefused('A form body is an object of fields.');
        const form = new URLSearchParams();
        for (const [key, value] of Object.entries(filled as Record<string, unknown>)) if (value !== undefined && value !== null) form.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
        return { body: form.toString(), type: 'application/x-www-form-urlencoded' };
    }
    return { body: JSON.stringify(filled), type: 'application/json' };
}

/**
 * Calls one endpoint of a connection with its sign-in and headers, once (with its retries): what the page's Try does,
 * and each page of the effect's call. `at` replaces the URL (a `Link` header's next page, on the connection's host);
 * `query` adds the page's params
 */
export async function callEndpoint(
    connections: ConnectionStore,
    connection: Connection,
    endpoint: Endpoint,
    params: Readonly<Record<string, unknown>>,
    options: CallOptions,
    page: { readonly at?: URL; readonly query?: Readonly<Record<string, string>> } = {}
): Promise<GuardedAnswer> {
    const url = page.at ?? urlOf(connection, endpoint, params);
    for (const [key, value] of Object.entries(page.query ?? {})) url.searchParams.set(key, value);
    const secrets = await connections.secretsOf(connection.id);
    const headers: Record<string, string> = {};
    for (const [name, template] of Object.entries({ ...connection.headers, ...endpoint.headers })) headers[name] = fillHeader(template, params, secrets, connection);
    const auth = connection.auth;
    if (auth.kind === 'key') {
        if (secrets.key === undefined) throw new CallRefused(`The connection "${connection.name}" has no key yet.`);
        if (auth.in === 'header') headers[auth.name] = (auth.prefix ?? '') + secrets.key;
        else url.searchParams.set(auth.name, secrets.key);
    } else if (auth.kind === 'oauth-client' || auth.kind === 'oauth-code') {
        headers['Authorization'] = `Bearer ${await accessTokenOf(connections, connection, secrets, options.guard, options.signal)}`;
    }
    const body = await bodyOf(endpoint, params, options.media);
    if (body !== undefined) headers['Content-Type'] = body.type;
    const signal = options.signal;
    return withRetry(endpoint.method, () => guardedCall(url.toString(), { method: endpoint.method, headers, ...(body !== undefined && { body: body.body }), ...(signal !== undefined && { signal }) }, options.guard), {
        ...(options.sleep !== undefined && { sleep: options.sleep }),
        ...(signal !== undefined && { signal })
    });
}

/** The next page of a `Link` header (`<url>; rel="next"`), when there is one */
export function nextLink(header: string | undefined): string | undefined {
    for (const part of (header ?? '').split(/,(?=\s*<)/)) {
        const match = /<([^>]*)>\s*;(.*)$/.exec(part.trim());
        if (match !== null && /rel="?([^";]*\s)?next(\s[^";]*)?"?/i.test(match[2] as string)) return match[1];
    }
    return undefined;
}

/**
 * Calls an endpoint and reads its pages: one call without `pages`, else page after page until the last or the
 * endpoint's `max` (at most `MAX_PAGES`). A next page on another host than the connection's is refused
 */
export async function callPages(connections: ConnectionStore, connection: Connection, endpoint: Endpoint, params: Readonly<Record<string, unknown>>, options: CallOptions): Promise<GuardedAnswer[]> {
    const first = await callEndpoint(connections, connection, endpoint, params, options);
    const paging = endpoint.pages;
    if (paging === undefined) return [first];
    const max = Math.min(Math.max(1, paging.max ?? 5), MAX_PAGES);
    const answers = [first];
    let read = 0;
    let pageNumber = paging.start ?? 1;
    let last = first;
    while (answers.length < max) {
        const value = pageValueOf(endpoint, last);
        const records = answersRecords(endpoint) ? pageRecordsOf(endpoint, value) : [];
        read += records.length;
        let next: { readonly at?: URL; readonly query?: Readonly<Record<string, string>> } | undefined;
        if (paging.kind === 'link') {
            const link = nextLink(last.headers['link']);
            if (link === undefined) break;
            const at = new URL(link, connection.baseUrl);
            if (at.origin !== new URL(connection.baseUrl).origin) throw new CallRefused('A next page on another host is not read.');
            next = { at };
        } else if (paging.kind === 'cursor') {
            const cursor = valueAt(value, paging.next);
            if (cursor === undefined || cursor === null || cursor === '' || cursor === false) break;
            next = { query: { [paging.param ?? 'cursor']: String(cursor) } };
        } else {
            if (records.length === 0) break;
            pageNumber += 1;
            next = { query: { [paging.param ?? (paging.kind === 'page' ? 'page' : 'offset')]: String(paging.kind === 'page' ? pageNumber : read) } };
        }
        last = await callEndpoint(connections, connection, endpoint, params, options, next);
        if (last.status < 200 || last.status >= 300) throw new CallRefused(`The API answered ${last.status}.`);
        answers.push(last);
    }
    // A page or offset that came back empty is the end: it adds no records
    return answers;
}

const pageValueOf = (endpoint: Endpoint, answer: GuardedAnswer): unknown => pageValue(endpoint, answer);
const pageRecordsOf = (endpoint: Endpoint, value: unknown): unknown[] => pageRecords(endpoint, value);

/** A media answer's bytes kept in the workspace's media store: their media record, which names them by hash */
async function keptMedia(endpoint: Endpoint, answer: GuardedAnswer, media: MediaAccess | undefined): Promise<Record<string, unknown>> {
    if (answer.status < 200 || answer.status >= 300) throw new CallRefused(`The API answered ${answer.status}.`);
    if (media === undefined) throw new CallRefused('This server cannot keep an answer as a file.');
    const kept = await media.keep(endpoint.name, answer.bytes ?? Buffer.from(answer.body, 'utf8'));
    if (typeof kept === 'string') throw new CallRefused(`The answer was not kept: ${kept}.`);
    return kept;
}

/** Options of the http effect of one running app */
export interface HttpEffectOptions {
    readonly connections: ConnectionStore;
    readonly workspaceId: string;
    readonly appId: string;
    readonly limits: CallLimits;
    readonly report: CallReport;
    readonly guard?: GuardOptions;
    /** Whether the workspace may call out at all (an org's policy); default yes */
    readonly allowed?: () => Promise<boolean>;
    /** The person the logic runs for: their own connection of a name is used before the workspace's */
    readonly person?: string;
    /** How retries wait: a test's clock */
    readonly sleep?: Sleep;
    /** The running app's page as a person opens it, which `{app.page}` fills */
    readonly page?: string;
    /** Makes the server's paths to a provider's page, for an endpoint with `leave`; absent, such an endpoint is refused */
    readonly leave?: Pick<LeavePages, 'pathFor'>;
    /** The workspace's media store, for media bodies and answers; absent, such endpoints are refused */
    readonly media?: MediaAccess;
    /** Makes a public link to a stored file of the workspace (`MediaLinks`), a full URL; absent, `mediaLink` is refused */
    readonly link?: (place: MediaBody, minutes?: number) => string;
}

/**
 * The host's catalog: the http effect, the same entry for every app, so the validator and the guide list it. Its code is
 * made for each running instance, bound to that app (`loadFor`); `load` without an instance refuses
 */
export function httpCatalog(options: Omit<HttpEffectOptions, 'appId' | 'page'> & { readonly pageOf?: (appId: string) => string }): InstanceCatalog {
    return {
        name: 'host',
        entries: [
            {
                id: HTTP_EFFECT_ID,
                path: HTTP_EFFECT,
                kind: 'effect',
                runs: ['server'],
                summary: 'Calls an endpoint of a connection of the workspace',
                inputs: {
                    type: 'object',
                    properties: { connection: { type: 'string' }, endpoint: { type: 'string' }, params: { type: 'object' } },
                    required: ['connection', 'endpoint']
                },
                outputs: {}
            },
            {
                id: MEDIA_LINK_ID,
                path: MEDIA_LINK_EFFECT,
                kind: 'effect',
                runs: ['server'],
                summary: 'Makes a public link to a stored file of the workspace that expires',
                inputs: {
                    type: 'object',
                    properties: { dataset: { type: 'string' }, key: { type: 'string' }, field: { type: 'string' }, minutes: { type: 'number' } },
                    required: ['dataset', 'key', 'field']
                },
                outputs: {}
            }
        ],
        load: () => {
            throw new Error('The http effect runs only for an app');
        },
        loadFor: (id: string, instance: LogicInstance) =>
            id === MEDIA_LINK_ID || id === MEDIA_LINK_EFFECT ? (mediaLinkEffect(options.link) as FunctionCode) :
            httpEffect({ ...options, appId: instance.appId, ...(instance.person !== undefined && { person: instance.person }), ...(options.pageOf !== undefined && { page: options.pageOf(instance.appId) }) }) as FunctionCode
    };
}

/** The `mediaLink` effect: a public link to a stored file of the workspace, `{ url }`, that works for `minutes` (default 60) */
export function mediaLinkEffect(link: HttpEffectOptions['link']): LogicEffectFunction {
    return async (request) => {
        if (link === undefined) throw new CallRefused('This server makes no links to stored files.');
        const asked = (request ?? {}) as Partial<MediaBody & { minutes: number }>;
        if (typeof asked.dataset !== 'string' || typeof asked.key !== 'string' || typeof asked.field !== 'string') throw new CallRefused('A mediaLink request names a file: { dataset, key, field, minutes? }.');
        return { value: { url: link({ dataset: asked.dataset, key: asked.key, field: asked.field }, asked.minutes) } as never };
    };
}

/**
 * The `http` effect of one app of a workspace: the request names a connection of the workspace and one of its
 * endpoints, and gives the params. Refused before any call: an unknown connection or endpoint, a missing param, an app
 * over its calls for the minute, or a connection the workspace's policy turned off. A person's own connection of the
 * name is used when the logic runs for that person; another person's never is. Each call is reported with its
 * workspace, app, connection, endpoint, status and time, never a secret or a body
 */
export function httpEffect(options: HttpEffectOptions): LogicEffectFunction {
    return async (request, { signal }) => {
        const asked = (request ?? {}) as Partial<HttpRequest>;
        if (typeof asked.connection !== 'string' || typeof asked.endpoint !== 'string') throw new CallRefused('An http request names a connection and an endpoint: { connection, endpoint, params }.');
        if (options.allowed !== undefined && !(await options.allowed())) throw new CallRefused('This organisation has turned connections off.');
        const connection = await options.connections.get(options.workspaceId, asked.connection, options.person);
        if (connection === undefined) throw new CallRefused(`There is no connection "${asked.connection}".`);
        const endpoint = connection.endpoints.find((each) => each.name === asked.endpoint);
        if (endpoint === undefined) throw new CallRefused(`The connection "${connection.name}" has no endpoint "${asked.endpoint}".`);
        if (!options.limits.take(`${options.workspaceId}/${options.appId}`)) throw new CallRefused(`The app has made ${CALLS_PER_MINUTE} calls this minute; try again in a moment.`);
        const started = Date.now();
        let status: number | string = 'failed';
        try {
            if (endpoint.leave !== undefined && options.leave === undefined) throw new CallRefused(`This server cannot send a person to the page "${connection.name}" answers.`);
            // The app's own page is the server's to give: a param of that name from the app is dropped
            const params: Record<string, unknown> = Object.fromEntries(Object.entries(asked.params ?? {}).filter(([name]) => name !== APP_PAGE));
            if (options.page !== undefined) params[APP_PAGE] = options.page;
            const answers = await callPages(options.connections, connection, endpoint, params, { guard: options.guard ?? {}, signal, ...(options.sleep !== undefined && { sleep: options.sleep }), ...(options.media !== undefined && { media: options.media }) });
            status = (answers[0] as GuardedAnswer).status;
            if (endpoint.answer === 'media') return { value: { media: await keptMedia(endpoint, answers[0] as GuardedAnswer, options.media) } as never };
            const answer = answerOf(endpoint, answers);
            if (endpoint.leave === undefined || options.leave === undefined) return answer;
            // A page of the provider (a hosted checkout): the value gets the server's path that sends the person there
            const target = valueAt(pageValue(endpoint, answers[0] as GuardedAnswer), endpoint.leave);
            const value = answer.value !== null && typeof answer.value === 'object' && !Array.isArray(answer.value) ? answer.value : {};
            return { value: { ...value, leave: await options.leave.pathFor(target, connection) } as never };
        } finally {
            options.report('Connection call', { workspace: options.workspaceId, app: options.appId, connection: connection.name, endpoint: endpoint.name, status, ms: Date.now() - started });
        }
    };
}
