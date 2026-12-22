import { ACCESS_KINDS, groupSubject, membersSubject, ownerSubject, PermissionError } from '../../../stores/permissions.js';
import { collection, set } from '../../records.js';
import { Permissions } from './Permissions.js';
import { accessFixture, type AccessFixture } from './testing.js';

let fixture: AccessFixture;
let clock: number;
let permissions: Permissions;
let ana: string;
let ben: string;
let cai: string;

beforeEach(async () => {
    clock = Date.parse('2026-11-22T10:00:00Z');
    fixture = accessFixture(() => new Date(clock));
    permissions = new Permissions(fixture.records, fixture.numbers, () => new Date(clock));
    ana = await fixture.person('Ana');
    ben = await fixture.person('Ben');
    cai = await fixture.person('Cai');
});

/** Makes an org of Ana's with members by role, and groups with their members */
async function acme(members: Record<string, string>, groups: Record<string, readonly string[]> = {}): Promise<{ id: string; workspaceId: string; number: string }> {
    const org = await fixture.org();
    await fixture.records.change(org.id, () => ({
        writes: [
            set({ role: 'owner', joinedAt: new Date(clock).toISOString() }, 'members', ana),
            ...Object.entries(members).map(([userId, role]) => set({ role, joinedAt: new Date(clock).toISOString() }, 'members', userId)),
            ...Object.entries(groups).map(([groupId, ids]) => set({ name: groupId, createdAt: new Date(clock).toISOString(), updatedAt: new Date(clock).toISOString(), members: Object.fromEntries(ids.map((id) => [id, true])) }, 'groups', groupId))
        ],
        result: undefined
    }));
    return { ...org, number: await fixture.number(org.id) };
}

