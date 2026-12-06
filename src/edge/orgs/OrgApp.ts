import type { AccessEntry, AppPermission } from './AppAccess.js';
import { APP_PERMISSIONS } from './AppAccess.js';
import type { InstanceSummary, SupportView } from './Instances.js';
import { fill } from '../http/text.js';
import { orgTextsOf } from '../http/orgText.js';
import type { OrgTexts } from '../http/orgText.js';
import type { PageLook } from '../http/pages.js';
import { atLeast, type Invitation, type Membership, type Org, ORG_ROLES, type OrgDomain, type OrgGroup, type OrgMember, type OrgPolicy, type OrgRole, type OrgSamlSettings, type OrgScimStatus, type OrgSsoSettings } from '../stores/orgs.js';
import { type Permission } from '../stores/permissions.js';

/*
 * The data of the org pages, apps of the system seed (docs/design/magnetic-pages-stateui.md): Your orgs
 * (`magnetic-orgs`), an org (`magnetic-org`, a screen per role), a member's state for support (`magnetic-support`), an
 * invite (`magnetic-invite`) and Shared by me (`magnetic-shared`). The server writes what it knows into each, by state
 * path, with the texts it makes (names, roles, dates, sentences with values) in the person's language; the words of the
 * apps themselves are their locales
 */

/** What a page app is sent with: its data by state path, its title, and the screen it opens on when not home */
export interface OrgPageData {
    readonly title: string;
    readonly data: Readonly<Record<string, unknown>>;
    readonly start?: string;
}

/** One app of the org as the settings page shows it; what only its managers see is absent for the others */
export interface OrgAppView {
    readonly id: string;
    readonly name: string;
    readonly permission: AppPermission;
    readonly openToOrg?: boolean;
    readonly entries?: readonly AccessEntry[];
    readonly users?: readonly InstanceSummary[];
}

export interface OrgPageView {
    readonly look: PageLook;
    readonly org: Org;
    readonly role: OrgRole;
    readonly userId: string;
    readonly members: readonly OrgMember[];
    readonly groups: readonly OrgGroup[];
    readonly apps: readonly OrgAppView[];
    /** The person's own apps they may bring in; for builders and above */
    readonly ownApps?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    /** For admins and owners */
    readonly audit?: ReadonlyArray<Record<string, unknown>>;
    readonly notice?: string;
    readonly error?: string;
    /** The org's enterprise controls, for admins and owners */
    readonly enterprise?: EnterpriseView;
    /** The section the page opens on: where the change was made */
    readonly section?: OrgSection;
}

/** The sections of an org's page, its tabs in order */
export const ORG_SECTIONS = ['people', 'apps', 'policies', 'signin', 'spend', 'audit', 'danger'] as const;
export type OrgSection = (typeof ORG_SECTIONS)[number];

const SECTION_OF: Readonly<Record<string, OrgSection>> = {
    role: 'people',
    remove: 'people',
    makeGroup: 'people',
    group: 'people',
    ungroup: 'people',
    invite: 'people',
    access: 'apps',
    open: 'apps',
    makeApp: 'apps',
    moveIn: 'apps',
    policy: 'policies',
    addDomain: 'signin',
    verifyDomain: 'signin',
    removeDomain: 'signin',
    sso: 'signin',
    saml: 'signin',
    scimOn: 'signin',
    scimToken: 'signin',
    scimOff: 'signin',
    deleteOrg: 'danger'
};

/** The section of a change (its `do`), or a section's own name read back from a URL; nothing for any other */
export function orgSectionOf(name: string | null): OrgSection | undefined {
    if (name === null) return undefined;
    if ((ORG_SECTIONS as readonly string[]).includes(name)) return name as OrgSection;
    return SECTION_OF[name];
}

