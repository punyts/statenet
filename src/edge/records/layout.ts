import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { SYSTEM_USER_ID } from '../inspector/constants.js';

/**
 * Where the edge keeps each record in the owners' edge namespaces (docs/design/edge-state.md). Every store reads and
 * writes through `EdgeRecords` by these keys only, so stores that share a collection (an org's members, a person's
 * account) agree on it. A record is a plain JSON object; times are ISO strings; amounts are numbers of dollars.
 *
 * A key is never integer-like and never holds a dot: a UUID is a key as it is; any other text (an email, a domain, an
 * app id that is not a UUID, a pair of ids) goes through `textKey`, a token's hash through `hashKey`.
 *
 * A person's namespace (owner: the user id; their own workspace is the same owner):
 * - `account`: `AccountRecord`
 * - `identities.<textKey(provider\nsubject)>`: `IdentityRecord`
 * - `sessions.<hashKey>`, `deviceLinks.<hashKey>`: `{ createdAt, expiresAt }`
 * - `agentAsks.<hashKey(request)>`: `AgentAskRecord`; `agentTokens.<hashKey(access)>`: `AgentTokenRecord`
 * - `credits.<uuid>`: `CreditRecord`
 * - `shareAnswers.<textKey(appId)>`: `{ appId, answer, answeredAt }`
 * - `editorViews.<textKey(appId\nview)>`: `{ appId, view, value, keptAt }`
 * - `appMoves.<textKey(appId)>`: `{ appId, orgId, copied?, moved, startedAt }`
 * - `spend.<dayKey>`: `{ dollars }`, what the person's agent turns cost that day in every workspace
 *
 * An org's namespace (owner: the org id; its workspace id names the same owner):
 * - `org`: `OrgRecord` (its `workspaceId` included)
 * - `members.<userId>`: `{ role, joinedAt }`
 * - `groups.<groupId>`: `GroupRecord`, members as `members.<userId>: true`, SCIM's as `scimMembers.<scimUserId>: true`
 * - `invites.<inviteId>`: `InviteRecord` (`open` while neither accepted, declined nor expired)
 * - `domains.<textKey(domain)>`: `{ domain, txtToken, createdAt, verifiedAt? }`
 * - `policy`: the org's policy object, with `updatedAt`, `updatedBy?`
 * - `libraryGrants.<reader workspace id>`: `{ publisher, reader, grantedAt, grantedBy? }`, a workspace that reads the org's library
 * - `storage`: `{ bytes, updatedAt }`, the bytes the org's byte tier may keep when the server gave it more than the default
 * - `sso`, `saml`, `scim`: one record each; `samlRequests.<id>`; `scimUsers.<uuid>`: `ScimUserRecord`
 * - `audit.<eventKey()>`: `AuditRecord`, appended only
 *
 * A workspace's records live in its owner's namespace (a person's own, or its org's):
 * - `stamps.<textKey(name)>`: `{ name, value }`
 * - `connections.<uuid>`: `ConnectionRecord`; `oauthStates.<hashKey>`: `{ connectionId, userId, verifier, expiresAt }`;
 *   `hooks.<hookId>`: `{ connectionId, name, check, deliver, secret? }`, a connection's inbound hook (its id is in its URL)
 * - `packs.<textKey(providerRef)>`: `PackRecord`
 * - `usage.<dayKey>.<textKey(userId\nappId)>`: `UsageRecord`, the agent's spend summed by day, person and app
 * - `chats` stay in the `chat_entry` table, which the agent's recall embeds
 *
 * Permissions live in their owner's namespace (the owner a permission is of): `permissions.<uuid>`: `PermissionRecord`.
 *
 * The system owner's namespace (owner 1, `SYSTEM_RECORDS`): `feedback.<uuid>`, `pages.<textKey(name)>`,
 * `samlAssertions.<hashKey>` (a replay cache, `{ expiresAt }`), `admins.<textKey(email)>`: `{ email }`.
 */

/** The owner whose namespace keeps what belongs to no one owner: Magnetic's pages, feedback, the SAML replay cache */
export const SYSTEM_RECORDS = SYSTEM_USER_ID;

/** A text as a record key: `x` and its base64url, so no key is integer-like or holds a dot */
export function textKey(text: string): string {
    return `x${Buffer.from(text, 'utf8').toString('base64url')}`;
}

/** The text a `textKey` holds */
export function keyText(key: string): string {
    return Buffer.from(key.slice(1), 'base64url').toString('utf8');
}

