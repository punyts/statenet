import { randomUUID } from 'node:crypto';
import { collection } from '../../records.js';
import { SERVER_ACTOR } from '../../../stores/orgs.js';
import { Orgs } from './Orgs.js';
import { FakePermissions, status, TestRecords, tickingClock } from './testing.js';

let records: TestRecords;
let permissions: FakePermissions;
let clock: ReturnType<typeof tickingClock>;
let orgs: Orgs;
let ana: string;
let ben: string;
let cai: string;

beforeEach(async () => {
    clock = tickingClock();
    records = new TestRecords(clock.now);
    permissions = new FakePermissions(records);
    orgs = new Orgs(records, permissions.store, clock.now);
    ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
    ben = await records.person(randomUUID(), 'Ben', 'ben@acme.test');
    cai = await records.person(randomUUID(), 'Cai', 'cai@acme.test', false);
});

describe('Orgs', () => {
    it('should make an org with its workspace and its maker as owner, and refuse a slug that is taken', async () => {
        // Act
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        const taken = await status(orgs.create(ben, { name: 'Other', slug: 'acme' }));

        // Assert
        expect(org).toMatchObject({ name: 'Acme', slug: 'acme' });
        expect(await orgs.of(ana)).toEqual([expect.objectContaining({ id: org.id, role: 'owner', workspaceId: org.workspaceId })]);
        expect(await orgs.byWorkspace(org.workspaceId)).toEqual(org);
        expect(await orgs.bySlug('acme')).toEqual(org);
        expect(await orgs.get(org.workspaceId)).toBeUndefined();
        expect(taken).toBe(409);
        expect((await orgs.auditLog(ana, org.id)).map((event) => event['action'])).toEqual(['org.created']);
        expect(permissions.made.map((entry) => [entry.kind, entry.pattern])).toEqual([
            ['admins', '$'],
            ['defaults', '$.defaults']
        ]);
    });

    it('should keep an invite waiting for the person it names, to join or decline from their own page', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        const other = await orgs.create(ana, { name: 'Other', slug: 'other' });
        await orgs.invite(ana, org.id, { email: 'Ben@Acme.test', role: 'builder' });
        await orgs.invite(ana, other.id, { email: 'ben@acme.test', role: 'member' });
        await orgs.invite(ana, org.id, { email: 'cai@acme.test', role: 'member' });

        // Act
        const waiting = await orgs.pendingFor(ben);
        const unverified = await orgs.pendingFor(cai);
        const byOthers = await status(orgs.acceptInvite(waiting[0]!.id, cai));
        const declineByOthers = await status(orgs.decline(waiting[1]!.id, ana));
        const joined = await orgs.acceptInvite(waiting.find((invite) => invite.org.id === org.id)!.id, ben);
        await orgs.decline(waiting.find((invite) => invite.org.id === other.id)!.id, ben);
        const after = await orgs.pendingFor(ben);
        const again = await status(orgs.acceptInvite(waiting.find((invite) => invite.org.id === other.id)!.id, ben));

        // Assert
        expect(waiting.map((invite) => [invite.org.name, invite.role, invite.invitedBy])).toEqual([
            ['Other', 'member', 'Ana'],
            ['Acme', 'builder', 'Ana']
        ]);
        expect(unverified).toEqual([]);
        expect(byOthers).toBe(403);
        expect(declineByOthers).toBe(404);
        expect(joined.id).toBe(org.id);
        expect(await orgs.role(org.id, ben)).toBe('builder');
        expect(after).toEqual([]);
        expect(again).toBe(404);
        expect(await orgs.role(other.id, ben)).toBeUndefined();
    });

    it('should not show an invite to an org the person is in already, and stop the link of a declined invite', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        const declined = await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'member' });
        const waiting = await orgs.pendingFor(ben);
        await orgs.decline(waiting[0]!.id, ben);
        const self = await orgs.invite(ana, org.id, { email: 'ana@acme.test', role: 'member' });

        // Act / Assert
        expect(await status(orgs.accept(declined.token, ben))).toBe(404);
        expect(await orgs.invitation(declined.token)).toBeUndefined();
        expect(await orgs.pendingFor(ana)).toEqual([]);
        expect(await orgs.invitation(self.token)).toBeDefined();
    });

    it('should let an invite be accepted once, only by its verified email, before it expires', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        const team = await orgs.createGroup(ana, org.id, 'Field Ops');
        const forBen = await orgs.invite(ana, org.id, { email: 'BEN@acme.test', role: 'builder', groups: [team.id] });
        const forCai = await orgs.invite(ana, org.id, { email: 'cai@acme.test', role: 'member' });

        // Act
        const wrongPerson = await status(orgs.accept(forBen.token, cai));
        await orgs.accept(forBen.token, ben);
        const again = await status(orgs.accept(forBen.token, ben));
        const unverified = await status(orgs.accept(forCai.token, cai));

        // Assert
        expect(wrongPerson).toBe(403);
        expect(again).toBe(404);
        expect(unverified).toBe(403);
        expect(await orgs.role(org.id, ben)).toBe('builder');
        expect(await orgs.groupIdsOf(org.id, ben)).toEqual([team.id]);
        expect(await orgs.role(org.id, cai)).toBeUndefined();
    });

    it('should refuse an invite past its days, and close it when the org invites again', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        const old = await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'member' });
        clock.advance(8 * 86_400_000);

        // Act
        const late = await status(orgs.accept(old.token, ben));
        const pending = await orgs.pendingFor(ben);
        const unasked = await orgs.unasked(org.id, 'ben@acme.test');
        await orgs.invite(ana, org.id, { email: 'cai@acme.test', role: 'member' });

        // Assert
        expect(late).toBe(404);
        expect(pending).toEqual([]);
        expect(unasked).toBe(true);
        expect(collection(await records.read(org.id), 'invites')[old.id]?.['open']).toBe(false);
    });

    it('should say an address is asked while it has an open invite or is a member', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'member' });

        // Act
        const invited = await orgs.unasked(org.id, 'BEN@acme.test');
        const member = await orgs.unasked(org.id, 'ana@acme.test');
        const stranger = await orgs.unasked(org.id, 'dee@acme.test');

        // Assert
        expect([invited, member, stranger]).toEqual([false, false, true]);
    });

    it('should keep roles to the people allowed to change them, and always keep an owner', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        await orgs.accept((await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'admin' })).token, ben);

        // Act
        const adminMakesOwner = await status(orgs.setRole(ben, org.id, ben, 'owner'));
        const lastOwnerLeaves = await status(orgs.remove(ana, org.id, ana));
        const lastOwnerSteps = await status(orgs.setRole(ana, org.id, ana, 'member'));
        await orgs.setRole(ana, org.id, ben, 'owner');
        await orgs.remove(ana, org.id, ana);

        // Assert
        expect(adminMakesOwner).toBe(403);
        expect(lastOwnerLeaves).toBe(409);
        expect(lastOwnerSteps).toBe(409);
        expect((await orgs.members(ben, org.id)).map((member) => [member.name, member.role])).toEqual([['Ben', 'owner']]);
        expect((await orgs.auditLog(ben, org.id)).map((event) => event['action'])).toContain('member.left');
    });

    it('should let admins manage builders and members only, and refuse members and strangers', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        await orgs.accept((await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'admin' })).token, ben);
        const dee = await records.person(randomUUID(), 'Dee', 'dee@acme.test');
        await orgs.accept((await orgs.invite(ana, org.id, { email: 'dee@acme.test', role: 'member' })).token, dee);

        // Act
        const adminRaisesMember = await status(orgs.setRole(ben, org.id, dee, 'builder'));
        const adminMakesAdmin = await status(orgs.setRole(ben, org.id, dee, 'admin'));
        const adminInvitesOwner = await status(orgs.invite(ben, org.id, { email: 'eve@acme.test', role: 'owner' }));
        const memberMakesGroup = await status(orgs.createGroup(dee, org.id, 'Ops'));
        const memberSeesAudit = await status(orgs.auditLog(dee, org.id));
        const strangerSeesMembers = await status(orgs.members(cai, org.id));
        const memberLeaves = await status(orgs.remove(dee, org.id, dee));

        // Assert
        expect(adminRaisesMember).toBeUndefined();
        expect(adminMakesAdmin).toBe(403);
        expect(adminInvitesOwner).toBe(403);
        expect(memberMakesGroup).toBe(403);
        expect(memberSeesAudit).toBe(403);
        expect(strangerSeesMembers).toBe(404);
        expect(memberLeaves).toBeUndefined();
        expect(await orgs.of(dee)).toEqual([]);
    });

    it('should take a removed member out of their groups and revoke what membership gave them', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        await orgs.accept((await orgs.invite(ana, org.id, { email: 'ben@acme.test', role: 'member' })).token, ben);
        const team = await orgs.createGroup(ana, org.id, 'Ops');
        await orgs.setGroupMember(ana, org.id, team.id, ben, true);
        const [orgNumber, benNumber] = [await permissions.numberOf(org.id), await permissions.numberOf(ben)];

        // Act
        await orgs.remove(ana, org.id, ben);

        // Assert
        expect(await orgs.groups(ana, org.id)).toEqual([{ id: team.id, name: 'Ops', members: [] }]);
        expect(await orgs.role(org.id, ben)).toBeUndefined();
        expect(permissions.revoked).toEqual([
            expect.objectContaining({ owner: orgNumber, subject: `owner:${benNumber}` }),
            expect.objectContaining({ owner: benNumber, subject: `members:${orgNumber}.admin`, kinds: ['org-read'] })
        ]);
        expect(permissions.ended).toEqual([{ owner: orgNumber, subject: `owner:${benNumber}` }]);
    });

    it('should keep group names unique, and groups to the org members', async () => {
        // Arrange
        const org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
        const team = await orgs.createGroup(ana, org.id, 'Ops');

        // Act
        const twice = await status(orgs.createGroup(ana, org.id, 'Ops'));
        const stranger = await status(orgs.setGroupMember(ana, org.id, team.id, cai, true));
        const noGroup = await status(orgs.setGroupMember(ana, org.id, randomUUID(), ana, true));

        // Assert
        expect([twice, stranger, noGroup]).toEqual([409, 404, 404]);
    });

    it('should let the server make an org with no members and invite its first owner', async () => {
        // Arrange
        const org = await orgs.create(undefined, { name: 'Magnetic', slug: 'magnetic' });

        // Act
        const invite = await orgs.invite(SERVER_ACTOR, org.id, { email: 'ana@acme.test', role: 'owner' });
        const shown = await orgs.invitation(invite.token);
        await orgs.accept(invite.token, ana);

        // Assert
        expect(shown).toEqual({ org, email: 'ana@acme.test', role: 'owner' });
        expect(await orgs.role(org.id, ana)).toBe('owner');
    });
});
