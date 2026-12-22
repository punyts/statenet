import { sessionKeyOf } from '../../../stores/accounts.js';
import { LookupTaken } from '../../lookups.js';
import { MemoryEdgeRecords, collection } from '../../records.js';
import { Accounts } from './Accounts.js';
import { Sessions } from './Sessions.js';

/** Two people to start sessions for */
async function twoUsers(records: MemoryEdgeRecords): Promise<[string, string]> {
    const accounts = new Accounts(records);
    const one = await accounts.signIn({ provider: 'dev', subject: 'one' }, { name: 'One' });
    const two = await accounts.signIn({ provider: 'dev', subject: 'two' }, { name: 'Two' });
    return [one.id, two.id];
}

describe('Accounts', () => {
    it('should make a user on the first sign-in of an identity and keep it on the next', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const accounts = new Accounts(records);

        // Act
        const first = await accounts.signIn({ provider: 'linkedin', subject: 'abc' }, { name: 'Ana' });
        const second = await accounts.signIn({ provider: 'linkedin', subject: 'abc' }, { name: 'Ana Silva', picture: 'https://example.com/a.png' });

        // Assert
        expect(second.id).toBe(first.id);
        expect(second.createdAt).toBe(first.createdAt);
        expect(second).toMatchObject({ name: 'Ana Silva', picture: 'https://example.com/a.png' });
        expect(await new Accounts(records).user(first.id)).toEqual(second);
        expect(await records.owners('user')).toEqual([first.id]);
    });

    it('should make different users for the same subject at different providers, and one for two first sign-ins at once', async () => {
        // Arrange
        const accounts = new Accounts(new MemoryEdgeRecords());

        // Act
        const [a, b, c] = await Promise.all([
            accounts.signIn({ provider: 'linkedin', subject: 'same' }, { name: 'A' }),
            accounts.signIn({ provider: 'dev', subject: 'same' }, { name: 'B' }),
            accounts.signIn({ provider: 'dev', subject: 'same' }, { name: 'B' })
        ]);

        // Assert
        expect(a.id).not.toBe(b.id);
        expect(c.id).toBe(b.id);
        expect(await accounts.user(a.id)).toBeDefined();
        expect(await accounts.user(b.id)).toBeDefined();
    });

    it('should sign in by an email address as one account: made at first, verified, then the same for a provider that verified it', async () => {
        // Arrange
        const accounts = new Accounts(new MemoryEdgeRecords());

        // Act
        const made = await accounts.signInByEmail(' Cleo@Example.com ', 'Cleo Park');
        const again = await accounts.signInByEmail('cleo@example.com');
        const linked = await accounts.signIn({ provider: 'linkedin', subject: 'cleo' }, { name: 'Cleo P.', email: 'CLEO@example.com', emailVerified: true });
        const unverified = await accounts.signIn({ provider: 'google', subject: 'cleo' }, { name: 'Cleo', email: 'cleo@example.com', emailVerified: false });

        // Assert
        expect(made).toMatchObject({ name: 'Cleo Park', email: 'cleo@example.com' });
        expect(again.id).toBe(made.id);
        expect(again.name).toBe('Cleo Park');
        expect(linked.id).toBe(made.id);
        expect(unverified.id).not.toBe(made.id);
        expect((await accounts.byVerifiedEmail('CLEO@example.com'))?.id).toBe(made.id);
        expect(await accounts.byVerifiedEmail('nobody@example.com')).toBeUndefined();
    });

    it('should join the oldest account that has the email verified, and mark the identity of an org', async () => {
        // Arrange
        let now = new Date('2026-12-01T00:00:00.000Z');
        const records = new MemoryEdgeRecords(() => now);
        const accounts = new Accounts(records, () => now);
        const older = await accounts.signIn({ provider: 'dev', subject: 'old' }, { name: 'Old', email: 'dee@example.com', emailVerified: true });
        now = new Date('2026-12-02T00:00:00.000Z');
        await records.register('user', 'u-newer', 'u-newer');
        await records.change('u-newer', () => ({ writes: [{ path: '$.account', op: 'set', value: { name: 'New', email: 'dee@example.com', emailVerified: true, createdAt: now.toISOString() } }], result: undefined }));

        // Act
        const joined = await accounts.signIn({ provider: 'okta', subject: 'dee' }, { name: 'Dee', email: 'Dee@example.com', emailVerified: true }, 'org-1');

        // Assert
        expect(joined.id).toBe(older.id);
        expect(Object.values(collection(await records.read(older.id), 'identities'))).toContainEqual({ provider: 'okta', subject: 'dee', orgId: 'org-1', createdAt: now.toISOString() });
    });

    it('should answer only the people who have an account among the ids asked', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const accounts = new Accounts(records);
        const [one, two] = await twoUsers(records);

        // Act
        const users = await accounts.users([one, two, 'nobody', one]);

        // Assert
        expect([...users.keys()].sort()).toEqual([one, two].sort());
        expect(users.get(one)?.name).toBe('One');
    });

    it('should refuse an identity another person holds', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const [, two] = await twoUsers(records);
        const held = Object.entries(collection(await records.read((await new Accounts(records).signIn({ provider: 'dev', subject: 'one' }, { name: 'One' })).id), 'identities'))[0];

        // Act
        const taken = records.change(two, () => ({ writes: [{ path: `$.identities.${held?.[0]}`, op: 'set', value: held?.[1] ?? {} }], result: undefined }));

        // Assert
        await expect(taken).rejects.toBeInstanceOf(LookupTaken);
    });
});

