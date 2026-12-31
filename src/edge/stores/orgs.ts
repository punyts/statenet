import { report } from '@punyts/core';
import type { Profile } from '../accounts/identity.js';
import type { OidcProvider } from '../auth/OidcSignIn.js';
import type { IdpMetadata } from '../auth/samlMetadata.js';
import type { ServerMail } from '../hardip/mail/serverMail.js';
import type { FilterTerm } from '../scim/filter.js';
import type { ScimGroupInput, ScimGroupRow, ScimUserInput, ScimUserRow } from '../scim/schemas.js';

export const ORG_ROLES = ['owner', 'admin', 'builder', 'member'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

/** How far each role reaches: a role can do what the roles below it can */
export const ORG_ROLE_RANK: Readonly<Record<OrgRole, number>> = { member: 0, builder: 1, admin: 2, owner: 3 };

export function isOrgRole(value: unknown): value is OrgRole {
    return typeof value === 'string' && (ORG_ROLES as readonly string[]).includes(value);
}

/** True when `role` reaches at least `least` */
export function atLeast(role: OrgRole | undefined, least: OrgRole): boolean {
    return role !== undefined && ORG_ROLE_RANK[role] >= ORG_ROLE_RANK[least];
}

export interface Org {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    /** The org's workspace, where its apps live */
    readonly workspaceId: string;
    readonly createdAt: string;
}

/** An org seen by one of its members */
export interface Membership extends Org {
    readonly role: OrgRole;
}

/** The server itself, as the one who invites the admins to its own orgs */
export const SERVER_ACTOR = Symbol('server');

/** What an invite link is for, to show before it is accepted */
export interface Invitation {
    readonly org: Org;
    /** The address it was sent to, lower case */
    readonly email: string;
    readonly role: OrgRole;
    /** The name of the person who sent it; absent when the server did (its name is a setting) */
    readonly invitedBy?: string;
}

/** An invite waiting for the person it is for, as their Your apps shows it */
export interface PendingInvite {
    readonly id: string;
    readonly org: Org;
    readonly role: OrgRole;
    /** The name of the person who invited them; absent when the server did (its name is a setting) */
    readonly invitedBy?: string;
    readonly expiresAt: string;
}

export interface OrgMember {
    readonly userId: string;
    readonly name: string;
    readonly email?: string;
    readonly role: OrgRole;
    readonly joinedAt: string;
    readonly groups: readonly string[];
    /** The org's identity provider holds them by SCIM: they are removed there, not in Magnetic */
    readonly scim?: true;
}

export interface OrgGroup {
    readonly id: string;
    readonly name: string;
    readonly members: readonly string[];
    /** Pushed by the org's identity provider: its name and members change there, not in Magnetic */
    readonly scim?: true;
}

/** Why an org change was refused, said to the person */
export class OrgError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409,
        message: string
    ) {
        super(message);
    }
}

/** Said when an admin tries to remove someone the org's identity provider holds */
export const SCIM_MEMBER = "The org's identity provider manages this person: remove them there.";
/** Said when an admin tries to change a group the org's identity provider pushed */
export const SCIM_GROUP = "This group comes from the org's identity provider: change it there.";


/** How long an invite can be accepted */
export const INVITE_DAYS = 7;

/** One row of the audit log */
export interface AuditEntry {
    readonly orgId?: string;
    readonly workspaceId?: string;
    readonly actorId?: string;
    readonly action: string;
    readonly targetKind?: string;
    readonly targetId?: string;
    readonly detail?: Record<string, unknown>;
    /** The address the request came from */
    readonly ip?: string;
}

/** Looks up the TXT records of a name, as `dns.promises.resolveTxt` does; replaced in tests */
export type TxtResolver = (name: string) => Promise<string[][]>;

/** One email domain of an org, and how its owner proves it */
export interface OrgDomain {
    readonly domain: string;
    /** The DNS name the TXT record goes at */
    readonly recordName: string;
    /** What the TXT record must say */
    readonly recordValue: string;
    readonly verifiedAt?: string;
}

const DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Whether a text is a domain name in lower case, such as example.com */
export function isDomainName(text: string): boolean {
    return DOMAIN.test(text);
}

/** The label under the domain where the TXT record goes, so it sits apart from the domain's own records */
export const RECORD_LABEL = '_magnetic-challenge';

