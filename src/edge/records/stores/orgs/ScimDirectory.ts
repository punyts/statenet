import { randomUUID } from 'node:crypto';
import type { JsonObject } from '../../lookups.js';
import type { GroupRecord, ScimUserRecord } from '../../layout.js';
import type { EdgeRecords } from '../../records.js';
import { ACCESS_KINDS, groupSubject } from '../../../stores/permissions.js';
import type { PermissionStore } from '../../../stores/permissions.js';
import type { FilterTerm } from '../../../scim/filter.js';
import { ScimError } from '../../../scim/schemas.js';
import type { ScimGroupInput, ScimGroupRow, ScimUserInput, ScimUserRow } from '../../../scim/schemas.js';
import type { OrgDomainStore, ScimDirectoryStore, ScimOutcome } from '../../../stores/orgs.js';
import { anotherOwner, Draft, dropMember, joinParty, groupsIn, keyOfPath, membersIn, orgIn, revokeMember, roleIn, scimIn, scimUsersIn, UUID } from './orgRecords.js';

/*
 * SCIM provisioning per org (docs/design/magnetic-scim.md): the org's identity provider pushes people and groups.
 * Nobody gets an account by SCIM: a pushed person is held by email until they sign in. Pushed groups are the
 * provider's. Deactivating or deleting a person removes them from the org
 */

const NOTHING: ScimOutcome = { removed: [], regrouped: [] };

const lower = (value: string | boolean): string => String(value).toLowerCase();

/** How each filter attribute of a User compares */
const USER_FILTERS: Readonly<Record<string, (id: string, user: ScimUserRecord, value: string | boolean) => boolean>> = {
    username: (_, user, value) => user.userName.toLowerCase() === lower(value),
    externalid: (_, user, value) => user.externalId === String(value),
    'emails.value': (_, user, value) => user.email.toLowerCase() === lower(value),
    emails: (_, user, value) => user.email.toLowerCase() === lower(value),
    id: (id, _, value) => id === String(value),
    displayname: (_, user, value) => user.displayName === String(value),
    active: (_, user, value) => String(user.active) === lower(value)
};

/** How each filter attribute of a Group compares */
const GROUP_FILTERS: Readonly<Record<string, (id: string, group: GroupRecord, value: string | boolean) => boolean>> = {
    displayname: (_, group, value) => group.name.toLowerCase() === lower(value),
    externalid: (_, group, value) => group.externalId === String(value),
    id: (id, _, value) => id === String(value),
    'members.value': (_, group, value) => group.scimMembers?.[String(value)] === true
};

/** The test of a filter: every term must hold. Refuses an attribute it cannot filter on */
function matcher<T>(terms: readonly FilterTerm[], filters: Readonly<Record<string, (id: string, record: T, value: string | boolean) => boolean>>): (id: string, record: T) => boolean {
    const tests = terms.map((term) => {
        const test = filters[term.attribute];
        if (test === undefined) throw new ScimError(400, `Filtering on ${term.attribute} is not supported.`, 'invalidFilter');
        return (id: string, record: T): boolean => test(id, record, term.value);
    });
    return (id, record) => tests.every((test) => test(id, record));
}

const byCreated = <T extends { readonly createdAt: string }>([a, x]: readonly [string, T], [b, y]: readonly [string, T]): number =>
    x.createdAt === y.createdAt ? (a < b ? -1 : a > b ? 1 : 0) : x.createdAt < y.createdAt ? -1 : 1;

const userRowOf = (id: string, user: ScimUserRecord): ScimUserRow => ({
    id,
    external_id: user.externalId ?? null,
    user_name: user.userName,
    email: user.email,
    display_name: user.displayName ?? null,
    given_name: user.givenName ?? null,
    family_name: user.familyName ?? null,
    active: user.active,
    created_at: new Date(user.createdAt),
    updated_at: new Date(user.updatedAt)
});

const groupRowOf = (id: string, group: GroupRecord): ScimGroupRow => ({ id, name: group.name, external_id: group.externalId ?? null, created_at: new Date(group.createdAt), updated_at: new Date(group.updatedAt) });

/** The pushed user as written: `unlinked` while active and held, which the `scim-email` lookup finds */
function userRecord(user: Omit<ScimUserRecord, 'unlinked'>): ScimUserRecord {
    return { ...user, unlinked: user.active && user.userId === undefined };
}

