import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type Connection, type ConnectionAuth, type Endpoint, type Method, METHODS } from '../stores/connections.js';
import { type User } from '../accounts/identity.js';
import type { ConnectionStore } from '../stores/connections.js';
import type { OrgStore } from '../stores/orgs.js';
import { CallRefused, guardedCall } from '../connections/guard.js';
import type { GuardOptions } from '../connections/guard.js';
import { callEndpoint } from '../connections/httpEffect.js';
import { connectionTextsOf } from '../http/connectionText.js';
import type { Said } from '../http/connectionText.js';
import type { PageLook } from '../http/pages.js';
import { fill } from '../http/text.js';
import { CONNECTIONS_PAGE, connectionsData, connectionsHref, connectionsTitle } from '../settings/ConnectionsApp.js';
import { managedWorkspaces } from '../settings/SettingsPages.js';
import type { ManagedWorkspace, SendSeedPage } from '../settings/SettingsPages.js';

export interface ConnectionRouteContext {
    readonly connections: ConnectionStore;
    readonly orgs: OrgStore;
    readonly guard: GuardOptions;
    /** Whether a workspace's apps may call out: an org's `connections` policy may turn it off; default yes */
    readonly allowed?: (workspaceId: string) => Promise<boolean>;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    readonly readForm: (request: IncomingMessage) => Promise<URLSearchParams>;
    readonly lookOf: (request: IncomingMessage, userId: string) => Promise<PageLook>;
    readonly sendSeedPage: SendSeedPage;
    readonly wantsJson: (request: IncomingMessage) => boolean;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly redirect: (response: ServerResponse, location: string) => void;
    /** Where the OAuth providers send the person back to: `<origin>/connections/oauth/callback` */
    readonly origin: () => string;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

/** How long an OAuth sign-in started with Connect may take */
const OAUTH_MINUTES = 10;
/** How much of a Try's answer the page shows */
const TRY_SHOWN = 4000;
/** The page that starts an OAuth sign-in and sends the person on to the provider: a page may only leave for its own origin */
const CONNECT_PATH = '/settings/connections/connect';
/** What a change did, named in the next page's `done`, which says it in the person's language */
const DONE = ['made', 'kept', 'saved', 'endpointAdded', 'endpointRemoved', 'deleted'] as const;
type Done = (typeof DONE)[number];
/** A connection's name, as one is made: a `deleted` notice names the connection, which is gone */
const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** What a change did: what the page says after it, the connection to open, a Try's answer or the provider's sign-in */
interface Changed {
    readonly done?: Done;
    readonly name?: string;
    readonly opened?: string;
    readonly tried?: { readonly connection: string; readonly endpoint: string; readonly status: string; readonly body: string };
    readonly continueTo?: { readonly url: string; readonly host: string };
}

/**
 * `GET /settings/connections` (`?w=<workspace>&c=<connection>`): the Connections app, the connections of a workspace
 * the person manages (their own, or an org's they are an admin or owner of); `POST /settings/connections` makes,
 * changes, tries and deletes one, answering where to go (`{ next }`) or a Try's answer (`{ line, body }`);
 * `GET /settings/connections/connect` starts an OAuth sign-in and `GET /connections/oauth/callback` ends it. Answers
 * true when it handled the request
 */
export function connectionRoutes(context: ConnectionRouteContext) {
    const { connections, orgs } = context;
    const redirectUri = (): string => `${context.origin()}/connections/oauth/callback`;

    const managed = (user: User): Promise<ManagedWorkspace[]> => managedWorkspaces(orgs, user);

    async function show(response: ServerResponse, request: IncomingMessage, user: User, workspaceId: string, extra: { opened?: string; notice?: Said; error?: Said } = {}, status = 200): Promise<void> {
        const workspaces = await managed(user);
        const workspace = workspaces.find((each) => each.id === workspaceId) ?? (workspaces[0] as ManagedWorkspace);
        const off = context.allowed !== undefined && !(await context.allowed(workspace.id));
        const look = await context.lookOf(request, user.id);
        await context.sendSeedPage(
            request,
            response,
            look,
            CONNECTIONS_PAGE,
            connectionsTitle(look),
            connectionsData({ look, workspaces, workspace, connections: await connections.list(workspace.id), redirectUri: redirectUri(), off, ...extra }),
            status
        );
    }

    /** A connection of a workspace the person manages, or a refusal */
    async function connectionFor(user: User, workspaceId: string, id: string): Promise<Connection> {
        if (!(await managed(user)).some((each) => each.id === workspaceId)) throw new CallRefused('You do not manage the connections of that workspace.');
        const connection = await connections.byId(id);
        if (connection === undefined || connection.workspaceId !== workspaceId) throw new CallRefused('No such connection.');
        return connection;
    }

    function authFrom(form: URLSearchParams): ConnectionAuth {
        const text = (name: string): string => (form.get(name) ?? '').trim();
        switch (text('kind')) {
            case 'key':
                return { kind: 'key', in: text('keyIn') === 'query' ? 'query' : 'header', name: text('keyName') || 'Authorization', prefix: form.get('keyPrefix') ?? '' };
            case 'oauth-client':
                return { kind: 'oauth-client', tokenUrl: text('tokenUrl'), clientId: text('clientId'), scope: text('scope') };
            case 'oauth-code':
                return { kind: 'oauth-code', authorizeUrl: text('authorizeUrl'), tokenUrl: text('tokenUrl'), clientId: text('clientId'), scope: text('scope') };
            default:
                return { kind: 'none' };
        }
    }

    function endpointFrom(form: URLSearchParams): Endpoint {
        const method = (form.get('method') ?? 'GET').toUpperCase();
        const query = Object.fromEntries(
            (form.get('query') ?? '')
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter((line) => line !== '')
                .map((line) => {
                    const at = line.indexOf('=');
                    return at < 0 ? [line, ''] : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
                })
        );
        const bodyText = (form.get('body') ?? '').trim();
        let body: unknown;
        if (bodyText !== '') {
            try {
                body = JSON.parse(bodyText);
            } catch {
                throw new CallRefused('The body is not JSON.');
            }
        }
        return {
            name: (form.get('name') ?? '').trim(),
            method: ((METHODS as readonly string[]).includes(method) ? method : 'GET') as Method,
            path: (form.get('path') ?? '').trim(),
            query,
            ...(body !== undefined && { body }),
            records: (form.get('records') ?? '').trim()
        };
    }

    /** Makes the change a form asks for; what it did */
    async function change(user: User, form: URLSearchParams): Promise<Changed> {
        const workspaceId = form.get('w') ?? user.id;
        const action = form.get('do') ?? '';
        if (action === 'create') {
            if (!(await managed(user)).some((each) => each.id === workspaceId)) throw new CallRefused('You do not manage the connections of that workspace.');
            const made = await connections.create(workspaceId, user.id, { name: (form.get('name') ?? '').trim(), baseUrl: form.get('baseUrl') ?? '', auth: authFrom(form) });
            const secret = (form.get('secret') ?? '').trim();
            if (secret !== '' && made.auth.kind !== 'none') await connections.setSecret(made.id, made.auth.kind === 'key' ? 'key' : 'clientSecret', secret);
            return { done: 'made', opened: made.id };
        }
        const connection = await connectionFor(user, workspaceId, form.get('id') ?? '');
        switch (action) {
            case 'secret':
                await connections.setSecret(connection.id, form.get('field') === 'clientSecret' ? 'clientSecret' : 'key', form.get('value') ?? '');
                return { done: 'kept', opened: connection.id };
            case 'update':
                await connections.update(connection.id, { baseUrl: form.get('baseUrl') ?? '', auth: authFrom(form) });
                return { done: 'saved', opened: connection.id };
            case 'endpoint':
                await connections.setEndpoint(connection.id, endpointFrom(form));
                return { done: 'endpointAdded', opened: connection.id };
            case 'removeEndpoint':
                await connections.removeEndpoint(connection.id, form.get('endpoint') ?? '');
                return { done: 'endpointRemoved', opened: connection.id };
            case 'remove':
                if (form.get('confirm') !== 'true') throw new CallRefused('Tick the box to delete it.');
                await connections.remove(connection.id);
                return { done: 'deleted', name: connection.name };
            case 'try': {
                const endpoint = connection.endpoints.find((each) => each.name === form.get('endpoint'));
                if (endpoint === undefined) throw new CallRefused('No such endpoint.');
                if (context.allowed !== undefined && !(await context.allowed(workspaceId))) throw new CallRefused('This organisation has turned connections off.');
                const params = Object.fromEntries(new URLSearchParams(form.get('params') ?? ''));
                const started = Date.now();
                let status = 'failed';
                try {
                    const answer = await callEndpoint(connections, connection, endpoint, params, context.guard);
                    status = String(answer.status);
                    const body = answer.body.length > TRY_SHOWN ? `${answer.body.slice(0, TRY_SHOWN)}…` : answer.body;
                    return { opened: connection.id, tried: { connection: connection.name, endpoint: endpoint.name, status, body } };
                } finally {
                    context.report('Connection tried', { workspace: workspaceId, connection: connection.name, endpoint: endpoint.name, status, ms: Date.now() - started });
                }
            }
            case 'connect': {
                if (connection.auth.kind !== 'oauth-code') throw new CallRefused('This connection does not sign in with Connect.');
                const state = randomBytes(32).toString('base64url');
                const verifier = randomBytes(32).toString('base64url');
                await connections.pendOAuth(state, { connectionId: connection.id, userId: user.id, verifier, expiresAt: new Date(Date.now() + OAUTH_MINUTES * 60_000) });
                const url = new URL(connection.auth.authorizeUrl);
                url.searchParams.set('response_type', 'code');
                url.searchParams.set('client_id', connection.auth.clientId);
                url.searchParams.set('redirect_uri', redirectUri());
                url.searchParams.set('state', state);
                url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
                url.searchParams.set('code_challenge_method', 'S256');
                if (connection.auth.scope !== undefined) url.searchParams.set('scope', connection.auth.scope);
                return { continueTo: { url: url.toString(), host: url.host } };
            }
            default:
                throw new CallRefused('Unknown change.');
        }
    }

    /** `GET /connections/oauth/callback`: the provider sends the person back with a code, exchanged for tokens once */
    async function callback(request: IncomingMessage, response: ServerResponse, user: User, url: URL): Promise<void> {
        const state = url.searchParams.get('state') ?? '';
        const pending = await connections.takeOAuth(state);
        const connection = pending === undefined ? undefined : await connections.byId(pending.connectionId);
        const workspaceId = connection?.workspaceId ?? user.id;
        if (pending === undefined || pending.userId !== user.id || pending.expiresAt.getTime() < Date.now() || connection === undefined || connection.auth.kind !== 'oauth-code') {
            await show(response, request, user, workspaceId, { error: { key: 'connections.stale' } }, 400);
            return;
        }
        const refused = url.searchParams.get('error');
        const code = url.searchParams.get('code');
        if (refused !== null || code === null) {
            await show(response, request, user, workspaceId, { error: { key: 'connections.providerRefused', values: { reason: refused ?? 'no code' } } }, 400);
            return;
        }
        try {
            const secrets = await connections.secretsOf(connection.id);
            const answer = await guardedCall(
                connection.auth.tokenUrl,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({
                        grant_type: 'authorization_code',
                        code,
                        redirect_uri: redirectUri(),
                        client_id: connection.auth.clientId,
                        code_verifier: pending.verifier,
                        ...(secrets.clientSecret !== undefined && { client_secret: secrets.clientSecret })
                    }).toString()
                },
                context.guard
            );
            const body = JSON.parse(answer.body || '{}') as Record<string, unknown>;
            if (answer.status !== 200 || typeof body['access_token'] !== 'string') throw new CallRefused(`The provider refused the code (${typeof body['error'] === 'string' ? body['error'] : answer.status}).`);
            const expiresIn = typeof body['expires_in'] === 'number' ? body['expires_in'] : undefined;
            await connections.saveTokens(connection.id, {
                accessToken: body['access_token'],
                ...(typeof body['refresh_token'] === 'string' && { refreshToken: body['refresh_token'] }),
                ...(expiresIn !== undefined && { expiresAt: new Date(Date.now() + Math.max(0, expiresIn - 30) * 1000).toISOString() })
            });
            context.report('Connection connected', { workspace: workspaceId, connection: connection.name });
            await show(response, request, user, workspaceId, { opened: connection.id, notice: { key: 'connections.connected', values: { name: connection.name } } });
        } catch (error) {
            await show(response, request, user, workspaceId, { opened: connection.id, error: error instanceof CallRefused ? error.message : { key: 'connections.notFinished' } }, 400);
        }
    }