/** The domain of an email address, lower case; `undefined` when it has none */
export function domainOf(email: string | undefined): string | undefined {
    const at = email?.lastIndexOf('@') ?? -1;
    if (email === undefined || at < 0) return undefined;
    const domain = email.slice(at + 1).trim().toLowerCase();
    return DOMAIN.test(domain) ? domain : undefined;
}

/** What an org allows, beyond roles and access lists */
export interface OrgPolicy {
    /** Whether share links to the org's apps open for people outside the org; default off */
    readonly externalLinks: boolean;
    /** Whether someone with a verified email at a verified domain of the org joins it as a member when they sign in; default off */
    readonly autoJoin: boolean;
    /** Whether people at the org's verified domains may sign in only through its own provider; default off */
    readonly requireSso: boolean;
    /** Whether grants of the members' state in the org's apps may go only to people in the org; default off */
    readonly grantsInOrg: boolean;
    /** Whether the org's apps may call outside APIs through its connections; default on */
    readonly connections: boolean;
    /** Whether the agent may use the web tools the server offers (web_fetch, web_search) in the org's apps; default on */
    readonly agentWeb: boolean;
    /** The only host names (and their subdomains) the agent's web tools reach in the org's apps; absent for any */
    readonly agentWebDomains?: readonly string[];
    /** The agent models the org's people may pick in its apps; absent for every model the server offers */
    readonly agentModels?: readonly string[];
    /** Days chats in the org's apps, and the state of people no longer in the org, are kept; absent to keep them */
    readonly retentionDays?: number;
    /** Dollars the agent may spend in the org's apps per UTC month; absent when the org gives no agent use */
    readonly monthlyBudget?: number;
    /** Whether people's devices may take write tokens over the org's state (docs/design/statenet-write-token.md); default on */
    readonly deviceTokens: boolean;
    /** The most hours a token taken for offline use lasts, 1 to 24; absent for the server's 24 */
    readonly tokenOfflineHours?: number;
}

export const DEFAULT_POLICY: OrgPolicy = { externalLinks: false, autoJoin: false, requireSso: false, grantsInOrg: false, connections: true, agentWeb: true, deviceTokens: true };

/** A change of policies: a value to set, or `null` to go back to the default */
export type PolicyChange = { -readonly [K in keyof OrgPolicy]?: OrgPolicy[K] | null };

/** The on-and-off policies */
export const POLICY_SWITCHES = ['externalLinks', 'autoJoin', 'requireSso', 'grantsInOrg', 'connections', 'agentWeb', 'deviceTokens'] as const;

/** The most host names in `agentWebDomains`: the API's domain lists grow every web request */
export const MAX_WEB_DOMAINS = 50;

/**
 * A public host name in lower-case ASCII: two or more labels of letters, digits and inner hyphens, the last letters
 * only or an internationalised name in its `xn--` form (no IP address, no single-label name)
 */
const HOST_NAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** Whether a text is a host name the web tools may be narrowed to, such as `docs.example.com` */
export function isWebDomain(text: string): boolean {
    return HOST_NAME.test(text) && !text.endsWith('.localhost') && !text.endsWith('.local') && !text.endsWith('.internal');
}

/**
 * The policies stored for an org, over the defaults; anything unreadable is left at its default, but for the agent's
 * sites, which fail closed: an entry that is not a host name is dropped, and a list with none left turns the web tools
 * off rather than letting them reach any site
 */
export function policyOf(stored: unknown, orgId: string): OrgPolicy {
    const record = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
    const policy: { -readonly [K in keyof OrgPolicy]: OrgPolicy[K] } = { ...DEFAULT_POLICY };
    for (const name of POLICY_SWITCHES) if (typeof record[name] === 'boolean') policy[name] = record[name];
    if (Array.isArray(record['agentModels']) && record['agentModels'].every((model) => typeof model === 'string')) policy.agentModels = record['agentModels'];
    if (record['agentWebDomains'] !== undefined) {
        const listed: unknown[] = Array.isArray(record['agentWebDomains']) ? record['agentWebDomains'] : [record['agentWebDomains']];
        const kept = listed.filter((domain): domain is string => typeof domain === 'string' && isWebDomain(domain));
        // The count only, never the entries
        if (kept.length < listed.length) report('statenet.edge.orgs', 'Org policy lists agent sites that are not host names', { orgId, dropped: listed.length - kept.length });
        if (kept.length > 0) policy.agentWebDomains = kept;
        else if (listed.length > 0) policy.agentWeb = false;
    }
    if (typeof record['retentionDays'] === 'number') policy.retentionDays = record['retentionDays'];
    if (typeof record['monthlyBudget'] === 'number') policy.monthlyBudget = record['monthlyBudget'];
    if (typeof record['tokenOfflineHours'] === 'number') policy.tokenOfflineHours = record['tokenOfflineHours'];
    return policy;
}