/** A token's hash, as a record key: `k` and the base64url SHA-256 (the hash `sessionKeyOf` makes) */
export function tokenKey(token: string): string {
    return `k${createHash('sha256').update(token).digest('base64url')}`;
}

/** A day as a record key: `d2026-12-22` */
export function dayKey(at: Date): string {
    return `d${at.toISOString().slice(0, 10)}`;
}

/** A key that sorts by the time it was made: an audit event's (`e` + time + a random tail) */
export function eventKey(at: Date = new Date()): string {
    return `e${at.toISOString().replace(/[-:.TZ]/g, '')}${randomUUID().slice(0, 8)}`;
}

export interface AccountRecord {
    readonly name: string;
    readonly email?: string;
    readonly emailVerified: boolean;
    readonly picture?: string;
    readonly createdAt: string;
}

export interface IdentityRecord {
    readonly provider: string;
    readonly subject: string;
    readonly orgId?: string;
    readonly createdAt: string;
}

export interface AgentAskRecord {
    readonly codeHash?: string;
    readonly sessionHash: string;
    readonly challenge: string;
    readonly redirectUri: string;
    readonly state: string;
    readonly expiresAt: string;
}

export interface AgentTokenRecord {
    readonly refreshHash: string;
    readonly agentId: string;
    readonly sessionHash: string;
    readonly createdAt: string;
    readonly accessExpiresAt: string;
    readonly refreshExpiresAt: string;
}

export interface CreditRecord {
    readonly kind: 'payment' | 'refund' | 'gift';
    readonly dollars: number;
    readonly provider: string;
    readonly providerRef: string;
    readonly paymentIntent?: string;
    readonly at: string;
    readonly note?: string;
    readonly givenBy?: string;
}

export interface OrgRecord {
    readonly slug: string;
    readonly name: string;
    readonly workspaceId: string;
    readonly createdBy?: string;
    readonly createdAt: string;
}

export interface GroupRecord {
    readonly name: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly scim?: true;
    readonly externalId?: string;
    readonly members?: Readonly<Record<string, true>>;
    readonly scimMembers?: Readonly<Record<string, true>>;
}

export interface InviteRecord {
    readonly email: string;
    readonly role: string;
    readonly groups: readonly string[];
    readonly tokenHash: string;
    readonly createdBy?: string;
    readonly createdAt: string;
    readonly expiresAt: string;
    readonly open: boolean;
    readonly acceptedAt?: string;
    readonly acceptedBy?: string;
    readonly declinedAt?: string;
}

export interface ScimUserRecord {
    readonly externalId?: string;
    readonly userName: string;
    readonly email: string;
    readonly displayName?: string;
    readonly givenName?: string;
    readonly familyName?: string;
    readonly active: boolean;
    readonly userId?: string;
    /** Active and not yet linked to a person: what the `scim-email` lookup finds */
    readonly unlinked: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
}

export interface AuditRecord {
    readonly workspaceId?: string;
    readonly actorId?: string;
    readonly action: string;
    readonly targetKind?: string;
    readonly targetId?: string;
    readonly detail: Readonly<Record<string, unknown>>;
    readonly ip?: string;
    readonly at: string;
}

export interface ConnectionRecord {
    readonly name: string;
    readonly baseUrl: string;
    readonly auth: unknown;
    /** Sealed with the server's key */
    readonly secrets?: string;
    readonly endpoints: readonly unknown[];
    readonly headers?: unknown;
    /** A person's own connection: their user id */
    readonly person?: string;
    readonly template?: string;
    readonly createdBy: string;
    readonly createdAt: string;
    readonly updatedAt: string;
}

export interface PackRecord {
    readonly pack: string;
    readonly licence: 'sale' | 'lease';
    readonly provider: string;
    readonly providerRef: string;
    readonly subscription?: string;
    readonly paymentIntent?: string;
    readonly boughtBy?: string;
    readonly at: string;
    readonly endedAt?: string;
}

export interface UsageRecord {
    readonly userId: string;
    readonly appId?: string;
    readonly requests: number;
    readonly dollars: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheCreationInputTokens: number;
    readonly cacheReadInputTokens: number;
    readonly webSearches: number;
}

export interface PermissionRecord {
    readonly pattern: string;
    readonly subject: string;
    readonly rights: readonly string[];
    readonly parent?: string;
    readonly kind: string;
    readonly madeBy?: string;
    readonly createdAt: string;
    readonly until?: string;
    readonly revokedAt?: string;
    readonly revokedBy?: string;
    readonly token?: string;
    readonly label?: string;
    readonly lastUsedAt?: string;
    readonly requestDays?: number;
}
