import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ANSWER_KINDS, BODY_KINDS, type Connection, type ConnectionAuth, type Endpoint, type RequestCheck, type HookDelivery, type HookInput, type Method, METHODS, PAGE_KINDS, type Paging } from '../stores/connections.js';
import { type User } from '../accounts/identity.js';
import type { ConnectionStore } from '../stores/connections.js';
import type { OrgStore } from '../stores/orgs.js';
import { CallRefused, mapFromLines, refuseRedirect, signInRefused } from '@punyts/stateui-app/core';
import { pinnedTransport } from '../hardip/http/transport.js';
import type { AddressRules } from '@punyts/stateui-app/core';
import { callEndpoint } from '../connections/httpEffect.js';
import { takeTemplate } from '../connections/templates.js';
import type { TemplateSource } from '../connections/templates.js';
import { connectionTextsOf } from '../http/connectionText.js';
import type { Said } from '../http/connectionText.js';
import type { PageLook } from '../http/pages.js';
import { fill } from '../http/text.js';
import { CONNECTIONS_PAGE, connectionsData, connectionsHref, connectionsTitle } from '../settings/ConnectionsApp.js';
import { managedWorkspaces } from '../settings/SettingsPages.js';
import type { SendSeedPage } from '../settings/SettingsPages.js';
import type { Place } from '../settings/ConnectionsApp.js';

export interface ConnectionRouteContext {
    readonly connections: ConnectionStore;
    readonly orgs: OrgStore;
    readonly guard: AddressRules;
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
    /** The connection templates the page offers: the library's */
    readonly templates: TemplateSource;
    /** Schedules a connection's feeds after a change (`Feeds.schedule`); the removed connection for one deleted */
    readonly scheduleFeeds?: (connection: Connection | undefined, removed?: Connection) => Promise<void>;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

/** One of a closed list, or undefined */
const choice = <T extends string>(list: readonly T[], value: string | null): T | undefined => ((list as readonly string[]).includes(value ?? '') ? (value as T) : undefined);

/** A refusal as the page shows it: its message, and the status the API answered when there is one */
const shownText = (error: CallRefused): string => (error.status === undefined ? error.message : `${error.message} (${error.status})`);

/** How long an OAuth sign-in started with Connect may take */
const OAUTH_MINUTES = 10;
/** How much of a Try's answer the page shows */
const TRY_SHOWN = 4000;
/** The page that starts an OAuth sign-in and sends the person on to the provider: a page may only leave for its own origin */
const CONNECT_PATH = '/settings/connections/connect';
/** What a change did, named in the next page's `done`, which says it in the person's language */
const DONE = ['made', 'kept', 'saved', 'endpointAdded', 'endpointRemoved', 'deleted', 'hookAdded', 'hookRemoved'] as const;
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

    /**
     * The workspaces whose connections the person sees: those they manage (all of the workspace's connections), then
     * the other orgs they belong to, where they make and see only their own (`manages` false)
     */
    async function places(user: User): Promise<Place[]> {
        const managed = await managedWorkspaces(orgs, user);
        const member = (await orgs.of(user.id)).filter((org) => !managed.some((each) => each.id === org.workspaceId)).map((org) => ({ id: org.workspaceId, name: org.name, manages: false }));
        return [...managed.map((each) => ({ ...each, manages: true })), ...member];
    }

    /** A workspace the person sees connections of, or a refusal; with `manage`, only one they manage */
    async function placeOf(user: User, workspaceId: string, manage: boolean): Promise<Place> {
        const place = (await places(user)).find((each) => each.id === workspaceId);
        if (place === undefined || (manage && !place.manages)) throw new CallRefused('SUI-HTTP-MANAGE', { reason: 'you are not one of them' });
        return place;
    }

    /** What the person sees of a workspace's connections: their own, and the workspace's when they manage it */
    const visible = (place: Place, user: User, all: readonly Connection[]): Connection[] =>
        all.filter((each) => (each.person === undefined ? place.manages : each.person === user.id));