/** An org's provider as its settings show it: never its secret */
export interface OrgSsoSettings {
    readonly issuer: string;
    readonly clientId: string;
    readonly enabled: boolean;
}

/** The name of every org provider in URLs: one redirect URI, `<origin>/auth/sso/callback`, serves them all */
export const SSO_PROVIDER = 'sso';

/** The provider name of an org's identities, so they never meet another provider's subjects */
export const ssoIdentityProvider = (orgId: string): string => `org:${orgId}`;

/** How often a metadata URL is read again */
export const METADATA_REFRESH_HOURS = 24;

/** The provider name of an org's SAML identities, apart from its OpenID Connect ones (`org:<id>`) */
export const samlIdentityProvider = (orgId: string): string => `org:${orgId}:saml`;

/** An org's SAML provider as its settings show it */
export interface OrgSamlSettings {
    readonly metadataUrl?: string;
    readonly entityId: string;
    readonly ssoUrl: string;
    readonly certificates: number;
    readonly emailAttribute?: string;
    readonly enabled: boolean;
    /** When the metadata URL was last read */
    readonly fetchedAt?: string;
    /** Why the last read of the metadata URL failed; the last good copy is kept */
    readonly fetchError?: string;
}

/** What an owner sets: the metadata by URL or as XML, the email attribute, and whether it is on */
export interface OrgSamlInput {
    readonly metadataUrl: string;
    readonly metadataXml: string;
    readonly emailAttribute: string;
    readonly enabled: boolean;
}

/** An org's SAML provider, as its settings keep it */
export interface SamlProvider extends IdpMetadata {
    /** The attribute that holds the email; absent: the usual ones, or the NameID when it is an email */
    readonly emailAttribute?: string;
}

/** A SAML sign-in that came back checked: who, and where they were going */
export interface SamlSignedIn {
    /** The NameID, which the org's identities are keyed by */
    readonly subject: string;
    readonly profile: Profile;
    readonly next: string;
}

/** Said when SCIM is turned on for an org with no verified domain */
export const SCIM_NEEDS_DOMAIN = "Verify a domain first: SCIM takes only people at the org's verified domains.";

/** An org's SCIM provisioning, as its settings page shows it */
export interface OrgScimStatus {
    readonly createdAt: string;
    readonly lastUsedAt?: string;
    /** Pushed people, linked or held */
    readonly users: number;
    /** Pushed people not yet signed in */
    readonly held: number;
    readonly groups: number;
}

/** What a change of the directory did to the org's people, for the server to close views */
export interface ScimOutcome {
    /** People removed from the org: all their views of its apps close */
    readonly removed: readonly string[];
    /** People who left a group: their views of apps they can no longer open close */
    readonly regrouped: readonly string[];
}

/** Said to someone at an org's domain who tries to sign in another way while the org requires its own provider */
export const SSO_REQUIRED = 'Your organisation signs you in through its own account. Enter your work email under "Sign in with your email".';

