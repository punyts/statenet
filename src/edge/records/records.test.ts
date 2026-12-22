import { LookupTaken, lookupRowsOf } from './lookups.js';
import { MemoryEdgeRecords, collection, expiredIn, set } from './records.js';

describe('edge records', () => {
    it('should find a record by a lookup and carry its fields', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        await records.register('user', 'u1', 'u1');
        // Act
        await records.change('u1', () => ({ writes: [set({ name: 'Ann', email: 'Ann@Example.com', emailVerified: true, createdAt: '2026-12-01T00:00:00.000Z' }, 'account')], result: undefined }));
        const hits = await records.find('user-email', 'ann@example.COM');
        // Assert
        expect(hits).toEqual([{ owner: 'u1', path: '$.account', value: { createdAt: '2026-12-01T00:00:00.000Z' } }]);
    });

    it('should refuse a unique key another owner holds and write nothing', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        await records.change('o1', () => ({ writes: [set({ slug: 'acme', name: 'Acme' }, 'org')], result: undefined }));
        // Act
        const taken = records.change('o2', () => ({ writes: [set({ slug: 'acme', name: 'Other' }, 'org')], result: undefined }));
        // Assert
        await expect(taken).rejects.toBeInstanceOf(LookupTaken);
        expect(await records.read('o2')).toEqual({});
    });

    it('should not find an expired record, and should let its unique key be taken again', async () => {
        // Arrange
        let now = new Date('2026-12-22T10:00:00.000Z');
        const records = new MemoryEdgeRecords(() => now);
        await records.change('u1', () => ({ writes: [set({ createdAt: now.toISOString(), expiresAt: '2026-12-22T11:00:00.000Z' }, 'sessions', 'kabc')], result: undefined }));
        // Act
        now = new Date('2026-12-22T12:00:00.000Z');
        const hits = await records.find('session', 'kabc');
        await records.change('u2', () => ({ writes: [set({ createdAt: now.toISOString(), expiresAt: '2026-12-23T11:00:00.000Z' }, 'sessions', 'kabc')], result: undefined }));
        // Assert
        expect(hits).toEqual([]);
        expect((await records.find('session', 'kabc')).map((hit) => hit.owner)).toEqual(['u2']);
    });

    it('should name a workspace and its org as one owner', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        await records.register('org', 'o1', 'w1');
        // Act
        await records.change('w1', () => ({ writes: [set({ name: 'x', value: '1' }, 'stamps', 'xa')], result: undefined }));
        // Assert
        expect(collection(await records.read('o1'), 'stamps')).toEqual({ xa: { name: 'x', value: '1' } });
    });

    it('should list the deletes of expired records and make rows only for records that hold the key', () => {
        // Arrange
        const state = { sessions: { ka: { expiresAt: '2026-01-01T00:00:00.000Z' }, kb: { expiresAt: '2027-01-01T00:00:00.000Z' } }, account: { email: 'a@b.c', emailVerified: false } };
        // Act
        const expired = expiredIn(state, 'expiresAt', new Date('2026-06-01T00:00:00.000Z'), 'sessions');
        const rows = lookupRowsOf(state).map((row) => row.name);
        // Assert
        expect(expired).toEqual([{ path: '$.sessions.ka', op: 'delete' }]);
        expect(rows).toEqual(['session', 'session']);
    });
});