    async function show(response: ServerResponse, request: IncomingMessage, user: User, workspaceId: string, extra: { opened?: string; notice?: Said; error?: Said } = {}, status = 200): Promise<void> {
        const workspaces = await places(user);
        const workspace = workspaces.find((each) => each.id === workspaceId) ?? (workspaces[0] as Place);
        const off = context.allowed !== undefined && !(await context.allowed(workspace.id));
        const look = await context.lookOf(request, user.id);
        await context.sendSeedPage(
            request,
            response,
            look,
            CONNECTIONS_PAGE,
            connectionsTitle(look),
            connectionsData({ look, workspaces, workspace, connections: visible(workspace, user, await connections.list(workspace.id)), templates: await context.templates.all(), redirectUri: redirectUri(), origin: context.origin(), off, ...extra }),
            status
        );
    }

    /** A connection the person may change: one of a workspace they manage, or their own; or a refusal */
    async function connectionFor(user: User, workspaceId: string, id: string): Promise<Connection> {
        const place = await placeOf(user, workspaceId, false);
        const connection = await connections.byId(id);
        if (connection === undefined || connection.workspaceId !== workspaceId || (connection.person !== undefined && connection.person !== user.id)) throw new CallRefused('SUI-HTTP-MISSING', { target: 'connection' });
        if (connection.person === undefined && !place.manages) throw new CallRefused('SUI-HTTP-MANAGE', { reason: 'you are not one of them' });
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
        const bodyKind = choice(BODY_KINDS, form.get('bodyKind'));
        const answer = choice(ANSWER_KINDS, form.get('answer'));
        let body: unknown;
        if (bodyText !== '' && bodyKind !== undefined && bodyKind !== 'json') body = bodyText;
        else if (bodyText !== '') {
            try {
                body = JSON.parse(bodyText);
            } catch {
                throw new CallRefused('SUI-HTTP-FORM', { reason: 'the body is not JSON' });
            }
        }
        return {
            name: (form.get('name') ?? '').trim(),
            method: ((METHODS as readonly string[]).includes(method) ? method : 'GET') as Method,
            path: (form.get('path') ?? '').trim(),
            query,
            ...(body !== undefined && { body }),
            ...(bodyKind !== undefined && { bodyKind }),
            ...(answer !== undefined && { answer }),
            ...(headersFrom(form.get('headers')) ?? {}),
            ...((form.get('records') ?? '').trim() !== '' && { records: (form.get('records') ?? '').trim() }),
            ...(mapOf(form.get('map')) ?? {}),
            ...(pagingFrom(form) ?? {})
        };
    }

