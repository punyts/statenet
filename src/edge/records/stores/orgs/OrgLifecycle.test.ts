import { randomUUID } from 'node:crypto';
import { SYSTEM_RECORDS } from '../../layout.js';
import { collection } from '../../records.js';
import { OrgDomains } from './OrgDomains.js';
import { OrgLifecycle } from './OrgLifecycle.js';
import { OrgPolicies } from './OrgPolicies.js';
import { Orgs } from './Orgs.js';
import type { WorkspaceRows } from './ports.js';
import { FakePermissions, TestRecords, tickingClock } from './testing.js';

describe('OrgLifecycle', () => {
    it("should export the org's policy, domains, entries, workspace rows and audit log, and remove it whole", async () => {
        // Arrange
        const clock = tickingClock();
        const records = new TestRecords(clock.now);
        const permissions = new FakePermissions(records);
        const orgs = new Orgs(records, permissions.store, clock.now);
        const removedRows: string[] = [];
        const rows: WorkspaceRows = { export: async (workspaceId) => ({ states: [{ address: `${workspaceId}/instance` }], streams: [] }), remove: async (workspaceId) => void removedRows.push(workspaceId) };
        const lifecycle = new OrgLifecycle(records, permissions.store, rows, clock.now);
        const ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
        const ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        await orgs.accept((await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'member' })).token, ben);
        await new OrgPolicies(records, () => [], async () => undefined, { sweep: async () => ({ chats: 0, addresses: [] }) }, clock.now).set(ana, org.id, { externalLinks: true });
        await new OrgDomains(records, orgs, async () => [], clock.now).add(ana, org.id, 'acme.test');
        const number = await permissions.numberOf(org.id);

        // Act
        const exported = await lifecycle.exportData(org.id, org.workspaceId);
        const members = await lifecycle.remove(org.id, org.workspaceId, ana, { name: org.name, slug: org.slug });

        // Assert
        expect(exported.policy).toEqual({ policy: { externalLinks: true } });
        expect(exported.domains).toEqual([{ domain: 'acme.test', verified_at: null }]);
        expect(exported.permissions).toEqual([expect.objectContaining({ kind: 'admins', pattern: '$' }), expect.objectContaining({ kind: 'defaults' })]);
        expect(exported.workspace).toEqual({ states: [{ address: `${org.workspaceId}/instance` }], streams: [] });
        expect((exported.audit as Array<Record<string, unknown>>).map((event) => event['action'])).toEqual(['org.created', 'invite.created', 'invite.accepted', 'policy.changed', 'domain.added']);
        expect(members).toEqual([ana, ben]);
        expect(removedRows).toEqual([org.workspaceId]);
        expect(permissions.revoked).toContainEqual({ owner: number, live: true });
        expect(await orgs.get(org.id)).toBeUndefined();
        expect(await orgs.of(ben)).toEqual([]);
        expect(await orgs.bySlug('acme')).toBeUndefined();
        expect(Object.values(collection(await records.read(SYSTEM_RECORDS), 'audit'))).toEqual([expect.objectContaining({ action: 'org.deleted', targetId: org.id, detail: { name: 'Acme', slug: 'acme', members: 2 } })]);
    });
});
