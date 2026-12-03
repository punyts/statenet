import { createAuthority, createAuthorityUpstream, createMemoryNamespaceStorage, createRelay } from '@punyts/state-sync/authority';
import type { Authority, ServerWrite } from '@punyts/state-sync/authority';
import { afterEach, describe, expect, it } from 'vitest';
import { userStateAddress } from '../../domain/StateAddress.js';
import { MountLayer, mountEntries } from './MountLayer.js';
import type { MountRights } from './MountLayer.js';

const KEY = { person: 'ada', ownerId: 'ada', appId: 'board' };
const MOUNT = 'm0a1b2c3d';

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

let layer: MountLayer | undefined;

afterEach(() => {
    layer?.detachAll();
    layer = undefined;
});

interface Arranged {
    readonly sharer: Authority;
    readonly person: Authority;
    readonly rights: { now: MountRights };
    readonly forwarded: ServerWrite[][];
}

async function arrange(write: boolean, renewEveryMs = 60_000): Promise<Arranged> {
    const sharer = await createAuthority({
        namespace: 'instances.bo.board',
        storage: createMemoryNamespaceStorage(),
        initial: { app: {}, screens: { home: { _title: 'Bo’s board', layout: 'stack' }, list: { _title: 'List' } } },
        createParents: true
    });
    const person = await createAuthority({
        namespace: 'instances.ada.board',
        storage: createMemoryNamespaceStorage(),
        initial: { app: {}, screens: {}, mounts: { [MOUNT]: { grant: 'g1', owner: 'bo', path: '$.screens.home', write } } },
        createParents: true
    });
    const address = userStateAddress('bo', 'board');
    const relay = createRelay(createAuthorityUpstream(async (asked) => (asked === address ? sharer : undefined)), { sweep: false });
    const rights = { now: { read: true, write } };
    const forwarded: ServerWrite[][] = [];
    layer = new MountLayer(
        relay,
        (_key, authority, writes) => authority.writeAll(writes),
        { rights: async () => rights.now },
        async (_owner, _appId, writes) => {
            forwarded.push([...writes]);
            sharer.writeAll(writes);
        },
        { renewEveryMs }
    );
    layer.attach(KEY, person);
    await tick();
    return { sharer, person, rights, forwarded };
}

describe('MountLayer', () => {
    it("should hold the sharer's branch at $.mounted.<key> and follow its changes", async () => {
        // Arrange
        const { sharer, person } = await arrange(false);

        // Act
        const first = person.get(`$.mounted.${MOUNT}._title`);
        sharer.write({ path: '$.screens.home._title', op: 'set', value: 'Renamed' });
        sharer.write({ path: '$.screens.list._title', op: 'set', value: 'Not shared' });
        await tick();

        // Assert
        expect(first).toBe('Bo’s board');
        expect(person.get(`$.mounted.${MOUNT}._title`)).toBe('Renamed');
        expect(person.get('$.mounted')).toEqual({ [MOUNT]: { _title: 'Renamed', layout: 'stack' } });
    });

    it("should refuse a client's write to $.mounts and to a read-only mount", async () => {
        // Arrange
        const { person } = await arrange(false);

        // Act
        const mounts = person.submit({ id: 'c1', path: '$.mounts', op: 'set', value: {}, base: person.revision() }, { clientId: 'client-1' });
        const mounted = person.submit({ id: 'c2', path: `$.mounted.${MOUNT}._title`, op: 'set', value: 'Mine', base: person.revision() }, { clientId: 'client-1' });

        // Assert
        expect(mounts.result).toBe('rejected');
        expect(mounted.result).toBe('rejected');
    });

    it("should pass a write under a write mount to the sharer's instance at the mount's path", async () => {
        // Arrange
        const { sharer, person, forwarded } = await arrange(true);

        // Act
        const ack = person.submit({ id: 'c1', path: `$.mounted.${MOUNT}._title`, op: 'set', value: 'Ada was here', base: person.revision() }, { clientId: 'client-1' });
        await tick();

        // Assert
        expect(ack.result).toBe('applied');
        expect(forwarded).toEqual([[{ path: '$.screens.home._title', op: 'set', value: 'Ada was here' }]]);
        expect(sharer.get('$.screens.home._title')).toBe('Ada was here');
    });

    it('should clear a mount the mount routes removed from $.mounts', async () => {
        // Arrange
        const { person } = await arrange(false);

        // Act
        person.writeAll([{ path: '$.mounts', op: 'set', value: {} }]);
        await tick();

        // Assert
        expect(person.get(`$.mounted.${MOUNT}`)).toBeUndefined();
    });

    it('should stop holding a mount whose grant ended on the next check', async () => {
        // Arrange
        const { person, rights } = await arrange(false, 20);

        // Act
        rights.now = { read: false, write: false };
        await new Promise((resolve) => setTimeout(resolve, 60));

        // Assert
        expect(person.get(`$.mounted.${MOUNT}`)).toBeUndefined();
    });

    it("should read only well-formed mounts of $.mounts, in order, without 'own'", () => {
        // Arrange
        const value = { own: true, m00000002: { grant: 'b', owner: 'bo', path: '$.screens.list', write: true }, m00000001: { grant: 'a', owner: 'bo', path: '$.data.x' }, x: { grant: 'c', owner: 'bo', path: '$.app' } };

        // Act
        const entries = mountEntries(value);

        // Assert
        expect(entries).toEqual([['m00000002', { grant: 'b', owner: 'bo', path: '$.screens.list', write: true }]]);
    });
});
