import { answerOf, CallRefused, CALLS_PER_MINUTE, signInRefused, keptMedia, pageValue, prepareCall, readPages, refuseRedirect, valueAt, withRetry } from '@punyts/stateui-app/core';
import type { AddressRules, CallLimits, CallSecrets, FunctionCode, HttpAnswer, HttpTransport, LogicEffectFunction, MediaStore, PageAt, Sleep } from '@punyts/stateui-app/core';
import type { InstanceCatalog, LogicInstance } from '../../stateui/index.js';
import type { ConnectionStore } from '../stores/connections.js';
import { APP_PAGE, type Connection, type ConnectionSecrets, type Endpoint, type MediaBody } from '../stores/connections.js';
import type { LeavePages } from './leave.js';
import { pinnedTransport } from '../hardip/http/transport.js';

/** Its name in the host's catalog */
const HTTP_NAME = 'http';
/** The path apps run it by: `logic.effects.<name>: { request, run: "$.functions.host.http", ... }` */
export const HTTP_EFFECT = `$.functions.host.${HTTP_NAME}`;
/** Its GUID, kept for its life */
const HTTP_EFFECT_ID = '60871aeb-9cfa-4205-beba-9895049d94bb';
/** The path apps make a public link to a stored file by: `request { dataset, key, field, minutes? }`, its value `{ url }` */
export const MEDIA_LINK_EFFECT = '$.functions.host.mediaLink';
const MEDIA_LINK_ID = 'b2d4c7a0-5f0e-4b8e-9a51-3c6f0d2e7a14';

/** What an app asks for: an endpoint of a connection of its workspace, with the values of its `{params}` */
export interface HttpRequest {
    readonly connection: string;
    readonly endpoint: string;
    readonly params?: Readonly<Record<string, string | number | boolean>>;
}

/** Where calls are reported: one line each, with no secret and no body */
export type CallReport = (message: string, fields: Record<string, unknown>) => void;

/** The OAuth token endpoint's answer, kept as the connection's tokens */
async function tokenCall(connections: ConnectionStore, connection: Connection, form: Record<string, string>, transport: HttpTransport, signal?: AbortSignal): Promise<string> {
    const auth = connection.auth as Extract<Connection['auth'], { tokenUrl: string }>;
    const answer = refuseRedirect(await transport.send({ method: 'POST', url: auth.tokenUrl, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }, signal));
    let body: Record<string, unknown> = {};
    try {
        body = JSON.parse(answer.body) as Record<string, unknown>;
    } catch {
        // Not JSON: the status says what went wrong
    }
    if (answer.status !== 200 || typeof body['access_token'] !== 'string') throw signInRefused(answer.status, body['error']);
    const expiresIn = typeof body['expires_in'] === 'number' ? body['expires_in'] : undefined;
    await connections.saveTokens(connection.id, {
        accessToken: body['access_token'],
        ...(typeof body['refresh_token'] === 'string' && { refreshToken: body['refresh_token'] }),
        ...(expiresIn !== undefined && { expiresAt: new Date(Date.now() + Math.max(0, expiresIn - 30) * 1000).toISOString() })
    });
    return body['access_token'];
}

/** A current access token of an OAuth connection: the kept one, or one got (client credentials) or refreshed (code) */
export async function accessTokenOf(connections: ConnectionStore, connection: Connection, secrets: ConnectionSecrets, transport: HttpTransport, signal?: AbortSignal): Promise<string> {
    const fresh = secrets.accessToken !== undefined && (secrets.expiresAt === undefined || Date.parse(secrets.expiresAt) > Date.now());
    if (fresh) return secrets.accessToken as string;
    const auth = connection.auth;
    if (auth.kind === 'oauth-client') {
        if (secrets.clientSecret === undefined) throw new CallRefused('SUI-HTTP-SIGN-IN', { name: connection.name, reason: 'it has no client secret yet' });
        return tokenCall(connections, connection, { grant_type: 'client_credentials', client_id: auth.clientId, client_secret: secrets.clientSecret, ...(auth.scope !== undefined && { scope: auth.scope }) }, transport, signal);
    }
    if (auth.kind === 'oauth-code') {
        if (secrets.refreshToken === undefined) throw new CallRefused('SUI-HTTP-SIGN-IN', { name: connection.name, reason: 'it is not signed in; press Connect on its page' });
        return tokenCall(
            connections,
            connection,
            { grant_type: 'refresh_token', refresh_token: secrets.refreshToken, client_id: auth.clientId, ...(secrets.clientSecret !== undefined && { client_secret: secrets.clientSecret }) },
            transport,
            signal
        );
    }
    throw new CallRefused('SUI-HTTP-SIGN-IN', { name: connection.name, reason: 'it does not sign in with OAuth' });
}

