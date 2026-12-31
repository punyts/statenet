import type { HttpTransport } from '@punyts/stateui-app/core';
import { idleChunks } from './transport.js';

/** A request body as a transport sends it: text or bytes */
async function bodyOf(body: RequestInit['body'] | undefined): Promise<string | Uint8Array | undefined> {
    if (body === undefined || body === null) return undefined;
    if (typeof body === 'string') return body;
    if (body instanceof Uint8Array) return body;
    if (body instanceof ArrayBuffer) return new Uint8Array(body);
    return new Uint8Array(await new Response(body).arrayBuffer());
}

/**
 * A `fetch` made on an `http` transport, for a provider's SDK that takes one (the Claude API's): each request goes out
 * through the transport, streamed, so the SDK reads its answer as it comes. It answers redirects as they are and
 * follows none. A streamed answer that sends nothing for `idleMs` (default `STREAM_IDLE_MS`) fails. The SDK holds no network of its own
 */
export function transportFetch(transport: HttpTransport, options: { readonly timeoutMs?: number; readonly idleMs?: number } = {}): typeof fetch {
    return async (input, init) => {
        const request = input instanceof Request ? input : undefined;
        const url = request?.url ?? String(input);
        const headers: Record<string, string> = {};
        new Headers(init?.headers ?? request?.headers).forEach((value, name) => {
            headers[name] = value;
        });
        const body = await bodyOf(init?.body ?? (request === undefined ? undefined : await request.arrayBuffer()));
        const signal = init?.signal ?? request?.signal ?? undefined;
        const answer = await transport.send(
            { method: init?.method ?? request?.method ?? 'GET', url, headers, ...(body !== undefined && { body }), stream: true, ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }) },
            signal ?? undefined
        );
        const chunks = answer.chunks;
        const stream =
            chunks === undefined
                ? null
                : new ReadableStream<Uint8Array>({
                      async start(controller) {
                          try {
                              for await (const chunk of idleChunks(chunks, options.idleMs)) controller.enqueue(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
                              controller.close();
                          } catch (error) {
                              controller.error(error);
                          }
                      }
                  });
        const bodyless = answer.status === 204 || answer.status === 304 || (answer.status >= 100 && answer.status < 200);
        return new Response(bodyless ? null : ((stream ?? answer.bytes ?? answer.body) as BodyInit), { status: answer.status, headers: answer.headers });
    };
}
