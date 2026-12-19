import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { isReported, report } from "@punyts/core";
import { createSyncWire, DEFAULT_SYNC_LIMITS, parseMessage, wireTypeOf } from "@punyts/state-sync";
import type { ErrorMessage } from "@punyts/state-sync";
import { createAuthority } from "@punyts/state-sync/authority";
import type { Authority, AuthoritySession, NamespaceStorage } from "@punyts/state-sync/authority";
import { WebSocketServer } from "ws";
import type { RawData, WebSocket } from "ws";
import { createFileNamespaceStorage } from "./FileNamespaceStorage.js";
import { hostNameOf, isLoopbackHost } from "./loopback.js";

/** The path of the WebSocket endpoint */
export const SYNC_PATH = "/sync";
export const DEFAULT_PORT = 4200;
export const DEFAULT_LOG_LENGTH = 1000;
/** The most messages a connection may send while its namespace loads */
const MAX_PENDING = 100;
const KEEP_ALIVE_MS = 30_000;
/** The largest frame: one sync message at its limit */
const MAX_FRAME_BYTES = DEFAULT_SYNC_LIMITS.maxMessageSize;
/** The category of the service's reports: namespaces, client ids and counts, never values */
const CATEGORY = "statenet.service";

/** Milliseconds since a start, rounded to a tenth */
const elapsed = (start: number): number => Math.round((performance.now() - start) * 10) / 10;

/** The emit the statenet sends a namespace when one of its clients leaves: `{ clientId }` */
export const LEFT_EMIT = "statenet.left";

/** A welcomed client of a namespace, for the emit relay */
interface Member {
    clientId: string;
    /** No `Origin`: an app server, not a web page */
    server: boolean;
    send: (data: Uint8Array) => void;
}

export interface StatenetOptions {
    /** A loopback address; anything else is refused. `127.0.0.1` by default */
    host?: string;
    /** 4200 by default; 0 picks a free port */
    port?: number;
    /** The folder of the JSON file storage; needed unless `storage` is given */
    dataDir?: string;
    /** The storage port; the JSON file storage under `dataDir` by default */
    storage?: NamespaceStorage;
    /** The most recent changes each namespace keeps for catching clients up; 1000 by default */
    logLength?: number;
    /**
     * The browser origins (`http://127.0.0.1:4100`) that may connect. A connection that sends an `Origin` header is
     * refused unless its origin is listed; clients that send none (Node, app servers) are accepted. None by default
     */
    allowedOrigins?: readonly string[];
}

export interface RunningStatenet {
    /** The WebSocket URL clients connect to: `ws://<host>:<port>/sync` */
    url: string;
    port: number;
    /** The namespaces loaded so far */
    namespaces: () => string[];
    /** Closes every connection, waits for the pending saves and stops listening */
    close: () => Promise<void>;
}

const errorMessage = (code: string, message: string): string => JSON.stringify({ type: "error", code, message } satisfies ErrorMessage);

const bufferOf = (data: RawData): Buffer => (Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data));

/** A frame as the sync wire reads it: a text frame as text, a binary one as bytes */
const frameOf = (data: RawData, isBinary: boolean): string | Uint8Array => {
    const buffer = bufferOf(data);
    return isBinary ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice() : buffer.toString("utf8");
};

/** Emits carry no path or id, so one wire reads and writes them for every connection without touching its path numbers */
const emits = createSyncWire();

/**
 * Starts the statenet: one authority per namespace, with no server logic of its own, behind a WebSocket endpoint at
 * `/sync`. A namespace starts empty and creates missing parents, since the statenet does not know its shape. A
 * connection names its namespace with its first message, the protocol's `hello`; the namespace is loaded from
 * storage when it is first asked for. It listens on loopback only, since it has no authentication
 */
