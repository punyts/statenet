import { lookup as dnsLookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { CALL_TIMEOUT_MS, CallRefused, MAX_ANSWER_BYTES, checkUrl, isBlockedAddress } from '@punyts/stateui-app/core';
import type { AddressRules, HttpAnswer, HttpCall, HttpTransport } from '@punyts/stateui-app/core';

/** The most milliseconds a streamed answer may go without a chunk before the call is given up */
export const STREAM_IDLE_MS = 60_000;

/**
 * A streamed answer's chunks, given up when none comes for `idleMs`: the call fails with `SUI-HTTP-TIMEOUT` and the
 * source is closed, so a provider that stops sending mid-answer never holds the call open
 */
export async function* idleChunks<T>(chunks: AsyncIterable<T>, idleMs: number = STREAM_IDLE_MS): AsyncGenerator<T> {
    const iterator = chunks[Symbol.asyncIterator]();
    let finished = false;
    try {
        for (;;) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const idle = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => reject(new CallRefused('SUI-HTTP-TIMEOUT', { limit: idleMs / 1000 })), idleMs);
            });
            let next: IteratorResult<T>;
            try {
                next = await Promise.race([iterator.next(), idle]);
            } finally {
                clearTimeout(timer);
            }
            if (next.done === true) {
                finished = true;
                return;
            }
            yield next.value;
        }
    } finally {
        // Given up or left early: the source is closed (a socket destroyed), without waiting on a read that hangs
        if (!finished) void Promise.resolve(iterator.return?.()).catch(() => undefined);
    }
}

/** The answer's headers, lower-cased, each joined with commas */
function headersOf(raw: Record<string, string | string[] | undefined>): Record<string, string> {
    return Object.fromEntries(Object.entries(raw).map(([name, value]) => [name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value ?? '')]));
}

/**
 * The edge's `http` transport: `node:https` (or `node:http` where the call's rules allow it), the URL checked by the
 * core's rules, every address the host resolves to checked as the connection is made and the connection pinned to
 * the checked address (so a name cannot resolve to a public address when checked and a private one when used). A
 * redirect is answered as it is, never followed. The call gives up after its timeout and reads at most its byte limit;
 * a streamed call hands the body over as it comes. Headers and bodies go as given and are never logged. `rules` are
 * what every call of this transport may reach (a development server's loopback), over each call's own
 */
export function pinnedTransport(rules: AddressRules = {}): HttpTransport {
    return {
        send(call: HttpCall, signal?: AbortSignal): Promise<HttpAnswer> {
            const reach: AddressRules = { allowHttp: rules.allowHttp === true || call.reach?.allowHttp === true, allowPrivate: rules.allowPrivate === true || call.reach?.allowPrivate === true };
            const target = checkUrl(call.url, reach);
            const timeoutMs = call.timeoutMs ?? CALL_TIMEOUT_MS;
            const maxBytes = call.maxBytes ?? MAX_ANSWER_BYTES;
            const lookup = (hostname: string, lookupOptions: { all?: boolean }, callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void): void => {
                dnsLookup(hostname, { all: true }, (error, addresses) => {
                    if (error !== null) {
                        callback(error, '', 0);
                        return;
                    }
                    const list = addresses as LookupAddress[];
                    if (reach.allowPrivate !== true && (list.length === 0 || list.some((entry) => isBlockedAddress(entry.address)))) {
                        // The refusal keeps its catalog code: the request's error handler passes a CallRefused on as it is
                        callback(new CallRefused('SUI-HTTP-ADDRESS', { reason: 'it is not on the public internet' }), '', 0);
                        return;
                    }
                    if (lookupOptions.all === true) callback(null, list);
                    else callback(null, (list[0] as LookupAddress).address, (list[0] as LookupAddress).family);
                });
            };
            return new Promise((resolve, reject) => {
                const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
                let started = false;
                const late = (): CallRefused => new CallRefused('SUI-HTTP-TIMEOUT', { limit: timeoutMs / 1000 });
                const outgoing = send(
                    target,
                    { method: call.method, headers: { 'User-Agent': 'statenet', Accept: 'application/json, text/plain;q=0.8, */*;q=0.5', ...call.headers }, lookup: lookup as never, ...(call.stream !== true && { timeout: timeoutMs }) },
                    (incoming) => {
                        started = true;
                        clearTimeout(timer);
                        const status = incoming.statusCode ?? 0;
                        const headers = headersOf(incoming.headers);
                        const contentType = String(incoming.headers['content-type'] ?? '');
                        if (call.stream === true) {
                            resolve({ status, contentType, body: '', headers, chunks: incoming });
                            return;
                        }
                        const chunks: Buffer[] = [];
                        let size = 0;
                        incoming.on('data', (chunk: Buffer) => {
                            size += chunk.length;
                            if (size > maxBytes) {
                                incoming.destroy();
                                reject(new CallRefused('SUI-HTTP-SIZE', { limit: maxBytes / 1_000_000 }));
                                return;
                            }
                            chunks.push(chunk);
                        });
                        incoming.on('end', () => {
                            const bytes = Buffer.concat(chunks);
                            resolve({ status, contentType, body: bytes.toString('utf8'), bytes, headers });
                        });
                        incoming.on('error', reject);
                    }
                );
                // A streamed call counts its timeout only until the answer starts
                const timer = setTimeout(() => {
                    if (!started || call.stream !== true) outgoing.destroy(late());
                }, timeoutMs);
                outgoing.on('close', () => {
                    if (call.stream !== true) clearTimeout(timer);
                });
                outgoing.on('timeout', () => outgoing.destroy(late()));
                outgoing.on('error', (error) => reject(error instanceof CallRefused ? error : new CallRefused('SUI-HTTP-FAILED', { reason: (error as NodeJS.ErrnoException).code ?? 'the API was not reached' })));
                signal?.addEventListener('abort', () => outgoing.destroy(new CallRefused('SUI-HTTP-REPLACED')), { once: true });
                if (call.body !== undefined) outgoing.write(call.body);
                outgoing.end();
            });
        }
    };
}
