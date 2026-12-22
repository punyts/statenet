import { randomUUID } from 'node:crypto';
import type { Org } from '../../../stores/orgs.js';
import { OrgDomains } from './OrgDomains.js';
import { Orgs } from './Orgs.js';
import { FakePermissions, status, TestRecords, tickingClock } from './testing.js';

let records: TestRecords;
let orgs: Orgs;
let txt: Map<string, string[][]>;
let domains: OrgDomains;
let ana: string;
let org: Org;

beforeEach(async () => {
    const clock = tickingClock();
    records = new TestRecords(clock.now);
    orgs = new Orgs(records, new FakePermissions(records).store, clock.now);
    txt = new Map();
    domains = new OrgDomains(records, orgs, async (name) => txt.get(name) ?? [], clock.now);
    ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
    org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
});

describe('OrgDomains', () => {
    it('should claim a domain unverified, and verify it when its TXT record says what it must', async () => {
        // Arrange
        const claimed = await domains.add(ana, org.id, '@Acme.Test');

        // Act
        const before = await domains.verify(ana, org.id, 'acme.test');
        const unverifiedOrg = await domains.orgOfEmail('ben@acme.test');
        txt.set(claimed.recordName, [[claimed.recordValue]]);
        const after = await domains.verify(ana, org.id, 'acme.test');

        // Assert
        expect(claimed).toMatchObject({ domain: 'acme.test', recordName: '_magnetic-challenge.acme.test' });
        expect(before).toBe(false);
        expect(unverifiedOrg).toBeUndefined();
        expect(after).toBe(true);
        expect(await domains.orgOfEmail('Ben@ACME.test')).toBe(org.id);
        expect((await domains.list(ana, org.id))[0]?.verifiedAt).toBeDefined();
        expect((await orgs.auditLog(ana, org.id)).map((event) => event['action'])).toEqual(['domain.verified', 'domain.added', 'org.created']);
    });

    it('should keep a domain to one org, and let it go when removed', async () => {
        // Arrange
        const ben = await records.person(randomUUID(), 'Ben', 'ben@other.test');
        const other = await orgs.create(ben, { name: 'Other', slug: 'other' });
        await domains.add(ana, org.id, 'acme.test');

        // Act
        const taken = await status(domains.add(ben, other.id, 'acme.test'));
        const twice = await status(domains.add(ana, org.id, 'acme.test'));
        await domains.remove(ana, org.id, 'acme.test');
        const again = await domains.add(ben, other.id, 'acme.test');
        const gone = await status(domains.remove(ana, org.id, 'acme.test'));

        // Assert
        expect([taken, twice, gone]).toEqual([409, 409, 404]);
        expect(again.domain).toBe('acme.test');
        expect(await domains.list(ana, org.id)).toEqual([]);
    });

    it('should let only owners claim and admins list, and refuse what is not a domain', async () => {
        // Arrange
        const ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');
        await orgs.accept((await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'admin' })).token, ben);

        // Act
        const adminAdds = await status(domains.add(ben, org.id, 'acme.test'));
        const adminLists = await domains.list(ben, org.id);
        const notDomain = await status(domains.add(ana, org.id, 'localhost'));

        // Assert
        expect(adminAdds).toBe(403);
        expect(adminLists).toEqual([]);
        expect(notDomain).toBe(400);
    });
});