export const startStatenet = async (options: StatenetOptions): Promise<RunningStatenet> => {
    const host = options.host ?? "127.0.0.1";
    if (!isLoopbackHost(host)) throw new Error(`The statenet listens on loopback only, not on ${host}: it has no authentication`);
    if (options.storage === undefined && options.dataDir === undefined) throw new Error("The statenet needs a data folder or a storage");
    const storage = options.storage ?? createFileNamespaceStorage({ dataDir: options.dataDir as string });
    const logLength = options.logLength ?? DEFAULT_LOG_LENGTH;
    const allowedOrigins = new Set(options.allowedOrigins ?? []);
    const authorities = new Map<string, Promise<Authority>>();

    const authorityOf = (namespace: string): Promise<Authority> => {
        let authority = authorities.get(namespace);
        if (authority === undefined) {
            const start = performance.now();
            authority = createAuthority({ namespace, storage, logLength, createParents: true }).then((created) => {
                report(CATEGORY, "Loaded namespace %s at revision %s in %s ms", [namespace, created.revision(), elapsed(start)]);
                return created;
            });
            authority.catch(() => authorities.delete(namespace));
            authorities.set(namespace, authority);
        }
        return authority;
    };

    /** The welcomed clients of each namespace, for the emit relay */
    const members = new Map<string, Set<Member>>();
    /**
     * The emit relay: an emit from an app server (no `Origin`) goes to every other client of the namespace, an emit
     * from a web page to the app servers only. Nothing of it is kept: a client that is not connected misses it
     */
    const relayEmit = (namespace: string, from: Member, data: string | Uint8Array): void => {
        if (wireTypeOf(data) !== "emit") return;
        const parsed = emits.read(data);
        if (!parsed.ok || parsed.message.type !== "emit") return;
        const { name, value } = parsed.message;
        const relayed = emits.write(value === undefined ? { type: "emit", name } : { type: "emit", name, value }) as Uint8Array;
        if (isReported(CATEGORY)) report(CATEGORY, "Relaying the emit %s of %s from %s", [name, namespace, from.server ? "an app server" : "a page"]);
        for (const member of members.get(namespace) ?? []) {
            if (member === from || (!from.server && !member.server)) continue;
            member.send(relayed);
        }
    };
    /** A client left: the others of its namespace are told, so an app server can forget a page that closed */
    const leave = (namespace: string, member: Member): void => {
        const joined = members.get(namespace);
        if (joined === undefined || !joined.delete(member)) return;
        report(CATEGORY, "Client %s left %s: %s clients", [member.clientId, namespace, joined.size]);
        if (joined.size === 0) {
            members.delete(namespace);
            return;
        }
        const notice = emits.write({ type: "emit", name: LEFT_EMIT, value: { clientId: member.clientId } }) as Uint8Array;
        for (const other of joined) other.send(notice);
    };

    const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });

    const onConnection = (ws: WebSocket, request: IncomingMessage): void => {
        const server = request.headers.origin === undefined;
        let session: AuthoritySession | undefined;
        let member: Member | undefined;
        let joinedNamespace = "";
        let opening = false;
        let closed = false;
        const pending: (string | Uint8Array)[] = [];
        const timer = setInterval(() => ws.ping(), KEEP_ALIVE_MS);
        const refuse = (code: string, message: string, closeCode: number): void => {
            report(CATEGORY, "Refused a connection: %s", [code]);
            if (ws.readyState === ws.OPEN) ws.send(errorMessage(code, message));
            ws.close(closeCode, code);
        };

        ws.on("message", (data, isBinary) => {
            const frame = frameOf(data, isBinary);
            if (session !== undefined) {
                session.receive(frame);
                if (member !== undefined) relayEmit(joinedNamespace, member, frame);
                return;
            }
            if (opening) {
                if (pending.length >= MAX_PENDING) return refuse("too-many", "Too many messages before the namespace loaded", 1008);
                pending.push(frame);
                return;
            }
            if (typeof frame !== "string") return refuse("hello-first", "The first message must be hello", 1008);
            const parsed = parseMessage(frame);
            if (!parsed.ok) return refuse(parsed.error.code, parsed.error.message, 1008);
            if (parsed.message.type !== "hello") return refuse("hello-first", "The first message must be hello", 1008);
            const { namespace, clientId } = parsed.message;
            opening = true;
            authorityOf(namespace)
                .then((authority) => {
                    if (closed) return;
                    session = authority.connect({
                        send: (message) => {
                            if (ws.readyState === ws.OPEN) ws.send(message);
                        },
                        close: () => ws.close()
                    });
                    report(CATEGORY, "Client %s joined %s from %s", [clientId, namespace, server ? "an app server" : "a page"]);
                    session.receive(frame);
                    const joining: Member = {
                        clientId,
                        server,
                        send: (message) => {
                            if (ws.readyState === ws.OPEN) ws.send(message);
                        }
                    };
                    member = joining;
                    joinedNamespace = namespace;
                    let joined = members.get(namespace);
                    if (joined === undefined) members.set(namespace, (joined = new Set()));
                    joined.add(joining);
                    for (const message of pending.splice(0)) {
                        session.receive(message);
                        relayEmit(namespace, joining, message);
                    }
                })
                .catch((error: unknown) => {
                    report(CATEGORY, "Could not load namespace %s: %s", [namespace, error instanceof Error ? error.name : typeof error]);
                    refuse("unavailable", "The namespace could not be loaded", 1011);
                });
        });
        ws.on("error", () => ws.terminate());
        ws.on("close", () => {
            closed = true;
            clearInterval(timer);
            session?.close();
            if (member !== undefined) leave(joinedNamespace, member);
        });
    };

    const refuseUpgrade = (socket: Duplex, status: number, reason: string): void => {
        socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };

    const isAllowed = (request: IncomingMessage): boolean => {
        // A loopback Host keeps a page on another name, rebound to 127.0.0.1, out
        const hostName = hostNameOf(request.headers.host);
        if (hostName === undefined || !isLoopbackHost(hostName)) return false;
        const origin = request.headers.origin;
        return origin === undefined || allowedOrigins.has(origin);
    };

    const onRequest = (request: IncomingMessage, response: ServerResponse): void => {
        const path = (request.url ?? "/").split("?")[0];
        if (request.method === "GET" && path === "/health" && isAllowed(request)) {
            response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
            response.end(JSON.stringify({ ok: true }));
            return;
        }
        response.writeHead(404, { "content-type": "text/plain" });
        response.end("Not found");
    };

    const server: Server = createServer(onRequest);
    server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
        const path = (request.url ?? "/").split("?")[0];
        if (path !== SYNC_PATH) {
            report(CATEGORY, "Refused an upgrade at %s: not the sync path", [path]);
            return refuseUpgrade(socket, 404, "Not Found");
        }
        if (!isAllowed(request)) {
            report(CATEGORY, "Refused an upgrade: its host or origin is not allowed");
            return refuseUpgrade(socket, 403, "Forbidden");
        }
        sockets.handleUpgrade(request, socket, head, (ws) => onConnection(ws, request));
    });

    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(options.port ?? DEFAULT_PORT, host, () => {
            server.off("error", reject);
            resolve();
        });
    });
    const address = server.address() as AddressInfo;
    const hostForUrl = address.family === "IPv6" ? `[${address.address}]` : address.address;
    report.info("statenet listening on %s", [`ws://${hostForUrl}:${address.port}${SYNC_PATH}`]);

    return {
        url: `ws://${hostForUrl}:${address.port}${SYNC_PATH}`,
        port: address.port,
        namespaces: () => [...authorities.keys()],
        close: async () => {
            const start = performance.now();
            const loaded = await Promise.all([...authorities.values()].map((authority) => authority.catch(() => undefined)));
            for (const authority of loaded) authority?.close();
            members.clear();
            for (const client of sockets.clients) client.terminate();
            sockets.close();
            await Promise.all(loaded.map((authority) => authority?.flush()));
            authorities.clear();
            await new Promise<void>((resolve) => server.close(() => resolve()));
            report.info("statenet stopped: %s namespaces saved and closed in %s ms", [loaded.length, elapsed(start)]);
        }
    };
};
