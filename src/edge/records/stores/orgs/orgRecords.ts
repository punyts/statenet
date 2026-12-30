import { createHash } from 'node:crypto';
import type { JsonValue } from '@punyts/state-sync';
import type { JsonObject } from '../../lookups.js';
import type { AccountRecord, GroupRecord, InviteRecord, OrgRecord, ScimUserRecord } from '../../layout.js';
import { collection, pathOf, recordAt } from '../../records.js';
import type { EdgeChange, EdgeRecords, EdgeWrite } from '../../records.js';
import { auditWrite } from '../../audit.js';
import { partyWrite } from '../accounts/Parties.js';
import { ACCESS_KINDS, membersSubject, ownerSubject } from '../../../stores/permissions.js';
import type { PermissionStore } from '../../../stores/permissions.js';
import { atLeast, ORG_ROLE_RANK, OrgError } from '../../../stores/orgs.js';
import type { AuditEntry, Org, OrgRole } from '../../../stores/orgs.js';

/*
 * What the org stores share: the records of an org's namespace (docs/design/edge-state.md; where each lives is in
 * layout.ts), a draft that keeps the writes of one change, and the checks every change makes
 */

/** `members.<userId>` */
export interface MemberRecord {
    readonly role: OrgRole;
    readonly joinedAt: string;
}

/** `domains.<textKey(domain)>` */
export interface DomainRecord {
    readonly domain: string;
    readonly txtToken: string;
    readonly createdAt: string;
    readonly verifiedAt?: string;
}

/** `sso`: the org's OpenID Connect provider; the secret sealed with the server's key */
export interface SsoRecord {
    readonly issuer: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly enabled: boolean;
    readonly updatedBy?: string;
    readonly updatedAt: string;
}

/** `saml`: the org's SAML provider, its metadata as last read */
export interface SamlRecord {
    readonly metadataUrl?: string;
    readonly metadataXml: string;
    readonly entityId: string;
    readonly ssoUrl: string;
    readonly certificates: readonly string[];
    readonly emailAttribute?: string;
    readonly enabled: boolean;
    readonly fetchedAt?: string;
    readonly fetchError?: string;
    readonly updatedBy?: string;
    readonly updatedAt: string;
}

/** `scim`: SCIM is on; only the hash of its token is kept */
export interface ScimRecord {
    readonly tokenHash: string;
    readonly createdBy?: string;
    readonly createdAt: string;
    readonly lastUsedAt?: string;
}

/** `samlRequests.<id>`: a sign-in sent to the org's provider, until it is finished or expires */
export interface SamlRequestRecord {
    readonly browserHash: string;
    readonly next: string;
    readonly expiresAt: string;
    readonly answeredAt?: string;
    readonly subject?: string;
    readonly profile?: { readonly name: string; readonly email?: string };
}

/** The SHA-256 of a token, base64url: what is kept of an invite's, SCIM's or a browser's key */
export const hashOf = (token: string): string => createHash('sha256').update(token).digest('base64url');

/** A record as a value to write: a plain object whose optional fields are left out, never undefined */
export const asJson = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The writes of one change, applied to the records as they are made, so each step of a change reads what the steps
 * before it wrote
 */
export class Draft {
    private readonly writes: EdgeWrite[] = [];
    /** The people a change took out of the org: their permissions are revoked once it is written */
    readonly dropped: string[] = [];

    constructor(
        readonly records: JsonObject,
        readonly now: Date
    ) {}

    set(value: JsonValue | object, ...keys: readonly string[]): void {
        const json = asJson(value);
        let level = this.records as Record<string, JsonValue>;
        for (const key of keys.slice(0, -1)) {
            const child = level[key];
            if (typeof child !== 'object' || child === null || Array.isArray(child)) level[key] = {};
            level = level[key] as Record<string, JsonValue>;
        }
        level[keys[keys.length - 1] as string] = structuredClone(json);
        this.writes.push({ path: pathOf(...keys), op: 'set', value: json });
    }

    remove(...keys: readonly string[]): void {
        const parent = recordAt(this.records, ...keys.slice(0, -1));
        const last = keys[keys.length - 1] as string;
        if (typeof parent !== 'object' || parent === null || Array.isArray(parent) || !(last in parent)) return;
        delete (parent as Record<string, JsonValue>)[last];
        this.writes.push({ path: pathOf(...keys), op: 'delete' });
    }

    audit(entry: AuditEntry): void {
        const write = auditWrite(entry, this.now);
        this.set(write.value as JsonValue, ...write.path.split('.').slice(1));
    }

    done<T>(result: T): EdgeChange<T> {
        return { writes: this.writes, result };
    }
}

/** The org record of an org's namespace; undefined when the namespace is no org's, or is named by its workspace id */
export function orgIn(records: JsonObject, orgId: string): OrgRecord | undefined {
    const org = recordAt(records, 'org') as OrgRecord | undefined;
    return org === undefined || typeof org.slug !== 'string' || org.workspaceId === orgId ? undefined : org;
}