    /** `Name: value` lines as headers: undefined when the field was not sent */
    function headersFrom(text: string | null): { headers: Record<string, string> } | undefined {
        if (text === null) return undefined;
        const headers: Record<string, string> = {};
        for (const line of text.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed === '') continue;
            const at = trimmed.indexOf(':');
            if (at <= 0) throw new CallRefused('SUI-HTTP-FORM', { reason: 'each header line is Name: value' });
            headers[trimmed.slice(0, at).trim()] = trimmed.slice(at + 1).trim();
        }
        return Object.keys(headers).length === 0 ? undefined : { headers };
    }

    function mapOf(text: string | null): { map: Record<string, string> } | undefined {
        if (text === null || text.trim() === '') return undefined;
        return { map: mapFromLines(text) };
    }

    function pagingFrom(form: URLSearchParams): { pages: Paging } | undefined {
        const kind = choice(PAGE_KINDS, form.get('pageKind'));
        if (kind === undefined) return undefined;
        const text = (name: string): string => (form.get(name) ?? '').trim();
        const max = Number(text('pageMax'));
        return {
            pages: {
                kind,
                ...(text('pageParam') !== '' && { param: text('pageParam') }),
                ...(text('pageNext') !== '' && { next: text('pageNext') }),
                ...(Number.isInteger(max) && max > 0 && { max })
            }
        };
    }

    function hookFrom(form: URLSearchParams): HookInput {
        const text = (name: string): string => (form.get(name) ?? '').trim();
        let check: RequestCheck;
        switch (text('checkKind')) {
            case 'token':
                check = { kind: 'token', header: text('checkHeader') };
                break;
            default:
                check = {
                    kind: 'hmac',
                    header: text('checkHeader'),
                    algorithm: text('algorithm') === 'sha1' ? 'sha1' : text('algorithm') === 'sha512' ? 'sha512' : 'sha256',
                    encoding: text('encoding') === 'base64' ? 'base64' : 'hex',
                    ...(text('prefix') !== '' && { prefix: text('prefix') }),
                    ...((text('signs') === 'url-form' || text('signs') === 'timestamp-body') && { signs: text('signs') as 'url-form' | 'timestamp-body' }),
                    ...(text('pairTimestamp') !== '' && text('pairSignature') !== '' && { pairs: { timestamp: text('pairTimestamp'), signature: text('pairSignature') } }),
                    ...(text('timestampHeader') !== '' && { timestampHeader: text('timestampHeader') }),
                    ...(text('base') !== '' && { base: text('base') }),
                    ...(text('window') !== '' && { window: Number(text('window')) })
                };
        }
        const deliver: HookDelivery =
            text('deliverKind') === 'event'
                ? { kind: 'event', app: text('app'), event: text('event') }
                : {
                      kind: 'dataset',
                      dataset: text('dataset'),
                      ...(text('hookRecords') !== '' && { records: text('hookRecords') }),
                      ...(text('hookMap') !== '' && { map: mapFromLines(form.get('hookMap') ?? '') }),
                      ...(text('hookKey') !== '' && { key: text('hookKey') })
                  };
        return { name: text('hookName'), check, deliver };
    }

    /** Makes the change a form asks for; what it did */
    async function change(user: User, form: URLSearchParams): Promise<Changed> {
        const workspaceId = form.get('w') ?? user.id;
        const action = form.get('do') ?? '';
        const forMe = form.get('forMe') === 'true';
        if (action === 'template') {
            const template = await context.templates.named(form.get('template') ?? '');
            if (template === undefined) throw new CallRefused('SUI-HTTP-MISSING', { target: 'template' });
            const mine = forMe || template.person === true;
            await placeOf(user, workspaceId, !mine);
            const name = (form.get('name') ?? '').trim();
            const clientId = (form.get('clientId') ?? '').trim();
            const made = await takeTemplate(connections, template, workspaceId, user.id, { ...(name !== '' && { name }), ...(mine && { person: user.id }), ...(clientId !== '' && { clientId }) });
            await context.scheduleFeeds?.(made);
            return { done: 'made', opened: made.id };
        }
        if (action === 'create') {
            await placeOf(user, workspaceId, !forMe);
            const made = await connections.create(workspaceId, user.id, {
                name: (form.get('name') ?? '').trim(),
                baseUrl: form.get('baseUrl') ?? '',
                auth: authFrom(form),
                ...(headersFrom(form.get('headers')) ?? {}),
                ...(forMe && { person: user.id })
            });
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
                await connections.update(connection.id, { baseUrl: form.get('baseUrl') ?? '', auth: authFrom(form), ...(form.has('headers') && { headers: headersFrom(form.get('headers'))?.headers ?? {} }) });
                return { done: 'saved', opened: connection.id };
            case 'endpoint':
                await connections.setEndpoint(connection.id, endpointFrom(form));
                await context.scheduleFeeds?.(await connections.byId(connection.id));
                return { done: 'endpointAdded', opened: connection.id };
            case 'namedSecret':
                await connections.setNamedSecret(connection.id, (form.get('name') ?? '').trim(), form.get('value') ?? '');
                return { done: 'kept', opened: connection.id };
            case 'hook':
                await connections.setHook(connection.id, hookFrom(form));
                return { done: 'hookAdded', opened: connection.id };
            case 'removeHook':
                await connections.removeHook(connection.id, form.get('hook') ?? '');
                return { done: 'hookRemoved', opened: connection.id };
            case 'hookSecret':
                await connections.setHookSecret(connection.id, form.get('hook') ?? '', form.get('value') ?? '');
                return { done: 'kept', opened: connection.id };
            case 'removeEndpoint':
                await connections.removeEndpoint(connection.id, form.get('endpoint') ?? '');
                await context.scheduleFeeds?.(await connections.byId(connection.id), connection);
                return { done: 'endpointRemoved', opened: connection.id };
            case 'remove':
                if (form.get('confirm') !== 'true') throw new CallRefused('SUI-HTTP-FORM', { reason: 'tick the box to delete it' });
                await connections.remove(connection.id);
                await context.scheduleFeeds?.(undefined, connection);
                return { done: 'deleted', name: connection.name };
            case 'try': {
                const endpoint = connection.endpoints.find((each) => each.name === form.get('endpoint'));
                if (endpoint === undefined) throw new CallRefused('SUI-HTTP-MISSING', { target: 'endpoint' });
                if (context.allowed !== undefined && !(await context.allowed(workspaceId))) throw new CallRefused('SUI-HTTP-OFF');
                const params = Object.fromEntries(new URLSearchParams(form.get('params') ?? ''));
                const started = Date.now();
                let status = 'failed';
                try {
                    const answer = await callEndpoint(connections, connection, endpoint, params, { guard: context.guard });
                    status = String(answer.status);
                    const body = answer.body.length > TRY_SHOWN ? `${answer.body.slice(0, TRY_SHOWN)}…` : answer.body;
                    return { opened: connection.id, tried: { connection: connection.name, endpoint: endpoint.name, status, body } };
                } finally {
                    context.report('Connection tried', { workspace: workspaceId, connection: connection.name, endpoint: endpoint.name, status, ms: Date.now() - started });
                }
            }
            case 'connect': {
                if (connection.auth.kind !== 'oauth-code') throw new CallRefused('SUI-HTTP-SIGN-IN', { name: connection.name, reason: 'it does not sign in with Connect' });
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
                throw new CallRefused('SUI-HTTP-FORM', { reason: 'the change is not one the page makes' });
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
            const answer = refuseRedirect(await pinnedTransport(context.guard).send({
                    url: connection.auth.tokenUrl,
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
                }));
            const body = JSON.parse(answer.body || '{}') as Record<string, unknown>;
            if (answer.status !== 200 || typeof body['access_token'] !== 'string') throw signInRefused(answer.status, body['error']);
            const expiresIn = typeof body['expires_in'] === 'number' ? body['expires_in'] : undefined;
            await connections.saveTokens(connection.id, {
                accessToken: body['access_token'],
                ...(typeof body['refresh_token'] === 'string' && { refreshToken: body['refresh_token'] }),
                ...(expiresIn !== undefined && { expiresAt: new Date(Date.now() + Math.max(0, expiresIn - 30) * 1000).toISOString() })
            });
            context.report('Connection connected', { workspace: workspaceId, connection: connection.name });
            await show(response, request, user, workspaceId, { opened: connection.id, notice: { key: 'connections.connected', values: { name: connection.name } } });
        } catch (error) {
            await show(response, request, user, workspaceId, { opened: connection.id, error: error instanceof CallRefused ? shownText(error) : { key: 'connections.notFinished' } }, 400);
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
            if ((site !== 'same-origin' && site !== 'none')) throw new CallRefused('SUI-HTTP-FORM', { reason: 'press Connect on the Connections page' });
            const changed = await change(user, new URLSearchParams({ w: workspaceId, do: 'connect', id }));
            context.redirect(response, changed.continueTo?.url ?? connectionsHref(workspaceId, id));
        } catch (error) {
            if (!(error instanceof CallRefused)) throw error;
            await show(response, request, user, workspaceId, { opened: id, error: shownText(error) }, 400);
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
                if (context.wantsJson(request)) context.sendJson(response, 400, error.shown());
                else await show(response, request, who.user, workspaceId, { ...(form.get('id') !== null && { opened: form.get('id') as string }), error: shownText(error) }, 400);
            }
            return true;
        }
        return false;
    };
    // The editor's Statenet view changes a connection through the same code, from JSON
    return Object.assign(route, { change });
}
