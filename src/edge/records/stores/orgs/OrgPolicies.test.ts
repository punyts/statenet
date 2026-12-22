import { randomUUID } from 'node:crypto';
import { recordAt } from '../../records.js';
import { DEFAULT_POLICY, SERVER_ACTOR } from '../../../stores/orgs.js';
import type { Org } from '../../../stores/orgs.js';
import { OrgPolicies } from './OrgPolicies.js';
import { Orgs } from './Orgs.js';
import type { RetentionRows } from './ports.js';
import { FakePermissions, status, TestRecords, tickingClock } from './testing.js';

let records: TestRecords;
let orgs: Orgs;
let swept: Array<{ workspaceId: string; before: Date; memberIds: readonly string[] }>;
let removed: Array<{ workspaceId: string; addresses: readonly string[] }>;
let policies: OrgPolicies;
let ana: string;
let ben: string;
let org: Org;

beforeEach(async () => {
    const clock = tickingClock();
    records = new TestRecords(clock.now);
    orgs = new Orgs(records, new FakePermissions(records).store, clock.now);
    swept = [];
    removed = [];
    const retention: RetentionRows = {
        sweep: async (workspaceId, before, memberIds) => {
            swept.push({ workspaceId, before, memberIds });
            return { chats: 3, addresses: ['7/instance/a'] };
        }
    };
    policies = new OrgPolicies(records, () => ['opus', 'haiku'], async (workspaceId, addresses) => void removed.push({ workspaceId, addresses }), retention, clock.now);
    ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
    ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');
    org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
    await orgs.accept((await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'admin' })).token, ben);
});

describe('OrgPolicies', () => {
    it('should answer the defaults, then the policies set over them, and go back to a default on null', async () => {
        // Arrange
        const before = await policies.get(org.id);

        // Act
        const set = await policies.set(ana, org.id, { externalLinks: true, agentModels: ['opus'], monthlyBudget: 20 });
        const back = await policies.set(ana, org.id, { agentModels: null });

        // Assert
        expect(before).toEqual(DEFAULT_POLICY);
        expect(set).toMatchObject({ externalLinks: true, agentModels: ['opus'], monthlyBudget: 20 });
        expect(back.agentModels).toBeUndefined();
        expect(await policies.get(org.id)).toEqual(back);
        expect((await policies.ofMember(ben)).get(org.id)).toEqual(back);
        expect(recordAt(await records.read(org.id), 'policy', 'updatedBy')).toBe(ana);
        expect((await orgs.auditLog(ana, org.id)).filter((event) => event['action'] === 'policy.changed')).toHaveLength(2);
    });

    it('should let only owners change requireSso, and refuse values a policy cannot take', async () => {
        // Act
        const adminSso = await status(policies.set(ben, org.id, { requireSso: true }));
        const ownerSso = await status(policies.set(ana, org.id, { requireSso: true }));
        const model = await status(policies.set(ana, org.id, { agentModels: ['gpt'] }));
        const days = await status(policies.set(ana, org.id, { retentionDays: 0 }));
        const unknown = await status(policies.set(ana, org.id, { nothing: true } as never));
        const stranger = await status(policies.set(randomUUID(), org.id, { externalLinks: true }));
        const server = await status(policies.set(SERVER_ACTOR, org.id, { monthlyBudget: 5 }));

        // Assert
        expect([adminSso, ownerSso, model, days, unknown, stranger, server]).toEqual([403, undefined, 400, 400, 400, 404, undefined]);
    });

    it('should sweep each org that keeps data for some days, keeping its members', async () => {
        // Arrange
        await policies.set(ana, org.id, { retentionDays: 30 });
        const now = new Date('2027-01-31T00:00:00.000Z');

        // Act
        const count = await policies.applyRetention(now);

        // Assert
        expect(count).toBe(4);
        expect(swept).toEqual([{ workspaceId: org.workspaceId, before: new Date('2027-01-01T00:00:00.000Z'), memberIds: [ana, ben] }]);
        expect(removed).toEqual([{ workspaceId: org.workspaceId, addresses: ['7/instance/a'] }]);
    });
});
