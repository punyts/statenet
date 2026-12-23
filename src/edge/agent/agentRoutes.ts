import type { AgentTokenStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError } from '../../stateui/index.js';
import { fail, succeed } from '../../stateui/index.js';
import type { Kit, ToolOutcome, UiToolDefinition } from '../../stateui/index.js';
import { ARCHETYPES } from '@punyts/stateui-app/core';
import type { Archetype } from '@punyts/stateui-app/core';
import { isAgentAsk, sessionKeyOf } from '../stores/accounts.js';
import { languageOf } from '../person/settings.js';
import { type User } from '../accounts/identity.js';
import { fill, textsOf } from '../http/text.js';
import { asAgent } from './acting.js';

/** The one button of a sign-in page: a device link's "Continue as", or allowing an agent */
export interface SignInButton {
    readonly id: string;
    readonly label: string;
    /** Posts `token` (the id) and `next` here */
    readonly post?: string;
    /** Or goes here, `{id}` filled in */
    readonly go?: string;
    /** Shown above the button */
    readonly notice?: string;
}

/** A workspace an agent may work in for a person: their own, or an org's they build in */
export interface AgentPlace {
    /** The workspace id */
    readonly id: string;
    readonly kind: 'own' | 'org';
    /** The org's name, or "Your own workspace" */
    readonly name: string;
    /** The org's slug; absent for the person's own */
    readonly slug?: string;
    /** The person's role in the org; absent for their own */
    readonly role?: string;
}

/** The tool that lists the workspaces an agent may work in and chooses one; the agent sends the chosen id with each call */
export const WORKSPACE_TOOL = 'ui_workspace';

const WORKSPACE_TOOL_DEFINITION = {
    name: WORKSPACE_TOOL,
    description:
        'Lists the workspaces you may work in for the person: their own (when their orgs allow it) and each org where they are a builder or above. Without workspace it answers { current, workspaces }. With workspace (an id, an org slug, or "own") it chooses that workspace for every later call and answers { workspace, workspaces }. Every other tool works in the current workspace.',
    inputSchema: { type: 'object', properties: { workspace: { type: 'string', description: 'The workspace to work in: its id, the org slug, or "own" for the person\'s own' } }, additionalProperties: false },
    annotations: { readOnlyHint: false, idempotentHint: true }
} as const;

/** The tools an agent works with in a person's workspace, and the instructions that go with them */
export interface AgentWorkspace {
    readonly tools: readonly UiToolDefinition[];
    /** The archetype kits: a remote stateui-mcp lists the core and loads one kit at a time */
    readonly kits: Readonly<Record<Archetype, Kit<UiToolDefinition>>>;
    readonly instructions: string;
    readonly release: () => void;
}

export interface AgentRouteContext {
    readonly tokens: AgentTokenStore;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User; readonly token: string } | undefined>;
    readonly signInPage: (request: IncomingMessage, next: string, error?: string, button?: SignInButton) => Promise<string>;
    readonly sendAppPage: (request: IncomingMessage, response: ServerResponse, html: string, status?: number) => void;
    readonly readForm: (request: IncomingMessage) => Promise<URLSearchParams>;
    readonly readJson: (request: IncomingMessage) => Promise<unknown>;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly redirect: (response: ServerResponse, location: string) => void;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
    /** The workspaces an agent may work in for the person, their own first when they may keep apps there */
    readonly places: (userId: string) => Promise<readonly AgentPlace[]>;
    /** Opens a workspace of the person's places for an agent */
    readonly workspace: (userId: string, workspaceId: string) => Promise<AgentWorkspace>;
}

/** A bearer token in `Authorization`: an agent's access token */
export function bearerOf(request: IncomingMessage): string | undefined {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
    return match?.[1];
}

/**
 * An agent signed in as a person (docs/design/statenet-network.md, S10b): a standalone stateui-mcp asks in the
 * person's browser and then runs the StateUI tools here, as them, in one of their workspaces: their own, or an org's
 * where they are a builder or above (`ui_workspace` lists them and chooses one; the agent sends the chosen id).
 *
 * - `GET /agent/authorize`: the authorization code flow's ask (`response_type=code`, `code_challenge` with
 *   `code_challenge_method=S256`, a loopback `redirect_uri`, `state`). Signed in, the person sees what the agent asks
 *   and one button.
 * - `GET /agent/allow/<id>`: the button. It sends the browser to the agent's loopback address with the code. A
 *   navigation, not a post: the page's policy lets its script reach only this server. The id is secret, made for
 *   this page and this session, so no other page can allow it.
 * - `POST /agent/token`: trades a code (with `code_verifier`) or a refresh token for an access token and a refresh token.
 * - `GET /agent/tools?workspace=<id>` and `POST /agent/call` (`{ name, arguments, workspace? }`), with `Authorization: Bearer <access token>`.
 *
 * Answers true when it handled the request
 */
