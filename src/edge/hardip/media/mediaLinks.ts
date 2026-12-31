import type { ServerResponse } from 'node:http';
import { DEFAULT_LINK_MINUTES, linkClaims, readLinkClaims, servedMediaType } from '@punyts/stateui-app/core';
import type { MediaFileRef, MediaLinkTarget, MediaStore } from '@punyts/stateui-app/core';
import type { SecretBox } from '../../auth/secrets.js';
import { CallRefused } from '@punyts/stateui-app/core';

/**
 * Public links to a workspace's stored files (P3): `/media/links/<token>`, the media core's link claims sealed with the
 * server's key, so a token cannot be guessed or changed, works on every server of the key and keeps nothing in memory.
 * The file is read from its record when the link is opened, through the media store (`MediaStore`)
 */
export class MediaLinks {
    constructor(
        private readonly box: SecretBox,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** The path of a link to the file at a place, working for `minutes` */
    make(workspaceId: string, place: MediaFileRef, minutes: number = DEFAULT_LINK_MINUTES): string {
        let claims: string;
        try {
            claims = linkClaims(workspaceId, place, minutes, this.now());
        } catch (error) {
            throw new CallRefused('SUI-MEDIA-FILE', { reason: error instanceof Error ? error.message : 'a link names a file by { dataset, key, field }' });
        }
        return `/media/links/${this.box.seal(claims)}`;
    }

    /** What a token names while it works; undefined for one that is forged, changed or expired */
    open(token: string): MediaLinkTarget | undefined {
        let claims: string;
        try {
            claims = this.box.open(token);
        } catch {
            return undefined;
        }
        return readLinkClaims(claims, this.now());
    }
}

/**
 * `GET /media/links/<token>`: the file a link names while it works, for a provider (a phone line playing a sound) or a
 * person, with the type the media core serves it as (`servedMediaType`)
 */
export function mediaLinkRoute(links: MediaLinks, media: (workspaceId: string) => Pick<MediaStore, 'file'>) {
    return async (response: ServerResponse, method: string, path: string): Promise<boolean> => {
        const match = /^\/media\/links\/([A-Za-z0-9_.-]{20,1200})$/.exec(path);
        if (match === null) return false;
        if (method !== 'GET' && method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD' }).end();
            return true;
        }
        const target = links.open(match[1] as string);
        const found = target === undefined ? undefined : await media(target.workspaceId).file(target.place);
        if (found === undefined) {
            response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
            return true;
        }
        response
            .writeHead(200, { 'Content-Type': servedMediaType(found.type), 'Content-Length': String(found.bytes.byteLength), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' })
            .end(method === 'HEAD' ? undefined : Buffer.from(found.bytes));
        return true;
    };
}
