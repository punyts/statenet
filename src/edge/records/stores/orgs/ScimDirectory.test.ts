import { randomUUID } from 'node:crypto';
import { ScimError } from '../../../scim/schemas.js';
import type { ScimUserInput } from '../../../scim/schemas.js';
import type { Org } from '../../../stores/orgs.js';
import { OrgDomains } from './OrgDomains.js';
import { Orgs } from './Orgs.js';
import { OrgScim } from './OrgScim.js';
import { ScimDirectory } from './ScimDirectory.js';
import { FakePermissions, status, TestRecords, tickingClock } from './testing.js';

let records: TestRecords;
let permissions: FakePermissions;
let orgs: Orgs;
let domains: OrgDomains;
let scim: OrgScim;
let directory: ScimDirectory;
let ana: string;
let org: Org;

const pushed = (name: string, active = true): ScimUserInput => ({ userName: name, email: `${name}@acme.test`, displayName: name.toUpperCase(), active });
const scimStatus = async (work: Promise<unknown>): Promise<string | undefined> => work.then(() => undefined).catch((error: unknown) => (error instanceof ScimError ? `${error.status} ${error.scimType ?? ''}`.trim() : String(error)));

beforeEach(async () => {
    const clock = tickingClock();
    records = new TestRecords(clock.now);
    permissions = new FakePermissions(records);
    orgs = new Orgs(records, permissions.store, clock.now);
    let txt: string[][] = [];
    domains = new OrgDomains(records, orgs, async () => txt, clock.now);
    scim = new OrgScim(records, orgs, clock.now);
    directory = new ScimDirectory(records, domains, permissions.store, clock.now);
    ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
    org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
    const claimed = await domains.add(ana, org.id, 'acme.test');
    txt = [[claimed.recordValue]];
    await domains.verify(ana, org.id, 'acme.test');
});

describe('OrgScim', () => {
    it('should need a verified domain to turn on, accept only its current token, and keep owners to it', async () => {
        // Arrange
        const bare = await orgs.create(ana, { name: 'Bare', slug: 'bare' });
        const noDomain = await status(scim.enable(ana, bare.id));

        // Act
        const token = await scim.enable(ana, org.id);
        const twice = await status(scim.enable(ana, org.id));
        const replaced = await scim.replaceToken(ana, org.id);

        // Assert
        expect(noDomain).toBe(409);
        expect(twice).toBe(409);
        expect(await scim.isOn(org.id)).toBe(true);
        expect(await scim.accepts(org.id, token)).toBe(false);
        expect(await scim.accepts(org.id, replaced)).toBe(true);
        expect((await scim.status(ana, org.id))?.lastUsedAt).toBeDefined();
    });

    it('should drop the held people and make pushed groups ordinary when turned off', async () => {
        // Arrange
        await scim.enable(ana, org.id);
        const held = await directory.createUser(org.id, pushed('ben'));
        const group = await directory.createGroup(org.id, { displayName: 'Field', members: [held.row.id] });

        // Act
        await scim.disable(ana, org.id);

        // Assert
        expect(await scim.isOn(org.id)).toBe(false);
        expect(await directory.user(org.id, held.row.id)).toBeUndefined();
        expect(await orgs.groups(ana, org.id)).toEqual([{ id: group.row.id, name: 'Field', members: [] }]);
    });
});

