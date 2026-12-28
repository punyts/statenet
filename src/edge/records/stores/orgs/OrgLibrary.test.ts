import { randomUUID } from 'node:crypto';
import { SERVER_ACTOR } from '../../../stores/orgs.js';
import type { Org } from '../../../stores/orgs.js';
import { OrgLibrary } from './OrgLibrary.js';
import { Orgs } from './Orgs.js';
import { FakePermissions, status, TestRecords, tickingClock } from './testing.js';

let records: TestRecords;
let orgs: Orgs;
let library: OrgLibrary;
let ana: string;
let synty: Org;
let geekshake: Org;

beforeEach(async () => {
    const clock = tickingClock();
    records = new TestRecords(clock.now);
    orgs = new Orgs(records, new FakePermissions(records).store, clock.now);
    library = new OrgLibrary(records, clock.now);
    ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
    synty = await orgs.create(undefined, { name: 'Synty', slug: 'synty' });
    geekshake = await orgs.create(ana, { name: 'Geekshake', slug: 'geekshake' });
});

describe('OrgLibrary', () => {
    it('should find the orgs that grant a workspace their library, and none once revoked', async () => {
        // Arrange
        await library.grant(SERVER_ACTOR, synty.id, geekshake.workspaceId);
        await library.grant(SERVER_ACTOR, synty.id, geekshake.workspaceId);

        // Act
        const granted = await library.publishersFor(geekshake.workspaceId);
        const grants = await library.grants(synty.id);
        await library.revoke(SERVER_ACTOR, synty.id, geekshake.workspaceId);
        const revoked = await library.publishersFor(geekshake.workspaceId);

        // Assert
        expect(granted).toEqual([synty.id]);
        expect(grants.map((grant) => grant.reader)).toEqual([geekshake.workspaceId]);
        expect(revoked).toEqual([]);
    });

    it('should refuse a grant by someone who is not an owner of the org', async () => {
        // Arrange
        const ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');

        // Act
        const refused = await status(library.grant(ben, geekshake.id, synty.workspaceId));

        // Assert
        expect(refused).toBe(404);
    });

    it('should keep the bytes the server gives an org, and go back to the default on null', async () => {
        // Arrange
        const gib = 1024 ** 3;

        // Act
        await library.setBytes(SERVER_ACTOR, synty.id, 50 * gib);
        const set = await library.bytes(synty.id);
        await library.setBytes(SERVER_ACTOR, synty.id, null);

        // Assert
        expect(set).toBe(50 * gib);
        expect(await library.bytes(synty.id)).toBeUndefined();
    });
});
