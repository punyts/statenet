import { describe, expect, it } from 'vitest';
import { appPage, appPageOf } from '../http/appPage.js';
import type { Connection } from '../stores/connections.js';
import { directConnections, directOrigins } from './direct.js';

/** A connection as the store gives it, with no sign-in and the endpoints given */
function connection(name: string, fields: Partial<Connection> = {}): Connection {
    return {
        id: `id-${name}`,
        workspaceId: 'w1',
        name,
        baseUrl: `https://${name}.example/v1`,
        auth: { kind: 'none' },
        endpoints: [],
        hooks: [],
        secretNames: [],
        keySet: false,
        clientSecretSet: false,
        connected: false,
        updatedAt: '2026-12-30T00:00:00Z',
        ...fields
    };
}

describe('directConnections', () => {
    it('should give the page only direct endpoints that read no secret, send no header and need nothing of the edge', () => {
        // Arrange
        const weather = connection('weather', {
            endpoints: [
                { name: 'now', method: 'GET', path: '/now/{city}', query: { units: 'metric' }, records: 'items', direct: true, sync: { cursor: 'next', items: 'items', key: 'id', into: 'w' } },
                { name: 'week', method: 'GET', path: '/week/{city}' },
                { name: 'tagged', method: 'GET', path: '/tagged', headers: { 'X-Tag': 'a' }, direct: true },
                { name: 'file', method: 'GET', path: '/file', answer: 'media', direct: true },
                { name: 'checkout', method: 'POST', path: '/checkout', leave: 'url', direct: true }
            ]
        });

        // Act
        const delivered = directConnections([weather], 'u1');

        // Assert
        expect(delivered).toEqual([{ name: 'weather', baseUrl: 'https://weather.example/v1', auth: { kind: 'none' }, endpoints: [{ name: 'now', method: 'GET', path: '/now/{city}', query: { units: 'metric' }, records: 'items', direct: true }] }]);
    });

    it('should give nothing of a connection that signs in or sends headers of its own', () => {
        // Arrange
        const endpoints = [{ name: 'list', method: 'GET' as const, path: '/list', direct: true }];
        const keyed = connection('crm', { auth: { kind: 'key', in: 'header', name: 'X-Key' }, keySet: true, endpoints });
        const oauth = connection('mail', { auth: { kind: 'oauth-client', tokenUrl: 'https://mail.example/token', clientId: 'c1' }, endpoints });
        const headed = connection('shop', { headers: { 'X-Shop': '{secret.shop}' }, secretNames: ['shop'], endpoints });

        // Act
        const delivered = directConnections([keyed, oauth, headed], 'u1');

        // Assert
        expect(delivered).toEqual([]);
    });

    it('should take the person\'s own connection of a name before the workspace\'s, and never another person\'s', () => {
        // Arrange
        const direct = [{ name: 'list', method: 'GET' as const, path: '/list', direct: true }];
        const workspace = connection('crm', { endpoints: direct });
        const own = connection('crm', { id: 'own', person: 'u1', endpoints: [{ name: 'list', method: 'GET', path: '/list' }] });
        const others = connection('notes', { person: 'u2', endpoints: direct });

        // Act
        const forOwner = directConnections([workspace, own, others], 'u1');
        const forAnother = directConnections([workspace, own, others], 'u3');

        // Assert
        expect(forOwner).toEqual([]);
        expect(forAnother.map((each) => each.name)).toEqual(['crm']);
    });
});

describe('the live app page', () => {
    it('should carry the direct connections in their block, and their https origins for the policy', () => {
        // Arrange
        const connections = directConnections([connection('weather', { endpoints: [{ name: 'now', method: 'GET', path: '/now', direct: true }] })], 'u1');

        // Act
        const html = appPage({
            look: { mode: 'system', language: 'en' },
            title: 'App',
            page: 'magnetic-run',
            runtimeUrl: 'http://127.0.0.1:1/runtime/x.html',
            pageBundle: 'x',
            app: { document: {}, icons: {} },
            data: {},
            live: { appId: 'a1', namespace: 'apps.a1', connections }
        });

        // Assert
        expect(appPageOf(html).connections).toEqual(connections);
        expect(directOrigins(connections)).toEqual(['https://weather.example']);
    });
});