describe('ScimDirectory', () => {
    it('should hold a pushed person until they sign in, then make them a member with their pushed groups', async () => {
        // Arrange
        await scim.enable(ana, org.id);
        const held = await directory.createUser(org.id, pushed('ben'));
        const group = await directory.createGroup(org.id, { displayName: 'Field', members: [held.row.id] });
        const ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');

        // Act
        const joined = await directory.signedIn(ben, 'BEN@acme.test');
        const again = await directory.signedIn(ben, 'ben@acme.test');

        // Assert
        expect(held.outcome).toEqual({ removed: [], regrouped: [] });
        expect(joined).toEqual([org.id]);
        expect(again).toEqual([]);
        expect(await orgs.role(org.id, ben)).toBe('member');
        expect(await orgs.groupIdsOf(org.id, ben)).toEqual([group.row.id]);
        expect((await orgs.members(ana, org.id)).find((member) => member.userId === ben)?.scim).toBe(true);
        expect(await status(orgs.remove(ana, org.id, ben))).toBe(409);
        expect((await scim.status(ana, org.id))?.held).toBe(0);
    });

    it('should link a pushed person to a member who has the email already, and remove them when deactivated', async () => {
        // Arrange
        await scim.enable(ana, org.id);
        const ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');
        await orgs.accept((await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'builder' })).token, ben);
        const held = await directory.createUser(org.id, pushed('ben'));

        // Act
        const deactivated = await directory.replaceUser(org.id, held.row.id, pushed('ben', false));

        // Assert
        expect(deactivated?.outcome).toEqual({ removed: [ben], regrouped: [] });
        expect(await orgs.role(org.id, ben)).toBeUndefined();
        expect(permissions.revoked.length).toBeGreaterThan(0);
        expect((await orgs.auditLog(ana, org.id)).map((event) => event['action'])).toContain('member.deprovisioned');
    });

    it("should never remove the org's last owner, and refuse a second user with the same name or email", async () => {
        // Arrange
        await scim.enable(ana, org.id);
        const held = await directory.createUser(org.id, pushed('ana'));

        // Act
        const lastOwner = await scimStatus(directory.deleteUser(org.id, held.row.id));
        const twice = await scimStatus(directory.createUser(org.id, { ...pushed('ANA'), email: 'other@acme.test' }));
        const outside = await scimStatus(directory.createUser(org.id, { ...pushed('dee'), email: 'dee@elsewhere.test' }));

        // Assert
        expect(lastOwner).toBe('409 mutability');
        expect(twice).toBe('409 uniqueness');
        expect(outside).toBe('400 invalidValue');
        expect(await orgs.role(org.id, ana)).toBe('owner');
    });

    it('should list and filter users and groups in the order they were pushed', async () => {
        // Arrange
        await scim.enable(ana, org.id);
        const ben = await directory.createUser(org.id, pushed('ben'));
        const cai = await directory.createUser(org.id, pushed('cai', false));
        const group = await directory.createGroup(org.id, { displayName: 'Field', externalId: 'g1', members: [ben.row.id, cai.row.id] });
        await orgs.createGroup(ana, org.id, 'Local');

        // Act
        const all = await directory.listUsers(org.id, [], 1, 10);
        const page = await directory.listUsers(org.id, [], 2, 1);
        const byName = await directory.listUsers(org.id, [{ attribute: 'username', value: 'CAI' }], 1, 10);
        const inactive = await directory.listUsers(org.id, [{ attribute: 'active', value: false }], 1, 10);
        const groups = await directory.listGroups(org.id, [{ attribute: 'members.value', value: cai.row.id }], 1, 10);
        const members = await directory.membersOf([group.row.id]);

        // Assert
        expect(all.rows.map((row) => row.user_name)).toEqual(['ben', 'cai']);
        expect(page).toMatchObject({ total: 2, rows: [{ user_name: 'cai' }] });
        expect(byName.rows.map((row) => row.id)).toEqual([cai.row.id]);
        expect(inactive.rows.map((row) => row.id)).toEqual([cai.row.id]);
        expect(groups.rows).toEqual([expect.objectContaining({ id: group.row.id, name: 'Field', external_id: 'g1' })]);
        expect(members.get(group.row.id)).toEqual([
            { id: ben.row.id, display: 'BEN' },
            { id: cai.row.id, display: 'CAI' }
        ]);
        await expect(directory.listUsers(org.id, [{ attribute: 'title', value: 'x' }], 1, 10)).rejects.toBeInstanceOf(ScimError);
    });

    it('should regroup the people who leave a pushed group, and revoke its access when it is deleted', async () => {
        // Arrange
        await scim.enable(ana, org.id);
        const held = await directory.createUser(org.id, pushed('ben'));
        const group = await directory.createGroup(org.id, { displayName: 'Field', members: [held.row.id] });
        const ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');
        await directory.signedIn(ben, 'ben@acme.test');

        // Act
        const replaced = await directory.replaceGroup(org.id, group.row.id, { displayName: 'Field Ops', members: [] });
        const deleted = await directory.deleteGroup(org.id, group.row.id);
        const orgNumber = await permissions.numberOf(org.id);

        // Assert
        expect(replaced?.outcome).toEqual({ removed: [], regrouped: [ben] });
        expect(replaced?.row.name).toBe('Field Ops');
        expect(deleted).toEqual({ removed: [], regrouped: [] });
        expect(await directory.group(org.id, group.row.id)).toBeUndefined();
        expect(permissions.revoked).toContainEqual(expect.objectContaining({ owner: orgNumber, subject: `group:${orgNumber}.${group.row.id}` }));
        expect(await status(orgs.setGroupMember(ana, org.id, (await orgs.createGroup(ana, org.id, 'Field Ops')).id, ben, true))).toBeUndefined();
    });
});
