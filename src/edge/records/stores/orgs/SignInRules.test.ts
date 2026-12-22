import { randomUUID } from 'node:crypto';
import { SSO_REQUIRED } from '../../../stores/orgs.js';
import type { Org } from '../../../stores/orgs.js';
import { OrgDomains } from './OrgDomains.js';
import { OrgPolicies } from './OrgPolicies.js';
import { Orgs } from './Orgs.js';
import { OrgScim } from './OrgScim.js';
import { ScimDirectory } from './ScimDirectory.js';
import { SignInRules } from './SignInRules.js';
import { FakePermissions, TestRecords, tickingClock } from './testing.js';

let records: TestRecords;
let orgs: Orgs;
let policies: OrgPolicies;
let scim: OrgScim;
let rules: SignInRules;
let ana: string;
let org: Org;

beforeEach(async () => {
    const clock = tickingClock();
    records = new TestRecords(clock.now);
    const permissions = new FakePermissions(records);
    orgs = new Orgs(records, permissions.store, clock.now);
    let txt: string[][] = [];
    const domains = new OrgDomains(records, orgs, async () => txt, clock.now);
    policies = new OrgPolicies(records, () => [], async () => undefined, { sweep: async () => ({ chats: 0, addresses: [] }) }, clock.now);
    scim = new OrgScim(records, orgs, clock.now);
    rules = new SignInRules(records, domains, policies, new ScimDirectory(records, domains, permissions.store, clock.now), clock.now);
    ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
    org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
    const claimed = await domains.add(ana, org.id, 'acme.test');
    txt = [[claimed.recordValue]];
    await domains.verify(ana, org.id, 'acme.test');
});

describe('SignInRules', () => {
    it("should refuse another way in while the org requires its own provider, and vouch only for its domain's emails", async () => {
        // Arrange
        await policies.set(ana, org.id, { requireSso: true });

        // Act
        const other = await rules.refusal('ben@acme.test');
        const own = await rules.refusal('ben@acme.test', org.id);
        const elsewhere = await rules.refusal('ben@other.test');

        // Assert
        expect([other, own, elsewhere]).toEqual([SSO_REQUIRED, undefined, undefined]);
        expect(await rules.vouches(org.id, 'ben@acme.test')).toBe(true);
        expect(await rules.vouches(org.id, 'ben@other.test')).toBe(false);
    });

    it("should join a verified person at the org's domain when it auto-joins, and audit each member's sign-in", async () => {
        // Arrange
        const ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');
        const cai = await records.person(randomUUID(), 'Cai', 'cai@acme.test', false);
        await policies.set(ana, org.id, { autoJoin: true });

        // Act
        await rules.signedIn({ id: ben, email: 'ben@acme.test', emailVerified: true }, { provider: 'google', ip: '10.0.0.1' });
        await rules.signedIn({ id: cai, email: 'cai@acme.test', emailVerified: false }, { provider: 'google' });

        // Assert
        expect(await orgs.role(org.id, ben)).toBe('member');
        expect(await orgs.role(org.id, cai)).toBeUndefined();
        expect((await orgs.auditLog(ana, org.id)).slice(0, 2).map((event) => event['action'])).toEqual(['user.signed_in', 'member.auto_joined']);
    });

    it('should join nobody by domain while the org takes its people by SCIM', async () => {
        // Arrange
        const ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');
        await policies.set(ana, org.id, { autoJoin: true });
        await scim.enable(ana, org.id);

        // Act
        await rules.signedIn({ id: ben, email: 'ben@acme.test', emailVerified: true }, { provider: 'google' });

        // Assert
        expect(await orgs.role(org.id, ben)).toBeUndefined();
    });
});