/** How one call is made: the address rules, the transport (default the pinned one) and for tests the clock retries wait on */
export interface CallOptions {
    readonly guard: AddressRules;
    readonly signal?: AbortSignal;
    readonly sleep?: Sleep;
    /** The workspace's media store, for a media body; absent, such an endpoint is refused */
    readonly media?: MediaStore;
    /** How the call goes out; default `pinnedTransport(guard)` */
    readonly transport?: HttpTransport;
}

/** The connection's secrets as the core's call reads them, with a current access token for OAuth */
async function callSecretsOf(connections: ConnectionStore, connection: Connection, transport: HttpTransport, signal?: AbortSignal): Promise<CallSecrets> {
    const secrets = await connections.secretsOf(connection.id);
    const oauth = connection.auth.kind === 'oauth-client' || connection.auth.kind === 'oauth-code';
    const bearer = oauth ? await accessTokenOf(connections, connection, secrets, transport, signal) : undefined;
    return { ...(secrets.key !== undefined && { key: secrets.key }), ...(bearer !== undefined && { bearer }), named: (name) => secrets.named?.[name] };
}

/**
 * Calls one endpoint of a connection with its sign-in and headers, once (with its retries): what the page's Try does,
 * and each page of the effect's call. A redirect is refused
 */
export async function callEndpoint(
    connections: ConnectionStore,
    connection: Connection,
    endpoint: Endpoint,
    params: Readonly<Record<string, unknown>>,
    options: CallOptions,
    page: PageAt = {}
): Promise<HttpAnswer> {
    const transport = options.transport ?? pinnedTransport(options.guard);
    const signal = options.signal;
    const secrets = await callSecretsOf(connections, connection, transport, signal);
    const call = await prepareCall(connection, endpoint, params, secrets, { page, ...(options.media !== undefined && { media: options.media }) });
    return refuseRedirect(await withRetry(endpoint.method, () => transport.send(call, signal), { ...(options.sleep !== undefined && { sleep: options.sleep }), ...(signal !== undefined && { signal }) }));
}

/** Calls an endpoint and reads its pages (the core's `readPages`) */
export async function callPages(connections: ConnectionStore, connection: Connection, endpoint: Endpoint, params: Readonly<Record<string, unknown>>, options: CallOptions): Promise<HttpAnswer[]> {
    const transport = options.transport ?? pinnedTransport(options.guard);
    return readPages(endpoint, connection.baseUrl, (page) => callEndpoint(connections, connection, endpoint, params, { ...options, transport }, page));
}

/** Options of the http effect of one running app */
export interface HttpEffectOptions {
    readonly connections: ConnectionStore;
    readonly workspaceId: string;
    readonly appId: string;
    readonly limits: CallLimits;
    /** The bucket of `limits` a call is counted in; default the app's, `<workspace>/<app>` */
    readonly limitKey?: string;
    readonly report: CallReport;
    readonly guard?: AddressRules;
    /** How calls go out; default the pinned transport */
    readonly transport?: HttpTransport;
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
    readonly media?: MediaStore;
    /** Makes a public link to a stored file of the workspace (`MediaLinks`), a full URL; absent, `mediaLink` is refused */
    readonly link?: (place: MediaBody, minutes?: number) => string;
}