/** Orgs and their people: every change is checked against the role of who makes it and written to the audit log */
export interface OrgStore {
    /** Makes an org with its workspace; `userId` becomes its owner, or none for an org the server makes */
    create(userId: string | undefined, input: { readonly name: string; readonly slug: string }): Promise<Org>;
    get(orgId: string): Promise<Org | undefined>;
    bySlug(slug: string): Promise<Org | undefined>;
    /** Whether an address is neither a member of the org nor has an open invite to it */
    unasked(orgId: string, email: string): Promise<boolean>;
    byWorkspace(workspaceId: string): Promise<Org | undefined>;
    /** The orgs a person is in, with their role */
    of(userId: string): Promise<Membership[]>;
    role(orgId: string, userId: string): Promise<OrgRole | undefined>;
    members(actorId: string, orgId: string): Promise<OrgMember[]>;
    setRole(actorId: string, orgId: string, userId: string, role: OrgRole): Promise<void>;
    remove(actorId: string, orgId: string, userId: string): Promise<void>;
    createGroup(actorId: string, orgId: string, name: string): Promise<OrgGroup>;
    groups(actorId: string, orgId: string): Promise<OrgGroup[]>;
    setGroupMember(actorId: string, orgId: string, groupId: string, userId: string, member: boolean): Promise<void>;
    groupIdsOf(orgId: string, userId: string): Promise<string[]>;
    invite(actorId: string | typeof SERVER_ACTOR, orgId: string, input: { readonly email: string; readonly role: OrgRole; readonly groups?: readonly string[] }): Promise<{ readonly id: string; readonly token: string; readonly expiresAt: string }>;
    accept(token: string, userId: string): Promise<Org>;
    acceptInvite(inviteId: string, userId: string): Promise<Org>;
    decline(inviteId: string, userId: string): Promise<void>;
    pendingFor(userId: string): Promise<PendingInvite[]>;
    invitation(token: string): Promise<Invitation | undefined>;
    auditLog(actorId: string, orgId: string, limit?: number): Promise<Array<Record<string, unknown>>>;
    /** The person's role in the org when it reaches `least`; an `OrgError` otherwise */
    require(orgId: string, userId: string, least: OrgRole): Promise<OrgRole>;
    /** Writes one event to the audit log */
    audit(entry: AuditEntry): Promise<void>;
}

/** One workspace an org lets read its library (docs/design/magnetic-market.md, "Library grants and the org's storage") */
export interface LibraryGrant {
    /** The org whose library it is */
    readonly publisher: string;
    /** The workspace that reads it: a person's own or another org's */
    readonly reader: string;
    readonly grantedAt: string;
}

/**
 * An org's library grants and its storage: which workspaces read the org's library beside the public one, and the
 * bytes its byte tier may keep when it was given more than the default. Server settings: the server (`SERVER_ACTOR`)
 * or an owner of the org changes them
 */
export interface OrgLibraryStore {
    /** Lets a workspace read the org's library; granting it again changes nothing */
    grant(actorId: string | typeof SERVER_ACTOR, orgId: string, readerWorkspaceId: string): Promise<void>;
    /** Takes a grant back; one that is not there changes nothing */
    revoke(actorId: string | typeof SERVER_ACTOR, orgId: string, readerWorkspaceId: string): Promise<void>;
    /** The workspaces the org grants its library */
    grants(orgId: string): Promise<LibraryGrant[]>;
    /** The orgs that grant a workspace their library, by org id */
    publishersFor(readerWorkspaceId: string): Promise<string[]>;
    /** The bytes the org may keep; undefined for the default */
    bytes(orgId: string): Promise<number | undefined>;
    /** Sets the bytes the org may keep; null goes back to the default. Server only */
    setBytes(actorId: typeof SERVER_ACTOR, orgId: string, bytes: number | null): Promise<void>;
}

/** The email domains orgs claim, proven by a DNS TXT record */
export interface OrgDomainStore {
    list(actorId: string, orgId: string): Promise<OrgDomain[]>;
    add(actorId: string, orgId: string, typed: string): Promise<OrgDomain>;
    /** Looks the TXT record up; true when the domain is now verified */
    verify(actorId: string, orgId: string, domain: string): Promise<boolean>;
    remove(actorId: string, orgId: string, domain: string): Promise<void>;
    /** The org that verified the domain of an email address */
    orgOfEmail(email: string | undefined): Promise<string | undefined>;
}

/** Each org's policies */
export interface OrgPolicyStore {
    get(orgId: string): Promise<OrgPolicy>;
    /** The policies of each org a person is in, by org id */
    ofMember(userId: string): Promise<Map<string, OrgPolicy>>;
    set(actorId: string | typeof SERVER_ACTOR, orgId: string, change: PolicyChange): Promise<OrgPolicy>;
    /** Removes chats and the state of people who left, past each org's `retentionDays`; how many were removed */
    applyRetention(now?: Date): Promise<number>;
}

