import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable, pipeline } from 'node:stream';
import { maxSatisfying } from '@punyts/stateui-app/core';
import type { OwnerNumbers } from '../../node/index.js';
import { byteRange, COMMON_HEADERS, FILE_CSP, PUBLIC_OWNER_IDS, publicOwners } from '../../stateui/index.js';
import type { ByteRange } from '@punyts/state-sync/authority';
import type { StateUiServices } from '../../stateui/index.js';
import type { OrgLibraryStore, OrgStore } from '../stores/index.js';
import type { Workspaces } from '../workspaces/Workspaces.js';
import { FILE_ASSET_TYPES, flushAssetBytes, unknownHeaderFields, writeFileAsset } from '../assets/assetFiles.js';
import type { FileAssetHeader, FileAssetType } from '../assets/assetFiles.js';
import { MAX_MEDIA_BYTES } from '@punyts/stateui-app/core';

/** Who reads or uploads an asset: the workspaces they act in, and what a signed-in person manages */
export interface AssetViewer {
    /** The workspaces whose library grants count: a person's own and their orgs', or the agent's one */
    readonly workspaces: readonly string[];
    /** The workspaces a signed-in person manages (their own, and the orgs they own or administer) */
    readonly manages?: () => Promise<readonly string[]>;
}

export interface AssetRouteContext {
    readonly workspaces: Pick<Workspaces, 'get' | 'retain'>;
    readonly orgs: Pick<OrgStore, 'bySlug' | 'byWorkspace'>;
    readonly library: Pick<OrgLibraryStore, 'publishersFor'>;
    readonly owners: OwnerNumbers;
    /** The viewer of a request; undefined when no one is signed in */
    readonly viewer: (request: IncomingMessage) => Promise<AssetViewer | undefined>;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly report: { info(message: string, fields?: Record<string, string | number | boolean>): void };
}

/** `/assets/<owner>/<asset name>/<steps>`: at least one step; `/assets/page/<hash>.js` and the like have fewer segments */
const READ = /^\/assets\/([^/]{1,100})\/([^/]{1,200})\/(.{1,1000})$/;
/** `/assets/<owner>/<asset name>` */
const UPLOAD = /^\/assets\/([^/]{1,100})\/([^/]{1,200})$/;
/** A step of a path in an asset: a key or an index */
const STEP = /^[A-Za-z0-9_-]{1,200}$/;
/** An asset name: dotted words */
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMBER = /^[0-9]{1,18}$/;

/**
 * An asset's files over HTTP (docs/design/magnetic-market.md, "Asset upload" and "Model and texture assets"):
 * `GET /assets/<owner>/<name>/<steps>` serves the media record at `<steps>` in the asset, joined from the owner's byte
 * tier, to a viewer whose workspace reads the owner's library: its own (the current asset), a public owner's or a
 * publisher that grants it (the newest release), the grant checked on every read. Ranges, the pieces' tag as `ETag`,
 * `nosniff`; 404 for anything else. `POST /assets/<owner>/<name>?type=model|texture|source&meta=<JSON header>` takes
 * the file as the body, for a person who manages the owner's workspace (`writeFileAsset`); 413 past the owner's storage.
 * The owner is named by its number, its org's slug or a public owner's address
 */
