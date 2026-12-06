import type { IncomingMessage, ServerResponse } from 'node:http';
import { domainToASCII } from 'node:url';
import { atLeast, isOrgRole, type Org, OrgError } from '../stores/orgs.js';
import { type User } from '../accounts/identity.js';
import { invitedAnswer, orgListData, orgPageData, orgSectionOf, supportData } from '../orgs/OrgApp.js';
import type { EnterpriseView, OrgAppView, OrgPageData, OrgSection } from '../orgs/OrgApp.js';
import type { SendSeedPage } from '../settings/SettingsPages.js';
import { deleteOrg } from '../orgs/Lifecycle.js';
import { MAX_METADATA_BYTES } from '../auth/samlMetadata.js';
import { orgTextsOf } from '../http/orgText.js';
import type { PageLook } from '../http/pages.js';
import { EDITOR_APP } from '../editor/EditorApp.js';
import { isMadeAppId } from '../inspector/constants.js';
import { allows, isAppPermission, moveAppToOrg } from '../orgs/AppAccess.js';
import { closeLostViews, createOrgApp, mailInvite, MAKING_ORGS_CLOSED } from './orgRoutes.js';
import type { OrgRouteContext } from './orgRoutes.js';

/** What the org settings pages work with, beyond the org routes' context */
export interface OrgSettingsContext extends OrgRouteContext {
    /** How Magnetic looks and speaks to the person */
    readonly lookOf: (request: IncomingMessage, userId: string) => Promise<PageLook>;
    /** A form of at most `limit` bytes, a few kilobytes by default */
    readonly readForm: (request: IncomingMessage, limit?: number) => Promise<URLSearchParams>;
    /** Sends an app of the system seed as the page */
    readonly sendSeedPage: SendSeedPage;
    /** Whether the request asks for a JSON answer: a change posted by the page's app */
    readonly wantsJson: (request: IncomingMessage) => boolean;
    readonly redirect: (response: ServerResponse, location: string) => void;
    /** The models the server offers, which an org may narrow */
    readonly models: () => readonly string[];
}

/** Said when a domain's TXT record is not there (yet) */
export const VERIFY_FAILED = 'The TXT record was not found yet. DNS can take a while: try again later.';

const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const LIST = /^\/settings\/orgs$/;
const ORG = new RegExp(`^/settings/orgs/${UUID}$`);
const SUPPORT = new RegExp(`^/settings/orgs/${UUID}/apps/${UUID}/instances/${UUID}$`);
const PRINCIPAL = new RegExp(`^(user|group):${UUID}$`);

/** What a person typed in a form field, or nothing */
const text = (form: URLSearchParams, name: string): string => form.get(name) ?? '';

/**
 * The org settings pages, apps of the system seed, for people to manage their orgs in the browser: `GET /settings/orgs` (their orgs, and making
 * one), `GET /settings/orgs/<id>` (members, groups, invites, apps and their access and users, the audit log; each part
 * as far as the person's role goes), its form posts, and a member's state read only for support. Each change goes
 * through `Orgs` and `AppAccess`, as the JSON routes do; the page's app posts it as JSON and is answered where to go next, or why it was refused. Answers whether it handled
 * the request
 */
