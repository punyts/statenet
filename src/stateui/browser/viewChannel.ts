/**
 * How a live view reaches its server. The view (`host.ts`) is the same either way; a channel carries the sync
 * protocol, the server's view messages, the view's reports and app events, and the media uploads and windows:
 *
 * - `directChannel`: the page's own server (an embedding server such as Magnetic, `startHttpServer`): one WebSocket
 *   `/apps/:appId/sync` with the sync protocol and `{ type: 'view' }` frames, `POST /report`, and the `/paths` routes of the view's instance.
 * - `statenetChannel` (`statenetChannel.ts`): a statenet; the server is a client of the same namespace and the
 *   messages ride the protocol's `emit` (`src/domain/viewRelay.ts`).
 */

import type { RejectionCode, SyncClient, SyncStatus, SyncTransport } from '@punyts/state-sync';
import { fillPieces, mediaPathUrl } from './mediaWindow.js';
import type { FileFetch, MediaPiece, MediaWindowOutcome } from './mediaWindow.js';
import { exportRecordsFile } from './fileExport.js';
import type { FileExportOutcome, ViewRun } from './fileExport.js';
import type { Json, JsonRecord } from './documentUpdate.js';

/** What the server tells a view; the host turns each into protocol messages for the runtime */
export type ServerMessage =
    /** `part`: the app part's revision the document was assembled from; absent on the copy a page kept from before */
    | { type: 'app'; reason: 'attach' | 'document'; revision: number; part?: number; document: JsonRecord; icons: Record<string, string> }
    | { type: 'command'; id: string; target: string; command: string; value?: Json; expiresAt: string }
    | { type: 'locale'; locale: string }
    | { type: 'theme'; kind: string; name: string }
    | { type: 'deleted' }
    /** A change of this view the server's authority refused after the statenet had applied it: the app gets `sync.rejected` */
    | { type: 'rejected'; path: string; reason: string; code?: RejectionCode }
    /** A new read grant of `/paths`, before the one the page holds runs out */
    | { type: 'grant'; grant: string };

/** A file the runtime asks the host to upload to a state path of the view's instance */
export interface UploadInput {
    /** The resolved state path where the record goes, such as `$.data.docs.records.r1.photo` */
    readonly path: string;
    readonly name: string;
    readonly type: string;
    readonly data: ArrayBuffer;
}

/** The answer to an upload, as the host posts it in `uploaded`; undefined when the upload was cancelled */
export type UploadOutcome = { ok: true; path: string; record: JsonRecord } | { ok: false; code: string; message: string } | undefined;

export interface ViewChannel {
    /** The sync client's transport; the server's view messages go to `onMessage` */
    transport(onMessage: (message: ServerMessage) => void): SyncTransport;
    /** The sync client is made and about to start */
    started?(client: SyncClient): void;
    /** An emit of the sync client's server; true when the channel took it (it is not an app event) */
    receive?(name: string, value: Json | undefined): boolean;
    /** The sync client's status changed */
    status?(status: SyncStatus): void;
    /** Ready, rendered and errors of the view (`viewId` included) */
    report(body: Record<string, unknown>): void;
    /** An `emit` the app raised */
    event(name: string, value: Json | undefined): void;
    upload(requestId: number, file: UploadInput, onProgress: (loaded: number, total: number) => void): Promise<UploadOutcome>;
    cancelUpload(requestId: number): void;
    /** Fetches the bytes of the referenced pieces of the record at a state path of the view's instance, as the text to write (`mediaWindow.ts`) */
    fillWindow(recordPath: string, pieces: readonly MediaPiece[], url?: string): Promise<MediaWindowOutcome>;
    /** Has the server build the CSV of a `fileExport` (`source`, `name`, `request`) and saves it */
    exportFile(message: { source: unknown; name: unknown; request: unknown }): Promise<FileExportOutcome>;
}

/** The upload refusals by status, as the `/paths` route answers them; a `413` that names `quota` is the owner's storage limit */
export const UPLOAD_CODES: Readonly<Record<number, string>> = Object.freeze({ 401: 'unauthorized', 403: 'unauthorized', 404: 'not_found', 409: 'refused', 413: 'too_large', 415: 'unsupported_type' });

