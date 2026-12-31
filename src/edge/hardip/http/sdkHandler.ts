import { Readable } from 'node:stream';
import type { HttpTransport } from '@punyts/stateui-app/core';
import { idleChunks } from './transport.js';

/** A request as the AWS SDK v3 hands it to its handler (Smithy's `HttpRequest`) */
export interface SdkRequest {
    readonly method: string;
    readonly protocol: string;
    readonly hostname: string;
    readonly port?: number;
    readonly path: string;
    readonly query?: Readonly<Record<string, string | readonly string[] | null>>;
    readonly headers: Readonly<Record<string, string>>;
    readonly body?: unknown;
    readonly fragment?: string;
}

/** An answer as the AWS SDK v3 reads it (Smithy's `HttpResponse`): the body a Node stream */
export interface SdkResponse {
    readonly statusCode: number;
    readonly headers: Record<string, string>;
    readonly body: Readable;
}

/** The AWS SDK v3's `HttpHandler` interface, as a client's `requestHandler` takes it */
export interface SdkHandler {
    handle(request: SdkRequest, options?: { readonly abortSignal?: unknown; readonly requestTimeout?: number }): Promise<{ response: SdkResponse }>;
    updateHttpClientConfig(key: never, value: never): void;
    httpHandlerConfigs(): Record<string, never>;
    destroy(): void;
}

/** A query name or value encoded as the SDK signs it (RFC 3986: only letters, digits and -_.~ left as they are) */
function escaped(text: string): string {
    return encodeURIComponent(text).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** The URL of an SDK request: its host, its path as the SDK encoded it, and its query (a name without a value stands alone, as `?uploads`) */
function urlOf(request: SdkRequest): string {
    const parts: string[] = [];
    for (const [name, value] of Object.entries(request.query ?? {})) {
        if (value === null) parts.push(escaped(name));
        else for (const each of typeof value === 'string' ? [value] : value) parts.push(`${escaped(name)}=${escaped(each)}`);
    }
    const port = request.port === undefined ? '' : `:${request.port}`;
    return `${request.protocol.replace(/:?$/, ':')}//${request.hostname}${port}${request.path}${parts.length === 0 ? '' : `?${parts.join('&')}`}`;
}

/** An SDK body as a transport sends it: text or bytes, a stream read whole (an upload's part is at most a few MiB) */
async function bodyOf(body: unknown): Promise<string | Uint8Array | undefined> {
    if (body === undefined || body === null) return undefined;
    if (typeof body === 'string' || body instanceof Uint8Array) return body;
    if (body instanceof ArrayBuffer) return new Uint8Array(body);
    if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    const chunks: Uint8Array[] = [];
    for await (const chunk of body as AsyncIterable<Uint8Array | string>) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    return Buffer.concat(chunks);
}

/**
 * An AWS SDK v3 request handler made on an `http` transport (the edge's `pinnedTransport`): each request the SDK
 * signed goes out through the transport, streamed, so the SDK reads an object's body as it comes and holds no network
 * of its own. A redirect is answered as it is, never followed. A streamed body that sends nothing for `idleMs` (default
 * `STREAM_IDLE_MS`) fails. Headers and bodies are never logged
 */
export function transportHandler(transport: HttpTransport, options: { readonly timeoutMs?: number; readonly idleMs?: number } = {}): SdkHandler {
    return {
        async handle(request, handleOptions) {
            const body = await bodyOf(request.body);
            const signal = handleOptions?.abortSignal instanceof AbortSignal ? handleOptions.abortSignal : undefined;
            const timeoutMs = handleOptions?.requestTimeout !== undefined && handleOptions.requestTimeout > 0 ? handleOptions.requestTimeout : options.timeoutMs;
            const answer = await transport.send({ method: request.method, url: urlOf(request), headers: { ...request.headers }, ...(body !== undefined && { body }), stream: true, ...(timeoutMs !== undefined && { timeoutMs }) }, signal);
            const stream = answer.chunks !== undefined ? Readable.from(idleChunks(answer.chunks, options.idleMs)) : Readable.from(answer.bytes !== undefined ? [answer.bytes] : answer.body === '' ? [] : [Buffer.from(answer.body)]);
            return { response: { statusCode: answer.status, headers: { ...answer.headers }, body: stream } };
        },
        updateHttpClientConfig() {
            // nothing to configure: the transport holds its own rules and timeouts
        },
        httpHandlerConfigs() {
            return {};
        },
        destroy() {
            // the transport keeps no connections open between calls
        }
    };
}
