import { CallRefused } from '@punyts/stateui-app/core';
import type { JsonValue } from '@punyts/stateui-app/core';
import { boundHttp } from './relay.js';
import type { RelayCall } from './relay.js';

/** An app document whose logic calls `weather/now` in the browser and `weather/secret` on the server */
const DOCUMENT = {
    data: { ask: { connection: 'weather', endpoint: 'now' } },
    screens: { home: { root: { component: 'button', on: { press: [{ command: 'set', target: '$.data.other', value: { connection: 'weather', endpoint: 'week' } }] } } } },
    logic: {
        effects: {
            now: { request: '$.data.ask', run: '$.functions.host.http', runs: 'client', status: '$.data.status' },
            week: { request: '$.data.other', run: '$.functions.host.http', runs: 'client', status: '$.data.status' },
            secret: { request: '$.data.server', run: '$.functions.host.http', status: '$.data.status' }
        },
        rules: { fill: { when: 'true', then: [{ command: 'set', target: '$.data.server', value: { connection: 'weather', endpoint: 'secret' } }] } }
    }
};

const call = (document: Record<string, unknown> = DOCUMENT): RelayCall => ({ workspaceId: 'w1', appId: 'a1', person: 'ann', signal: new AbortController().signal, document: async () => document });

describe('boundHttp', () => {
    it("should run a pair the app's client-lane logic names, from its starting data or a command, with the caller's params", async () => {
        // Arrange
        const seen: JsonValue[] = [];
        const http = boundHttp(async (request) => (seen.push(request), { value: 'ok' }));

        // Act
        const now = await http({ connection: 'weather', endpoint: 'now', params: { city: 'Oslo' } }, call());
        const week = await http({ connection: 'weather', endpoint: 'week' }, call());

        // Assert
        expect([now, week]).toEqual([{ value: 'ok' }, { value: 'ok' }]);
        expect(seen[0]).toEqual({ connection: 'weather', endpoint: 'now', params: { city: 'Oslo' } });
    });

    it('should refuse a pair only server-lane logic names, one no logic names, and a request without names, before running it', async () => {
        // Arrange
        let ran = 0;
        const http = boundHttp(async () => (ran++, { value: 'ok' }));

        // Act
        const server = await http({ connection: 'weather', endpoint: 'secret' }, call()).catch((error: unknown) => error);
        const unnamed = await http({ connection: 'mail', endpoint: 'send' }, call()).catch((error: unknown) => error);
        const empty = await http(null, call()).catch((error: unknown) => error);

        // Assert
        expect(server).toBeInstanceOf(CallRefused);
        expect((server as CallRefused).shown()).toEqual({ code: 'SUI-HTTP-UNBOUND', message: 'The app\'s browser logic does not call the endpoint "secret" of "weather", so the edge does not relay it' });
        expect((unnamed as CallRefused).code).toBe('SUI-HTTP-UNBOUND');
        expect((empty as CallRefused).code).toBe('SUI-HTTP-REQUEST');
        expect(ran).toBe(0);
    });
});