    /** What a change did, said on the page it leads to: a `deleted` names the connection, which is gone */
    function doneOf(query: URLSearchParams, opened: Connection | undefined): Said | undefined {
        const done = query.get('done') as Done | null;
        if (done === null || !DONE.includes(done)) return undefined;
        if (done === 'made') return opened === undefined ? undefined : { key: 'connections.made', values: { name: opened.name } };
        if (done === 'deleted') {
            const name = query.get('name') ?? '';
            return NAME.test(name) ? { key: 'connections.deleted', values: { name } } : undefined;
        }
        return { key: `connections.${done}` };
    }

    /** `GET /settings/connections/connect?w=&id=`: starts the sign-in, and sends the person on to the provider */
    async function connect(request: IncomingMessage, response: ServerResponse, user: User, query: URLSearchParams): Promise<void> {
        const workspaceId = query.get('w') ?? user.id;
        const id = query.get('id') ?? '';
        const site = request.headers['sec-fetch-site'];
        try {
            // Another site's link must not start a sign-in in the person's name
            if ((site !== 'same-origin' && site !== 'none')) throw new CallRefused('Press Connect on the Connections page.');
            const changed = await change(user, new URLSearchParams({ w: workspaceId, do: 'connect', id }));
            context.redirect(response, changed.continueTo?.url ?? connectionsHref(workspaceId, id));
        } catch (error) {
            if (!(error instanceof CallRefused)) throw error;
            await show(response, request, user, workspaceId, { opened: id, error: error.message }, 400);
        }
    }