/**
 * The org's people and groups as its identity provider pushes them (`scimUsers.<id>` and the `groups` marked `scim`,
 * their pushed members as `scimMembers`), and what that does to the org: linking a person to their account, making and
 * ending their membership, and keeping pushed groups' members. Each change is one change of the org's records, audited
 * with `via: 'scim'`; the permissions of people it takes out of the org are revoked once it is written
 */
export class ScimDirectory implements ScimDirectoryStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly domains: Pick<OrgDomainStore, 'orgOfEmail'>,
        private readonly permissions: PermissionStore,
        private readonly now: () => Date = () => new Date()
    ) {}

    async listUsers(orgId: string, terms: readonly FilterTerm[], startIndex: number, count: number): Promise<{ readonly rows: ScimUserRow[]; readonly total: number }> {
        const matches = matcher(terms, USER_FILTERS);
        const found = Object.entries(scimUsersIn(await this.orgRecords(orgId)))
            .filter(([id, user]) => matches(id, user))
            .sort(byCreated);
        return { rows: count === 0 ? [] : found.slice(startIndex - 1, startIndex - 1 + count).map(([id, user]) => userRowOf(id, user)), total: found.length };
    }

    async user(orgId: string, id: string): Promise<ScimUserRow | undefined> {
        if (!UUID.test(id)) return undefined;
        const user = scimUsersIn(await this.orgRecords(orgId))[id];
        return user === undefined ? undefined : userRowOf(id, user);
    }

    async createUser(orgId: string, input: ScimUserInput): Promise<{ readonly row: ScimUserRow; readonly outcome: ScimOutcome }> {
        await this.atOrgDomain(orgId, input.email);
        const id = randomUUID();
        const linkable = await this.verifiedOwners(input.email);
        return this.changeOrg(orgId, (draft) => {
            uniqueUser(draft.records, id, input);
            const at = draft.now.toISOString();
            draft.set(userRecord({ ...inputFields(input), createdAt: at, updatedAt: at }), 'scimUsers', id);
            draft.audit({ orgId, action: 'scim.user_pushed', targetKind: 'scim_user', targetId: id, detail: { via: 'scim', active: input.active } });
            const outcome = settle(draft, orgId, id, linkable);
            return { row: userRowOf(id, scimUsersIn(draft.records)[id] as ScimUserRecord), outcome };
        });
    }

    /** Replaces what is kept of a user (PUT, and PATCH after its operations) */
    async replaceUser(orgId: string, id: string, input: ScimUserInput): Promise<{ readonly row: ScimUserRow; readonly outcome: ScimOutcome } | undefined> {
        if (!UUID.test(id)) return undefined;
        await this.atOrgDomain(orgId, input.email);
        const linkable = await this.verifiedOwners(input.email);
        return this.changeOrg(orgId, (draft) => {
            const before = scimUsersIn(draft.records)[id];
            if (before === undefined) return undefined;
            uniqueUser(draft.records, id, input);
            draft.set(userRecord({ ...inputFields(input), ...(before.userId !== undefined && { userId: before.userId }), createdAt: before.createdAt, updatedAt: draft.now.toISOString() }), 'scimUsers', id);
            draft.audit({ orgId, action: 'scim.user_changed', targetKind: 'scim_user', targetId: id, detail: { via: 'scim', ...(before.active !== input.active && { active: input.active }), ...(before.email !== input.email && { email: 'changed' }) } });
            const outcome = settle(draft, orgId, id, linkable);
            return { row: userRowOf(id, scimUsersIn(draft.records)[id] as ScimUserRecord), outcome };
        });
    }

    /** Deletes a pushed user, removing their account from the org; `undefined` when there is none */
    async deleteUser(orgId: string, id: string): Promise<ScimOutcome | undefined> {
        if (!UUID.test(id)) return undefined;
        return this.changeOrg(orgId, (draft) => {
            const user = scimUsersIn(draft.records)[id];
            if (user === undefined) return undefined;
            const removed = user.userId === undefined ? [] : removeMember(draft, orgId, user.userId);
            draft.remove('scimUsers', id);
            for (const [groupId, group] of Object.entries(groupsIn(draft.records))) if (group.scimMembers?.[id] === true) draft.remove('groups', groupId, 'scimMembers', id);
            draft.audit({ orgId, action: 'scim.user_deleted', targetKind: 'scim_user', targetId: id, detail: { via: 'scim' } });
            return { removed, regrouped: [] };
        });
    }

    async listGroups(orgId: string, terms: readonly FilterTerm[], startIndex: number, count: number): Promise<{ readonly rows: ScimGroupRow[]; readonly total: number }> {
        const matches = matcher(terms, GROUP_FILTERS);
        const found = Object.entries(groupsIn(await this.orgRecords(orgId)))
            .filter(([id, group]) => group.scim === true && matches(id, group))
            .sort(byCreated);
        return { rows: count === 0 ? [] : found.slice(startIndex - 1, startIndex - 1 + count).map(([id, group]) => groupRowOf(id, group)), total: found.length };
    }

    async group(orgId: string, id: string): Promise<ScimGroupRow | undefined> {
        if (!UUID.test(id)) return undefined;
        const group = groupsIn(await this.orgRecords(orgId))[id];
        return group?.scim === true ? groupRowOf(id, group) : undefined;
    }

    /** The pushed members of groups, by group id: their SCIM ids and the names to show */
    async membersOf(groupIds: readonly string[]): Promise<Map<string, Array<{ readonly id: string; readonly display: string }>>> {
        const members = new Map<string, Array<{ readonly id: string; readonly display: string }>>(groupIds.map((id) => [id, []]));
        const orgs = new Map<string, JsonObject>();
        for (const groupId of groupIds) {
            const hit = (await this.records.find('org-group', groupId))[0];
            if (hit === undefined) continue;
            let records = orgs.get(hit.owner);
            if (records === undefined) {
                records = await this.records.read(hit.owner);
                orgs.set(hit.owner, records);
            }
            const users = scimUsersIn(records);
            const listed = Object.keys(groupsIn(records)[keyOfPath(hit.path)]?.scimMembers ?? {})
                .filter((id) => users[id] !== undefined)
                .map((id) => [id, users[id] as ScimUserRecord] as const)
                .sort(byCreated)
                .map(([id, user]) => ({ id, display: user.displayName ?? user.userName }));
            members.set(groupId, listed);
        }
        return members;
    }

    async createGroup(orgId: string, input: ScimGroupInput): Promise<{ readonly row: ScimGroupRow; readonly outcome: ScimOutcome }> {
        const id = randomUUID();
        return this.changeOrg(orgId, (draft) => {
            uniqueGroup(draft.records, id, input.displayName);
            const at = draft.now.toISOString();
            draft.set({ name: input.displayName, createdAt: at, updatedAt: at, scim: true, ...(input.externalId !== undefined && { externalId: input.externalId }) }, 'groups', id);
            const regrouped = setMembers(draft, id, input.members);
            draft.audit({ orgId, action: 'scim.group_pushed', targetKind: 'group', targetId: id, detail: { via: 'scim', members: input.members.length } });
            return { row: groupRowOf(id, groupsIn(draft.records)[id] as GroupRecord), outcome: { removed: [], regrouped } };
        });
    }

    /** Replaces a pushed group's name and members (PUT, and PATCH after its operations) */
    async replaceGroup(orgId: string, id: string, input: ScimGroupInput): Promise<{ readonly row: ScimGroupRow; readonly outcome: ScimOutcome } | undefined> {
        if (!UUID.test(id)) return undefined;
        return this.changeOrg(orgId, (draft) => {
            const before = groupsIn(draft.records)[id];
            if (before === undefined || before.scim !== true) return undefined;
            uniqueGroup(draft.records, id, input.displayName);
            const { externalId: _, ...kept } = before;
            draft.set({ ...kept, name: input.displayName, ...(input.externalId !== undefined && { externalId: input.externalId }), updatedAt: draft.now.toISOString() }, 'groups', id);
            const regrouped = setMembers(draft, id, input.members);
            draft.audit({ orgId, action: 'scim.group_changed', targetKind: 'group', targetId: id, detail: { via: 'scim', ...(before.name !== input.displayName && { renamed: true }), members: input.members.length, left: regrouped.length } });
            return { row: groupRowOf(id, groupsIn(draft.records)[id] as GroupRecord), outcome: { removed: [], regrouped } };
        });
    }

    /** Deletes a pushed group and the app access given to it */
    async deleteGroup(orgId: string, id: string): Promise<ScimOutcome | undefined> {
        if (!UUID.test(id)) return undefined;
        const outcome = await this.changeOrg(orgId, (draft) => {
            const group = groupsIn(draft.records)[id];
            if (group === undefined || group.scim !== true) return undefined;
            draft.remove('groups', id);
            draft.audit({ orgId, action: 'scim.group_deleted', targetKind: 'group', targetId: id, detail: { via: 'scim' } });
            return { removed: [], regrouped: Object.keys(group.members ?? {}) };
        });
        if (outcome === undefined) return undefined;
        const permissions = this.permissions.at(this.now());
        const number = await permissions.numberOf(orgId);
        if (number !== undefined) await permissions.revokeAll({ owner: number, subject: groupSubject(number, id), kinds: ACCESS_KINDS, live: true }, undefined);
        return outcome;
    }

    /**
     * After a sign-in with a verified email: links the people pushed with that email, while active and held, to the
     * account, at each org whose verified domain it is, and makes them members with their pushed groups. The orgs they
     * joined
     */
    async signedIn(userId: string, email: string): Promise<string[]> {
        const address = email.toLowerCase();
        const orgs = [...new Set((await this.records.find('scim-email', address)).map((hit) => hit.owner))];
        const joined: string[] = [];
        for (const orgId of orgs) {
            if ((await this.domains.orgOfEmail(email)) !== orgId) continue;
            const linked = await this.changeOrg(orgId, (draft) => {
                if (scimIn(draft.records) === undefined) return false;
                const users = scimUsersIn(draft.records);
                const held = Object.entries(users).find(([, user]) => user.email.toLowerCase() === address && user.userId === undefined && user.active);
                if (held === undefined) return false;
                // An account linked to another pushed person of the org stays theirs
                if (Object.values(users).some((user) => user.userId === userId)) return false;
                const [id, user] = held;
                draft.set(userRecord({ ...user, userId }), 'scimUsers', id);
                settle(draft, orgId, id, []);
                return true;
            });
            if (linked) joined.push(orgId);
        }
        return joined;
    }

    /** Refuses an email outside the org's verified domains */
    private async atOrgDomain(orgId: string, email: string): Promise<void> {
        if ((await this.domains.orgOfEmail(email)) !== orgId) throw new ScimError(400, "The email is not at one of the org's verified domains.", 'invalidValue');
    }

    /** The people whose verified email this is, oldest account first */
    private async verifiedOwners(email: string): Promise<string[]> {
        return (await this.records.find('user-email', email))
            .slice()
            .sort((a, b) => String(a.value['createdAt'] ?? '').localeCompare(String(b.value['createdAt'] ?? '')) || a.owner.localeCompare(b.owner))
            .map((hit) => hit.owner);
    }

    /** The records of an org's namespace; `{}` when it is no org */
    private async orgRecords(orgId: string): Promise<JsonObject> {
        const records = await this.records.read(orgId);
        return orgIn(records, orgId) === undefined ? {} : records;
    }

    /** One change of an org's records; then the permissions of the people it took out of the org are revoked */
    private async changeOrg<T>(orgId: string, work: (draft: Draft) => T): Promise<T> {
        const { result, dropped } = await this.records.change(orgId, (records) => {
            if (orgIn(records, orgId) === undefined) throw new ScimError(404, 'No such org.');
            const draft = new Draft(records, this.now());
            const result = work(draft);
            return draft.done({ result, dropped: draft.dropped });
        });
        for (const userId of dropped) await revokeMember(this.permissions.at(this.now()), orgId, userId);
        return result;
    }
}