describe('Permissions', () => {
    it('should allow the owner everything, and anyone else only what an entry that holds covers, with its right', async () => {
        // Arrange: Ana gives Ben the notes of her app a1, for an hour
        const owner = await fixture.number(ana);
        const entry = await permissions.make({ owner, pattern: '$.apps.a1.data.notes', subject: ownerSubject(await fixture.number(ben)), rights: ['read'], kind: 'share', until: new Date(clock + 3_600_000) });

        // Act
        const below = await permissions.allows(ben, owner, '$.apps.a1.data.notes.n1', 'read');
        const above = await permissions.allows(ben, owner, '$.apps.a1.data', 'read');
        const beside = await permissions.allows(ben, owner, '$.apps.a1.files', 'read');
        const write = await permissions.allows(ben, owner, '$.apps.a1.data.notes', 'write');
        const stranger = await permissions.allows(cai, owner, '$.apps.a1.data.notes', 'read');
        const own = await permissions.allows(ana, owner, '$.apps.a9', 'share');
        clock += 2 * 3_600_000;
        const expired = await permissions.allows(ben, owner, '$.apps.a1.data.notes', 'read');

        // Assert
        expect(entry).toMatchObject({ owner, pattern: '$.apps.a1.data.notes', rights: ['read'], kind: 'share' });
        expect([below, above, beside, write, stranger, own, expired]).toEqual([true, false, false, false, false, true, false]);
        expect(Object.keys(collection(await fixture.records.read(ana), 'permissions'))).toEqual([entry.id]);
    });

    it("should reach a person through their org's members, roles and groups, and as the org only outside the org's own tree", async () => {
        // Arrange: Ana's org Acme, with Ben a member in the group Sales and Cai an admin; Ben shares a dataset with Acme
        const org = await acme({ [ben]: 'member', [cai]: 'admin' }, { sales: [ben] });
        const number = org.number;
        await permissions.make({ owner: number, pattern: '$.apps.open', subject: membersSubject(number), rights: ['read'], kind: 'open' });
        await permissions.make({ owner: number, pattern: '$.apps.sales', subject: groupSubject(number, 'sales'), rights: ['read', 'write'], kind: 'access.edit' });
        await permissions.make({ owner: number, pattern: '$.apps.mine', subject: ownerSubject(number), rights: ['read'], kind: 'share' });
        await permissions.make({ owner: number, pattern: '$.apps', subject: membersSubject(number, 'admin'), rights: ['read', 'write', 'share'], kind: 'admins' });
        const benNumber = await fixture.number(ben);
        await permissions.make({ owner: benNumber, pattern: '$.data.prices', subject: ownerSubject(number), rights: ['read'], kind: 'share' });

        // Act
        const opened = await Promise.all([ben, cai].map((who) => permissions.allows(who, number, '$.apps.open', 'read')));
        const grouped = [await permissions.allows(ben, number, '$.apps.sales', 'write'), await permissions.allows(ben, number, '$.apps.open', 'write')];
        const admins = await Promise.all([ben, cai, ana].map((who) => permissions.allows(who, number, '$.apps.sales.files', 'share')));
        const inOwnTree = await permissions.allows(ben, number, '$.apps.mine', 'read');
        const forTheOrg = await permissions.allows(cai, benNumber, '$.data.prices', 'read');

        // Assert
        expect(opened).toEqual([true, true]);
        expect(grouped).toEqual([true, false]);
        expect(admins).toEqual([false, true, true]);
        expect(inOwnTree).toBe(false);
        expect(forTheOrg).toBe(true);
        expect(Object.keys(collection(await fixture.records.read(org.workspaceId), 'permissions'))).toHaveLength(4);
    });

    it('should pass an entry on only narrower, and revoke everything passed on from it', async () => {
        // Arrange: Ana shares her app a1 with Ben, who passes its notes on to Cai
        const owner = await fixture.number(ana);
        const root = await permissions.make({ owner, pattern: '$.apps.a1', subject: ownerSubject(await fixture.number(ben)), rights: ['read', 'write'], kind: 'share', until: new Date(clock + 3_600_000) });
        const caiSubject = ownerSubject(await fixture.number(cai));
        const passed = await permissions.make({ owner, pattern: '$.apps.a1.data.notes', subject: caiSubject, rights: ['read'], kind: 'passed', parent: root.id, until: new Date(clock + 7_200_000) });
        const wider = [
            { owner, pattern: '$.apps.*', rights: ['read'] as const },
            { owner, pattern: '$.apps.a1', rights: ['read', 'share'] as const },
            { owner: await fixture.number(ben), pattern: '$.apps.a1', rights: ['read'] as const }
        ];

        // Act
        const refused = await Promise.all(
            wider.map((each) =>
                permissions
                    .make({ owner: each.owner, pattern: each.pattern, subject: caiSubject, rights: [...each.rights], kind: 'passed', parent: root.id })
                    .then(() => 'made')
                    .catch((error: unknown) => (error instanceof PermissionError ? error.status : 'other'))
            )
        );
        const before = await permissions.allows(cai, owner, '$.apps.a1.data.notes.n1', 'read');
        const revoked = await permissions.revoke(root.id, ana);
        const after = await permissions.allows(cai, owner, '$.apps.a1.data.notes.n1', 'read');

        // Assert
        expect(passed.until).toBe(root.until);
        expect(refused).toEqual([403, 403, 403]);
        expect(before).toBe(true);
        expect(revoked.sort()).toEqual([root.id, passed.id].sort());
        expect(after).toBe(false);
        expect((await permissions.get(passed.id))?.revokedBy).toBe(ana);
        expect((await permissions.chain(passed.id)).map((entry) => entry.id)).toEqual([passed.id, root.id]);
    });

    it('should refuse an entry passed on from one that no longer holds, and one passed on too many times', async () => {
        // Arrange: a chain of eight entries of Ana's, and one revoked
        const owner = await fixture.number(ana);
        const subject = ownerSubject(await fixture.number(ben));
        let parent = (await permissions.make({ owner, pattern: '$.apps.a1', subject, rights: ['read'], kind: 'share' })).id;
        for (let depth = 1; depth < 8; depth++) parent = (await permissions.make({ owner, pattern: '$.apps.a1', subject, rights: ['read'], kind: 'passed', parent })).id;
        const gone = await permissions.make({ owner, pattern: '$.apps.a2', subject, rights: ['read'], kind: 'share' });
        await permissions.revoke(gone.id, ana);
        const refusal = (made: Promise<unknown>): Promise<unknown> => made.then(() => 'made').catch((error: unknown) => (error instanceof PermissionError ? error.status : 'other'));

        // Act
        const deep = await refusal(permissions.make({ owner, pattern: '$.apps.a1', subject, rights: ['read'], kind: 'passed', parent }));
        const fromRevoked = await refusal(permissions.make({ owner, pattern: '$.apps.a2', subject, rights: ['read'], kind: 'passed', parent: gone.id }));
        const badPattern = await refusal(permissions.make({ owner, pattern: 'not a path', subject, rights: ['read'], kind: 'share' }));

        // Assert
        expect([deep, fromRevoked, badPattern]).toEqual([400, 404, 400]);
    });

    it("should end a person's bound entries under an owner when the last link they opened there is revoked", async () => {
        // Arrange: Ben opened two of Ana's links and writes her menu through a bound entry; Cai has one of his own
        const owner = await fixture.number(ana);
        const benSubject = ownerSubject(await fixture.number(ben));
        const links = await Promise.all(['$.apps.a1', '$.apps.a2'].map((pattern) => permissions.make({ owner, pattern, subject: 'everyone', rights: ['read'], kind: 'link.use' })));
        for (const link of links) await permissions.make({ owner, pattern: link.pattern, subject: benSubject, rights: ['read'], kind: 'opened', parent: link.id });
        const caiLink = await permissions.make({ owner, pattern: '$.apps.a3', subject: 'everyone', rights: ['read'], kind: 'link.use' });
        await permissions.make({ owner, pattern: '$.apps.a3', subject: ownerSubject(await fixture.number(cai)), rights: ['read'], kind: 'opened', parent: caiLink.id });
        const bound = await permissions.make({ owner, pattern: '$.data.menu', subject: benSubject, rights: ['read', 'write'], kind: 'bound' });
        const caiBound = await permissions.make({ owner, pattern: '$.data.menu', subject: ownerSubject(await fixture.number(cai)), rights: ['read', 'write'], kind: 'bound' });

        // Act
        const first = await permissions.revoke(links[0]?.id ?? '', ana);
        const second = await permissions.revoke(links[1]?.id ?? '', ana);

        // Assert
        expect(first).not.toContain(bound.id);
        expect(second).toContain(bound.id);
        expect((await permissions.get(bound.id))?.revokedBy).toBe(ana);
        expect((await permissions.get(caiBound.id))?.revokedAt).toBeUndefined();
    });

    it("should end a member's access and bound entries on the org's datasets when they leave it", async () => {
        // Arrange: Ben, a member of Ana's org Acme, edits an app and writes its catalog through a bound entry
        const org = await acme({ [ben]: 'member' });
        const subject = ownerSubject(await fixture.number(ben));
        const access = await permissions.make({ owner: org.number, pattern: '$.instance.a1', subject, rights: ['read', 'write'], kind: 'access.edit' });
        const bound = await permissions.make({ owner: org.number, pattern: '$.data.catalog', subject, rights: ['read', 'write'], kind: 'bound' });

        // Act: what the org's store does when a member leaves
        const revoked = await permissions.revokeAll({ owner: org.number, subject, kinds: ACCESS_KINDS }, undefined);
        const ended = await permissions.endBound(org.number, subject, undefined);

        // Assert
        expect(revoked).toEqual([access.id, bound.id]);
        expect(ended).toEqual([]);
        expect((await permissions.get(bound.id))?.revokedAt).toBeDefined();
    });

    it('should find entries by subject and maker across owners, newest first, and what a person shared', async () => {
        // Arrange: Ana and Cai each share with Ben; Ben passes Ana's on to Cai
        const benSubject = ownerSubject(await fixture.number(ben));
        const fromAna = await permissions.make({ owner: await fixture.number(ana), pattern: '$.instance.a1.app', subject: benSubject, rights: ['read'], kind: 'share', madeBy: ana });
        clock += 1000;
        const fromCai = await permissions.make({ owner: await fixture.number(cai), pattern: '$.data.d1', subject: benSubject, rights: ['read'], kind: 'share', madeBy: cai });
        clock += 1000;
        const passed = await permissions.make({ owner: await fixture.number(ana), pattern: '$.instance.a1.app', subject: ownerSubject(await fixture.number(cai)), rights: ['read'], kind: 'passed', parent: fromAna.id, madeBy: ben });
        await permissions.make({ owner: await fixture.number(ana), pattern: '$.instance.a2', subject: ownerSubject(await fixture.number(ana)), rights: ['read'], kind: 'creator', madeBy: ana });

        // Act
        const withBen = await permissions.held({ subject: benSubject, newestFirst: true });
        const datasets = await permissions.held({ subject: benSubject, datasets: true });
        const byBen = await permissions.sharedBy(await fixture.number(ben), ben);
        const byAna = await permissions.sharedBy(await fixture.number(ana), ana);

        // Assert
        expect(withBen.map((entry) => entry.id)).toEqual([fromCai.id, fromAna.id]);
        expect(datasets.map((entry) => entry.id)).toEqual([fromCai.id]);
        expect(byBen.map((entry) => entry.id)).toEqual([passed.id]);
        expect(byAna.map((entry) => entry.id)).toEqual([passed.id, fromAna.id]);
    });

    it('should answer which entries are revoked, and the ones revoked since a time', async () => {
        // Arrange
        const owner = await fixture.number(ana);
        const subject = ownerSubject(await fixture.number(ben));
        const kept = await permissions.make({ owner, pattern: '$.apps.a1', subject, rights: ['read'], kind: 'share' });
        const old = await permissions.make({ owner, pattern: '$.apps.a2', subject, rights: ['read'], kind: 'share' });
        const recent = await permissions.make({ owner, pattern: '$.apps.a3', subject, rights: ['read'], kind: 'share' });
        await permissions.revoke(old.id, ana);
        clock += 2 * 86_400_000;
        await permissions.revoke(recent.id, ana);

        // Act
        const among = await permissions.revokedAmong([kept.id, old.id, recent.id, 'not an id']);
        const since = await permissions.revokedSince(new Date(clock - 60_000));
        const sinceEarlier = await permissions.revokedSince(new Date(clock - 3 * 86_400_000));

        // Assert
        expect([...among].sort()).toEqual([old.id, recent.id].sort());
        expect(since).toEqual([recent.id]);
        expect(sinceEarlier.sort()).toEqual([old.id, recent.id].sort());
    });

    it('should write a transaction to each owner once at its end, with its audit entry, and nothing when it fails', async () => {
        // Arrange
        const org = await acme({ [ben]: 'member' });
        const subject = ownerSubject(await fixture.number(ben));
        await permissions.make({ owner: org.number, pattern: '$.instance.a1', subject, rights: ['read'], kind: 'access.view' });

        // Act: replace Ben's access as AppAccess does, then fail another
        await permissions.transaction(async (table) => {
            await table.revokeAll({ owner: org.number, pattern: '$.instance.a1', subject, kinds: ACCESS_KINDS }, ana);
            await table.make({ owner: org.number, pattern: '$.instance.a1', subject, rights: ['read', 'write'], kind: 'access.edit', madeBy: ana });
            await table.audit({ orgId: org.id, actorId: ana, action: 'access.set', targetKind: 'app', targetId: 'a1' });
        });
        const failed = await permissions
            .transaction(async (table) => {
                await table.make({ owner: org.number, pattern: '$.instance.a2', subject, rights: ['read'], kind: 'access.view' });
                throw new Error('stop');
            })
            .catch((error: unknown) => (error as Error).message);

        // Assert
        const records = await fixture.records.read(org.id);
        const live = await permissions.held({ owner: org.number, subject, live: true });
        expect(failed).toBe('stop');
        expect(live.map((entry) => entry.kind)).toEqual(['access.edit']);
        expect(Object.values(collection(records, 'audit')).map((entry) => entry['action'])).toEqual(['access.set']);
        expect(Object.keys(collection(records, 'permissions'))).toHaveLength(2);
    });

    it('should give an app its creator once, set how long requests wait on bound entries, and record a use', async () => {
        // Arrange
        const org = await acme({ [ben]: 'builder' });
        const subject = ownerSubject(await fixture.number(cai));
        const bound = await permissions.make({ owner: org.number, pattern: '$.data.menu', subject, rights: ['read', 'request'], kind: 'bound', requestDays: 7 });

        // Act
        await permissions.ensureCreator(org.number, '$.instance.a1', ben);
        await permissions.ensureCreator(org.number, '$.instance.a1', ben);
        await permissions.setRequestDays(org.number, '$.data.menu', 3);
        clock += 5000;
        await permissions.used(bound.id);

        // Assert
        const creators = await permissions.held({ owner: org.number, kinds: ['creator'] });
        expect(creators.map((entry) => [entry.subject, entry.madeBy])).toEqual([[ownerSubject(await fixture.number(ben)), ben]]);
        expect(await permissions.allows(ben, org.number, '$.instance.a1.app', 'share')).toBe(true);
        expect(await permissions.get(bound.id)).toMatchObject({ requestDays: 3, lastUsedAt: new Date(clock).toISOString() });
    });

    it('should know owners by number both ways, and no one by an id that has none', async () => {
        // Arrange
        const org = await acme({});

        // Act
        const byWorkspace = await permissions.numberOf(org.workspaceId);
        const back = await permissions.workspaceOf(org.number);
        const unknown = await permissions.numberOf('00000000-0000-4000-8000-000000000999');

        // Assert
        expect(byWorkspace).toBe(org.number);
        expect(back).toBe(org.workspaceId);
        expect(unknown).toBeUndefined();
        expect(await permissions.holder('00000000-0000-4000-8000-000000000999')).toBeUndefined();
    });
});
