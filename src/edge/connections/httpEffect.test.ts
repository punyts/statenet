import { CallLimits, FunctionTable } from '@punyts/stateui-app/core';
import type { HttpTransport } from '@punyts/stateui-app/core';
import type { ConnectionStore } from '../stores/connections.js';
import { HTTP_EFFECT, httpCatalog, httpEffect } from './httpEffect.js';

/** A store with no connections: each lookup answers none */
const empty = { get: async () => undefined } as unknown as ConnectionStore;

describe('httpEffect', () => {
    it('should run the http entry on both sides, so client-lane logic may call it, and keep mediaLink on the server', () => {
        // Arrange
        const catalog = httpCatalog({ connections: empty, workspaceId: 'w1', limits: new CallLimits(), report: () => undefined });

        // Act
        const client = new FunctionTable([catalog], 'client');
        const server = new FunctionTable([catalog], 'server');

        // Assert
        expect(client.has(HTTP_EFFECT, 'effect')).toBe(true);
        expect(server.has(HTTP_EFFECT, 'effect')).toBe(true);
        expect(client.has('$.functions.host.mediaLink', 'effect')).toBe(false);
    });

    it('should refuse an unknown connection with its catalog code and a message that names it', async () => {
        // Arrange
        const effect = httpEffect({ connections: empty, workspaceId: 'w1', appId: 'a1', limits: new CallLimits(), report: () => undefined });

        // Act
        const refused = effect({ connection: 'weather', endpoint: 'now' }, { signal: new AbortController().signal } as never);

        // Assert
        await expect(refused).rejects.toMatchObject({ code: 'SUI-HTTP-UNKNOWN', message: 'There is no connection "weather"' });
    });

    it("should count calls in the bucket its key names, so one person's relayed calls never use up another's or the app's", async () => {
        // Arrange
        const weather = { id: 'c1', workspaceId: 'w1', name: 'weather', baseUrl: 'https://api.example.com', auth: { kind: 'none' }, endpoints: [{ name: 'now', method: 'GET', path: '/now' }] };
        const connections = { get: async () => weather, secretsOf: async () => ({}) } as unknown as ConnectionStore;
        const transport: HttpTransport = { send: async () => ({ status: 200, contentType: 'application/json', body: '{"t":1}', headers: {} }) };
        const relayLimits = new CallLimits(1);
        const appLimits = new CallLimits(1);
        const relayed = (person: string) => httpEffect({ connections, workspaceId: 'w1', appId: 'a1', person, limits: relayLimits, limitKey: `w1/a1/${person}`, transport, report: () => undefined });
        const server = httpEffect({ connections, workspaceId: 'w1', appId: 'a1', limits: appLimits, transport, report: () => undefined });
        const call = (effect: ReturnType<typeof httpEffect>) => effect({ connection: 'weather', endpoint: 'now' }, { signal: new AbortController().signal } as never);

        // Act
        const first = await call(relayed('ann'));
        const again = call(relayed('ann'));
        const other = await call(relayed('bob'));
        const app = await call(server);

        // Assert
        expect(first.value).toEqual({ t: 1 });
        await expect(again).rejects.toMatchObject({ code: 'SUI-RUN-RATE' });
        expect(other.value).toEqual({ t: 1 });
        expect(app.value).toEqual({ t: 1 });
    });
});
