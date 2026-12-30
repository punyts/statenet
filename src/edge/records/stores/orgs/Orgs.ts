import { randomBytes, randomUUID } from 'node:crypto';
import type { JsonObject } from '../../lookups.js';
import { LookupTaken } from '../../lookups.js';
import type { InviteRecord, OrgRecord } from '../../layout.js';
import { audit as writeAudit } from '../../audit.js';
import { collection } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { membersSubject } from '../../../stores/permissions.js';
import type { PermissionStore } from '../../../stores/permissions.js';
import { atLeast, INVITE_DAYS, ORG_ROLE_RANK, OrgError, SCIM_GROUP, SCIM_MEMBER, SERVER_ACTOR } from '../../../stores/orgs.js';
import type { AuditEntry, Invitation, Membership, Org, OrgGroup, OrgMember, OrgRole, OrgStore, PendingInvite } from '../../../stores/orgs.js';
import {
    accountOf,
    anotherOwner,
    Draft,
    dropMember,
    joinParty,
    groupsIn,
    hashOf,
    invitesIn,
    keyOfPath,
    mayChange,
    membersIn,
    orgIn,
    orgOf,
    requireIn,
    revokeMember,
    roleIn,
    scimHolds,
    UUID,
    verifiedEmailOf
} from './orgRecords.js';

const SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/;
/** An invite's token: 32 random bytes, base64url */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Orgs and their people, in each org's namespace (`org`, `members`, `groups`, `invites`, `audit`). Every change is
 * checked against the role of the person making it and written with its audit entry in one change. An org always keeps
 * at least one owner. The permissions that come with an org, and those a member loses on leaving, are made and revoked
 * in the permission store once the org's change is written
 */