export function assetRoutes(context: AssetRouteContext): (request: IncomingMessage, response: ServerResponse, method: string, path: string, query: URLSearchParams) => Promise<boolean> {
    const publics = publicOwners(context.owners);

    /** The workspace id an owner segment names; undefined when it names none */
    async function ownerOf(segment: string): Promise<string | undefined> {
        const name = decodeURIComponent(segment);
        const known = publics.find((owner) => owner.names.includes(name));
        if (known !== undefined) return known.id;
        if (UUID.test(name)) return name.toLowerCase();
        if (NUMBER.test(name)) {
            const id = await context.owners.idOfName(name);
            return UUID.test(id) ? id.toLowerCase() : undefined;
        }
        return (await context.orgs.bySlug(name))?.workspaceId;
    }

    /** Whether the viewer reads the owner's library: one of its own workspaces, a public owner, or a publisher that grants one of them */
    async function mayRead(viewer: AssetViewer, ownerId: string): Promise<'own' | 'library' | undefined> {
        if (viewer.workspaces.includes(ownerId)) return 'own';
        if (PUBLIC_OWNER_IDS.includes(ownerId)) return 'library';
        const org = await context.orgs.byWorkspace(ownerId);
        if (org === undefined) return undefined;
        for (const workspace of viewer.workspaces) if ((await context.library.publishersFor(workspace)).includes(org.id)) return 'library';
        return undefined;
    }

    /** The asset's body: the current one in its owner's own workspace, else its newest release */
    async function bodyOf(services: StateUiServices, ownerId: string, name: string, reach: 'own' | 'library'): Promise<unknown> {
        if (reach === 'own') return (await services.parts.findByName('assets', name))?.body;
        const entries = await services.storage.releases.entries(ownerId, { kinds: ['assets'], name });
        const version = maxSatisfying(
            entries.map((entry) => entry.version),
            '*'
        );
        const entry = entries.find((each) => each.version === version);
        if (entry === undefined) return undefined;
        return (await services.storage.releases.bodies(ownerId, [{ kind: 'assets', id: entry.id, version: entry.version }]))[0]?.body;
    }

    async function read(request: IncomingMessage, response: ServerResponse, match: RegExpExecArray, head: boolean): Promise<void> {
        const notFound = (): void => context.sendJson(response, 404, { error: 'Not found' });
        const [, ownerSegment = '', nameSegment = '', stepText = ''] = match;
        const name = decodeURIComponent(nameSegment);
        const steps = stepText.split('/');
        if (!ASSET_NAME.test(name) || !steps.every((step) => STEP.test(step))) return notFound();
        const viewer = await context.viewer(request);
        const ownerId = await ownerOf(ownerSegment);
        const reach = viewer === undefined || ownerId === undefined ? undefined : await mayRead(viewer, ownerId);
        if (ownerId === undefined || reach === undefined) return notFound();
        const release = context.workspaces.retain(ownerId);
        let streaming = false;
        try {
            const services = await context.workspaces.get(ownerId);
            let value: unknown = await bodyOf(services, ownerId, name, reach);
            for (const step of steps) value = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[step] : undefined;
            const found = services.mediaEdge.found(value);
            if (found === undefined) return notFound();
            // the owner's own asset changes under its name; a release is read again only when its pieces change
            const cache = { ETag: `"${found.tag}"`, 'Cache-Control': reach === 'own' ? 'private, no-cache' : 'private, max-age=31536000, immutable' };
            if (request.headers['if-none-match'] === `"${found.tag}"`) {
                response.writeHead(304, { ...COMMON_HEADERS, ...cache });
                response.end();
                return;
            }
            const asked = byteRange(request.headers.range, found.size);
            if (asked === 'unsatisfiable') {
                response.writeHead(416, { ...COMMON_HEADERS, 'Content-Range': `bytes */${found.size}` });
                response.end();
                return;
            }
            const range: ByteRange | undefined = asked;
            const length = range === undefined ? found.size : range.end - range.start + 1;
            const content = head ? undefined : await services.mediaEdge.open(found, range);
            if (!head && content === undefined) return notFound();
            response.writeHead(range === undefined ? 200 : 206, {
                'Content-Type': found.type,
                'Content-Length': String(length),
                // as /paths answers a record: inline when the browser shows its type, else a download
                'Content-Disposition': `${found.inline ? 'inline' : 'attachment'}; filename*=UTF-8''file`,
                'Content-Security-Policy': FILE_CSP,
                'Accept-Ranges': 'bytes',
                ...(range !== undefined && { 'Content-Range': `bytes ${range.start}-${range.end}/${found.size}` }),
                ...cache,
                ...COMMON_HEADERS
            });
            if (content === undefined) {
                response.end();
                return;
            }
            streaming = true;
            // a reader that goes away ends the read of the store too; the workspace stays open until then
            pipeline(Readable.from(content), response, (error) => {
                release();
                if (error !== undefined && error !== null && (error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') context.report.info('An asset read failed', { error: error.name });
            });
        } finally {
            if (!streaming) release();
        }
    }

    async function upload(request: IncomingMessage, response: ServerResponse, match: RegExpExecArray, query: URLSearchParams): Promise<void> {
        const [, ownerSegment = '', nameSegment = ''] = match;
        const name = decodeURIComponent(nameSegment);
        const viewer = await context.viewer(request);
        if (viewer?.manages === undefined) return context.sendJson(response, 401, { error: 'Sign in first' });
        const ownerId = await ownerOf(ownerSegment);
        if (ownerId === undefined || !(await viewer.manages()).includes(ownerId)) return context.sendJson(response, 404, { error: 'Not found' });
        if (!ASSET_NAME.test(name)) return context.sendJson(response, 400, { error: 'Name the asset with letters, digits, dots, dashes and underscores' });
        const type = query.get('type') as FileAssetType | null;
        if (type === null || !(FILE_ASSET_TYPES as readonly string[]).includes(type)) return context.sendJson(response, 400, { error: `Say the type: ${FILE_ASSET_TYPES.join(', ')}` });
        let header: FileAssetHeader = {};
        const meta = query.get('meta');
        if (meta !== null) {
            let parsed: unknown;
            try {
                parsed = JSON.parse(meta);
            } catch {
                return context.sendJson(response, 400, { error: 'meta is a JSON object' });
            }
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return context.sendJson(response, 400, { error: 'meta is a JSON object' });
            const unknown = unknownHeaderFields(parsed as Record<string, unknown>);
            if (unknown.length > 0) return context.sendJson(response, 400, { error: `meta has fields an asset file does not take: ${unknown.join(', ')}` });
            header = parsed as FileAssetHeader;
        }
        const bytes = await readBody(request, MAX_MEDIA_BYTES);
        if (bytes === undefined) return context.sendJson(response, 413, { error: 'A file is at most 100 MiB', code: 'too-large' });
        const release = context.workspaces.retain(ownerId);
        try {
            const services = await context.workspaces.get(ownerId);
            const answer = await writeFileAsset(services, name, type, bytes, header);
            await flushAssetBytes(services);
            context.report.info('Asset file uploaded', { type, size: bytes.byteLength, outcome: answer.kind });
            switch (answer.kind) {
                case 'written':
                case 'unchanged':
                    return context.sendJson(response, answer.kind === 'written' ? 201 : 200, { name, type, size: bytes.byteLength, written: answer.kind === 'written' });
                case 'quota':
                    return context.sendJson(response, 413, { error: "The owner's storage is full", code: 'quota' });
                case 'too-large':
                    return context.sendJson(response, 413, { error: 'A file is at most 100 MiB', code: 'too-large' });
                case 'unsupported-type':
                    return context.sendJson(response, 415, { error: type === 'model' ? 'A model is a GLB file' : 'A texture is a PNG or JPEG file', code: 'unsupported-type' });
                case 'invalid':
                    return context.sendJson(response, 400, { error: answer.message, code: 'invalid' });
            }
        } finally {
            release();
        }
    }

    return async (request, response, method, path, query) => {
        if (!path.startsWith('/assets/')) return false;
        const readMatch = method === 'GET' || method === 'HEAD' ? READ.exec(path) : null;
        if (readMatch !== null) {
            await read(request, response, readMatch, method === 'HEAD');
            return true;
        }
        const uploadMatch = method === 'POST' ? UPLOAD.exec(path) : null;
        if (uploadMatch !== null) {
            await upload(request, response, uploadMatch, query);
            return true;
        }
        return false;
    };
}

/** The request's body whole, or undefined past `limit` bytes */
async function readBody(request: IncomingMessage, limit: number): Promise<Uint8Array | undefined> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
        size += chunk.byteLength;
        if (size > limit) {
            request.resume();
            return undefined;
        }
        chunks.push(chunk);
    }
    const joined = Buffer.concat(chunks);
    return new Uint8Array(joined.buffer, joined.byteOffset, joined.byteLength);
}
