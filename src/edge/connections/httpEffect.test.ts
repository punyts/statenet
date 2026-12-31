import { CallLimits, FunctionTable } from '@punyts/stateui-app/core';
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
});
