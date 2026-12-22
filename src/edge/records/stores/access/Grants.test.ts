import { randomUUID } from 'node:crypto';
import { textKey } from '../../layout.js';
import { collection, set } from '../../records.js';
import { Grants } from './Grants.js';
import { accessFixture, type AccessFixture } from './testing.js';

const APP = { id: '00000000-0000-4000-8000-000000000001', name: 'notes' };

describe('Grants', () => {
    let fixture: AccessFixture;
    let clock: number;
    let owner: string;
    let bob: string;
    let carol: string;
    let mallory: string;
    const grantsAt = (): Grants => new Grants(fixture.records, fixture.numbers, () => new Date(clock++ * 1000));

    beforeEach(async () => {
        clock = 1;
        fixture = accessFixture(() => new Date(clock * 1000));
        owner = await fixture.person('owner');
        bob = await fixture.person('bob');
        carol = await fixture.person('carol');
        mallory = await fixture.person('mallory');
    });

    it('should make a link with a random token and find it again by the token, keeping only its hash in the lookup', async () => {
        // Arrange
        const grants = grantsAt();

        // Act
        const grant = await grants.create(owner, APP, 'use');
        const found = await grantsAt().byToken(grant.token);

        // Assert
        expect(grant.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
        expect(grant).toMatchObject({ ownerId: owner, appId: APP.id, appName: 'notes', right: 'use', members: {} });
        expect(found).toEqual(grant);
        expect(await grants.byToken('not a token')).toBeUndefined();
        expect(await fixture.records.find('permission-token', grant.token)).toEqual([]);
    });

    it('should never make the owner a member, nor join a revoked link', async () => {
        // Arrange
        const grants = grantsAt();
        const grant = await grants.create(owner, APP, 'use');
        const other = await grants.create(owner, APP, 'view');
        await grants.revoke(owner, other.id);

        // Act
        await grants.join(grant.id, owner);
        await grants.join(other.id, bob);

        // Assert
        expect((await grants.byToken(grant.token))?.members).toEqual({});
        expect((await grants.byToken(other.token))?.members).toEqual({});
    });

    it('should make whoever opens a link a member once, and forget that they rejected the app', async () => {
        // Arrange
        const grants = grantsAt();
        const grant = await grants.create(owner, APP, 'use');
        await fixture.records.change(bob, () => ({ writes: [set({ appId: APP.id, answer: 'rejected', answeredAt: new Date(0).toISOString() }, 'shareAnswers', textKey(APP.id))], result: undefined }));

        // Act
        const joined = await grants.join(grant.id, bob);
        await grants.join(grant.id, bob);

        // Assert
        expect(Object.keys(joined?.members ?? {})).toEqual([bob]);
        expect((await grants.forApp(owner, APP.id))[0]?.members).toEqual(joined?.members);
        expect(collection(await fixture.records.read(bob), 'shareAnswers')).toEqual({});
        expect(Object.keys(collection(await fixture.records.read(owner), 'permissions'))).toHaveLength(2);
    });

    it('should prefer a live use link to a view link, mark a view left after a revoked use, and fall back to a revoked one', async () => {
        // Arrange
        const grants = grantsAt();
        const view = await grants.create(owner, APP, 'view');
        const use = await grants.create(owner, APP, 'use');
        await grants.join(view.id, bob);
        await grants.join(use.id, bob);

        // Act
        const both = await grants.access(APP.id, bob);
        await grants.revoke(owner, use.id);
        const viewOnly = await grants.access(APP.id, bob);
        await grants.revoke(owner, view.id);
        const none = await grants.access(APP.id, bob);

        // Assert
        expect(both).toEqual({ live: expect.objectContaining({ id: use.id }) });
        expect(viewOnly).toEqual({ live: expect.objectContaining({ id: view.id }), usedBefore: true });
        expect(none).toEqual({ revoked: expect.objectContaining({ id: view.id }) });
        expect(await grants.access(APP.id, carol)).toBeUndefined();
    });

    it('should revoke every live link of an app with revokeApp, and answer only those', async () => {
        // Arrange
        const grants = grantsAt();
        const app = { id: randomUUID(), name: 'gone' };
        const use = await grants.create(owner, app, 'use');
        const view = await grants.create(owner, app, 'view');
        const earlier = await grants.create(owner, app, 'remix');
        await grants.revoke(owner, earlier.id);
        const other = await grants.create(owner, { id: randomUUID(), name: 'kept' }, 'use');

        // Act
        const revoked = await grants.revokeApp(owner, app.id);

        // Assert
        expect(revoked.map((grant) => grant.id).sort()).toEqual([use.id, view.id].sort());
        expect(revoked.every((grant) => grant.revokedAt !== undefined)).toBe(true);
        expect((await grants.forApp(owner, other.appId))[0]?.revokedAt).toBeUndefined();
    });

    it('should give no access to the app through a remix link, and list only live shared apps', async () => {
        // Arrange
        const grants = grantsAt();
        const remix = await grants.create(owner, APP, 'remix');
        await grants.join(remix.id, bob);
        const use = await grants.create(owner, { id: '00000000-0000-4000-8000-000000000002', name: 'diary' }, 'use');
        await grants.join(use.id, bob);

        // Act
        const access = await grants.access(APP.id, bob);
        const shared = await grants.sharedWith(bob);

        // Assert
        expect(access).toBeUndefined();
        expect(shared.map((grant) => grant.appName)).toEqual(['diary']);
    });

    it("should refuse to revoke another owner's link", async () => {
        // Arrange
        const grants = grantsAt();
        const grant = await grants.create(owner, APP, 'use');

        // Act
        const revoked = await grants.revoke(mallory, grant.id);

        // Assert
        expect(revoked).toBeUndefined();
        expect((await grants.byToken(grant.token))?.revokedAt).toBeUndefined();
    });

    it("should keep an org's links under the org's workspace", async () => {
        // Arrange
        const grants = grantsAt();
        const org = await fixture.org();

        // Act
        const grant = await grants.create(org.workspaceId, APP, 'view', bob);
        await grants.join(grant.id, carol);

        // Assert
        expect(grant.ownerId).toBe(org.workspaceId);
        expect((await grants.sharedWith(carol)).map((each) => each.id)).toEqual([grant.id]);
        expect(Object.keys(collection(await fixture.records.read(org.id), 'permissions'))).toHaveLength(2);
    });
});