/** The fields of a pushed user as the provider gives them */
function inputFields(input: ScimUserInput): Omit<ScimUserRecord, 'unlinked' | 'createdAt' | 'updatedAt'> {
    return {
        ...(input.externalId !== undefined && { externalId: input.externalId }),
        userName: input.userName,
        email: input.email,
        ...(input.displayName !== undefined && { displayName: input.displayName }),
        ...(input.givenName !== undefined && { givenName: input.givenName }),
        ...(input.familyName !== undefined && { familyName: input.familyName }),
        active: input.active
    };
}

/** Refuses a user whose userName or email another pushed user of the org has, in any case */
function uniqueUser(records: JsonObject, id: string, input: ScimUserInput): void {
    const [name, email] = [input.userName.toLowerCase(), input.email.toLowerCase()];
    for (const [other, user] of Object.entries(scimUsersIn(records))) {
        if (other !== id && (user.userName.toLowerCase() === name || user.email.toLowerCase() === email)) throw new ScimError(409, 'The org has a user with this userName or email already.', 'uniqueness');
    }
}

/** Refuses a group name another group of the org has */
function uniqueGroup(records: JsonObject, id: string, name: string): void {
    if (Object.entries(groupsIn(records)).some(([other, group]) => other !== id && group.name === name)) throw new ScimError(409, 'The org has a group of this name already.', 'uniqueness');
}

