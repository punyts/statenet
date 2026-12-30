import type { AuditEntry, OrgRole } from './orgs.js';

export const RIGHTS = ['read', 'request', 'write', 'share', 'add'] as const;
export type Right = (typeof RIGHTS)[number];

/** What an entry stands for in Magnetic's pages; the check never reads it */
export type PermissionKind =
    | 'access.view'
    | 'access.use'
    | 'access.edit'
    | 'access.manage'
    | 'open'
    | 'creator'
    | 'admins'
    | 'link.view'
    | 'link.use'
    | 'link.remix'
    | 'opened'
    | 'share'
    | 'passed'
    | 'org-read'
    | 'bound'
    /** A right to change a dataset, its records or its fields, given on the Data page (docs/design/statenet-record-field-rights.md) */
    | 'data'
    /** Whoever added a record writes it (docs/design/statenet-record-field-rights.md) */
    | 'created'
    /** The org's members read its team defaults of its apps (`$.defaults`, docs/design/instance-layers-and-history.md) */
    | 'defaults';

/** The longest chain of entries passed on, the owner's own included (state-sync's `MAX_GRANT_DEPTH`) */
export const MAX_DEPTH = 8;

/** One permission entry (docs/design/statenet-permissions.md, "An entry") */
export interface Permission {
    readonly id: string;
    /** The owner number whose tree the pattern is under */
    readonly owner: string;
    readonly pattern: string;
    readonly subject: string;
    readonly rights: readonly Right[];
    readonly parent?: string;
    readonly kind: PermissionKind;
    /** The person who made it; for an opened link, who opened it */
    readonly madeBy?: string;
    readonly createdAt: string;
    readonly until?: string;
    readonly revokedAt?: string;
    readonly revokedBy?: string;
    /** A link's token */
    readonly token?: string;
    /** The app's name when a link was made */
    readonly label?: string;
    readonly lastUsedAt?: string;
    /** How long a request made with it waits for a decision, in days (1 to 30), for an entry with `request` */
    readonly requestDays?: number;
}

export interface MakeInput {
    readonly id?: string;
    readonly owner: string;
    readonly pattern: string;
    readonly subject: string;
    readonly rights: readonly Right[];
    readonly kind: PermissionKind;
    readonly parent?: string;
    readonly madeBy?: string;
    readonly until?: Date;
    readonly token?: string;
    readonly label?: string;
    readonly requestDays?: number;
}

/** Why an entry could not be made; the caller turns it into its own error */
export class PermissionError extends Error {
    constructor(
        readonly status: 400 | 403 | 404,
        message: string
    ) {
        super(message);
    }
}

/** The pattern of an app under its owner: its definition and the owner's own state of it */
export const appPattern = (appId: string): string => `$.instance.${appId.toLowerCase()}`;
/** The subject of an owner (a person or an org) by its number */
export const ownerSubject = (number: string): string => `owner:${number}`;
/** The subject of an org's members, or of its members with at least a role */
export const membersSubject = (orgNumber: string, role?: OrgRole): string => (role === undefined ? `members:${orgNumber}` : `members:${orgNumber}.${role}`);
/** The subject of an org's group */
export const groupSubject = (orgNumber: string, groupId: string): string => `group:${orgNumber}.${groupId}`;
/** The subject of whoever opens a link */
export const linkSubject = (id: string): string => `link:${id}`;

/** Who a person is to the table: their own number, the orgs they act for, their memberships, roles and groups */
export interface Holder {
    readonly userId: string;
    readonly number: string;
    readonly subjects: readonly string[];
    /** The subjects that are an org a person acts for, by the org's number: they count only outside the org's own tree */
    readonly orgSubjects: ReadonlyMap<string, string>;
}

/** Which entries a read or a revoke takes; every field given must match */
export interface PermissionFilter {
    readonly owner?: string;
    readonly pattern?: string;
    /** Only entries on an owner's datasets (`$.data.…`) */
    readonly datasets?: boolean;
    readonly subject?: string;
    readonly kinds?: readonly PermissionKind[];
    readonly madeBy?: string;
    /** Only entries that give this right */
    readonly right?: Right;
    /** Only entries not revoked */
    readonly live?: boolean;
    /** Only entries not revoked and not past their `until` at this time */
    readonly holdingAt?: Date;
    /** Newest first; otherwise in no set order */
    readonly newestFirst?: boolean;
    readonly limit?: number;
}

/** The kinds of entry that give a person access to an app of an org */
export const ACCESS_KINDS: readonly PermissionKind[] = ['access.view', 'access.use', 'access.edit', 'access.manage'];

/**
 * The permission table (docs/design/statenet-permissions.md): every right given is an entry, and `allows` is the one
 * check. An entry passed on is never wider than its parent, revoking one revokes everything passed on from it, and none
 * is ever deleted
 */
export interface PermissionStore {
    /** The same table with its clock at `now`: entries are made, revoked and checked at that time */
    at(now: Date): PermissionStore;
    /** Runs `work` in one transaction, with the table bound to it */
    transaction<T>(work: (table: PermissionStore) => Promise<T>): Promise<T>;
    /** The owner number of a person, an org, or a workspace (its owner's) by id */
    numberOf(id: string): Promise<string | undefined>;
    /** The workspace that is an owner number's tree */
    workspaceOf(number: string): Promise<string | undefined>;
    get(id: string): Promise<Permission | undefined>;
    /** Which of these entries are revoked */
    revokedAmong(ids: readonly string[]): Promise<ReadonlySet<string>>;
    /** The ids of the entries revoked after a time */
    revokedSince(since: Date): Promise<string[]>;
    /** The entries a filter takes */
    held(filter: PermissionFilter): Promise<Permission[]>;
    /**
     * The entries under an owner's tree and the ones a person made, newest first, without the ones that come with an
     * org or an app (`admins`, `creator`, `bound`); at most 500
     */
    sharedBy(owner: string, userId: string): Promise<Permission[]>;
    /** Makes an entry; one passed on is checked against its chain and never wider than its parent */
    make(input: MakeInput): Promise<Permission>;
    /** Revokes an entry and everything passed on from it that still holds; the ids revoked */
    revoke(id: string, by: string | undefined): Promise<string[]>;
    /** Revokes every live entry a filter takes, with everything passed on from them; the ids revoked */
    revokeAll(filter: PermissionFilter, by: string | undefined): Promise<string[]>;
    /** Revokes a person's `bound` entries under an owner unless they still hold access to its apps; the ids revoked */
    endBound(owner: string, subject: string, by: string | undefined): Promise<string[]>;
    /** Sets how long requests wait on the live `bound` entries of a pattern */
    setRequestDays(owner: string, pattern: string, days: number): Promise<void>;
    /** Gives whoever made an app its management (a `creator` entry), once */
    ensureCreator(owner: string, pattern: string, userId: string): Promise<void>;
    /** An entry and its ancestors, the entry first */
    chain(id: string): Promise<Permission[]>;
    /** Who a person is to the table */
    holder(userId: string): Promise<Holder | undefined>;
    /** The entries that give a person something at a path of an owner's tree now */
    holding(holder: Holder, owner: string, path: string): Promise<Permission[]>;
    /** The owner holds everything; anyone else needs an entry that holds */
    allows(userId: string, owner: string, path: string, right: Right): Promise<boolean>;
    /** Records that an entry was used to sign a token */
    used(id: string): Promise<void>;
    /** Writes one event to the org's audit log, in the table's transaction when it is in one */
    audit(entry: AuditEntry): Promise<void>;
}