/**
 * The host's catalog: the http effect, the same entry for every app, so the validator and the guide list it. Its code is
 * made for each running instance, bound to that app (`loadFor`); `load` without an instance refuses
 */
export function httpCatalog(options: Omit<HttpEffectOptions, 'appId' | 'page' | 'limitKey'> & { readonly pageOf?: (appId: string) => string }): InstanceCatalog {
    return {
        name: 'host',
        entries: [
            {
                id: HTTP_EFFECT_ID,
                path: HTTP_EFFECT,
                kind: 'effect',
                // The browser's $.functions.host.http is this entry on the client side: it relays to the edge, or calls a direct endpoint itself
                runs: ['server', 'client'],
                summary: 'Calls an endpoint of a connection of the workspace: on the server, or in the browser through the edge or directly',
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
        if (link === undefined) throw new CallRefused('SUI-HTTP-NODE', { reason: 'make links to stored files' });
        const asked = (request ?? {}) as Partial<MediaBody & { minutes: number }>;
        if (typeof asked.dataset !== 'string' || typeof asked.key !== 'string' || typeof asked.field !== 'string') throw new CallRefused('SUI-MEDIA-FILE', { reason: 'a mediaLink request names a file: { dataset, key, field, minutes? }' });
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
        if (typeof asked.connection !== 'string' || typeof asked.endpoint !== 'string') throw new CallRefused('SUI-HTTP-REQUEST', { reason: 'an http request names a connection and an endpoint: { connection, endpoint, params }' });
        if (options.allowed !== undefined && !(await options.allowed())) throw new CallRefused('SUI-HTTP-OFF');
        const connection = await options.connections.get(options.workspaceId, asked.connection, options.person);
        if (connection === undefined) throw new CallRefused('SUI-HTTP-UNKNOWN', { target: 'connection', name: asked.connection });
        const endpoint = connection.endpoints.find((each) => each.name === asked.endpoint);
        if (endpoint === undefined) throw new CallRefused('SUI-HTTP-UNKNOWN', { target: `${connection.name} endpoint`, name: asked.endpoint });
        if (!options.limits.take(options.limitKey ?? `${options.workspaceId}/${options.appId}`)) throw new CallRefused('SUI-RUN-RATE', { limit: CALLS_PER_MINUTE, name: 'calls' });
        const started = Date.now();
        let status: number | string = 'failed';
        try {
            if (endpoint.leave !== undefined && options.leave === undefined) throw new CallRefused('SUI-HTTP-NODE', { reason: `send a person to the page "${connection.name}" answers` });
            // The app's own page is the server's to give: a param of that name from the app is dropped
            const params: Record<string, unknown> = Object.fromEntries(Object.entries(asked.params ?? {}).filter(([name]) => name !== APP_PAGE));
            if (options.page !== undefined) params[APP_PAGE] = options.page;
            const answers = await callPages(options.connections, connection, endpoint, params, { guard: options.guard ?? {}, signal, ...(options.transport !== undefined && { transport: options.transport }), ...(options.sleep !== undefined && { sleep: options.sleep }), ...(options.media !== undefined && { media: options.media }) });
            status = (answers[0] as HttpAnswer).status;
            if (endpoint.answer === 'media') return { value: { media: await keptMedia(endpoint, answers[0] as HttpAnswer, options.media) } as never };
            const answer = answerOf(endpoint, answers);
            if (endpoint.leave === undefined || options.leave === undefined) return answer;
            // A page of the provider (a hosted checkout): the value gets the server's path that sends the person there
            const target = valueAt(pageValue(endpoint, answers[0] as HttpAnswer), endpoint.leave);
            const value = answer.value !== null && typeof answer.value === 'object' && !Array.isArray(answer.value) ? answer.value : {};
            return { value: { ...value, leave: await options.leave.pathFor(target, connection) } as never };
        } finally {
            options.report('Connection call', { workspace: options.workspaceId, app: options.appId, connection: connection.name, endpoint: endpoint.name, status, ms: Date.now() - started });
        }
    };
}