/**
 * Brings the org in line with a pushed person: linked to an account that is already a member with that verified email
 * (`linkable`, oldest first), when not linked yet; then, when linked, a member with their pushed groups while active,
 * and not a member while not
 */
function settle(draft: Draft, orgId: string, id: string, linkable: readonly string[]): ScimOutcome {
    const users = scimUsersIn(draft.records);
    const user = users[id];
    if (user === undefined) return NOTHING;
    let userId = user.userId;
    if (userId === undefined) {
        const members = membersIn(draft.records);
        const taken = new Set(Object.values(users).map((other) => other.userId));
        userId = linkable
            .filter((candidate) => members[candidate] !== undefined && !taken.has(candidate))
            .sort((a, b) => (members[a] as { joinedAt: string }).joinedAt.localeCompare((members[b] as { joinedAt: string }).joinedAt) || a.localeCompare(b))[0];
        if (userId === undefined) return NOTHING;
        draft.set(userRecord({ ...user, userId }), 'scimUsers', id);
    }
    const member = roleIn(draft.records, userId);
    if (!user.active) return member === undefined ? NOTHING : { removed: removeMember(draft, orgId, userId), regrouped: [] };
    if (member === undefined) {
        draft.set({ role: 'member', joinedAt: draft.now.toISOString() }, 'members', userId);
        joinParty(draft, userId);
        draft.audit({ orgId, actorId: userId, action: 'member.provisioned', targetKind: 'user', targetId: userId, detail: { via: 'scim' } });
    }
    for (const [groupId, group] of Object.entries(groupsIn(draft.records))) {
        if (group.scimMembers?.[id] === true && group.members?.[userId] !== true) draft.set(true, 'groups', groupId, 'members', userId);
    }
    return NOTHING;
}