/** Each org's own OpenID Connect provider */
export interface OrgSsoStore {
    /** Whether this server can keep an org's provider (it has a secret key) */
    readonly available: boolean;
    get(actorId: string, orgId: string): Promise<OrgSsoSettings | undefined>;
    /** Sets the org's provider; an empty secret keeps the one stored. Owners */
    set(actorId: string, orgId: string, input: { readonly issuer: string; readonly clientId: string; readonly clientSecret: string; readonly enabled: boolean }): Promise<void>;
    /** The org's provider to sign in with, when it has one switched on */
    provider(orgId: string): Promise<OidcProvider | undefined>;
}

/** Each org's own SAML identity provider */
export interface OrgSamlStore {
    get(actorId: string, orgId: string): Promise<OrgSamlSettings | undefined>;
    set(actorId: string, orgId: string, input: OrgSamlInput): Promise<void>;
    provider(orgId: string): Promise<SamlProvider | undefined>;
    /** Reads again each metadata URL due for it */
    refreshDue(): Promise<{ readonly read: number; readonly failed: number }>;
}

/** SAML sign-ins in flight: the request sent, the answer checked, and who it signs in */
export interface SamlSignInStore {
    entityIdOf(orgId: string): string;
    start(orgId: string, provider: SamlProvider, next: string): Promise<{ readonly url: string; readonly key: string }>;
    /** Checks the provider's answer; the id of the request it answers */
    answer(orgId: string, provider: SamlProvider, samlResponse: string | undefined): Promise<string>;
    finish(orgId: string, requestId: string | null, key: string | undefined): Promise<SamlSignedIn>;
}

/** The owner's side of an org's SCIM: turning it on and off, and its token */
export interface OrgScimStore {
    status(actorId: string, orgId: string): Promise<OrgScimStatus | undefined>;
    isOn(orgId: string): Promise<boolean>;
    /** Turns SCIM on; its token */
    enable(actorId: string, orgId: string): Promise<string>;
    replaceToken(actorId: string, orgId: string): Promise<string>;
    disable(actorId: string, orgId: string): Promise<void>;
    accepts(orgId: string, token: string): Promise<boolean>;
}

/** The people and groups an org's identity provider pushes by SCIM */
export interface ScimDirectoryStore {
    listUsers(orgId: string, terms: readonly FilterTerm[], startIndex: number, count: number): Promise<{ readonly rows: ScimUserRow[]; readonly total: number }>;
    user(orgId: string, id: string): Promise<ScimUserRow | undefined>;
    createUser(orgId: string, input: ScimUserInput): Promise<{ readonly row: ScimUserRow; readonly outcome: ScimOutcome }>;
    replaceUser(orgId: string, id: string, input: ScimUserInput): Promise<{ readonly row: ScimUserRow; readonly outcome: ScimOutcome } | undefined>;
    deleteUser(orgId: string, id: string): Promise<ScimOutcome | undefined>;
    listGroups(orgId: string, terms: readonly FilterTerm[], startIndex: number, count: number): Promise<{ readonly rows: ScimGroupRow[]; readonly total: number }>;
    group(orgId: string, id: string): Promise<ScimGroupRow | undefined>;
    membersOf(groupIds: readonly string[]): Promise<Map<string, Array<{ readonly id: string; readonly display: string }>>>;
    createGroup(orgId: string, input: ScimGroupInput): Promise<{ readonly row: ScimGroupRow; readonly outcome: ScimOutcome }>;
    replaceGroup(orgId: string, id: string, input: ScimGroupInput): Promise<{ readonly row: ScimGroupRow; readonly outcome: ScimOutcome } | undefined>;
    deleteGroup(orgId: string, id: string): Promise<ScimOutcome | undefined>;
    /** Links a person who signed in with a verified email to the pushed user of that email */
    signedIn(userId: string, email: string): Promise<string[]>;
}

/** What an org's policies say about signing in */
export interface SignInRuleStore {
    /** Why a sign-in may not go on, or `undefined` */
    refusal(email: string | undefined, viaOrgId?: string): Promise<string | undefined>;
    /** Whether an email given by an org's own provider counts as verified */
    vouches(orgId: string, email: string | undefined): Promise<boolean>;
    /** Joins the person to the orgs that take them, and writes the sign-in to each org's audit log */
    signedIn(user: { readonly id: string; readonly email?: string; readonly emailVerified: boolean }, via: { readonly provider: string; readonly orgId?: string; readonly ip?: string }): Promise<void>;
}

