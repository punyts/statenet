import type { OrgRole } from './orgs.js';

/** An owner found by its number: a person or an org */
export interface NumberedOwner {
    readonly number: string;
    readonly id: string;
    readonly name: string;
}

/** A workspace or a person ids name, as a page shows them */
export interface Principal {
    readonly id: string;
    readonly name: string;
    readonly email?: string;
    /** An org's workspace */
    readonly org?: true;
}

/**
 * Who is who across the edge's tables: orgs and their workspaces, members, groups and people, read together. Each
 * answer is what a page or a check needs, so callers never join the tables themselves
 */
export interface EdgeDirectory {
    /** The org of an org workspace with its number, and the role of `userId` in it when given and a member */
    orgOfWorkspace(workspaceId: string, userId?: string): Promise<{ readonly orgId: string; readonly number: string; readonly role?: OrgRole } | undefined>;
    /** The workspaces of the orgs a person is in, with their role, oldest first */
    orgWorkspacesOf(userId: string): Promise<Array<{ readonly workspaceId: string; readonly orgId: string; readonly role: OrgRole }>>;
    /** People by their owner numbers */
    peopleByNumber(numbers: readonly string[]): Promise<NumberedOwner[]>;
    /** Orgs by their owner numbers */
    orgsByNumber(numbers: readonly string[]): Promise<NumberedOwner[]>;
    /** Group names by group id */
    groupNames(ids: readonly string[]): Promise<Map<string, string>>;
    /** The owner number of a member of an org */
    memberNumber(orgId: string, userId: string): Promise<string | undefined>;
    /** The name of a member of an org */
    memberName(orgId: string, userId: string): Promise<string | undefined>;
    isMember(orgId: string, userId: string): Promise<boolean>;
    hasGroup(orgId: string, groupId: string): Promise<boolean>;
    /** Whether a person is an owner or admin of an org with one of these numbers */
    administers(userId: string, orgNumbers: readonly string[]): Promise<boolean>;
    /** Who ids name: an org's workspace (its org's name) first, else a person (their name and email); ids not found are left out */
    principals(ids: readonly string[]): Promise<Map<string, Principal>>;
    /** The person who first verified an email address */
    verifiedPerson(email: string): Promise<{ readonly id: string; readonly name: string; readonly email: string } | undefined>;
}
