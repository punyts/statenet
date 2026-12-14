import { beforeAll, describe, expect, it } from 'vitest';
import { SERVER_EMIT, toEnvelopes } from '../domain/viewRelay.js';
import type { Json } from './documentUpdate.js';
import { statenetChannel } from './statenetChannel.js';

const fromServer = (message: unknown): Json => toEnvelopes(message, 'm1')[0] as unknown as Json;

const channel = (seen: boolean[]) =>
    statenetChannel({ statenetUrl: 'ws://127.0.0.1:4200/sync', appId: 'a1', viewId: 'v1', viewKind: 'browser', onSaving: (on) => seen.push(on) });

describe('statenetChannel saving', () => {
    beforeAll(() => {
        // the channel says bye on pagehide; the node environment has no window
        (globalThis as { window?: unknown }).window ??= { addEventListener: () => undefined };
    });

    it('should report whether the server saves the page\'s changes from its saving messages', () => {
        // Arrange
        const seen: boolean[] = [];
        const view = channel(seen);

        // Act
        view.receive?.(SERVER_EMIT, fromServer({ type: 'saving', on: true, clientId: 'bridge-1' }));
        view.receive?.(SERVER_EMIT, fromServer({ type: 'saving', on: false, clientId: 'bridge-1' }));

        // Assert
        expect(seen).toEqual([true, false]);
    });

    it('should report not saving when the server\'s client leaves the namespace and ignore other clients leaving', () => {
        // Arrange
        const seen: boolean[] = [];
        const view = channel(seen);
        view.receive?.(SERVER_EMIT, fromServer({ type: 'saving', on: true, clientId: 'bridge-1' }));

        // Act
        const other = view.receive?.('statenet.left', { clientId: 'page-2' });
        const server = view.receive?.('statenet.left', { clientId: 'bridge-1' });

        // Assert
        expect(other).toBe(true);
        expect(server).toBe(true);
        expect(seen).toEqual([true, false]);
    });
});
