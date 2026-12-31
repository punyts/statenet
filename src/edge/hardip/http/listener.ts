import { createHash, createHmac } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { MAX_HOOK_BYTES } from '@punyts/stateui-app/core';
import type { Hmac, HookAnswer, HttpListener, InboundRequest, Sha256 } from '@punyts/stateui-app/core';

/** The edge's HMAC of a hook's signature check (`node:crypto`; the crypto primitive takes it over) */
export const nodeHmac: Hmac = (algorithm, secret, data, encoding) => createHmac(algorithm, secret).update(data).digest(encoding);

/** The edge's SHA-256 of a hook's body, which keys a request sent again */
export const nodeSha256: Sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** Reads a body up to `max` bytes; undefined when it is larger */
function readBody(request: IncomingMessage, max: number): Promise<Buffer | undefined> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let over = false;
        request.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > max) over = true;
            else if (!over) chunks.push(chunk);
        });
        request.on('end', () => resolve(over ? undefined : Buffer.concat(chunks)));
        request.on('error', reject);
    });
}

/**
 * The edge's `http` listener: `POST /hooks/<id>`, its body read up to `MAX_HOOK_BYTES` (a larger one is handed over as
 * `too-large`), its headers lower-cased and its URL as the sender knows it (the public `origin` and the path), handed
 * to the hook's taker, whose answer is sent back. Other methods are answered 405. It logs nothing: the taker reports
 */
export class NodeHookListener implements HttpListener {
    private take: Parameters<HttpListener['listen']>[0] | undefined;

    constructor(private readonly origin: () => string) {}

    listen(take: Parameters<HttpListener['listen']>[0]): void {
        this.take = take;
    }

    /** The route: true when the request was a hook's */
    async route(request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> {
        const match = /^\/hooks\/([A-Za-z0-9_-]{1,80})$/.exec(path);
        if (match === null || this.take === undefined) return false;
        if (method !== 'POST') {
            response.writeHead(405, { Allow: 'POST' }).end();
            return true;
        }
        const body = await readBody(request, MAX_HOOK_BYTES);
        const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value ?? '')]));
        const inbound: InboundRequest | 'too-large' = body === undefined ? 'too-large' : { method, url: `${this.origin()}${request.url ?? path}`, headers, body };
        const answer: HookAnswer = await this.take(match[1] as string, inbound);
        response.writeHead(answer.status, { 'Content-Type': answer.contentType, 'Cache-Control': 'no-store', ...answer.headers }).end(answer.body);
        return true;
    }
}
