import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { report } from '@punyts/core';
import type { TokenDeviceMessage } from '@punyts/state-sync';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import type { WriteTokens } from './WriteTokens.js';

/** The category of the token sockets: subjects are not reported, only counts and refusals */
const CATEGORY = 'statenet.tokens.socket';

/** The largest message a device sends: a stream of what it ordered */
const MAX_PAYLOAD = 4 * 1024 * 1024;

export interface TokenServerOptions extends TokenSocketsOptions {
    readonly host?: string;
    /** 0 for any free port */
    readonly port?: number;
}

export interface TokenServer {
    /** The `ws://` URL devices connect to */
    readonly url: string;
    close(): Promise<void>;
}

export interface TokenSocketsOptions {
    /** The node's write tokens: each socket is one device's session */
    readonly tokens: WriteTokens;
    /** Who the device's person is, from its request (a session cookie, a token); undefined refuses the socket */
    readonly subjectOf: (request: IncomingMessage) => string | undefined | Promise<string | undefined>;
    /** The agent acting for the person, by id, when the request is an agent's: the actor of the changes it orders */
    readonly agentOf?: (request: IncomingMessage) => string | undefined | Promise<string | undefined>;
    /** Whether a socket from this `Origin` is let in; without it every origin is */
    readonly origin?: (origin: string | undefined) => boolean;
}

/** The token sockets of a server that has its own HTTP server: it hands each upgrade on the token path here */
export interface TokenSockets {
    upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void;
    close(): void;
}

/**
 * The devices' side of a node's write tokens (docs/design/statenet-write-token.md): a WebSocket per device, whose text
 * frames are the token protocol's messages as JSON, passed to a `WriteTokens` session of the person the request
 * signs in as. The node's messages (grants, forwards, recalls, fences) go back the same way. A socket that closes
 * closes its session, which leaves its tokens held until their leases end
 */
export function createTokenSockets(options: TokenSocketsOptions): TokenSockets {
    const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
    const refuse = (socket: Duplex, status: number, reason: string): void => {
        socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const open = (ws: WebSocket, subject: string, agent: string | undefined): void => {
        const session = options.tokens.session(
            (message) => {
                if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
            },
            subject,
            agent
        );
        ws.on('message', (data, isBinary) => {
            if (isBinary) return;
            let message: TokenDeviceMessage;
            try {
                message = JSON.parse(data.toString()) as TokenDeviceMessage;
            } catch {
                report(CATEGORY, 'Dropped a token message that is not JSON', []);
                return;
            }
            void session.receive(message);
        });
        ws.on('close', () => session.close());
        ws.on('error', () => ws.terminate());
    };
    return {
        upgrade: (request, socket, head) => {
            socket.on('error', () => socket.destroy());
            void (async () => {
                if (options.origin !== undefined && !options.origin(request.headers.origin)) return refuse(socket, 403, 'Forbidden');
                const subject = await options.subjectOf(request);
                if (subject === undefined) return refuse(socket, 401, 'Unauthorized');
                const agent = await options.agentOf?.(request);
                sockets.handleUpgrade(request, socket, head, (ws) => open(ws, subject, agent));
            })().catch((error: unknown) => {
                report.error('A token socket failed to open: %s', [error instanceof Error ? error.name : typeof error]);
                if (!socket.destroyed) refuse(socket, 500, 'Internal Server Error');
            });
        },
        close: () => {
            for (const client of sockets.clients) client.terminate();
            sockets.close();
        }
    };
}

/** The token sockets on an HTTP server of their own, for a node that has no other */
export async function startTokenServer(options: TokenServerOptions): Promise<TokenServer> {
    const http = createServer((_request, response) => {
        response.writeHead(426, { 'Content-Type': 'text/plain' }).end('Upgrade Required');
    });
    const sockets = createTokenSockets(options);
    http.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => sockets.upgrade(request, socket, head));
    await new Promise<void>((resolve, reject) => {
        http.once('error', reject);
        http.listen(options.port ?? 0, options.host ?? '127.0.0.1', () => {
            http.off('error', reject);
            resolve();
        });
    });
    const address = http.address() as AddressInfo;
    const host = address.family === 'IPv6' ? `[${address.address}]` : address.address;
    let closed: Promise<void> | undefined;
    return {
        url: `ws://${host}:${address.port}`,
        close: () =>
            (closed ??= new Promise<void>((resolve) => {
                sockets.close();
                http.close(() => resolve());
            }))
    };
}