export function agentRoutes(context: AgentRouteContext) {
    const { tokens } = context;

    /** The person a bearer token acts as and the agent's id, or a 401 answered */
    async function agentOf(request: IncomingMessage, response: ServerResponse): Promise<{ readonly userId: string; readonly agentId: string } | undefined> {
        const found = await tokens.find(bearerOf(request));
        if (found !== undefined) return found;
        response.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
        context.sendJson(response, 401, { error: 'invalid_token', message: 'Sign in again' });
        return undefined;
    }

    async function authorize(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
        const params = url.searchParams;
        const ask = { redirectUri: params.get('redirect_uri') ?? '', challenge: params.get('code_challenge') ?? '', state: params.get('state') ?? '' };
        if (params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' || !isAgentAsk(ask)) throw new HttpError(400, 'Not a sign-in request an agent may make', 'bad_request');
        const who = await context.signedIn(request);
        if (who === undefined) {
            context.redirect(response, `/signin?next=${encodeURIComponent(`${url.pathname}${url.search}`)}`);
            return;
        }
        const t = textsOf(languageOf(request.headers['accept-language']));
        const id = await tokens.ask(who.user.id, sessionKeyOf(who.token), ask);
        context.sendAppPage(request, response, await context.signInPage(request, '/', undefined, { id, label: fill(t['signin.agentAs'], { name: who.user.name }), go: '/agent/allow/{id}', notice: t['signin.agentText'] }));
    }

    async function allow(request: IncomingMessage, response: ServerResponse, id: string): Promise<void> {
        const who = await context.signedIn(request);
        const allowed = who === undefined ? undefined : await tokens.allow(id, sessionKeyOf(who.token));
        if (who === undefined || allowed === undefined) {
            context.sendAppPage(request, response, await context.signInPage(request, '/', textsOf(languageOf(request.headers['accept-language']))['signin.agentUsed']), 400);
            return;
        }
        context.report('Allowed an agent', { userId: who.user.id });
        const target = new URL(allowed.redirectUri);
        target.searchParams.set('code', allowed.code);
        target.searchParams.set('state', allowed.state);
        context.redirect(response, target.href);
    }

    async function token(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const form = await context.readForm(request);
        const grant = form.get('grant_type');
        const pair =
            grant === 'authorization_code'
                ? await tokens.exchange(form.get('code') ?? undefined, form.get('code_verifier') ?? undefined, form.get('redirect_uri') ?? undefined)
                : grant === 'refresh_token'
                  ? await tokens.refresh(form.get('refresh_token') ?? undefined)
                  : undefined;
        if (pair === undefined) {
            context.sendJson(response, 400, { error: grant === 'authorization_code' || grant === 'refresh_token' ? 'invalid_grant' : 'unsupported_grant_type' });
            return;
        }
        context.sendJson(response, 200, { access_token: pair.accessToken, refresh_token: pair.refreshToken, token_type: 'Bearer', expires_in: pair.expiresIn });
    }

    /** Runs one tool in the person's workspace, as their own agent's tools run there, with the agent as the actor of its writes */
    /**
     * The place an agent works in: the one it names, checked against the person's places at every call (a role taken
     * away ends it), else their own, else their only org. Or why there is none
     */
    async function placeOf(userId: string, asked: string | undefined): Promise<{ readonly place: AgentPlace; readonly places: readonly AgentPlace[] } | { readonly refused: string; readonly places: readonly AgentPlace[] }> {
        const places = await context.places(userId);
        if (asked !== undefined) {
            const place = places.find((entry) => entry.id === asked);
            return place === undefined ? { refused: 'The person no longer builds in that workspace: choose another with ui_workspace', places } : { place, places };
        }
        const own = places.find((entry) => entry.kind === 'own');
        if (own !== undefined) return { place: own, places };
        if (places.length === 1) return { place: places[0] as AgentPlace, places };
        return { refused: places.length === 0 ? 'The person has no workspace to build in' : 'Choose the workspace to work in with ui_workspace', places };
    }

    /** `ui_workspace`: lists the person's places, or chooses one by id, slug or "own" */
    function chooseWorkspace(args: Record<string, unknown>, found: Awaited<ReturnType<typeof placeOf>>): ToolOutcome {
        const { places } = found;
        const wanted = args['workspace'];
        if (wanted === undefined) return succeed({ current: 'place' in found ? found.place : null, workspaces: places });
        if (typeof wanted !== 'string') return fail('invalid-argument', 'workspace is an id, an org slug or "own"', { argument: 'workspace' });
        const place = places.find((entry) => (wanted === 'own' ? entry.kind === 'own' : entry.id === wanted || entry.slug === wanted));
        if (place === undefined) return fail('not-found', `No workspace "${wanted}" the person builds in; workspaces lists them`, { workspaces: places });
        return succeed({ workspace: place, workspaces: places });
    }

    async function call({ userId, agentId }: { readonly userId: string; readonly agentId: string }, body: unknown): Promise<{ status: number; outcome: ToolOutcome }> {
        const name = typeof body === 'object' && body !== null ? (body as { name?: unknown }).name : undefined;
        const args = typeof body === 'object' && body !== null ? ((body as { arguments?: unknown }).arguments ?? {}) : undefined;
        const asked = typeof body === 'object' && body !== null ? (body as { workspace?: unknown }).workspace : undefined;
        if (typeof name !== 'string' || typeof args !== 'object' || args === null || Array.isArray(args) || (asked !== undefined && typeof asked !== 'string')) return { status: 400, outcome: { isError: true, body: { error: 'bad-request', message: 'Send { name, arguments, workspace? }' } } };
        const found = await placeOf(userId, asked);
        if (name === WORKSPACE_TOOL) return { status: 200, outcome: chooseWorkspace(args as Record<string, unknown>, found) };
        if ('refused' in found) return { status: 403, outcome: { isError: true, body: { error: 'forbidden', message: found.refused, workspaces: found.places } } };
        const workspace = await context.workspace(userId, found.place.id);
        try {
            // the core or any kit's tool: the remote server keeps which kit is loaded
            const tool = [...workspace.tools, ...ARCHETYPES.flatMap((archetype) => workspace.kits[archetype].tools)].find((entry) => entry.name === name);
            if (tool === undefined) return { status: 200, outcome: { isError: true, body: { error: 'unknown-tool', message: `Unknown tool: ${name}` } } };
            let outcome: ToolOutcome;
            try {
                outcome = await asAgent(agentId, () => tool.run(args as Record<string, unknown>));
            } catch (error) {
                outcome = { isError: true, body: { error: 'internal-error', message: error instanceof Error ? error.message : String(error) } };
            }
            // the person's agent, by tool and outcome: never the arguments or the answer
            context.report('Agent tool call', { userId, tool: name, workspace: found.place.kind, ok: !outcome.isError });
            return { status: 200, outcome };
        } finally {
            workspace.release();
        }
    }

    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        if (!path.startsWith('/agent/')) return false;
        const url = new URL(request.url ?? '/', 'http://localhost');
        if (method === 'GET' && path === '/agent/authorize') {
            await authorize(request, response, url);
            return true;
        }
        const allowMatch = /^\/agent\/allow\/([A-Za-z0-9_-]{43})$/.exec(path);
        if (method === 'GET' && allowMatch !== null) {
            await allow(request, response, allowMatch[1] as string);
            return true;
        }
        if (method === 'POST' && path === '/agent/token') {
            await token(request, response);
            return true;
        }
        if (method === 'GET' && path === '/agent/tools') {
            const userId = (await agentOf(request, response))?.userId;
            if (userId === undefined) return true;
            // the tools are the same in every workspace: read from the one asked for, the default, or any of the person's
            const found = await placeOf(userId, url.searchParams.get('workspace') ?? undefined);
            const place = 'place' in found ? found.place : found.places[0];
            if (place === undefined) {
                context.sendJson(response, 403, { error: 'forbidden', message: 'refused' in found ? found.refused : '' });
                return true;
            }
            const workspace = await context.workspace(userId, place.id);
            try {
                const definition = (tool: UiToolDefinition) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations });
                const tools = [WORKSPACE_TOOL_DEFINITION, ...workspace.tools.map(definition)];
                const kits = Object.fromEntries(ARCHETYPES.map((archetype) => [archetype, { archetype, tools: workspace.kits[archetype].tools.map(definition), instructions: workspace.kits[archetype].instructions }]));
                context.sendJson(response, 200, { instructions: `${workspace.instructions}\n\nWorkspaces: the tools work in one workspace of the person's, their own or an org's they build in. ui_workspace lists them and chooses one.`, tools, kits });
            } finally {
                workspace.release();
            }
            return true;
        }
        if (method === 'POST' && path === '/agent/call') {
            const agent = await agentOf(request, response);
            if (agent === undefined) return true;
            const { status, outcome } = await call(agent, await context.readJson(request));
            context.sendJson(response, status, outcome);
            return true;
        }
        return false;
    };
}
