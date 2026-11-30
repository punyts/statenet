import { createDeviceKey, createTokenDevice } from '@punyts/state-sync';
import type { TokenDevice, TokenNodeMessage, TokenScopeEntry } from '@punyts/state-sync';
import { createMemoryEpochStorage, createMemoryOwnershipStore, OwnerNode } from '@punyts/state-sync/authority';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createAggregate, createAggregateStorage } from './Aggregate.js';
import { generateKeyPair } from './certificates.js';
import { startTokenServer } from './TokenServer.js';
import { createWriteTokens } from './WriteTokens.js';

const NOTES = 'alice/apps/notes';
const WHOLE: TokenScopeEntry[] = [{ address: NOTES, pattern: '$' }];
const closers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
});

/** A node with its tokens, served on a socket whose `x-subject` header names the person */
const setup = async () => {
    const storage = createMemoryEpochStorage();
    const aggregate = createAggregate(storage);
    const node = new OwnerNode({ id: 'n1', ownership: createMemoryOwnershipStore(), storage: createAggregateStorage(aggregate, 'n1'), link: () => undefined, initial: () => ({ data: { notes: {} } }) });
    const tokens = createWriteTokens({ nodeId: 'n1', keys: generateKeyPair(), node, aggregate });
    const server = await startTokenServer({ tokens, subjectOf: (request) => request.headers['x-subject'] as string | undefined, origin: (origin) => origin === 'http://app.test' });
    closers.push(() => node.stop(), () => tokens.close(), () => server.close());
    return { node, tokens, server, storage };
};

/** A device of `subject` over a socket to the server */
const deviceOver = async (url: string, subject: string): Promise<TokenDevice> => {
    const ws = new WebSocket(url, { headers: { Origin: 'http://app.test', 'x-subject': subject } });
    await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject));
    const device = createTokenDevice({ key: await createDeviceKey(), subject });
    ws.on('message', (data) => device.receive(JSON.parse(data.toString()) as TokenNodeMessage));
    device.connect((message) => ws.send(JSON.stringify(message)));
    closers.push(() => device.close(), () => ws.close());
    return device;
};

describe('the token server', () => {
    it('should let a device take a token over its socket, order under it and give it back', async () => {
        // Arrange
        const { server, node, tokens, storage } = await setup();
        const device = await deviceOver(server.url, 'alice');

        // Act
        const held = await device.take({ scope: WHOLE });
        held.order(NOTES, { id: 'c1', path: '$.data.notes.n1', op: 'set', value: 'On the phone' });
        const end = await held.return();

        // Assert
        expect(end).toEqual({ result: 'returned' });
        expect((await node.authorityOf(NOTES))?.get('$.data.notes')).toEqual({ n1: 'On the phone' });
        expect((await storage.load(NOTES))?.revision).toBe(1);
        expect(tokens.held()).toEqual([]);
    });

    it('should refuse a socket of no one and one from another origin', async () => {
        // Arrange
        const { server } = await setup();
        const status = (headers: Record<string, string>) =>
            new Promise<number | undefined>((resolve) => {
                const ws = new WebSocket(server.url, { headers });
                ws.once('unexpected-response', (_request, response) => resolve(response.statusCode));
                ws.once('open', () => {
                    ws.close();
                    resolve(101);
                });
                ws.once('error', () => resolve(undefined));
            });

        // Act
        const anonymous = await status({ Origin: 'http://app.test' });
        const elsewhere = await status({ Origin: 'http://elsewhere.test', 'x-subject': 'alice' });

        // Assert
        expect(anonymous).toBe(401);
        expect(elsewhere).toBe(403);
    });
});