/** The outcome of an upload's answer: `201` with the record's path and the record, else the code of its status */
export function uploadOutcome(status: number, body: unknown): UploadOutcome {
    const answer = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
    if (status === 201) {
        const record = answer?.['record'];
        if (typeof answer?.['path'] === 'string' && typeof record === 'object' && record !== null && !Array.isArray(record)) return { ok: true, path: answer['path'], record: record as JsonRecord };
        return { ok: false, code: 'internal', message: 'The server answered something unreadable' };
    }
    const code = status === 413 && answer?.['error'] === 'quota' ? 'quota' : (UPLOAD_CODES[status] ?? 'internal');
    return { ok: false, code, message: `The upload was refused (${status})` };
}

const VIEW_FRAME = '{"type":"view"';

/**
 * The channel to the page's own server: the WebSocket, report and `/paths` routes of `startHttpServer`. `paths` is the
 * `/paths` URL of the view's instance (`data-paths`), under which its media are uploaded and read; `run` (`test`) asks for the owner's test runs'
 * instance, which the server gives only to whoever may edit the app
 */
export function directChannel(appId: string, viewId: string, viewKind: string, paths: string, run?: ViewRun): ViewChannel {
    const uploads = new Map<number, XMLHttpRequest>();
    let client: SyncClient | undefined;
    const fetcher: FileFetch = (url, init) => fetch(url, init);
    const url = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/apps/${appId}/sync?view=${viewId}&kind=${viewKind}${run === undefined ? '' : `&run=${run}`}`;
    return {
        transport: (onMessage) => ({
            connect: (handlers) => {
                const socket = new WebSocket(url);
                let closed = false;
                socket.binaryType = 'arraybuffer';
                socket.addEventListener('open', () => handlers.onOpen());
                socket.addEventListener('message', (event: MessageEvent<unknown>) => {
                    if (event.data instanceof ArrayBuffer) {
                        handlers.onMessage(new Uint8Array(event.data));
                        return;
                    }
                    if (typeof event.data !== 'string') return;
                    if (!event.data.startsWith(VIEW_FRAME)) {
                        handlers.onMessage(event.data);
                        return;
                    }
                    try {
                        const frame = JSON.parse(event.data) as { message?: ServerMessage };
                        if (frame.message !== undefined) onMessage(frame.message);
                    } catch {
                        // not a frame of this server
                    }
                });
                socket.addEventListener('close', () => {
                    if (closed) return;
                    closed = true;
                    handlers.onClose();
                });
                return {
                    send: (data) => {
                        if (socket.readyState === WebSocket.OPEN) socket.send(data);
                    },
                    close: () => socket.close()
                };
            }
        }),
        started: (made) => {
            client = made;
        },
        // `keepalive` bodies are limited to 64 KiB, so a report of many errors goes without it
        report: (body) => {
            const text = JSON.stringify(body);
            void fetch(`/apps/${appId}/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: text, keepalive: text.length < 60_000 }).catch(() => undefined);
        },
        event: (name, value) => {
            client?.emit(name, value);
        },
        upload: (requestId, file, onProgress) =>
            new Promise<UploadOutcome>((resolve) => {
                const target = mediaPathUrl(paths, file.path);
                if (target === undefined) {
                    resolve({ ok: false, code: 'not_found', message: 'No record is uploaded at this path' });
                    return;
                }
                const form = new FormData();
                form.append('file', new Blob([file.data], { type: file.type }), file.name);
                const request = new XMLHttpRequest();
                uploads.set(requestId, request);
                request.open('POST', target);
                request.upload.addEventListener('progress', (event) => {
                    if (event.lengthComputable) onProgress(event.loaded, event.total);
                });
                request.addEventListener('load', () => {
                    uploads.delete(requestId);
                    let body: unknown;
                    try {
                        body = JSON.parse(request.responseText) as unknown;
                    } catch {
                        body = undefined;
                    }
                    resolve(uploadOutcome(request.status, body));
                });
                request.addEventListener('error', () => {
                    uploads.delete(requestId);
                    resolve({ ok: false, code: 'offline', message: 'The server could not be reached' });
                });
                request.addEventListener('abort', () => {
                    uploads.delete(requestId);
                    resolve(undefined);
                });
                request.send(form);
            }),
        cancelUpload: (requestId) => uploads.get(requestId)?.abort(),
        fillWindow: (recordPath, pieces, url) => fillPieces(paths, recordPath, pieces, fetcher, url),
        exportFile: (message) => exportRecordsFile(appId, message, fetcher, undefined, run)
    };
}
