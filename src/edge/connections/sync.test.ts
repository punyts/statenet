import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SecretBox } from '../auth/secrets.js';
import { Connections } from '../records/stores/access/Connections.js';
import { accessFixture } from '../records/stores/access/testing.js';
import type { Connection } from '../stores/connections.js';
import { FEEDS_APP, Feeds } from './sync.js';

describe('Feeds', () => {
    let server: Server;
    let base: string;
    let failSecondPage: boolean;
    let connections: Connections;
    let connection: Connection;
    let written: { dataset: string; records: Record<string, unknown> }[];
    let locks: string[];

    beforeEach(async () => {
        failSecondPage = false;
        written = [];
        locks = [];
        server = createServer((request, response) => {
            const cursor = new URL(request.url ?? '/', 'http://x').searchParams.get('after');
            if (cursor === null) return void response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'a1', title: 'One' }, { id: 'a2', title: 'Two' }], next: 'p2' }));
            if (cursor === 'p2' && failSecondPage) return void response.writeHead(500).end();
            if (cursor === 'p2') return void response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'a3', title: 'Three' }], next: 'p3' }));
            response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [], next: null }));
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const fixture = accessFixture();
        const ann = await fixture.person('Ann');
        connections = new Connections(fixture.records, new SecretBox('a secret key for the tests'), { allowHttp: true, allowPrivate: true });
        const made = await connections.create(ann, ann, { name: 'tickets', baseUrl: base, auth: { kind: 'none' } });
        await connections.setEndpoint(made.id, { name: 'events', method: 'GET', path: '/events', sync: { cursor: 'next', param: 'after', items: 'data', key: 'id', into: 'tickets', map: { title: '$.title' }, every: '0 * * * *' } });
        connection = (await connections.byId(made.id)) as Connection;
    });

    afterEach(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    const feedsOf = (jobs?: ConstructorParameters<typeof Feeds>[0]['jobs']): Feeds =>
        new Feeds({
            connections,
            writeDataset: async (_workspace, dataset, records) => {
                written.push({ dataset, records: { ...records } });
            },
            exclusive: async (key, work) => {
                locks.push(key);
                return work();
            },
            ...(jobs !== undefined && { jobs }),
            guard: { allowHttp: true, allowPrivate: true },
            report: () => undefined
        });

    it('should follow the pages, write each item by its provider id, and save the cursor once every record landed', async () => {
        // Arrange
        const feeds = feedsOf();

        // Act
        const run = await feeds.run(connection, 'events');
        const again = await feeds.run(connection, 'events');

        // Assert
        expect(run).toEqual({ records: 3, pages: 3, cursor: 'p3' });
        expect(written.slice(0, 2)).toEqual([
            { dataset: 'tickets', records: { a1: { title: 'One' }, a2: { title: 'Two' } } },
            { dataset: 'tickets', records: { a3: { title: 'Three' } } }
        ]);
        expect(await connections.cursorOf(connection.id, 'events')).toBe('p3');
        expect(again).toEqual({ records: 0, pages: 1, cursor: 'p3' });
        expect(locks).toEqual([`feed:${connection.id}`, `feed:${connection.id}`]);
    });

    it('should save no cursor when a page fails, so the next run reads the same pages again', async () => {
        // Arrange
        const feeds = feedsOf();
        failSecondPage = true;

        // Act
        const failed = await feeds.run(connection, 'events').catch((error: unknown) => error);

        // Assert
        expect(failed).toBeInstanceOf(Error);
        expect(written).toHaveLength(1);
        expect(await connections.cursorOf(connection.id, 'events')).toBeUndefined();
    });

    it("should keep an every job per feed endpoint, drop it when the endpoint goes, and run the job's feed", async () => {
        // Arrange
        const set: { id: string; appId: string; every?: string }[] = [];
        const dropped: string[] = [];
        const feeds = feedsOf({
            set: async (instance: { appId: string }, job: { id: string; every?: string }) => {
                set.push({ id: job.id, appId: instance.appId, ...(job.every !== undefined && { every: job.every }) });
            },
            drop: async (_instance: unknown, id: string) => {
                dropped.push(id);
            }
        } as never);

        // Act
        await feeds.schedule(connection);
        const fired = await feeds.job({ id: 'events', instance: { workspaceId: connection.workspaceId, appId: FEEDS_APP, person: connection.id } });
        await connections.removeEndpoint(connection.id, 'events');
        await feeds.schedule(await connections.byId(connection.id), connection);

        // Assert
        expect(set).toEqual([{ id: 'events', appId: FEEDS_APP, every: '0 * * * *' }]);
        expect(fired).toBe('fired');
        expect(dropped).toEqual(['events']);
    });

    it('should refuse a feed that is not a GET, or runs more often than each 5 minutes', async () => {
        // Arrange
        const endpoint = { name: 'more', path: '/events', sync: { cursor: 'next', items: 'data', key: 'id', into: 'tickets' } };

        // Act
        const posted = await connections.setEndpoint(connection.id, { ...endpoint, method: 'POST' }).catch((error: unknown) => error);
        const often = await connections.setEndpoint(connection.id, { ...endpoint, method: 'GET', sync: { ...endpoint.sync, every: '* * * * *' } }).catch((error: unknown) => error);

        // Assert
        expect(posted).toBeInstanceOf(Error);
        expect(often).toBeInstanceOf(Error);
    });
});