    const route = async (request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        if (path !== '/settings/connections' && path !== CONNECT_PATH && path !== '/connections/oauth/callback') return false;
        const who = await context.signedIn(request);
        if (who === undefined) {
            context.redirect(response, `/signin?next=${encodeURIComponent('/settings/connections')}`);
            return true;
        }
        const url = new URL(request.url ?? '/', 'http://localhost');
        if (method === 'GET' && path === '/connections/oauth/callback') {
            await callback(request, response, who.user, url);
            return true;
        }
        if (method === 'GET' && path === CONNECT_PATH) {
            await connect(request, response, who.user, url.searchParams);
            return true;
        }
        if (path !== '/settings/connections') return false;
        if (method === 'GET') {
            const workspaceId = url.searchParams.get('w') ?? who.user.id;
            const opened = url.searchParams.get('c') ?? undefined;
            const notice = doneOf(url.searchParams, opened === undefined ? undefined : await connections.byId(opened));
            await show(response, request, who.user, workspaceId, { ...(opened !== undefined && { opened }), ...(notice !== undefined && { notice }) });
            return true;
        }
        if (method === 'POST') {
            const form = await context.readForm(request);
            const workspaceId = form.get('w') ?? who.user.id;
            try {
                const changed = await change(who.user, form);
                if (changed.tried !== undefined) {
                    const line = fill(connectionTextsOf((await context.lookOf(request, who.user.id)).language)['connections.answered'], { status: changed.tried.status });
                    context.sendJson(response, 200, { line, body: changed.tried.body });
                    return true;
                }
                const said = changed.done === undefined ? '' : `&done=${changed.done}${changed.name === undefined ? '' : `&name=${encodeURIComponent(changed.name)}`}`;
                context.redirect(response, `${connectionsHref(workspaceId, changed.opened)}${said}`);
            } catch (error) {
                if (!(error instanceof CallRefused)) throw error;
                if (context.wantsJson(request)) context.sendJson(response, 400, { message: error.message });
                else await show(response, request, who.user, workspaceId, { ...(form.get('id') !== null && { opened: form.get('id') as string }), error: error.message }, 400);
            }
            return true;
        }
        return false;
    };
    // The editor's Statenet view changes a connection through the same code, from JSON
    return Object.assign(route, { change });
}
