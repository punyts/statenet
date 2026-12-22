import type { OwnerNumbers } from '../../../../node/OwnerNumbers.js';
import type { OrgRecord } from '../../layout.js';
import { recordAt } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import type { EdgeDirectory, NumberedOwner, Principal } from '../../../stores/directory.js';
import type { OrgRole } from '../../../stores/orgs.js';
import { accountOf, groupsIn, membersIn, orgIn } from './orgRecords.js';

const NUMBER = /^[0-9]+$/;

/**
 * Who is who across the edge's records: orgs and their workspaces, members, groups and people, each read from its
 * owner's namespace or found by a lookup, and the owners' numbers from `OwnerNumbers`
 */
export class StateEdgeDirectory implements EdgeDirectory {
    constructor(
        private readonly records: EdgeRecords,
        private readonly numbers: Pick<OwnerNumbers, 'ensure' | 'of' | 'idOfName'>
    ) {}

    async orgOfWorkspace(workspaceId: string, userId?: string): Promise<{ orgId: string; number: string; role?: OrgRole } | undefined> {
        const records = await this.records.read(workspaceId);
        const org = recordAt(records, 'org') as OrgRecord | undefined;
        if (org === undefined || org.workspaceId !== workspaceId) return undefined;
        const hit = (await this.records.find('org-slug', org.slug))[0];
        if (hit === undefined) return undefined;
        await this.numbers.ensure(workspaceId);
        const role = userId === undefined ? undefined : membersIn(records)[userId]?.role;
        return { orgId: hit.owner, number: this.numbers.of(workspaceId), ...(role !== undefined && { role }) };
    }

    async orgWorkspacesOf(userId: string): Promise<Array<{ workspaceId: string; orgId: string; role: OrgRole }>> {
        const found: Array<{ workspaceId: string; orgId: string; role: OrgRole; createdAt: string }> = [];
        for (const hit of await this.records.find('org-member', userId)) {
            const org = orgIn(await this.records.read(hit.owner), hit.owner);
            if (org !== undefined) found.push({ workspaceId: org.workspaceId, orgId: hit.owner, role: hit.value['role'] as OrgRole, createdAt: org.createdAt });
        }
        return found.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)).map(({ createdAt: _, ...org }) => org);
    }

    async peopleByNumber(numbers: readonly string[]): Promise<NumberedOwner[]> {
        const found: NumberedOwner[] = [];
        for (const number of new Set(numbers)) {
            if (!NUMBER.test(number) || (await this.numbers.idOfName(`org:${number}`)) !== `org:${number}`) continue;
            const id = await this.numbers.idOfName(number);
            if (id === number) continue;
            const account = await accountOf(this.records, id);
            if (account !== undefined) found.push({ number, id, name: account.name });
        }
        return found;
    }

    async orgsByNumber(numbers: readonly string[]): Promise<NumberedOwner[]> {
        const found: NumberedOwner[] = [];
        for (const number of new Set(numbers)) {
            if (!NUMBER.test(number)) continue;
            const named = await this.numbers.idOfName(`org:${number}`);
            if (named === `org:${number}`) continue;
            const id = named.slice('org:'.length);
            const org = orgIn(await this.records.read(id), id);
            if (org !== undefined) found.push({ number, id, name: org.name });
        }
        return found;
    }

    async groupNames(ids: readonly string[]): Promise<Map<string, string>> {
        const names = new Map<string, string>();
        for (const id of new Set(ids)) {
            const name = (await this.records.find('org-group', id))[0]?.value['name'];
            if (typeof name === 'string') names.set(id, name);
        }
        return names;
    }

    async memberNumber(orgId: string, userId: string): Promise<string | undefined> {
        if (!(await this.isMember(orgId, userId))) return undefined;
        await this.numbers.ensure(userId);
        const number = this.numbers.of(userId);
        return NUMBER.test(number) ? number : undefined;
    }

    async memberName(orgId: string, userId: string): Promise<string | undefined> {
        if (!(await this.isMember(orgId, userId))) return undefined;
        return (await accountOf(this.records, userId))?.name;
    }

    async isMember(orgId: string, userId: string): Promise<boolean> {
        const records = await this.records.read(orgId);
        return orgIn(records, orgId) !== undefined && membersIn(records)[userId] !== undefined;
    }

    async hasGroup(orgId: string, groupId: string): Promise<boolean> {
        const records = await this.records.read(orgId);
        return orgIn(records, orgId) !== undefined && groupsIn(records)[groupId] !== undefined;
    }

    async administers(userId: string, orgNumbers: readonly string[]): Promise<boolean> {
        const wanted = new Set(orgNumbers);
        for (const hit of await this.records.find('org-member', userId)) {
            if (hit.value['role'] !== 'owner' && hit.value['role'] !== 'admin') continue;
            await this.numbers.ensure(hit.owner);
            if (wanted.has(this.numbers.of(hit.owner))) return true;
        }
        return false;
    }

    async principals(ids: readonly string[]): Promise<Map<string, Principal>> {
        const found = new Map<string, Principal>();
        for (const id of new Set(ids)) {
            const records = await this.records.read(id);
            const org = recordAt(records, 'org') as OrgRecord | undefined;
            if (org !== undefined && org.workspaceId === id) {
                found.set(id, { id, name: org.name, org: true });
                continue;
            }
            const account = await accountOf(this.records, id);
            if (account !== undefined) found.set(id, { id, name: account.name, ...(account.email !== undefined && { email: account.email }) });
        }
        return found;
    }

    async verifiedPerson(email: string): Promise<{ id: string; name: string; email: string } | undefined> {
        const hits = (await this.records.find('user-email', email))
            .slice()
            .sort((a, b) => String(a.value['createdAt'] ?? '').localeCompare(String(b.value['createdAt'] ?? '')) || a.owner.localeCompare(b.owner));
        for (const hit of hits) {
            const account = await accountOf(this.records, hit.owner);
            if (account?.email !== undefined && account.emailVerified) return { id: hit.owner, name: account.name, email: account.email };
        }
        return undefined;
    }
}