export class Orgs implements OrgStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly permissions: PermissionStore,
        private readonly now: () => Date = () => new Date()
    ) {}

    /**
     * Makes an org with its workspace; the person who makes it is its first owner. `undefined` makes one with no members
     * yet, as the server does for its own orgs, whose owners join by invite (docs/design/magnetic-orgs-and-invites.md)
     */
    async create(userId: string | undefined, input: { readonly name: string; readonly slug: string }): Promise<Org> {
        const name = input.name.trim().slice(0, 200);
        const slug = input.slug.trim().toLowerCase();
        if (name === '') throw new OrgError(400, 'Give the org a name.');
        if (!SLUG.test(slug)) throw new OrgError(400, 'A slug is 2 to 63 lower-case letters, digits and dashes.');
        if ((await this.records.find('org-slug', slug)).length > 0) throw new OrgError(409, 'An org already has this slug.');
        const id = randomUUID();
        const workspaceId = randomUUID();
        const number = await this.records.register('org', id, workspaceId);
        const now = this.now();
        const org: OrgRecord = { slug, name, workspaceId, ...(userId !== undefined && { createdBy: userId }), createdAt: now.toISOString() };
        try {
            await this.records.change(id, (records) => {
                const draft = new Draft(records, now);
                draft.set(org, 'org');
                if (userId !== undefined) draft.set({ role: 'owner', joinedAt: now.toISOString() }, 'members', userId);
                if (userId !== undefined) joinParty(draft, userId);
                draft.audit({ orgId: id, workspaceId, ...(userId !== undefined && { actorId: userId }), action: 'org.created', targetKind: 'org', targetId: id, detail: { name, slug } });
                return draft.done(undefined);
            });
        } catch (error) {
            if (error instanceof LookupTaken) throw new OrgError(409, 'An org already has this slug.');
            throw error;
        }
        const permissions = this.permissions.at(now);
        // its owners and admins hold its whole tree
        await permissions.make({ owner: number, pattern: '$', subject: membersSubject(number, 'admin'), rights: ['read', 'write', 'share'], kind: 'admins', ...(userId !== undefined && { madeBy: userId }) });
        // its members read its team defaults of its apps (docs/design/instance-layers-and-history.md)
        await permissions.make({ owner: number, pattern: '$.defaults', subject: membersSubject(number), rights: ['read'], kind: 'defaults', ...(userId !== undefined && { madeBy: userId }) });
        return orgOf(id, org);
    }

    async get(orgId: string): Promise<Org | undefined> {
        const org = orgIn(await this.records.read(orgId), orgId);
        return org === undefined ? undefined : orgOf(orgId, org);
    }

    async bySlug(slug: string): Promise<Org | undefined> {
        const hit = (await this.records.find('org-slug', slug))[0];
        return hit === undefined ? undefined : this.get(hit.owner);
    }

    /**
     * Whether an address has nothing waiting in an org: no member has it as their verified email, and no invite to it is
     * still open
     */
    async unasked(orgId: string, email: string): Promise<boolean> {
        const address = email.trim().toLowerCase();
        const records = await this.records.read(orgId);
        const members = membersIn(records);
        if ((await this.records.find('user-email', address)).some((hit) => members[hit.owner] !== undefined)) return false;
        const now = this.now().toISOString();
        return !Object.values(invitesIn(records)).some((invite) => invite.email === address && invite.acceptedAt === undefined && invite.declinedAt === undefined && invite.expiresAt > now);
    }

    /** The org whose workspace this is, if it is an org's */
    async byWorkspace(workspaceId: string): Promise<Org | undefined> {
        const records = await this.records.read(workspaceId);
        const org = collection(records, 'org') as unknown as OrgRecord;
        if (typeof org.slug !== 'string' || org.workspaceId !== workspaceId) return undefined;
        const hit = (await this.records.find('org-slug', org.slug))[0];
        return hit === undefined ? undefined : orgOf(hit.owner, org);
    }

    /** The orgs a person belongs to, with their role in each, by name */
    async of(userId: string): Promise<Membership[]> {
        const found: Membership[] = [];
        for (const hit of await this.records.find('org-member', userId)) {
            const org = await this.get(hit.owner);
            if (org !== undefined) found.push({ ...org, role: hit.value['role'] as OrgRole });
        }
        return found.sort((a, b) => (a.name === b.name ? (a.id < b.id ? -1 : 1) : a.name < b.name ? -1 : 1));
    }

    /** A person's role in an org, or `undefined` when they are not in it */
    async role(orgId: string, userId: string): Promise<OrgRole | undefined> {
        const records = await this.records.read(orgId);
        return orgIn(records, orgId) === undefined ? undefined : roleIn(records, userId);
    }

    /** The members of an org with their groups, for the people who may see them (any member) */
    async members(actorId: string, orgId: string): Promise<OrgMember[]> {
        const records = await this.orgRecords(orgId);
        requireIn(records, actorId, 'member');
        const groups = Object.values(groupsIn(records));
        const found: OrgMember[] = [];
        for (const [userId, member] of Object.entries(membersIn(records))) {
            const account = await accountOf(this.records, userId);
            if (account === undefined) continue;
            found.push({
                userId,
                name: account.name,
                ...(account.email !== undefined && { email: account.email }),
                role: member.role,
                joinedAt: member.joinedAt,
                groups: groups
                    .filter((group) => group.members?.[userId] === true)
                    .map((group) => group.name)
                    .sort(),
                ...(scimHolds(records, userId) && { scim: true as const })
            });
        }
        return found.sort((a, b) => (a.name === b.name ? (a.userId < b.userId ? -1 : 1) : a.name < b.name ? -1 : 1));
    }

    /** Changes a member's role. Admins manage members and builders; only owners make or unmake owners and admins */
    async setRole(actorId: string, orgId: string, userId: string, role: OrgRole): Promise<void> {
        await this.changeOrg(orgId, (draft) => {
            const actor = roleIn(draft.records, actorId);
            const current = roleIn(draft.records, userId);
            if (current === undefined) throw new OrgError(404, 'That person is not in the org.');
            mayChange(actor, current, role);
            if (current === 'owner' && role !== 'owner') keepAnOwner(draft, userId);
            draft.set({ ...membersIn(draft.records)[userId], role }, 'members', userId);
            draft.audit({ orgId, actorId, action: 'member.role', targetKind: 'user', targetId: userId, detail: { from: current, to: role } });
        });
    }

    /**
     * Removes a member, and them from every group of the org. A member may leave; otherwise as for `setRole`. Someone the
     * org's identity provider holds by SCIM is removed there
     */
    async remove(actorId: string, orgId: string, userId: string): Promise<void> {
        const dropped = await this.changeOrg(orgId, (draft) => {
            const actor = roleIn(draft.records, actorId);
            const current = roleIn(draft.records, userId);
            if (current === undefined) throw new OrgError(404, 'That person is not in the org.');
            if (actorId !== userId) mayChange(actor, current, 'member');
            if (scimHolds(draft.records, userId)) throw new OrgError(409, SCIM_MEMBER);
            if (current === 'owner') keepAnOwner(draft, userId);
            dropMember(draft, userId);
            draft.audit({ orgId, actorId, action: actorId === userId ? 'member.left' : 'member.removed', targetKind: 'user', targetId: userId, detail: { role: current } });
        });
        for (const gone of dropped) await revokeMember(this.permissions.at(this.now()), orgId, gone);
    }

    /** Makes a group; admins and owners */
    async createGroup(actorId: string, orgId: string, name: string): Promise<OrgGroup> {
        const trimmed = name.trim().slice(0, 100);
        if (trimmed === '') throw new OrgError(400, 'Give the group a name.');
        const id = randomUUID();
        await this.changeOrg(orgId, (draft) => {
            requireIn(draft.records, actorId, 'admin');
            if (Object.values(groupsIn(draft.records)).some((group) => group.name === trimmed)) throw new OrgError(409, 'The org already has a group of this name.');
            const at = draft.now.toISOString();
            draft.set({ name: trimmed, createdAt: at, updatedAt: at }, 'groups', id);
            draft.audit({ orgId, actorId, action: 'group.created', targetKind: 'group', targetId: id, detail: { name: trimmed } });
        });
        return { id, name: trimmed, members: [] };
    }

    async groups(actorId: string, orgId: string): Promise<OrgGroup[]> {
        const records = await this.orgRecords(orgId);
        requireIn(records, actorId, 'member');
        return Object.entries(groupsIn(records))
            .sort(([, a], [, b]) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
            .map(([id, group]) => ({ id, name: group.name, members: Object.keys(group.members ?? {}).sort(), ...(group.scim === true && { scim: true as const }) }));
    }

    /** Puts a member in a group, or takes them out; admins and owners, and not in a group the org's identity provider pushed */
    async setGroupMember(actorId: string, orgId: string, groupId: string, userId: string, member: boolean): Promise<void> {
        await this.changeOrg(orgId, (draft) => {
            requireIn(draft.records, actorId, 'admin');
            const group = groupsIn(draft.records)[groupId];
            if (group === undefined) throw new OrgError(404, 'The org has no such group.');
            if (group.scim === true) throw new OrgError(409, SCIM_GROUP);
            if (member) {
                if (roleIn(draft.records, userId) === undefined) throw new OrgError(404, 'That person is not in the org.');
                draft.set(true, 'groups', groupId, 'members', userId);
            } else {
                draft.remove('groups', groupId, 'members', userId);
            }
            draft.audit({ orgId, actorId, action: member ? 'group.member_added' : 'group.member_removed', targetKind: 'group', targetId: groupId, detail: { userId } });
        });
    }

    /** The ids of the groups of an org a person is in */
    async groupIdsOf(orgId: string, userId: string): Promise<string[]> {
        return Object.entries(groupsIn(await this.orgRecords(orgId)))
            .filter(([, group]) => group.members?.[userId] === true)
            .map(([id]) => id);
    }

    /**
     * Invites an email to the org with a role and groups, and returns the invite's token for the link (only its hash is
     * kept). Admins invite up to admin; only owners invite owners. `SERVER_ACTOR` as the actor is the server itself, which
     * invites the admins to its own orgs
     */
    async invite(
        actorId: string | typeof SERVER_ACTOR,
        orgId: string,
        input: { readonly email: string; readonly role: OrgRole; readonly groups?: readonly string[] }
    ): Promise<{ readonly id: string; readonly token: string; readonly expiresAt: string }> {
        const email = input.email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) throw new OrgError(400, 'That is not an email address.');
        const token = randomBytes(32).toString('base64url');
        const id = randomUUID();
        const now = this.now();
        const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000);
        const by = actorId === SERVER_ACTOR ? undefined : actorId;
        await this.changeOrg(orgId, (draft) => {
            if (by !== undefined) {
                const actor = requireIn(draft.records, by, 'admin');
                if (input.role === 'owner' && actor !== 'owner') throw new OrgError(403, 'Only an owner can invite an owner.');
            }
            const groups = [...new Set(input.groups ?? [])];
            const known = groupsIn(draft.records);
            if (groups.some((groupId) => known[groupId] === undefined)) throw new OrgError(404, 'The org has no such group.');
            if (groups.some((groupId) => known[groupId]?.scim === true)) throw new OrgError(409, SCIM_GROUP);
            closeExpired(draft);
            const invite: InviteRecord = {
                email,
                role: input.role,
                groups,
                tokenHash: hashOf(token),
                ...(by !== undefined && { createdBy: by }),
                createdAt: now.toISOString(),
                expiresAt: expiresAt.toISOString(),
                open: true
            };
            draft.set(invite, 'invites', id);
            draft.audit({ orgId, ...(by !== undefined && { actorId: by }), action: 'invite.created', targetKind: 'invite', targetId: id, detail: { email, role: input.role, groups } });
        });
        return { id, token, expiresAt: expiresAt.toISOString() };
    }

    /**
     * Accepts an invite: once, before it expires, and only by a signed-in person whose verified email is the one invited.
     * Someone already in the org keeps the higher of the two roles
     */
    async accept(token: string, userId: string): Promise<Org> {
        if (!TOKEN.test(token)) throw new OrgError(404, 'This invite is not valid.');
        return this.acceptFound(await this.records.find('invite-token', hashOf(token)), userId);
    }

    /** Accepts an invite waiting on the person's Your apps, by its id: as `accept`, for the person whose verified email it names */
    async acceptInvite(inviteId: string, userId: string): Promise<Org> {
        if (!UUID.test(inviteId)) throw new OrgError(404, 'This invite is not valid.');
        return this.acceptFound(await this.records.find('invite', inviteId), userId);
    }

    /** Declines an invite waiting on the person's Your apps: it is not shown again, and its link stops working */
    async decline(inviteId: string, userId: string): Promise<void> {
        if (!UUID.test(inviteId)) throw new OrgError(404, 'This invite is not valid.');
        const hit = (await this.records.find('invite', inviteId))[0];
        if (hit === undefined) throw new OrgError(404, 'This invite is not valid any more.');
        const email = await verifiedEmailOf(this.records, userId);
        const orgId = hit.owner;
        await this.changeOrg(orgId, (draft) => {
            const invite = invitesIn(draft.records)[inviteId];
            if (invite === undefined || invite.acceptedAt !== undefined || invite.declinedAt !== undefined || email !== invite.email) throw new OrgError(404, 'This invite is not valid any more.');
            draft.set({ ...invite, open: false, declinedAt: draft.now.toISOString() }, 'invites', inviteId);
            draft.audit({ orgId, actorId: userId, action: 'invite.declined', targetKind: 'invite', targetId: inviteId, detail: {} });
        });
    }

    /**
     * The invites waiting for a person: to their verified email, not yet accepted, declined or out of date, to orgs they
     * are not in already. Newest first
     */
    async pendingFor(userId: string): Promise<PendingInvite[]> {
        const email = await verifiedEmailOf(this.records, userId);
        if (email === undefined) return [];
        const now = this.now().toISOString();
        const found: Array<PendingInvite & { readonly createdAt: string }> = [];
        const orgs = new Map<string, JsonObject>();
        for (const hit of await this.records.find('invite-email', email)) {
            let records = orgs.get(hit.owner);
            if (records === undefined) {
                records = await this.records.read(hit.owner);
                orgs.set(hit.owner, records);
            }
            const org = orgIn(records, hit.owner);
            const id = keyOfPath(hit.path);
            const invite = invitesIn(records)[id];
            if (org === undefined || invite === undefined || !isOpen(invite, now) || invite.email !== email || membersIn(records)[userId] !== undefined) continue;
            const invitedBy = invite.createdBy === undefined ? undefined : (await accountOf(this.records, invite.createdBy))?.name;
            found.push({ id, org: orgOf(hit.owner, org), role: invite.role as OrgRole, ...(invitedBy !== undefined && { invitedBy }), expiresAt: invite.expiresAt, createdAt: invite.createdAt });
        }
        return found.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)).map(({ createdAt: _, ...invite }) => invite);
    }

    private async acceptFound(hits: ReadonlyArray<{ readonly owner: string; readonly path: string }>, userId: string): Promise<Org> {
        const hit = hits[0];
        if (hit === undefined) throw new OrgError(404, 'This invite is not valid any more.');
        const orgId = hit.owner;
        const inviteId = keyOfPath(hit.path);
        const email = await verifiedEmailOf(this.records, userId);
        await this.changeOrg(orgId, (draft) => {
            const invite = invitesIn(draft.records)[inviteId];
            if (invite === undefined || !isOpen(invite, draft.now.toISOString())) throw new OrgError(404, 'This invite is not valid any more.');
            if (email !== invite.email) throw new OrgError(403, 'This invite is for another email address. Sign in with the one it was sent to.');
            const current = membersIn(draft.records)[userId];
            const invited = invite.role as OrgRole;
            const role = current !== undefined && ORG_ROLE_RANK[current.role] >= ORG_ROLE_RANK[invited] ? current.role : invited;
            draft.set({ role, joinedAt: current?.joinedAt ?? draft.now.toISOString() }, 'members', userId);
            joinParty(draft, userId);
            const groups = groupsIn(draft.records);
            for (const groupId of invite.groups) if (groups[groupId] !== undefined) draft.set(true, 'groups', groupId, 'members', userId);
            draft.set({ ...invite, open: false, acceptedAt: draft.now.toISOString(), acceptedBy: userId }, 'invites', inviteId);
            draft.audit({ orgId, actorId: userId, action: 'invite.accepted', targetKind: 'invite', targetId: inviteId, detail: { role } });
        });
        return (await this.get(orgId)) as Org;
    }

    /** What an invite is for, to show before it is accepted; `undefined` when it is not valid any more */
    async invitation(token: string): Promise<Invitation | undefined> {
        if (!TOKEN.test(token)) return undefined;
        const hit = (await this.records.find('invite-token', hashOf(token)))[0];
        if (hit === undefined) return undefined;
        const records = await this.records.read(hit.owner);
        const org = orgIn(records, hit.owner);
        const invite = invitesIn(records)[keyOfPath(hit.path)];
        if (org === undefined || invite === undefined || !isOpen(invite, this.now().toISOString())) return undefined;
        const invitedBy = invite.createdBy === undefined ? undefined : (await accountOf(this.records, invite.createdBy))?.name;
        return { org: orgOf(hit.owner, org), email: invite.email, role: invite.role as OrgRole, ...(invitedBy !== undefined && { invitedBy }) };
    }

    /** The org's audit log, newest first; admins and owners. Each event as the table's row was: `id`, `actor_id`, `action`, `target_kind`, `target_id`, `detail`, `at` */
    async auditLog(actorId: string, orgId: string, limit = 200): Promise<Array<Record<string, unknown>>> {
        const records = await this.orgRecords(orgId);
        requireIn(records, actorId, 'admin');
        return Object.entries(collection(records, 'audit'))
            .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
            .slice(0, Math.min(Math.max(limit, 1), 1000))
            .map(([id, event]) => ({
                id,
                actor_id: event['actorId'] ?? null,
                action: event['action'],
                target_kind: event['targetKind'] ?? null,
                target_id: event['targetId'] ?? null,
                detail: event['detail'] ?? {},
                at: event['at']
            }));
    }

    /** Refuses a person whose role in the org is below `least` (or who is not in it) */
    async require(orgId: string, userId: string, least: OrgRole): Promise<OrgRole> {
        const role = await this.role(orgId, userId);
        if (role === undefined) throw new OrgError(404, 'No such org.');
        if (!atLeast(role, least)) throw new OrgError(403, 'Your role in the org does not allow this.');
        return role;
    }

    /** Writes one event to the audit log: the org's, or the system owner's for an event of no org */
    async audit(entry: AuditEntry): Promise<void> {
        await writeAudit(this.records, entry, this.now());
    }

    /** The records of an org's namespace; `{}` when it is no org */
    private async orgRecords(orgId: string): Promise<JsonObject> {
        const records = await this.records.read(orgId);
        return orgIn(records, orgId) === undefined ? {} : records;
    }

    /** One change of an org's records, refused as no such org when there is none; the people it took out of the org */
    private changeOrg(orgId: string, work: (draft: Draft) => void): Promise<string[]> {
        return this.records.change(orgId, (records) => {
            if (orgIn(records, orgId) === undefined) throw new OrgError(404, 'No such org.');
            const draft = new Draft(records, this.now());
            work(draft);
            return draft.done(draft.dropped);
        });
    }
}

/** Whether an invite can still be accepted at a time */
const isOpen = (invite: InviteRecord, now: string): boolean => invite.acceptedAt === undefined && invite.declinedAt === undefined && invite.expiresAt > now;

/** Marks the org's open invites that have expired as no longer open */
function closeExpired(draft: Draft): void {
    const now = draft.now.toISOString();
    for (const [id, invite] of Object.entries(invitesIn(draft.records))) if (invite.open && invite.expiresAt <= now) draft.set({ ...invite, open: false }, 'invites', id);
}

/** Refuses a change that would leave the org with no owner */
function keepAnOwner(draft: Draft, leaving: string): void {
    if (!anotherOwner(draft.records, leaving)) throw new OrgError(409, 'An org needs an owner: make someone else an owner first.');
}