/** What the org's admins see of its policies, domains, sign-in and spend */
export interface EnterpriseView {
    readonly policy: OrgPolicy;
    /** The models the server offers */
    readonly models: readonly string[];
    readonly domains: readonly OrgDomain[];
    readonly sso: { readonly available: boolean; readonly redirectUri: string; readonly settings?: OrgSsoSettings };
    /** The org's SAML provider: Magnetic's entity id for it, and its settings once set */
    readonly saml: { readonly entityId: string; readonly settings?: OrgSamlSettings };
    /** Whether the org takes its people by SCIM, its base URL, and for owners how it stands */
    readonly scim: { readonly on: boolean; readonly baseUrl: string; readonly status?: OrgScimStatus };
    readonly spend: { readonly month: number; readonly rows: ReadonlyArray<{ readonly person: string; readonly app: string; readonly dollars: number; readonly requests: number }> };
}

function dateOf(look: PageLook, at: string | Date, time = false): string {
    const locale = look.language === 'en' ? 'en-GB' : look.language;
    const date = typeof at === 'string' ? new Date(at) : at;
    return time ? date.toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

const dollars = (amount: number): string => `$${amount.toFixed(2)}`;

/** A list as records keyed by position (`<prefix>-<n>`): a key never holds a dot and is never integer-like */
function keyed<T>(prefix: string, list: readonly T[], record: (item: T) => Record<string, unknown>): Record<string, Record<string, unknown>> {
    return Object.fromEntries(list.map((item, index) => [`${prefix}-${index}`, record(item)]));
}

/** Choices of a select: `{ id, name }` records */
const options = (prefix: string, list: ReadonlyArray<readonly [string, string]>): Record<string, Record<string, unknown>> => keyed(prefix, list, ([id, name]) => ({ id, name }));

/** The fields every page's data has: its title, the line under it, its notice and error, and whether each shows */
function head(title: string, under: string | undefined, notice?: string, error?: string): Record<string, unknown> {
    return { title, under: under ?? '', noUnder: under === undefined, notice: notice ?? '', noNotice: notice === undefined, error: error ?? '', noError: error === undefined };
}

/** `GET /settings/orgs`: the person's orgs, and making one */
export function orgListData(view: { readonly makeOrgs?: boolean; readonly look: PageLook; readonly orgs: readonly Membership[]; readonly error?: string }): OrgPageData {
    const t = orgTextsOf(view.look.language);
    return {
        title: t['orgs.pageTitle'],
        data: {
            '$.data.orgs': { ...head(t['orgs.title'], t['orgs.intro'], undefined, view.error), noMaking: view.makeOrgs === false },
            '$.data.orgList': Object.fromEntries(view.orgs.map((org) => [org.id, { id: org.id, name: org.name, role: t[`orgs.roleName.${org.role}`], href: `/settings/orgs/${org.id}` }]))
        }
    };
}

/** The roles an actor may give someone who has `current` now: owners give any, admins move builders and members */
function rolesFor(actor: OrgRole, current: OrgRole): readonly OrgRole[] {
    if (actor === 'owner') return ORG_ROLES;
    if (actor === 'admin' && !atLeast(current, 'admin')) return ['builder', 'member'];
    return [];
}

/** `GET /settings/orgs/<id>`: members, groups, invites, apps with their access and users, and for admins the rest, on the screen of the person's role */
export function orgPageData(view: OrgPageView): OrgPageData {
    const t = orgTextsOf(view.look.language);
    const { org, role } = view;
    const admin = atLeast(role, 'admin');
    const nameOf = (userId: unknown): string => view.members.find((member) => member.userId === userId)?.name ?? t['orgs.someone'];
    const roleName = (each: OrgRole): string => t[`orgs.roleName.${each}`];
    const changeable = view.members.filter((member) => member.userId !== view.userId && rolesFor(role, member.role).length > 0);
    const editableGroups = view.groups.filter((group) => group.scim !== true);
    const managed = view.apps.filter((app) => app.entries !== undefined);
    const groupName = (id: string): string => view.groups.find((group) => group.id === id)?.name ?? t['orgs.someone'];
    const principalOf = (entry: AccessEntry): string => (entry.principalKind === 'user' ? nameOf(entry.principalId) : fill(t['orgs.group'], { name: groupName(entry.principalId) }));
    const me = view.members.find((member) => member.userId === view.userId);

    const members = Object.fromEntries(
        view.members.map((member) => {
            const line = [member.email, roleName(member.role), member.groups.join(', '), member.scim === true ? t['orgs.scimMember'] : undefined].filter((part) => part !== undefined && part !== '').join(' · ');
            return [member.userId, { id: member.userId, name: member.name, line, noRemove: member.scim === true || member.userId === view.userId || rolesFor(role, member.role).length === 0 }];
        })
    );
    const groups = Object.fromEntries(
        view.groups.map((group) => [group.id, { id: group.id, name: group.name, people: [group.members.length === 0 ? t['orgs.noMembersInGroup'] : group.members.map(nameOf).join(', '), group.scim === true ? t['orgs.scimGroup'] : ''].filter((part) => part !== '').join(' · ') }])
    );
    const apps = Object.fromEntries(
        view.apps.map((app) => {
            const access =
                app.entries === undefined
                    ? ''
                    : [app.openToOrg === true ? t['orgs.isOpen'] : '', app.entries.length === 0 ? t['orgs.noAccess'] : app.entries.map((entry) => `${principalOf(entry)}: ${t[`orgs.perm.${entry.permission}`]}`).join(', ')].filter((part) => part !== '').join(' ');
            return [
                app.id,
                {
                    id: app.id,
                    name: app.name,
                    line: fill(t['orgs.yourPermission'], { permission: t[`orgs.perm.${app.permission}`] }),
                    access,
                    href: `/apps/${app.id}`,
                    openTitle: app.openToOrg === true ? t['orgs.closeToOrg'] : t['orgs.openToOrg'],
                    openNext: app.openToOrg === true ? 'false' : 'true',
                    noManage: app.entries === undefined
                }
            ];
        })
    );
    const appUsers = Object.fromEntries(
        managed.flatMap((app) =>
            (app.users ?? []).map((user) => [
                `${app.id}-${user.userId}`,
                {
                    id: `${app.id}-${user.userId}`,
                    name: fill(t['orgs.supportTitle'], { name: user.name, app: app.name }),
                    line: fill(t['orgs.lastUsed'], { date: dateOf(view.look, user.updatedAt) }),
                    href: `/settings/orgs/${org.id}/apps/${app.id}/instances/${user.userId}`,
                    noLink: !admin
                }
            ])
        )
    );

    const page: Record<string, unknown> = {
        ...head(org.name, fill(t['orgs.yourRole'], { role: t[`orgs.role.${role}`] }), view.notice, view.error),
        id: org.id,
        slug: org.slug,
        section: view.section ?? 'people',
        exportHref: `/orgs/${org.id}/export`,
        // An invite's link and a SCIM token show only on the answer that made them
        noInvited: true,
        noScimToken: true,
        noLeave: me?.scim === true,
        notBuilder: view.ownApps === undefined,
        noOwnApps: (view.ownApps ?? []).length === 0,
        noAppUsers: Object.keys(appUsers).length === 0,
        noRoleForm: changeable.length === 0,
        noGroupForm: editableGroups.length === 0,
        noManaged: managed.length === 0,
        noInviteGroups: editableGroups.length === 0,
        inviteRole: 'member',
        ...(changeable[0] !== undefined && { rolePerson: changeable[0].userId, roleValue: changeable[0].role }),
        ...(editableGroups[0] !== undefined && { groupPick: editableGroups[0].id }),
        ...(managed[0] !== undefined && { accessApp: managed[0].id }),
        accessPermission: 'use',
        ...(view.ownApps?.[0] !== undefined && { moveApp: view.ownApps[0].id })
    };
    const data: Record<string, unknown> = {
        // The choices first: a select shows its value once its choices are there
        '$.data.roles': options('r', (role === 'owner' ? ORG_ROLES : (['builder', 'member'] as const)).map((each) => [each, roleName(each)] as const)),
        '$.data.changeable': options('c', changeable.map((member) => [member.userId, member.name] as const)),
        '$.data.people': options('p', view.members.map((member) => [member.userId, member.name] as const)),
        '$.data.groupOptions': options('g', editableGroups.map((group) => [group.id, group.name] as const)),
        '$.data.managedApps': options('a', managed.map((app) => [app.id, app.name] as const)),
        '$.data.principals': options('w', [...view.members.map((member) => [`user:${member.userId}`, member.name] as const), ...view.groups.map((group) => [`group:${group.id}`, fill(t['orgs.group'], { name: group.name })] as const)]),
        // `none` takes a person's or a group's access away
        '$.data.permissions': options('m', [...APP_PERMISSIONS.map((permission) => [permission, t[`orgs.perm.${permission}`]] as const), ['none', t['orgs.remove']] as const]),
        '$.data.inviteRoles': options('i', (role === 'owner' ? ORG_ROLES : (['admin', 'builder', 'member'] as const)).map((each) => [each, roleName(each)] as const)),
        '$.data.inviteGroups': options('n', editableGroups.map((group) => [group.id, group.name] as const)),
        '$.data.ownApps': options('o', (view.ownApps ?? []).map((app) => [app.id, app.name] as const)),
        '$.data.members': members,
        '$.data.groups': groups,
        '$.data.apps': apps,
        '$.data.appUsers': appUsers
    };
    if (view.audit !== undefined) {
        data['$.data.audit'] = keyed('e', view.audit, (event) => ({ when: dateOf(view.look, event['at'] as Date, true), who: nameOf(event['actor_id']), what: String(event['action']), detail: JSON.stringify(event['detail'] ?? {}) }));
    }
    if (view.enterprise !== undefined) Object.assign(page, enterpriseFields(t, view, view.enterprise, data));
    data['$.data.org'] = page;
    return { title: `${org.name} · ${t['orgs.pageTitle']}`, data, ...(role === 'owner' ? { start: 'owner' } : admin ? { start: 'admin' } : {}) };
}

/** Policies, domains and sign-in, and spend: the fields of the page, and the lists it shows into `data` */
function enterpriseFields(t: OrgTexts, view: OrgPageView, enterprise: EnterpriseView, data: Record<string, unknown>): Record<string, unknown> {
    const owner = view.role === 'owner';
    const { policy } = enterprise;
    const sso = enterprise.sso.settings;
    const saml = enterprise.saml.settings;
    const scim = enterprise.scim.status;
    const at = (value: string): string => dateOf(view.look, value, true);
    data['$.data.models'] = options('l', enterprise.models.map((model) => [model, model] as const));
    data['$.data.domains'] = keyed('d', enterprise.domains, (domain) => ({
        id: domain.domain,
        domain: domain.domain,
        status: domain.verifiedAt === undefined ? t['orgs.notVerified'] : t['orgs.verified'],
        record: domain.verifiedAt === undefined ? `${domain.recordName} TXT ${domain.recordValue}` : '',
        verified: domain.verifiedAt !== undefined
    }));
    data['$.data.spend'] = keyed('s', enterprise.spend.rows, (row) => ({ person: row.person, app: row.app, dollars: dollars(row.dollars), requests: String(row.requests) }));
    return {
        personalWorkspaces: policy.personalWorkspaces,
        externalLinks: policy.externalLinks,
        grantsInOrg: policy.grantsInOrg,
        connections: policy.connections,
        autoJoin: policy.autoJoin,
        requireSso: policy.requireSso,
        agentWeb: policy.agentWeb,
        agentModels: [...(policy.agentModels ?? [])],
        agentWebDomains: (policy.agentWebDomains ?? []).join('\n'),
        monthlyBudget: policy.monthlyBudget === undefined ? '' : String(policy.monthlyBudget),
        retentionDays: policy.retentionDays === undefined ? '' : String(policy.retentionDays),
        // Only an owner's policies carry Require SSO; an admin's leave it as it is
        ownerSso: owner ? '1' : '',
        noScim: !enterprise.scim.on,
        hasSso: enterprise.sso.available,
        noSso: !enterprise.sso.available,
        redirectUri: enterprise.sso.redirectUri,
        ssoLine: sso?.enabled === true ? t['orgs.ssoOn'] : t['orgs.ssoOff'],
        issuer: sso?.issuer ?? '',
        clientId: sso?.clientId ?? '',
        ssoEnabled: sso?.enabled === true,
        entityId: enterprise.saml.entityId,
        samlLine: saml?.enabled === true ? t['orgs.ssoOn'] : t['orgs.ssoOff'],
        samlStatus: saml === undefined ? '' : [fill(t['orgs.samlProvider'], { entityId: saml.entityId }), saml.fetchedAt === undefined ? '' : fill(t['orgs.samlFetched'], { at: saml.fetchedAt.slice(0, 16).replace('T', ' ') })].filter((part) => part !== '').join(' '),
        noSamlStatus: saml === undefined,
        samlError: saml?.fetchError === undefined ? '' : fill(t['orgs.samlFetchError'], { error: saml.fetchError }),
        noSamlError: saml?.fetchError === undefined,
        metadataUrl: saml?.metadataUrl ?? '',
        emailAttribute: saml?.emailAttribute ?? '',
        samlEnabled: saml?.enabled === true,
        noMetadataKeep: saml === undefined,
        scimLine: scim === undefined ? t['orgs.scimOff'] : t['orgs.ssoOn'],
        scimIsOn: scim !== undefined,
        scimIsOff: scim === undefined,
        scimBaseUrl: enterprise.scim.baseUrl,
        scimCounts:
            scim === undefined
                ? ''
                : `${fill(t['orgs.scimMade'], { at: at(scim.createdAt) })} ${scim.lastUsedAt === undefined ? t['orgs.scimNeverUsed'] : fill(t['orgs.scimUsed'], { at: at(scim.lastUsedAt) })} ${fill(t['orgs.scimCounts'], { users: String(scim.users), held: String(scim.held), groups: String(scim.groups) })}`,
        spendLine: policy.monthlyBudget === undefined ? fill(t['orgs.spendNoBudget'], { spent: dollars(enterprise.spend.month) }) : fill(t['orgs.spendTotal'], { spent: dollars(enterprise.spend.month), budget: dollars(policy.monthlyBudget) })
    };
}

/** An invite just made, as the answer to the person who made it: its link is shown once */
export function invitedAnswer(language: PageLook['language'], invited: { readonly email: string; readonly link: string; readonly mailed: boolean }): { readonly line: string; readonly link: string } {
    const t = orgTextsOf(language);
    return { line: fill(t[invited.mailed ? 'orgs.inviteSent' : 'orgs.inviteLink'], { email: invited.email }), link: invited.link };
}

/** What the invite page shows */
export interface InvitePageView {
    readonly look: PageLook;
    readonly token: string;
    /** Absent when the invite does not work any more */
    readonly invite?: Invitation;
    /** Who sent it: the person, or the server's name */
    readonly from: string;
    /** Signed in already with the invited address: Join alone, no name to give */
    readonly signedInAs?: boolean;
    /** The name the field starts with: the account's, when the address has one */
    readonly name?: string;
    readonly error?: string;
}

/**
 * `GET /invites/<token>`: what the invite is for, who sent it, and Join, which signs in with the invited address (the
 * link came to it) and joins; or why it does not work (docs/design/magnetic-orgs-and-invites.md)
 */
export function inviteData(view: InvitePageView): OrgPageData {
    const t = orgTextsOf(view.look.language);
    const { invite } = view;
    const title = invite === undefined ? t['orgs.inviteGone'] : fill(t['orgs.inviteTitle'], { org: invite.org.name });
    return {
        title: `${title} · Magnetic`,
        data: {
            '$.data.invite': {
                ...head(title, invite === undefined ? undefined : fill(t['orgs.inviteText'], { org: invite.org.name, role: t[`orgs.role.${invite.role}`], email: invite.email }), undefined, view.error),
                token: view.token,
                gone: invite === undefined,
                from: fill(t['orgs.inviteFrom'], { name: view.from }),
                signedIn: view.signedInAs === true,
                name: view.name ?? '',
                confirms: view.signedInAs === true ? t['orgs.inviteSignedIn'] : t['orgs.inviteConfirms']
            }
        }
    };
}

/** `GET /settings/orgs/<id>/apps/<app>/instances/<user>`: a member's state, read only, for support */
export function supportData(view: { readonly look: PageLook; readonly org: Org; readonly appName: string; readonly support: SupportView }): OrgPageData {
    const t = orgTextsOf(view.look.language);
    const { support } = view;
    const title = fill(t['orgs.supportTitle'], { name: support.name, app: view.appName });
    const none = Object.keys(support.data).length === 0;
    return {
        title: `${title} · Magnetic`,
        data: {
            '$.data.support': {
                ...head(title, t['orgs.supportText']),
                back: view.org.name,
                backHref: `/settings/orgs/${view.org.id}`,
                used: fill(t['orgs.lastUsed'], { date: dateOf(view.look, support.updatedAt, true) }),
                instance: JSON.stringify(support.instance, null, 2),
                data: none ? '' : JSON.stringify(support.data, null, 2),
                noData: !none
            }
        }
    };
}

/** What Shared by me shows */
export interface SharedPageView {
    readonly look: PageLook;
    readonly entries: readonly Permission[];
    /** The names of subjects (`owner:<number>`), orgs by number (`org:<number>`) and groups (`group:<id>`) */
    readonly names: ReadonlyMap<string, string>;
    /** Apps' names by id */
    readonly apps: ReadonlyMap<string, string>;
    readonly notice?: string;
    readonly error?: string;
}

/** `GET /settings/shared`: every permission entry on the person's state and apps and every one they made, with Revoke */
export function sharedData(view: SharedPageView): OrgPageData {
    const t = orgTextsOf(view.look.language);
    const date = (at: string | undefined, none: string): string => (at === undefined ? none : new Date(at).toISOString().slice(0, 16).replace('T', ' '));
    const orgName = (number: string): string => view.names.get(`org:${number}`) ?? number;
    const holder = (entry: Permission): string => {
        if (entry.kind === 'org-read') return t['shared.orgRead'];
        if (entry.kind === 'link.view') return t['shared.linkView'];
        if (entry.kind === 'link.use') return t['shared.linkUse'];
        if (entry.kind === 'link.remix') return t['shared.linkRemix'];
        const subject = entry.subject;
        if (subject === 'everyone') return t['shared.everyone'];
        if (subject.startsWith('owner:')) {
            const name = view.names.get(subject) ?? subject.slice('owner:'.length);
            return entry.kind === 'opened' ? fill(t['shared.opened'], { name }) : name;
        }
        const members = /^members:([0-9]+)(?:\.([a-z]+))?$/.exec(subject);
        if (members !== null) return members[2] === undefined ? fill(t['shared.members'], { org: orgName(members[1] as string) }) : fill(t['shared.role'], { org: orgName(members[1] as string), role: members[2] });
        const group = /^group:[0-9]+\.(.+)$/.exec(subject);
        if (group !== null) return fill(t['shared.group'], { name: view.names.get(`group:${group[1] as string}`) ?? (group[1] as string) });
        return subject;
    };
    const covers = (entry: Permission): { what: string; path: string } => {
        const [, branch, name = '', ...rest] = entry.pattern.split('.');
        const path = ['$', ...rest].join('.');
        // a dataset grant covers the whole dataset: every step after data is its name
        if (branch === 'data') return { what: fill(t['shared.dataset'], { name: [name, ...rest].join('.') }), path: '$' };
        if (branch === 'instance') return { what: name === '*' ? t['shared.allApps'] : (view.apps.get(name) ?? name), path };
        return { what: '', path: entry.pattern };
    };
    return {
        title: t['shared.pageTitle'],
        data: {
            '$.data.shared': head(t['shared.title'], t['shared.intro'], view.notice, view.error),
            '$.data.entries': keyed('e', view.entries, (entry) => {
                const { what, path } = covers(entry);
                const rights = entry.rights.map((right) => t[`shared.${right}`]).join(', ');
                const until = entry.revokedAt !== undefined ? t['shared.revoked'] : entry.until === undefined ? t['shared.standing'] : date(entry.until, '');
                return {
                    id: entry.id,
                    to: holder(entry),
                    what: [what, path, rights].filter((part) => part !== '').join(' · '),
                    when: `${until} · ${t['shared.used']}: ${date(entry.lastUsedAt, t['shared.never'])}`,
                    revoked: entry.revokedAt !== undefined
                };
            })
        }
    };
}
