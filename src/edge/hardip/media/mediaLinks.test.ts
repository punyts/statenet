import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ServerResponse } from 'node:http';
import { SecretBox } from '../../auth/secrets.js';
import { Connections } from '../../records/stores/access/Connections.js';
import { accessFixture } from '../../records/stores/access/testing.js';
import type { Connection } from '../../stores/connections.js';
import type { MediaStore } from '@punyts/stateui-app/core';
import { callEndpoint } from '../../connections/httpEffect.js';
import { MediaLinks, mediaLinkRoute } from './mediaLinks.js';

const box = new SecretBox('a secret key for the tests');
const place = { dataset: 'recordings', key: 'r1', field: 'audio' };

function answer(): { response: ServerResponse; status: () => number; headers: () => Record<string, unknown>; body: () => Buffer | undefined } {
    let status = 0;
    let headers: Record<string, unknown> = {};
    let body: Buffer | undefined;
    const response = {
        writeHead(code: number, given?: Record<string, unknown>) {
            status = code;
            headers = given ?? {};
            return response;
        },
        end(given?: Buffer) {
            body = given;
            return response;
        }
    };
    return { response: response as unknown as ServerResponse, status: () => status, headers: () => headers, body: () => body };
}

describe('MediaLinks', () => {
    it('should serve the file a link names until it expires, on any server of the key, and 404 a forged one', async () => {
        // Arrange
        let now = new Date('2026-12-29T10:00:00Z');
        const made = new MediaLinks(box, () => now).make('w1', place, 10);
        const route = mediaLinkRoute(new MediaLinks(new SecretBox('a secret key for the tests'), () => now), (workspaceId) => ({ file: async (at) => (workspaceId === 'w1' && at.key === 'r1' ? { bytes: new Uint8Array([1, 2, 3]), type: 'audio/mpeg' } : undefined) }));
        const served = answer();
        const forged = answer();
        const expired = answer();

        // Act
        await route(served.response, 'GET', made);
        await route(forged.response, 'GET', `${made.slice(0, -3)}abc`);
        now = new Date(now.getTime() + 11 * 60_000);
        await route(expired.response, 'GET', made);
        const other = await route(answer().response, 'GET', '/media/other');

        // Assert
        expect(made).toMatch(/^\/media\/links\/[A-Za-z0-9_.-]+$/);
        expect(made).not.toContain('recordings');
        expect(served.status()).toBe(200);
        expect(served.headers()).toMatchObject({ 'Content-Type': 'audio/mpeg', 'X-Content-Type-Options': 'nosniff' });
        expect([...(served.body() ?? [])]).toEqual([1, 2, 3]);
        expect(forged.status()).toBe(404);
        expect(expired.status()).toBe(404);
        expect(other).toBe(false);
    });

    it('should refuse a link longer than a week or naming a key that is not a record key', () => {
        // Arrange
        const links = new MediaLinks(box);

        // Act
        const long = (() => {
            try {
                links.make('w1', place, 8 * 24 * 60);
                return false;
            } catch {
                return true;
            }
        })();
        const odd = (() => {
            try {
                links.make('w1', { ...place, key: '../x' });
                return false;
            } catch {
                return true;
            }
        })();

        // Assert
        expect(long).toBe(true);
        expect(odd).toBe(true);
    });
});

describe('media bodies and answers', () => {
    let server: Server;
    let received: { type: string; bytes: number[] } | undefined;
    let connections: Connections;
    let connection: Connection;

    beforeEach(async () => {
        received = undefined;
        server = createServer((request, response) => {
            const chunks: Buffer[] = [];
            request.on('data', (chunk: Buffer) => chunks.push(chunk));
            request.on('end', () => {
                if (request.method === 'POST') {
                    received = { type: request.headers['content-type'] ?? '', bytes: [...Buffer.concat(chunks)] };
                    return void response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
                }
                response.writeHead(200, { 'Content-Type': 'audio/mpeg' }).end(Buffer.from([9, 8, 7]));
            });
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const fixture = accessFixture();
        const ann = await fixture.person('Ann');
        connections = new Connections(fixture.records, box, { allowHttp: true, allowPrivate: true });
        const made = await connections.create(ann, ann, { name: 'speech', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, auth: { kind: 'none' } });
        await connections.setEndpoint(made.id, { name: 'upload', method: 'POST', path: '/upload', bodyKind: 'media', body: { dataset: 'recordings', key: '{id}', field: 'audio' } });
        await connections.setEndpoint(made.id, { name: 'speak', method: 'GET', path: '/speak', answer: 'media' });
        connection = (await connections.byId(made.id)) as Connection;
    });

    afterEach(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    it('should send the bytes of the stored file a media body names, with its type', async () => {
        // Arrange
        const media: MediaStore = { file: async (at) => (at.key === 'r1' ? { bytes: new Uint8Array([1, 2, 3]), type: 'audio/wav' } : undefined), keep: async () => ({ kind: 'unsupported-type' }) };
        const endpoint = connection.endpoints.find((each) => each.name === 'upload')!;

        // Act
        const sent = await callEndpoint(connections, connection, endpoint, { id: 'r1' }, { guard: { allowHttp: true, allowPrivate: true }, media });
        const missing = await callEndpoint(connections, connection, endpoint, { id: 'r2' }, { guard: { allowHttp: true, allowPrivate: true }, media }).catch((error: unknown) => error);

        // Assert
        expect(sent.status).toBe(200);
        expect(received).toEqual({ type: 'audio/wav', bytes: [1, 2, 3] });
        expect(missing).toBeInstanceOf(Error);
    });

    it("should answer a media endpoint's bytes as they came, for the media store to keep", async () => {
        // Arrange
        const endpoint = connection.endpoints.find((each) => each.name === 'speak')!;

        // Act
        const answered = await callEndpoint(connections, connection, endpoint, {}, { guard: { allowHttp: true, allowPrivate: true } });

        // Assert
        expect([...(answered.bytes ?? [])]).toEqual([9, 8, 7]);
    });
});