/** An org record as the stores answer it */
export const orgOf = (orgId: string, org: OrgRecord): Org => ({ id: orgId, slug: org.slug, name: org.name, workspaceId: org.workspaceId, createdAt: org.createdAt });

export const membersIn = (records: JsonObject): Record<string, MemberRecord> => collection(records, 'members') as unknown as Record<string, MemberRecord>;
export const groupsIn = (records: JsonObject): Record<string, GroupRecord> => collection(records, 'groups') as unknown as Record<string, GroupRecord>;
export const invitesIn = (records: JsonObject): Record<string, InviteRecord> => collection(records, 'invites') as unknown as Record<string, InviteRecord>;
export const domainsIn = (records: JsonObject): Record<string, DomainRecord> => collection(records, 'domains') as unknown as Record<string, DomainRecord>;
export const scimUsersIn = (records: JsonObject): Record<string, ScimUserRecord> => collection(records, 'scimUsers') as unknown as Record<string, ScimUserRecord>;
export const scimIn = (records: JsonObject): ScimRecord | undefined => recordAt(records, 'scim') as ScimRecord | undefined;

/** A person's role in the org whose records these are */
export const roleIn = (records: JsonObject, userId: string): OrgRole | undefined => membersIn(records)[userId]?.role;

/** Refuses a person whose role in the org is below `least` (or who is not in it) */
export function requireIn(records: JsonObject, userId: string, least: OrgRole): OrgRole {
    const role = roleIn(records, userId);
    if (role === undefined) throw new OrgError(404, 'No such org.');
    if (!atLeast(role, least)) throw new OrgError(403, 'Your role in the org does not allow this.');
    return role;
}

/** Admins change builders and members; owners change anyone; nobody else changes anyone */
export function mayChange(actor: OrgRole | undefined, current: OrgRole, next: OrgRole): void {
    if (actor === undefined) throw new OrgError(404, 'No such org.');
    if (actor === 'owner') return;
    if (actor === 'admin' && ORG_ROLE_RANK[current] < ORG_ROLE_RANK.admin && ORG_ROLE_RANK[next] < ORG_ROLE_RANK.admin) return;
    throw new OrgError(403, 'Your role in the org does not allow this.');
}

/** Whether an owner other than `leaving` stays */
export const anotherOwner = (records: JsonObject, leaving: string): boolean => Object.entries(membersIn(records)).some(([userId, member]) => userId !== leaving && member.role === 'owner');

/** Whether the org's SCIM provisioning holds a member (SCIM is on, and their pushed user is active) */
export function scimHolds(records: JsonObject, userId: string): boolean {
    return scimIn(records) !== undefined && Object.values(scimUsersIn(records)).some((user) => user.userId === userId && user.active);
}

/** Gives a person who joins the org a party in its workspace, kept after they leave (docs/design/stateui-hard-ip-gaps.md, G1) */
export function joinParty(draft: Draft, userId: string): void {
    const write = partyWrite(draft.records, userId, draft.now);
    if (write !== undefined) draft.set(write.value, ...write.keys);
}

/** Takes a member out of the org in a draft: their groups' membership and the membership; their permissions go after */
export function dropMember(draft: Draft, userId: string): void {
    for (const [groupId, group] of Object.entries(groupsIn(draft.records))) if (group.members?.[userId] === true) draft.remove('groups', groupId, 'members', userId);
    draft.remove('members', userId);
    draft.dropped.push(userId);
}

/**
 * Revokes what membership gave a person who left an org: the app access given to them there, their `bound` entries on
 * its datasets unless a link they opened still gives them an app, and the org's read of their state
 */
export async function revokeMember(permissions: PermissionStore, orgId: string, userId: string): Promise<void> {
    const [org, user] = [await permissions.numberOf(orgId), await permissions.numberOf(userId)];
    if (org === undefined || user === undefined) return;
    await permissions.revokeAll({ owner: org, subject: ownerSubject(user), kinds: ACCESS_KINDS, live: true }, undefined);
    // membership gave them the org's apps with no entry of its own
    await permissions.endBound(org, ownerSubject(user), undefined);
    // The org reads a member's state only while they are one
    await permissions.revokeAll({ owner: user, subject: membersSubject(org, 'admin'), kinds: ['org-read'], live: true }, undefined);
}

/** A person's account record, from their own namespace */
export async function accountOf(records: EdgeRecords, userId: string): Promise<AccountRecord | undefined> {
    const account = recordAt(await records.read(userId), 'account') as AccountRecord | undefined;
    return account === undefined || typeof account.name !== 'string' ? undefined : account;
}

/** The verified email of a person, lower case; undefined when they have none */
export async function verifiedEmailOf(records: EdgeRecords, userId: string): Promise<string | undefined> {
    const account = await accountOf(records, userId);
    return account?.email !== undefined && account.emailVerified ? account.email.toLowerCase() : undefined;
}

/** The record key that ends a lookup hit's path (`$.invites.<id>` gives `<id>`) */
export const keyOfPath = (path: string): string => path.slice(path.lastIndexOf('.') + 1);
