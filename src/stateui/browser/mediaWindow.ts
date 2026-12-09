/**
 * The live view page's side of media records (docs/design/statenet-media.md, "Every byte is state"): a record's bytes
 * are state, base64url text, but the node keeps a value over 1 KiB as a byte reference `{ "@bytes": hex, size }`. When
 * the runtime opens a window over a record's segments (`mediaWindow`), the page fetches the bytes of the referenced
 * segments in it (and of `init`) from the record's `/paths` URL as one byte range, and writes each one's text to the
 * frame at `<record>.segments.<key>.bytes` in its own `write`; then it answers `mediaWindowed`. While the window is
 * open, segments appended in it are filled the same way. The `paths` of the runtime's `load` name the view's instance
 * on `/paths`. It runs in the page and fetches from the page's own origin (`connect-src 'self'`); the frame never
 * fetches. No imports but the protocol's: `host.ts` bundles it.
 */

import { mediaSteps } from '@punyts/stateui-app/protocol';

/** The failure codes of a window, a subset of the runtime's `TRANSFER_ERROR_CODES` */
export type MediaWindowCode = 'not_found' | 'unauthorized' | 'offline' | 'too_large' | 'internal';

/** The fetch the page uses; the page's `fetch` in the host, a fake in tests */
export type FileFetch = (url: string, init: RequestInit) => Promise<Response>;

/** A byte reference as the node writes it */
interface ByteReference {
    readonly '@bytes': string;
    readonly size: number;
}

/** One piece of a record in the order the `/paths` route joins them: `init`, then the segments by number */
export interface MediaPiece {
    /** `init`, or a segment key */
    readonly key: string;
    /** Where its bytes start among the joined bytes */
    readonly offset: number;
    readonly size: number;
    /** True when state holds a reference, so the page fills it */
    readonly referenced: boolean;
    /** The hash of the reference, which changes when the piece does */
    readonly hash?: string;
}

/** The text a window writes: the state path of a piece's bytes and their base64url text */
export interface PieceWrite {
    readonly path: string;
    readonly value: string;
}

export type MediaWindowOutcome = { ok: true; writes: PieceWrite[] } | { ok: false; code: MediaWindowCode; message: string };

/**
 * The `paths` of the runtime's `load`: the absolute URL of the view's instance on `/paths` (the frame's own origin
 * cannot resolve a relative one) and the read grant the page holds. Undefined when the page names no `/paths` URL
 * (`data-paths`)
 */
export function pathsSource(paths: string | undefined, grant: string | undefined, pageUrl: string): { url: string; grant?: string } | undefined {
    if (paths === undefined || paths === '') return undefined;
    const url = new URL(paths.replace(/\/+$/, ''), pageUrl);
    return { url: `${url.origin}${url.pathname}`, ...(grant !== undefined && grant !== '' && { grant }) };
}

/** The URL of the record at a state path, under the view's `/paths` URL; undefined for a path no record is read at */
export function mediaPathUrl(paths: string, path: unknown): string | undefined {
    const steps = mediaSteps(path);
    return steps === undefined ? undefined : `${paths.replace(/\/+$/, '')}/${steps.join('/')}`;
}

/** The code of a refused read for the HTTP status of the record's URL: 404 `not_found`, 401 and 403 `unauthorized`, anything else `internal` */
export function mediaReadCode(status: number): MediaWindowCode {
    if (status === 404) return 'not_found';
    if (status === 401 || status === 403) return 'unauthorized';
    return 'internal';
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const isReference = (value: unknown): value is ByteReference => isRecord(value) && typeof value['@bytes'] === 'string' && typeof value['size'] === 'number';

/** The bytes base64url text stands for */
const textSize = (text: string): number => Math.floor((text.length * 3) / 4);

/** The segment keys of a record in their order: `s0`, `s1`, … by number */
export function segmentOrder(segments: Record<string, unknown>): string[] {
    return Object.keys(segments)
        .filter((key) => /^s(?:0|[1-9][0-9]*)$/.test(key))
        .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/** The pieces of a media record with their offsets among the joined bytes; undefined when it is not a media record */
export function mediaPieces(record: unknown): MediaPiece[] | undefined {
    if (!isRecord(record) || typeof record['type'] !== 'string' || !isRecord(record['segments'])) return undefined;
    const pieces: MediaPiece[] = [];
    let offset = 0;
    const add = (key: string, value: unknown): boolean => {
        const referenced = isReference(value);
        if (!referenced && typeof value !== 'string') return false;
        const size = referenced ? value.size : textSize(value as string);
        pieces.push({ key, offset, size, referenced, ...(referenced && { hash: value['@bytes'] }) });
        offset += size;
        return true;
    };
    if (record['init'] !== undefined && !add('init', record['init'])) return undefined;
    const segments = record['segments'];
    for (const key of segmentOrder(segments)) {
        const segment = segments[key];
        if (!isRecord(segment) || !add(key, segment['bytes'])) return undefined;
    }
    return pieces;
}

/** The referenced pieces a window over `count` segments from `from` needs: those segments, and `init` */
export function windowPieces(pieces: readonly MediaPiece[], from: string, count: number): MediaPiece[] {
    const first = Number(from.slice(1));
    return pieces.filter((piece) => piece.referenced && (piece.key === 'init' || (Number(piece.key.slice(1)) >= first && Number(piece.key.slice(1)) < first + count)));
}

/** Base64url text of bytes, without padding */
export function base64Url(bytes: Uint8Array): string {
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function failed(code: MediaWindowCode, message: string): MediaWindowOutcome {
    return { ok: false, code, message };
}

/**
 * Fetches the bytes of `pieces` of the record at the state path `recordPath` as one byte range of its `/paths` URL and
 * gives the writes of their text (`<record>.init` or `<record>.segments.<key>.bytes`). A server that answers the whole
 * record (`200`) is sliced the same way. `paths` is the view's instance on `/paths`
 */
export async function fillPieces(paths: string, recordPath: string, pieces: readonly MediaPiece[], fetcher: FileFetch): Promise<MediaWindowOutcome> {
    if (pieces.length === 0) return { ok: true, writes: [] };
    const url = mediaPathUrl(paths, recordPath);
    if (url === undefined) return failed('not_found', 'No record is read at this path');
    const start = Math.min(...pieces.map((piece) => piece.offset));
    const end = Math.max(...pieces.map((piece) => piece.offset + piece.size));
    let response: Response;
    try {
        response = await fetcher(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { range: `bytes=${start}-${end - 1}` } });
    } catch {
        return failed('offline', 'The server could not be reached');
    }
    if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return failed(mediaReadCode(response.status), `The read was refused (${response.status})`);
    }
    let data: Uint8Array;
    try {
        data = new Uint8Array(await response.arrayBuffer());
    } catch {
        return failed('offline', 'The read broke off');
    }
    const base = response.status === 206 ? start : 0;
    const writes: PieceWrite[] = [];
    for (const piece of pieces) {
        const from = piece.offset - base;
        if (from < 0 || from + piece.size > data.byteLength) return failed('internal', 'The server answered fewer bytes than the record holds');
        const path = piece.key === 'init' ? `${recordPath}.init` : `${recordPath}.segments.${piece.key}.bytes`;
        writes.push({ path, value: base64Url(data.subarray(from, from + piece.size)) });
    }
    return { ok: true, writes };
}