export function orgSettingsRoutes(context: OrgSettingsContext): (request: IncomingMessage, response: ServerResponse, method: string, path: string, query: URLSearchParams) => Promise<boolean> {
    const { orgs, access } = context;

    /** The org's policies, domains, sign-in and this month's spend, for its admins */
    async function enterpriseOf(userId: string, org: Org, apps: readonly OrgAppView[]): Promise<EnterpriseView> {
        const members = await orgs.members(userId, org.id);
        const nameOf = (id: string): string => members.find((member) => member.userId === id)?.name ?? id.slice(0, 8);
        const appName = (id: string | null): string => (id === null ? '' : (apps.find((app) => app.id === id)?.name ?? id.slice(0, 8)));
        const settings = await context.sso.get(userId, org.id);
        const saml = await context.saml.get(userId, org.id);
        const owner = (await orgs.role(org.id, userId)) === 'owner';
        const scim = owner ? await context.scim.status(userId, org.id) : undefined;
        return {
            policy: await context.policies.get(org.id),
            models: context.models(),
            domains: await context.domains.list(userId, org.id),
            sso: { available: context.sso.available, redirectUri: context.ssoRedirectUri(), ...(settings !== undefined && { settings }) },
            saml: { entityId: context.samlEntityId(org.id), ...(saml !== undefined && { settings: saml }) },
            scim: { on: owner ? scim !== undefined : await context.scim.isOn(org.id), baseUrl: `${context.origin()}/scim/v2/${org.id}`, ...(scim !== undefined && { status: scim }) },
            spend: {
                month: await context.budgets.workspaceSpent(org.workspaceId),
                rows: (await context.budgets.workspaceSpend(org.workspaceId)).map((row) => ({ person: nameOf(row.userId), app: appName(row.appId), dollars: row.dollars, requests: row.requests }))
            }
        };
    }

    /** Sends one of the org apps with its data */
    async function send(request: IncomingMessage, response: ServerResponse, look: PageLook, name: string, page: OrgPageData, status = 200): Promise<void> {
        await context.sendSeedPage(request, response, look, name, page.title, { ...page.data }, status, page.start);
    }

    /** A refusal: a JSON answer to the page's app, or the page it was made on with why */
    async function refuse(request: IncomingMessage, response: ServerResponse, error: OrgError, page: () => Promise<void>): Promise<void> {
        if (context.wantsJson(request)) context.sendJson(response, error.status, { message: error.message });
        else await page();
    }

    /** The person's orgs, with an error when there is one */
    async function sendList(request: IncomingMessage, response: ServerResponse, user: User, error?: string, status = 200): Promise<void> {
        const look = await context.lookOf(request, user.id);
        await send(request, response, look, 'magnetic-orgs', orgListData({ makeOrgs: context.makeOrgs !== false, look, orgs: await orgs.of(user.id), ...(error !== undefined && { error }) }), status);
    }

    /** An org's page as the person sees it now, on the screen of their role */
    async function render(request: IncomingMessage, response: ServerResponse, user: User, org: Org, extra: { notice?: string; error?: string; section?: OrgSection } = {}, status = 200): Promise<void> {
        const look = await context.lookOf(request, user.id);
        const role = await orgs.role(org.id, user.id);
        if (role === undefined) throw new OrgError(404, 'No such org.');
        const admin = atLeast(role, 'admin');
        const services = await context.workspaces.get(org.workspaceId);
        const visible = await access.visibleApps(user.id, org.workspaceId);
        const apps: OrgAppView[] = [];
        for (const app of await services.instanceViews.list()) {
            const permission = visible.get(app.id);
            if (permission === undefined) continue;
            if (!allows(permission, 'manage')) {
                apps.push({ id: app.id, name: app.name, permission });
                continue;
            }
            const list = await access.list(user.id, org.workspaceId, app.id);
            apps.push({ id: app.id, name: app.name, permission, openToOrg: list.openToOrg, entries: list.entries, users: await context.instances.list(user.id, org.id, org.workspaceId, app.id) });
        }
        await send(
            request,
            response,
            look,
            'magnetic-org',
            orgPageData({
                look,
                org,
                role,
                userId: user.id,
                members: await orgs.members(user.id, org.id),
                groups: await orgs.groups(user.id, org.id),
                apps,
                ...(atLeast(role, 'builder') && {
                    ownApps: (await (await context.workspaces.get(user.id)).instanceViews.list()).filter((app) => app.name !== EDITOR_APP && isMadeAppId(app.id)).map((app) => ({ id: app.id, name: app.name }))
                }),
                ...(admin && { audit: await orgs.auditLog(user.id, org.id, 100), enterprise: await enterpriseOf(user.id, org, apps) }),
                ...extra
            }),
            status
        );
    }

    /** Makes the change a form of an org's page asks for; the invite's link when it made one */
    async function change(form: URLSearchParams, user: User, org: Org): Promise<{ readonly invited?: { email: string; link: string; mailed: boolean }; readonly left?: true; readonly go?: string; readonly scimToken?: string }> {
        const action = text(form, 'do');
        const userId = text(form, 'userId');
        if (action === 'role') {
            const role = text(form, 'role');
            if (!isOrgRole(role)) throw new OrgError(400, 'A role is owner, admin, builder or member.');
            await orgs.setRole(user.id, org.id, userId, role);
        } else if (action === 'remove' || action === 'leave') {
            const leaving = action === 'leave' ? user.id : userId;
            await orgs.remove(user.id, org.id, leaving);
            context.closeOrgViews(leaving, 'all', 'Removed from org');
            if (action === 'leave') return { left: true };
        } else if (action === 'makeGroup') {
            await orgs.createGroup(user.id, org.id, text(form, 'name'));
        } else if (action === 'group' || action === 'ungroup') {
            await orgs.setGroupMember(user.id, org.id, text(form, 'groupId'), userId, action === 'group');
            if (action === 'ungroup') await closeLostViews(context, org.workspaceId, [userId]);
        } else if (action === 'invite') {
            const role = text(form, 'role') || 'member';
            if (!isOrgRole(role)) throw new OrgError(400, 'A role is owner, admin, builder or member.');
            const email = text(form, 'email');
            const invite = await orgs.invite(user.id, org.id, { email, role, groups: text(form, 'groups').split(',').filter((group) => group !== '') });
            const link = `${context.origin()}/invites/${invite.token}`;
            const mailed = await mailInvite(context, user, org.id, invite, email, role, link);
            return { invited: { email: email.trim().toLowerCase(), link, mailed } };
        } else if (action === 'access') {
            const appId = text(form, 'appId');
            const principal = PRINCIPAL.exec(text(form, 'principal'));
            // `none` takes the access away
            const permission = text(form, 'permission') === 'none' ? '' : text(form, 'permission');
            if (principal === null) throw new OrgError(400, 'Name a member or a group.');
            if (permission !== '' && !isAppPermission(permission)) throw new OrgError(400, 'A permission is manage, edit, use or view.');
            const kind = principal[1] as 'user' | 'group';
            const principalId = principal[2] as string;
            await access.set(user.id, org.workspaceId, appId, { kind, id: principalId }, permission === '' ? undefined : permission);
            const affected = kind === 'user' ? [principalId] : ((await orgs.groups(user.id, org.id)).find((group) => group.id === principalId)?.members ?? []);
            await closeLostViews(context, org.workspaceId, affected, [appId]);
        } else if (action === 'makeApp') {
            return { go: `/edit/${(await createOrgApp(context, user.id, org.id, org.workspaceId, text(form, 'name'))).id}` };
        } else if (action === 'moveIn') {
            const moved = await moveAppToOrg({ ...context.stores, orgs: context.orgs }, context.state, async (workspaceId) => (await context.workspaces.get(workspaceId)).parts, { userId: user.id, appId: text(form, 'appId'), orgId: org.id, functions: (await context.workspaces.get(user.id)).functions });
            // The person's own workspace held the app live: closing it ends its views, which reload into the org
            await context.workspaces.reopen(user.id);
            return { go: `/edit/${moved.appId}` };
        } else if (action === 'policy') {
            const number = (name: string): number | null => (text(form, name).trim() === '' ? null : Number(text(form, name)));
            const models = text(form, 'agentModels').split(',').filter((model) => model !== '');
            const on = (name: string): boolean => form.get(name) === 'true';
            // One host name per line (or comma), in lower-case ASCII (an internationalised name in its xn-- form, so the
            // admin sees what is stored); Policies checks each
            const domains = [...new Set(text(form, 'agentWebDomains').split(/[\s,]+/).map((domain) => domain.trim().toLowerCase()).filter((domain) => domain !== '').map((domain) => (/^[\x21-\x7e]*$/.test(domain) ? domain : domainToASCII(domain) || domain)))];
            await context.policies.set(user.id, org.id, {
                personalWorkspaces: on('personalWorkspaces'),
                externalLinks: on('externalLinks'),
                grantsInOrg: on('grantsInOrg'),
                connections: on('connections'),
                agentWeb: on('agentWeb'),
                agentWebDomains: domains.length === 0 ? null : domains,
                autoJoin: on('autoJoin'),
                // Only an owner's form offers it; an admin's leaves it as it is
                ...(form.get('sso') === '1' && { requireSso: on('requireSso') }),
                agentModels: models.length === 0 ? null : models,
                retentionDays: number('retentionDays'),
                monthlyBudget: number('monthlyBudget')
            });
        } else if (action === 'addDomain') {
            await context.domains.add(user.id, org.id, text(form, 'domain'));
        } else if (action === 'verifyDomain') {
            if (!(await context.domains.verify(user.id, org.id, text(form, 'domain')))) throw new OrgError(409, VERIFY_FAILED);
        } else if (action === 'removeDomain') {
            await context.domains.remove(user.id, org.id, text(form, 'domain'));
        } else if (action === 'sso') {
            await context.sso.set(user.id, org.id, { issuer: text(form, 'issuer'), clientId: text(form, 'clientId'), clientSecret: text(form, 'clientSecret'), enabled: text(form, 'enabled') === 'true' });
        } else if (action === 'saml') {
            await context.saml.set(user.id, org.id, { metadataUrl: text(form, 'metadataUrl'), metadataXml: text(form, 'metadataXml'), emailAttribute: text(form, 'emailAttribute'), enabled: text(form, 'enabled') === 'true' });
        } else if (action === 'scimOn') {
            return { scimToken: await context.scim.enable(user.id, org.id) };
        } else if (action === 'scimToken') {
            return { scimToken: await context.scim.replaceToken(user.id, org.id) };
        } else if (action === 'scimOff') {
            await context.scim.disable(user.id, org.id);
        } else if (action === 'deleteOrg') {
            const deleted = await deleteOrg(context.stores, context.state, orgs, user.id, org.id, text(form, 'confirm'));
            await context.orgDeleted(deleted.workspaceId, deleted.members);
            return { left: true };
        } else if (action === 'open') {
            const appId = text(form, 'appId');
            const open = text(form, 'open') === 'true';
            await access.setOpenToOrg(user.id, org.workspaceId, appId, open);
            if (!open) await closeLostViews(context, org.workspaceId, (await orgs.members(user.id, org.id)).map((member) => member.userId), [appId]);
        } else throw new OrgError(400, 'Unknown change.');
        return {};
    }

    async function handle(request: IncomingMessage, response: ServerResponse, method: string, path: string, query: URLSearchParams, user: User): Promise<boolean> {
        let match: RegExpExecArray | null;
        if (LIST.test(path)) {
            if (method === 'GET') {
                await sendList(request, response, user);
                return true;
            }
            if (method !== 'POST') return false;
            const form = await context.readForm(request);
            try {
                if (context.makeOrgs === false) throw new OrgError(403, MAKING_ORGS_CLOSED);
                const org = await orgs.create(user.id, { name: text(form, 'name'), slug: text(form, 'slug') });
                context.redirect(response, `/settings/orgs/${org.id}`);
            } catch (error) {
                if (!(error instanceof OrgError)) throw error;
                await refuse(request, response, error, () => sendList(request, response, user, error.message, error.status));
            }
            return true;
        }
        if ((match = ORG.exec(path)) !== null) {
            const org = await orgs.get(match[1] as string);
            if (org === undefined) throw new OrgError(404, 'No such org.');
            if (method === 'GET') {
                const section = orgSectionOf(query.get('done'));
                await render(request, response, user, org, query.has('done') ? { notice: orgTextsOf((await context.lookOf(request, user.id)).language)['orgs.done'], ...(section !== undefined && { section }) } : {});
                return true;
            }
            if (method !== 'POST') return false;
            // The SAML form may carry the provider's metadata, which form encoding can make up to three times as long
            const form = await context.readForm(request, 3 * MAX_METADATA_BYTES);
            // The section of the page the change was made in: Saved lands there. An answer shown straight away (a
            // refusal, an invite's link, a SCIM token) stays at the top, where the page opens
            const section = orgSectionOf(text(form, 'do'));
            try {
                const done = await change(form, user, org);
                if (done.left === true) context.redirect(response, '/settings/orgs');
                else if (done.go !== undefined) context.redirect(response, done.go);
                // Shown once, straight into the page: the invite's link, the SCIM token
                else if (done.invited !== undefined) context.sendJson(response, 200, { invited: invitedAnswer((await context.lookOf(request, user.id)).language, done.invited) });
                else if (done.scimToken !== undefined) context.sendJson(response, 200, { scimToken: done.scimToken });
                else context.redirect(response, section === undefined ? `/settings/orgs/${org.id}?done` : `/settings/orgs/${org.id}?done=${section}`);
            } catch (error) {
                if (!(error instanceof OrgError)) throw error;
                await refuse(request, response, error, () => render(request, response, user, org, { error: error.message }, error.status));
            }
            return true;
        }
        if ((match = SUPPORT.exec(path)) !== null && method === 'GET') {
            const [orgId, appId, userId] = [match[1] as string, match[2] as string, match[3] as string];
            const org = await orgs.get(orgId);
            if (org === undefined) throw new OrgError(404, 'No such org.');
            const support = await context.instances.view(user.id, org.id, org.workspaceId, appId, userId);
            const app = await (await context.workspaces.get(org.workspaceId)).instanceViews.find(appId);
            const look = await context.lookOf(request, user.id);
            await send(request, response, look, 'magnetic-support', supportData({ look, org, appName: app?.name ?? appId, support }));
            return true;
        }
        return false;
    }

    return async (request, response, method, path, query) => {
        if (!path.startsWith('/settings/orgs')) return false;
        const who = await context.signedIn(request);
        if (who === undefined) {
            if (method === 'GET') context.redirect(response, `/signin?next=${encodeURIComponent(path)}`);
            else context.sendJson(response, 401, { message: 'Sign in first.' });
            return true;
        }
        try {
            return await handle(request, response, method, path, query, who.user);
        } catch (error) {
            if (!(error instanceof OrgError)) throw error;
            // Refused before there was an org page to show it on: the list of the person's orgs, with why
            await refuse(request, response, error, () => sendList(request, response, who.user, error.message, error.status));
            return true;
        }
    };
}
