import type { ServerResponse } from 'node:http';
import type { SecretBox } from '../auth/secrets.js';
import type { MediaBody } from '../stores/connections.js';
import { CallRefused } from './guard.js';

/** How long a link works when none is asked for, and at most */
export const DEFAULT_LINK_MINUTES = 60;
export const MAX_LINK_MINUTES = 7 * 24 * 60;

/** What a link names: a workspace's stored file by its place, until a time */
export interface MediaLinkTarget {
    readonly workspaceId: string;
    readonly place: MediaBody;
    readonly expiresAt: Date;
}

const SAFE = /^[A-Za-z0-9_-]{1,200}$/;

/**
 * Public links to a workspace's stored files (P3): `/media/links/<token>`, the token the file's place and its expiry
 * sealed with the server's key, so it cannot be guessed or changed, works on every server of the key and keeps
 * nothing in memory. The file is read from its record when the link is opened, through the media store
 */
export class MediaLinks {
    constructor(
        private readonly box: SecretBox,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** The path of a link to the file at a place, working for `minutes` */
    make(workspaceId: string, place: MediaBody, minutes: number = DEFAULT_LINK_MINUTES): string {
        if (!SAFE.test(place.key) || !/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/.test(place.dataset) || !/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(place.field)) throw new CallRefused('A link names a file by { dataset, key, field }.');
        const span = Math.round(Number(minutes));
        if (!(span >= 1 && span <= MAX_LINK_MINUTES)) throw new CallRefused(`A link works for 1 to ${MAX_LINK_MINUTES} minutes.`);
        const expires = Math.floor(this.now().getTime() / 1000) + span * 60;
        return `/media/links/${this.box.seal(JSON.stringify({ w: workspaceId, d: place.dataset, k: place.key, f: place.field, e: expires }))}`;
    }

    /** What a token names while it works; undefined for one that is forged, changed or expired */
    open(token: string): MediaLinkTarget | undefined {
        try {
            const sealed = JSON.parse(this.box.open(token)) as { w?: unknown; d?: unknown; k?: unknown; f?: unknown; e?: unknown };
            if (typeof sealed.w !== 'string' || typeof sealed.d !== 'string' || typeof sealed.k !== 'string' || typeof sealed.f !== 'string' || typeof sealed.e !== 'number') return undefined;
            const expiresAt = new Date(sealed.e * 1000);
            if (expiresAt.getTime() <= this.now().getTime()) return undefined;
            return { workspaceId: sealed.w, place: { dataset: sealed.d, key: sealed.k, field: sealed.f }, expiresAt };
        } catch {
            return undefined;
        }
    }
}

/** `GET /media/links/<token>`: the file a link names while it works, for a provider (a phone line playing a sound) or a person */
export function mediaLinkRoute(links: MediaLinks, file: (workspaceId: string, place: MediaBody) => Promise<{ readonly bytes: Uint8Array; readonly type: string } | undefined>) {
    return async (response: ServerResponse, method: string, path: string): Promise<boolean> => {
        const match = /^\/media\/links\/([A-Za-z0-9_.-]{20,1200})$/.exec(path);
        if (match === null) return false;
        if (method !== 'GET' && method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD' }).end();
            return true;
        }
        const target = links.open(match[1] as string);
        const found = target === undefined ? undefined : await file(target.workspaceId, target.place);
        if (found === undefined) {
            response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
            return true;
        }
        const type = /^[a-z]+\/[a-z0-9.+-]+$/i.test(found.type) && !/svg|html|xml|javascript/i.test(found.type) ? found.type : 'application/octet-stream';
        response
            .writeHead(200, { 'Content-Type': type, 'Content-Length': String(found.bytes.byteLength), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' })
            .end(method === 'HEAD' ? undefined : Buffer.from(found.bytes));
        return true;
    };
}