describe('Sessions', () => {
    it('should find a session by its token and keep only the hash in the records', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const [user] = await twoUsers(records);
        const sessions = new Sessions(records);

        // Act
        const token = await sessions.start(user);

        // Assert
        expect((await sessions.find(token))?.userId).toBe(user);
        expect(JSON.stringify(await records.read(user))).not.toContain(token);
        expect((await new Sessions(records).find(token))?.userId).toBe(user);
    });

    it('should not find an ended, expired, unknown or malformed token', async () => {
        // Arrange
        let now = new Date('2026-11-01T00:00:00Z');
        const records = new MemoryEdgeRecords(() => now);
        const [one, two] = await twoUsers(records);
        const sessions = new Sessions(records, () => now);
        const ended = await sessions.start(one);
        const expiring = await sessions.start(two);

        // Act
        await sessions.end(ended);
        now = new Date('2026-12-02T00:00:00Z');

        // Assert
        expect(await sessions.find(ended)).toBeUndefined();
        expect(await sessions.find(expiring)).toBeUndefined();
        expect(await sessions.find('x'.repeat(43))).toBeUndefined();
        expect(await sessions.find('not a token')).toBeUndefined();
        expect(await sessions.find(undefined)).toBeUndefined();
    });

    it("should delete a person's expired sessions when they start another", async () => {
        // Arrange
        let now = new Date('2026-11-01T00:00:00Z');
        const records = new MemoryEdgeRecords(() => now);
        const [one] = await twoUsers(records);
        const sessions = new Sessions(records, () => now);
        await sessions.start(one);

        // Act
        now = new Date('2026-12-02T00:00:00Z');
        const live = await sessions.start(one);

        // Assert
        expect(Object.keys(collection(await records.read(one), 'sessions'))).toHaveLength(1);
        expect((await sessions.find(live))?.userId).toBe(one);
    });

    it("should end every session of a person and answer their keys, leaving others' sessions", async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const [one, two] = await twoUsers(records);
        const sessions = new Sessions(records);
        const first = await sessions.start(one);
        const second = await sessions.start(one);
        const other = await sessions.start(two);

        // Act
        const ended = await sessions.endAll(one);

        // Assert
        expect(ended.sort()).toEqual([sessionKeyOf(first), sessionKeyOf(second)].sort());
        expect(await sessions.find(first)).toBeUndefined();
        expect(await sessions.find(second)).toBeUndefined();
        expect((await sessions.find(other))?.userId).toBe(two);
    });
});