/** One org the server keeps (docs/design/magnetic-orgs-and-invites.md) */
export interface ServerOrg {
    readonly slug: string;
    /** The org's agent budget per UTC month, given when the server makes it */
    readonly monthlyBudget?: number;
    /** The org that holds Magnetic's own pages: their drafts are apps in its workspace (docs/design/magnetic-editable.md) */
    readonly pages?: true;
}

export interface ServerOrgsContext {
    readonly orgs: OrgStore;
    readonly policies: OrgPolicyStore;
    /** Never given an address or a token */
    readonly report: (message: string, fields: Record<string, unknown>) => void;
}

/**
 * Makes each of the server's orgs that is not there yet, with no members and its budget; the
 * policies are the org's own after that. Answers each org, in the order given. Run under a lock when servers share
 * the database
 */
export async function ensureServerOrgs(context: ServerOrgsContext, wanted: readonly ServerOrg[], nameOf: (org: ServerOrg) => string): Promise<Array<Org & { readonly pages?: true }>> {
    const made: Array<Org & { readonly pages?: true }> = [];
    for (const want of wanted) made.push({ ...(await ensure(context, want, nameOf(want))), ...(want.pages === true && { pages: true as const }) });
    return made;
}

/**
 * Invites each admin address as an owner of each org where the address is not a member and has no open invite, and
 * emails the invite when there is a mailer; without one it waits on the admin's Your apps. Run under a lock when
 * servers share the database
 */
export async function inviteServerAdmins(
    context: ServerOrgsContext & { readonly mailer?: ServerMail; readonly origin: string; /** Who the invites come from: the server's name */ readonly inviterName: string },
    orgs: readonly Org[],
    admins: readonly string[]
): Promise<void> {
    for (const org of orgs) {
        for (const email of admins) {
            if (!(await context.orgs.unasked(org.id, email))) continue;
            const invite = await context.orgs.invite(SERVER_ACTOR, org.id, { email, role: 'owner' });
            context.report('Invited an admin to a server org', { org: org.slug });
            if (context.mailer === undefined) continue;
            try {
                await context.mailer.invite({ to: email, orgName: org.name, inviterName: context.inviterName, role: 'owner', link: `${context.origin}/invites/${invite.token}`, expiresAt: invite.expiresAt, language: 'en' });
            } catch (error) {
                context.report('Invite email failed', { org: org.slug, error: error instanceof Error ? error.message : String(error) });
            }
        }
    }
}

async function ensure(context: ServerOrgsContext, want: ServerOrg, name: string): Promise<Org> {
    const found = await context.orgs.bySlug(want.slug);
    if (found !== undefined) return found;
    let org: Org;
    try {
        org = await context.orgs.create(undefined, { name, slug: want.slug });
    } catch (error) {
        // another server made it between the look and the make
        if (error instanceof OrgError && error.status === 409) return (await context.orgs.bySlug(want.slug)) as Org;
        throw error;
    }
    if (want.monthlyBudget !== undefined) await context.policies.set(SERVER_ACTOR, org.id, { monthlyBudget: want.monthlyBudget });
    context.report('Made a server org', { org: org.slug });
    return org;
}

/** What an org holds besides its people, for its owners to keep or move elsewhere */
export interface OrgExport {
    readonly policy: unknown;
    readonly domains: unknown[];
    /** The entries under the org, without links' tokens */
    readonly permissions: unknown[];
    /** The rows of the org's workspace: its parts, each person's state of each app, and its streams (no bytes) */
    readonly workspace: Record<string, unknown>;
    readonly audit: unknown[];
}

/** An org's whole life past its people: exporting it, and deleting it with every row of its workspace */
export interface OrgLifecycleStore {
    exportData(orgId: string, workspaceId: string): Promise<OrgExport>;
    /**
     * In one transaction: deletes every row of the org's workspace, revokes every entry under the org, deletes the org,
     * and writes the deletion to the audit log, which keeps its events. Answers the members it had
     */
    remove(orgId: string, workspaceId: string, actorId: string, detail: Record<string, unknown>): Promise<string[]>;
}
