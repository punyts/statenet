import type { OrgStore, OwnerKeyStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { GrantRight } from '@punyts/state-sync/authority';
import type { EdgeStores } from '../stores/index.js';
import { OrgError } from '../stores/orgs.js';
import { type Permission } from '../stores/permissions.js';
import { type User } from '../accounts/identity.js';
import { subjectName, type StateGrants } from '../grants/StateGrants.js';
import { sharedData } from '../orgs/OrgApp.js';
import type { SendSeedPage } from '../settings/SettingsPages.js';
import { orgTextsOf } from '../http/orgText.js';
import type { PageLook } from '../http/pages.js';
import type { OwnerNumbers } from '../../node/index.js';

export interface GrantRouteContext {
    readonly stores: EdgeStores;
    /** Absent when the server cannot sign (no `EDGE_SECRET_KEY`) */
    readonly grants: StateGrants | undefined;
    readonly keys: OwnerKeyStore;
    readonly orgs: OrgStore;
    /** The numbers owners go by in grants and beside their keys */
    readonly owners: OwnerNumbers;
    readonly signedIn: (request: IncomingMessage) => Promise<{ user: User } | undefined>;
    readonly readJson: (request: IncomingMessage) => Promise<unknown>;
    readonly readForm: (request: IncomingMessage) => Promise<URLSearchParams>;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    /** Sends an app of the system seed as the page */
    readonly sendSeedPage: SendSeedPage;
    readonly wantsJson: (request: IncomingMessage) => boolean;
    readonly redirect: (response: ServerResponse, location: string) => void;
    readonly lookOf: (request: IncomingMessage, userId: string) => Promise<PageLook>;
    /** Tells the relays of revoked grant ids, each with when its tokens would have expired */
    readonly revoked?: (grants: ReadonlyArray<{ id: string; expires: number }>) => void;
}

/** Said when the server keeps no keys */
export const GRANTS_UNAVAILABLE = 'Sharing state needs EDGE_SECRET_KEY on the server, which keeps the signing keys.';

const GRANT = /^\/grants\/([0-9a-fA-F-]{36})\/(token|revoke)$/;
const ORG_ROTATE = /^\/orgs\/([0-9a-fA-F-]{36})\/keys\/rotate$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Grants over HTTP (docs/design/statenet-permissions.md, "Tokens" and "Pages"): `GET /grants` (Shared by me, as JSON),
 * `POST /grants` (share part of your state, or pass on part of a grant you hold), `POST /grants/<id>/token` (a fresh
 * short-lived token, for the grant's subject or issuer), `POST /grants/<id>/revoke`, `POST /keys/rotate` (your own
 * signing key) and `POST /orgs/<id>/keys/rotate` (an org owner, the org's). `GET /settings/shared` is the Shared by me
 * page, whose Revoke posts to `/settings/shared`
 */
export function grantRoutes(context: GrantRouteContext): (request: IncomingMessage, response: ServerResponse, method: string, path: string, query: URLSearchParams) => Promise<boolean> {
    const { grants } = context;

    /** The names Shared by me shows: people and orgs by number, groups by id, and the apps the person can read */
    async function namesOf(user: User, entries: readonly Permission[]): Promise<{ names: Map<string, string>; apps: Map<string, string> }> {
        const numbers = new Set<string>();
        const groups = new Set<string>();
        for (const entry of entries) {
            const subject = /^(?:owner|members|group):([0-9]+)(?:\.(.+))?$/.exec(entry.subject);
            if (subject === null) continue;
            numbers.add(subject[1] as string);
            if (entry.subject.startsWith('group:') && subject[2] !== undefined) groups.add(subject[2]);
        }
        const names = new Map<string, string>();
        const { directory } = context.stores;
        for (const row of await directory.peopleByNumber([...numbers])) names.set(`owner:${row.number}`, row.name);
        for (const row of await directory.orgsByNumber([...numbers])) {
            names.set(`owner:${row.number}`, row.name);
            names.set(`org:${row.number}`, row.name);
        }
        for (const [id, name] of await directory.groupNames([...groups])) names.set(`group:${id}`, name);
        // An app's name is behind row-level security: Shared by me shows the names of the person's own apps and their orgs' apps
        const appIds = [...new Set(entries.map((entry) => entry.pattern.split('.')[2] ?? ''))].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
        const workspaceIds = [user.id, ...(await directory.orgWorkspacesOf(user.id)).map((row) => row.workspaceId)];
        const apps = await context.stores.apps.appNames(appIds, workspaceIds);
        return { names, apps };
    }

    async function showShared(request: IncomingMessage, response: ServerResponse, user: User, extra: { notice?: string; error?: string } = {}, status = 200): Promise<void> {
        const look = await context.lookOf(request, user.id);
        const entries = grants === undefined ? [] : await grants.sharedBy(user.id);
        const { names, apps } = await namesOf(user, entries);
        const page = sharedData({ look, entries, names, apps, ...extra, ...(grants === undefined && { error: GRANTS_UNAVAILABLE }) });
        await context.sendSeedPage(request, response, look, 'magnetic-shared', page.title, { ...page.data }, status);
    }

    async function handle(request: IncomingMessage, response: ServerResponse, method: string, path: string, query: URLSearchParams, user: User): Promise<boolean> {
        if (path === '/settings/shared') {
            if (method === 'GET') {
                await showShared(request, response, user, query.has('done') ? { notice: orgTextsOf((await context.lookOf(request, user.id)).language)['shared.done'] } : {});
                return true;
            }
            if (method !== 'POST') return false;
            const form = await context.readForm(request);
            try {
                if (grants === undefined) throw new OrgError(409, GRANTS_UNAVAILABLE);
                context.revoked?.(await grants.revoke(user.id, form.get('id') ?? ''));
                context.redirect(response, '/settings/shared?done');
            } catch (error) {
                if (!(error instanceof OrgError)) throw error;
                if (context.wantsJson(request)) context.sendJson(response, error.status, { message: error.message });
                else await showShared(request, response, user, { error: error.message }, error.status);
            }
            return true;
        }
        if (path === '/grants') {
            if (method === 'GET') {
                context.sendJson(response, 200, { available: grants !== undefined, grants: grants === undefined ? [] : await grants.sharedBy(user.id) });
                return true;
            }
            if (method !== 'POST') return false;
            if (grants === undefined) throw new OrgError(409, GRANTS_UNAVAILABLE);
            const body = await context.readJson(request);
            if (!isRecord(body)) throw new OrgError(400, 'Send { subject, address, prefix, rights }.');
            const rights = Array.isArray(body['rights']) ? body['rights'].filter((right): right is GrantRight => right === 'read' || right === 'write') : [];
            const issued = await grants.issue({
                issuer: user.id,
                subject: String(body['subject'] ?? ''),
                address: String(body['address'] ?? ''),
                prefix: typeof body['prefix'] === 'string' ? body['prefix'] : '$',
                rights,
                ...(typeof body['lifeMs'] === 'number' && { lifeMs: body['lifeMs'] }),
                ...(typeof body['parentId'] === 'string' && { parentId: body['parentId'] })
            });
            context.sendJson(response, 201, issued);
            return true;
        }
        let match = GRANT.exec(path);
        if (match !== null && method === 'POST') {
            if (grants === undefined) throw new OrgError(409, GRANTS_UNAVAILABLE);
            const id = (match[1] as string).toLowerCase();
            if (match[2] === 'token') {
                // a grant names who gave it and who holds it by their numbers
                const entry = await context.stores.permissions.get(id);
                const parent = entry?.parent === undefined ? undefined : await context.stores.permissions.get(entry.parent);
                const me = await context.owners.nameOf(user.id);
                const issuer = entry === undefined ? undefined : parent === undefined ? entry.owner : subjectName(parent.subject);
                if (entry === undefined || (subjectName(entry.subject) !== me && issuer !== me)) throw new OrgError(404, 'No such grant.');
                context.sendJson(response, 200, { token: await grants.tokenFor(id) });
            } else {
                const revoked = await grants.revoke(user.id, id);
                context.revoked?.(revoked);
                context.sendJson(response, 200, { revoked: revoked.map((each) => each.id) });
            }
            return true;
        }
        if (path === '/keys/rotate' && method === 'POST') {
            if (!context.keys.available) throw new OrgError(409, GRANTS_UNAVAILABLE);
            context.sendJson(response, 200, { kid: await context.keys.rotate(await context.owners.nameOf(user.id)) });
            return true;
        }
        match = ORG_ROTATE.exec(path);
        if (match !== null && method === 'POST') {
            if (!context.keys.available) throw new OrgError(409, GRANTS_UNAVAILABLE);
            const orgId = match[1] as string;
            await context.orgs.require(orgId, user.id, 'owner');
            const org = await context.orgs.get(orgId);
            if (org === undefined) throw new OrgError(404, 'No such org.');
            context.sendJson(response, 200, { kid: await context.keys.rotate(await context.owners.nameOf(org.workspaceId)) });
            return true;
        }
        return false;
    }

    return async (request, response, method, path, query) => {
        if (path !== '/settings/shared' && path !== '/grants' && !GRANT.test(path) && path !== '/keys/rotate' && !ORG_ROTATE.test(path)) return false;
        const who = await context.signedIn(request);
        if (who === undefined) {
            if (method === 'GET' && path === '/settings/shared') context.redirect(response, `/signin?next=${encodeURIComponent(path)}`);
            else context.sendJson(response, 401, { message: 'Sign in first.' });
            return true;
        }
        try {
            return await handle(request, response, method, path, query, who.user);
        } catch (error) {
            if (!(error instanceof OrgError)) throw error;
            context.sendJson(response, error.status, { message: error.message });
            return true;
        }
    };
}
