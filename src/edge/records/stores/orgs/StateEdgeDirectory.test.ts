import { randomUUID } from 'node:crypto';
import type { Org } from '../../../stores/orgs.js';
import { Orgs } from './Orgs.js';
import { StateEdgeDirectory } from './StateEdgeDirectory.js';
import { FakePermissions, TestRecords, tickingClock } from './testing.js';

let records: TestRecords;
let orgs: Orgs;
let directory: StateEdgeDirectory;
let ana: string;
let ben: string;
let org: Org;
let number: (id: string) => string;

beforeEach(async () => {
    const clock = tickingClock();
    records = new TestRecords(clock.now);
    orgs = new Orgs(records, new FakePermissions(records).store, clock.now);
    directory = new StateEdgeDirectory(records, records.numbers());
    ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
    ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test', false);
    org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
    number = (id) => records.rows.find((row) => row.id === id)?.number as string;
});

describe('StateEdgeDirectory', () => {
    it("should find an org by its workspace with its number and the person's role, and a person's org workspaces", async () => {
        // Arrange
        const later = await orgs.create(ana, { name: 'Beta', slug: 'beta' });

        // Act
        const found = await directory.orgOfWorkspace(org.workspaceId, ana);
        const byOrgId = await directory.orgOfWorkspace(org.id);
        const own = await directory.orgOfWorkspace(ana);
        const workspaces = await directory.orgWorkspacesOf(ana);

        // Assert
        expect(found).toEqual({ orgId: org.id, number: number(org.id), role: 'owner' });
        expect(byOrgId).toBeUndefined();
        expect(own).toBeUndefined();
        expect(workspaces).toEqual([
            { workspaceId: org.workspaceId, orgId: org.id, role: 'owner' },
            { workspaceId: later.workspaceId, orgId: later.id, role: 'owner' }
        ]);
    });

    it('should name people and orgs by their numbers, each only as what it is', async () => {
        // Act
        const people = await directory.peopleByNumber([number(ana), number(org.id), '999']);
        const found = await directory.orgsByNumber([number(org.id), number(ana)]);

        // Assert
        expect(people).toEqual([{ number: number(ana), id: ana, name: 'Ana' }]);
        expect(found).toEqual([{ number: number(org.id), id: org.id, name: 'Acme' }]);
    });

    it("should answer members, groups and who administers an org", async () => {
        // Arrange
        const team = await orgs.createGroup(ana, org.id, 'Ops');

        // Act / Assert
        expect(await directory.isMember(org.id, ana)).toBe(true);
        expect(await directory.isMember(org.id, ben)).toBe(false);
        expect(await directory.memberNumber(org.id, ana)).toBe(number(ana));
        expect(await directory.memberNumber(org.id, ben)).toBeUndefined();
        expect(await directory.memberName(org.id, ana)).toBe('Ana');
        expect(await directory.hasGroup(org.id, team.id)).toBe(true);
        expect(await directory.groupNames([team.id, randomUUID()])).toEqual(new Map([[team.id, 'Ops']]));
        expect(await directory.administers(ana, [number(org.id)])).toBe(true);
        expect(await directory.administers(ben, [number(org.id)])).toBe(false);
    });

    it('should name an org workspace by its org, a person by name and email, and find who verified an email', async () => {
        // Act
        const named = await directory.principals([org.workspaceId, ana, randomUUID()]);

        // Assert
        expect(named).toEqual(
            new Map([
                [org.workspaceId, { id: org.workspaceId, name: 'Acme', org: true }],
                [ana, { id: ana, name: 'Ana', email: 'ana@acme.test' }]
            ])
        );
        expect(await directory.verifiedPerson('ANA@acme.test')).toEqual({ id: ana, name: 'Ana', email: 'ana@acme.test' });
        expect(await directory.verifiedPerson('ben@acme.test')).toBeUndefined();
    });
});
