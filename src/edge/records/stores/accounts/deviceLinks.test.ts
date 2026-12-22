import { MemoryEdgeRecords, collection } from '../../records.js';
import { Accounts } from './Accounts.js';
import { DeviceLinks } from './DeviceLinks.js';

describe('DeviceLinks', () => {
    it('should sign in as the user who made the link, once', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const user = await new Accounts(records).signIn({ provider: 'dev', subject: 'ana' }, { name: 'Ana' });
        const links = new DeviceLinks(records);
        const token = await links.make(user.id);

        // Act
        const peeked = await links.peek(token);
        const used = await links.use(token);
        const again = await links.use(token);

        // Assert
        expect(peeked).toBe(user.id);
        expect(used).toBe(user.id);
        expect(again).toBeUndefined();
        expect(await links.peek(token)).toBeUndefined();
    });

    it('should refuse a link after ten minutes, and a malformed or unknown one', async () => {
        // Arrange
        let now = new Date('2026-11-20T10:00:00Z');
        const records = new MemoryEdgeRecords(() => now);
        const user = await new Accounts(records).signIn({ provider: 'dev', subject: 'ana' }, { name: 'Ana' });
        const links = new DeviceLinks(records, () => now);
        const token = await links.make(user.id);

        // Act
        now = new Date('2026-11-20T10:10:01Z');
        const late = await links.use(token);

        // Assert
        expect(late).toBeUndefined();
        expect(await links.use('not a token')).toBeUndefined();
        expect(await links.use('A'.repeat(43))).toBeUndefined();
        expect(await links.use(undefined)).toBeUndefined();
    });

    it('should keep only the hash of a token, and delete expired links as a new one is made', async () => {
        // Arrange
        let now = new Date('2026-11-20T10:00:00Z');
        const records = new MemoryEdgeRecords(() => now);
        const user = await new Accounts(records).signIn({ provider: 'dev', subject: 'ana' }, { name: 'Ana' });
        const links = new DeviceLinks(records, () => now);
        const old = await links.make(user.id);

        // Act
        now = new Date('2026-11-20T11:00:00Z');
        const token = await links.make(user.id);

        // Assert
        const kept = collection(await records.read(user.id), 'deviceLinks');
        expect(Object.keys(kept)).toHaveLength(1);
        expect(JSON.stringify(kept)).not.toContain(token);
        expect(JSON.stringify(kept)).not.toContain(old);
    });
});
