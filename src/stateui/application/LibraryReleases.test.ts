import { randomUUID } from 'node:crypto';
import { MemoryReleasedBodies } from '../infrastructure/storage/releasedBodyStores.js';
import type { ReleasedBody } from '../domain/releasedBody.js';
import { LibraryReleases, parseLibraryTarget } from './LibraryReleases.js';
import type { PublicOwner } from './LibraryReleases.js';

const LIBRARY: PublicOwner = { id: randomUUID(), address: 'library', names: ['library', '4'] };
const SYNTY: PublicOwner = { id: randomUUID(), address: 'synty', names: ['synty', '21'] };

const wagon = (): ReleasedBody => ({ kind: 'assets', id: randomUUID(), name: 'synty.darkFantasy.smBldWagon01', version: '1.0.0', hash: 'h1', body: { type: 'model' } });

describe('LibraryReleases', () => {
    it('should read the parts of a publisher that grants the reader, and none once the grant is gone', async () => {
        // Arrange
        const releases = new MemoryReleasedBodies();
        const part = wagon();
        await releases.keep(SYNTY.id, [part]);
        let granted: readonly PublicOwner[] = [SYNTY];
        let reads = 0;
        const library = new LibraryReleases(releases, [LIBRARY], async () => {
            reads++;
            return granted;
        });
        const link = { owner: SYNTY.id, id: part.id, name: part.name, range: '^1.0.0' };

        // Act
        const found = await library.resolve('assets', link);
        const named = await library.named(['assets'], part.name);
        const target = parseLibraryTarget('synty/asset/synty.darkFantasy.smBldWagon01', library.owners);
        granted = [];
        const cached = await library.resolve('assets', link);
        vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
        const after = await library.resolve('assets', link);
        const newest = await library.newest('assets', part.id);
        vi.useRealTimers();

        // Assert
        expect(found?.id).toBe(part.id);
        expect(named?.id).toBe(part.id);
        expect(target).toMatchObject({ owner: SYNTY.id, kinds: ['assets'] });
        expect(cached?.id).toBe(part.id);
        expect(after).toBeUndefined();
        expect(newest).toBeUndefined();
        expect(reads).toBe(2);
    });

    it('should resolve nothing of a publisher that grants the reader nothing', async () => {
        // Arrange
        const releases = new MemoryReleasedBodies();
        const part = wagon();
        await releases.keep(SYNTY.id, [part]);
        const library = new LibraryReleases(releases, [LIBRARY], async () => []);

        // Act
        const found = await library.resolve('assets', { owner: SYNTY.id, id: part.id, name: part.name, range: '*' });
        const latest = await library.latest(['assets']);

        // Assert
        expect(found).toBeUndefined();
        expect(latest).toEqual([]);
    });
});
