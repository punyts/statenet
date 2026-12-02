/**
 * The live view page's side of the stored streams (docs/design/statenet-media.md, "Stored media are streams"): a
 * `streamRead` from the runtime is answered with `streamData`, and the `streams` of the runtime's `load` name the view's
 * instance on `/paths`. It runs in the page and fetches `GET /paths/<owner>/instance/<app>/<steps>` from the page's own
 * origin, which the page policy allows (`connect-src 'self'`); the frame itself never fetches. No imports but the
 * protocol's: `host.ts` bundles it.
 */

import { streamSteps } from '@punyts/stateui-app/protocol';

/** Largest stream a read hands to the runtime (100 MiB), the runtime's `MAX_STREAM_BYTES` */
export const MAX_READ_BYTES = 100 * 1024 * 1024;

/** The failure codes of a read, a subset of the runtime's `STREAM_ERROR_CODES` */
export type StreamReadCode = 'not_found' | 'unauthorized' | 'offline' | 'too_large' | 'internal';

/** The stream record a read rebuilds from the response: its type, size, source (the `ETag`) and name */
export interface ReadRecord {
    readonly type: string;
    readonly size: number;
    readonly source: string;
    readonly name?: string;
}

/** What the host posts back as the fields of `streamData` (beside `requestId`) */
export type StreamReadOutcome = { ok: true; record: ReadRecord; data: ArrayBuffer } | { ok: false; code: StreamReadCode; message: string };

/** The fetch a read uses; the page's `fetch` in the host, a fake in tests */
export type FileFetch = (url: string, init: RequestInit) => Promise<Response>;

/** The `ETag` the `/paths` route sends: the stream's SHA-256, quoted */
const HASH_TAG = /^"([0-9a-f]{64})"$/;

/**
 * The `streams` of the runtime's `load`: the absolute URL of the view's instance on `/paths` (the frame's own origin
 * cannot resolve a relative one) and the read grant the page holds. Undefined when the page names no `/paths` URL
 * (`data-paths`)
 */
export function streamsSource(paths: string | undefined, grant: string | undefined, pageUrl: string): { url: string; grant?: string } | undefined {
    if (paths === undefined || paths === '') return undefined;
    const url = new URL(paths.replace(/\/+$/, ''), pageUrl);
    return { url: `${url.origin}${url.pathname}`, ...(grant !== undefined && grant !== '' && { grant }) };
}

/** The URL of the stream whose record is at a state path, under the view's `/paths` URL; undefined for a path no stream is read at */
export function streamPathUrl(paths: string, path: unknown): string | undefined {
    const steps = streamSteps(path);
    return steps === undefined ? undefined : `${paths.replace(/\/+$/, '')}/${steps.join('/')}`;
}

/** The code of a refused read for the HTTP status of the stream's URL: 404 `not_found`, 401 and 403 `unauthorized`, anything else `internal` */
export function streamReadCode(status: number): StreamReadCode {
    if (status === 404) return 'not_found';
    if (status === 401 || status === 403) return 'unauthorized';
    return 'internal';
}

/** The file name of a `Content-Disposition` (`filename*=UTF-8''…` as the server writes it, or `filename="…"`); undefined when there is none */
export function dispositionName(header: string | null): string | undefined {
    const extended = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    if (extended !== undefined) {
        try {
            const name = decodeURIComponent(extended.trim());
            if (name.length > 0) return name;
        } catch {
            // falls through to the plain name
        }
    }
    const plain = header?.match(/filename="([^"]*)"/i)?.[1];
    return plain !== undefined && plain.length > 0 ? plain : undefined;
}

function failed(code: StreamReadCode, message: string): StreamReadOutcome {
    return { ok: false, code, message };
}

/** Reads the body up to `MAX_READ_BYTES`; undefined when it is longer, after cancelling the rest */
async function readCapped(response: Response): Promise<ArrayBuffer | undefined> {
    const body = response.body;
    if (body === null) {
        const whole = await response.arrayBuffer();
        return whole.byteLength > MAX_READ_BYTES ? undefined : whole;
    }
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_READ_BYTES) {
            await reader.cancel().catch(() => undefined);
            return undefined;
        }
        chunks.push(value);
    }
    const data = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return data.buffer;
}

/**
 * Reads the stream whose record is at a state path of the view's instance, for the runtime. A path no stream is read
 * at is `not_found` without a request; a refused request maps its status with `streamReadCode`; a request that does not
 * reach the server is `offline`; a body over `MAX_READ_BYTES` is cut off and `too_large`. The record is rebuilt from
 * the response: the bare media type of `Content-Type`, the size of the bytes, the source of the `ETag` and the name of
 * `Content-Disposition`. `paths` is the view's instance on `/paths`, such as `/paths/<owner>/instance/<app>`
 */
export async function readStoredStream(paths: string, path: unknown, fetcher: FileFetch): Promise<StreamReadOutcome> {
    const url = streamPathUrl(paths, path);
    if (url === undefined) return failed('not_found', 'No stream is read at this path');
    let response: Response;
    try {
        response = await fetcher(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
    } catch {
        return failed('offline', 'The server could not be reached');
    }
    if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return failed(streamReadCode(response.status), `The read was refused (${response.status})`);
    }
    const hash = HASH_TAG.exec(response.headers.get('etag') ?? '')?.[1];
    const length = Number(response.headers.get('content-length') ?? Number.NaN);
    if (Number.isFinite(length) && length > MAX_READ_BYTES) {
        await response.body?.cancel().catch(() => undefined);
        return failed('too_large', 'The stream is larger than 100 MiB');
    }
    let data: ArrayBuffer | undefined;
    try {
        data = await readCapped(response);
    } catch {
        return failed('offline', 'The read broke off');
    }
    if (data === undefined) return failed('too_large', 'The stream is larger than 100 MiB');
    if (hash === undefined) return failed('internal', 'The server answered no stream');
    const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() || 'application/octet-stream';
    const name = dispositionName(response.headers.get('content-disposition'));
    return { ok: true, record: { type, size: data.byteLength, source: `sha256:${hash}`, ...(name !== undefined && { name }) }, data };
}