/** Removes a member as SCIM does: never the org's last owner */
function removeMember(draft: Draft, orgId: string, userId: string): string[] {
    const role = roleIn(draft.records, userId);
    if (role === undefined) return [];
    if (role === 'owner' && !anotherOwner(draft.records, userId)) throw new ScimError(409, "The org's last owner is removed in Magnetic, not by its identity provider.", 'mutability');
    dropMember(draft, userId);
    draft.audit({ orgId, action: 'member.deprovisioned', targetKind: 'user', targetId: userId, detail: { via: 'scim', role } });
    return [userId];
}

/** Sets a pushed group's members by their SCIM ids; the accounts that left the group */
function setMembers(draft: Draft, groupId: string, members: readonly string[]): string[] {
    const users = scimUsersIn(draft.records);
    if (members.some((id) => !UUID.test(id) || users[id] === undefined)) throw new ScimError(400, 'A member is not a user of this org.', 'invalidValue');
    draft.set(Object.fromEntries(members.map((id) => [id, true])), 'groups', groupId, 'scimMembers');
    // The accounts in the group: the linked, active pushed members who are in the org
    const inOrg = membersIn(draft.records);
    const wanted = new Set(members.map((id) => users[id] as ScimUserRecord).filter((user) => user.active && user.userId !== undefined && inOrg[user.userId] !== undefined).map((user) => user.userId as string));
    const current = Object.keys(groupsIn(draft.records)[groupId]?.members ?? {});
    const left = current.filter((userId) => !wanted.has(userId));
    draft.set(Object.fromEntries([...wanted].map((userId) => [userId, true])), 'groups', groupId, 'members');
    return left;
}
