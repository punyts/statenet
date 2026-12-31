import type { RuntimeMe } from '../../domain/RuntimeMe.js';
import busboy from 'busboy';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { pipeline, Readable } from 'node:stream';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { report as reportArea } from '@punyts/core';
import { isAppId } from '../storage/PartFolders.js';
import type { InstanceViews } from '../preview/InstanceViews.js';
import type { PreviewHub, ViewConnection, ViewMessage } from '../preview/PreviewHub.js';
import type { MediaEdge, MediaPlace, MediaUploadAnswer } from './MediaEdge.js';
import { servedWidth, WIDTH_STEPS } from './RasterSizes.js';
import type { UseCaseReport } from '../../application/ports/UseCaseReport.js';
import type { ByteRange } from '@punyts/state-sync/authority';
import { MAX_MEDIA_BYTES } from '@punyts/stateui-app/core';
import { buildRecordsCsv, csvHeaders } from '../../application/recordsCsv.js';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import type { LiveViews } from '../preview/LiveViews.js';
import type { AuthoritySession } from '@punyts/state-sync/authority';
import { appLanguages, matchLanguage } from '@punyts/stateui-app/core';
import { createSyncWire, DEFAULT_SYNC_LIMITS, REVOKED_CODE, wireTypeOf } from '@punyts/state-sync';
import type { SyncWire } from '@punyts/state-sync';
import { takeViewReport } from '../preview/viewReports.js';
import { appPage, indexPage, PAGE_CSS } from './pages.js';
import type { RuntimeBundle, RuntimeChunk } from './runtimeBundle.js';
import { RUNTIME_CSS, packageScript, runtimePage } from './runtimeBundle.js';
import { byteRange } from './byteRange.js';
import { MemoryGrantKeys, PATH_TOKEN_RENEW_MS, PathTokens, pathsPath, tokenOwner, type GrantKeys, type PathReader } from './PathTokens.js';
import { APP_PAGE_CSP, COMMON_HEADERS, FILE_CSP, hostPageCsp, isAllowedHost, isPublicHost, isSameOrigin, LIST_PAGE_CSP, requestHostName, runtimeCsp } from './security.js';

/** The host names of this machine itself */
const LOOPBACK_NAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** What the browser endpoint serves for one owner: their apps, the views of them and their live state */
export interface HttpTenant {
    readonly useCases: UiBuilderUseCases;
    readonly hub: PreviewHub;
    readonly liveViews: LiveViews;
    /** The views of the owner's apps (parts): what a view is sent and the authority its socket talks to */
    readonly instances: InstanceViews;
    /** The owner's stored media, read and uploaded by record path under `/paths`; absent: `/paths` answers 404 */
    readonly streams?: MediaEdge;
    /**
     * Told when a view's socket opens, with a function that closes it (with 1008 and the reason given, such as on
     * sign-out; with `revoked`, the view is first sent the sync error `revoked`, so it deletes what it keeps of the
     * app); the function it returns is called when the socket closes
     */
    readonly retain?: (close: (reason: string, revoked?: boolean) => void) => () => void;
    /**
     * The person (an owner id) whose instance of the app the views sync with; default the owner's own. Another person
     * given an app keeps their own state in it under their own id (`isPersonId`)
     */
    readonly person?: string;
    /**
     * What the request may do: `owner` (default) anything; `use` run the app with its own state, uploads to it
     * included; `view` no change to the state and no upload: each change a view sends is rejected (`ack` `rejected`)
     * and its events are dropped
     */
    readonly access?: 'owner' | 'use' | 'view';
    /** Who reads the owner's apps through this tenant, as the subject of a `/paths` token; absent: the owner */
    readonly reader?: PathReader;
    /**
     * Sync namespaces the browser deletes before it opens the app (`data-forget`): what it kept of an instance the
     * person no longer has, such as their own after a move from `use` to `view`
     */
    readonly forget?: readonly string[];
    /** Who is using the app, written to its `$.runtime.me` (docs/design/stateui-hard-ip-gaps.md, G1) */
    readonly me?: RuntimeMe;
}

/**
 * An app taken back from the person asking: its page deletes what the browser keeps of it (`data-revoked`) and shows
 * the message, and its socket answers the sync error `revoked`, so an open page deletes it too
 */
export interface RevokedApp {
    readonly message: string;
    /** The sync namespace the person kept the app's state under */
    readonly namespace: string;
    /** The page's title: never the app's name, which the person no longer has */
    readonly title: string;
}

/**
 * Whose apps a request reaches: the tenant, or a refusal with its status. A page request (`GET` of `/` or of an app)
 * with a `location` is redirected there instead, such as to a sign-in page
 */
export type TenantAnswer = { readonly tenant: HttpTenant } | { readonly refuse: 401 | 403 | 404; readonly location?: string } | { readonly revoked: RevokedApp };

export interface HttpServerOptions {
    readonly host: string;
    readonly port: number;
    /** The port of the runtime origin, which serves only the runtime page, bundle and stylesheet. 0 picks a free port */
    readonly runtimePort: number;
    /**
     * Where people reach the two origins, such as `https://magnetic.example` and `https://run.magnetic.example`, when a
     * proxy stands in front. The pages name them instead of `http://<Host>:<port>`, and only their host names (and
     * loopback) are answered. Absent: each origin is the request's host name with that origin's port
     */
    readonly publicOrigins?: PublicOrigins;
    /**
     * Also listen on an address of the local network, over HTTPS with this key and certificate (PEM), on the same two
     * ports: so other computers reach the server while `host` stays loopback. Its pages name `https://<Host>:<port>`
     */
    readonly network?: NetworkListener;
    /** The one owner of a local server, or how a request finds its owner on a server with many */
    readonly tenant: HttpTenant | ((request: IncomingMessage) => Promise<TenantAnswer>);
    /**
     * The tenant of the owner who signed a `/paths` token (`HttpTenant.instances.owner`), for a read with a token and
     * no cookie; undefined when there is none. Absent: the one tenant of a local server, when it is that owner
     */
    readonly ownerTenant?: (owner: string) => Promise<HttpTenant | undefined>;
    /**
     * The owners' signing keys and the revocations the tokens of `/paths` are signed and checked with, the same on every
     * server of a host. Absent: keys this server makes and keeps in memory (`MemoryGrantKeys`)
     */
    readonly grantKeys?: GrantKeys;
    /**
     * Routes of the embedding server, tried before the endpoint's own and after the host and origin checks: true when
     * they answered the request. A thrown `HttpError` is answered with its status and code
     */
    readonly routes?: (request: IncomingMessage, response: ServerResponse) => Promise<boolean>;
    /**
     * A page in place of the error's JSON, for an error of a `GET` a browser opens as a page (`Accept` names `text/html`):
     * true when it answered. Absent, or false, or throwing: the JSON answer
     */
    readonly htmlError?: (request: IncomingMessage, response: ServerResponse, status: number) => Promise<boolean>;
    /**
     * Whether a `POST` to this path of the main origin is taken from a page of another origin, such as a SAML identity
     * provider's answer, which the browser posts from the provider's page. Every other request with an `Origin` of
     * another host is refused. The route itself must check what it is sent
     */
    readonly crossOriginPost?: (path: string) => boolean;
    /**
     * WebSocket upgrades of the embedding server, such as the statenet's write-token socket, tried after the host check
     * and before the endpoint's own: true when it took the socket. It checks the origin itself: Magnetic's token socket
     * takes only its own pages' origins, so a device reaches it from a browser page of the server
     */
    readonly upgrades?: (request: IncomingMessage, socket: Duplex, head: Buffer) => boolean | Promise<boolean>;
    /** The text frames one view's socket may send per second, with a burst of twice as many; absent: no limit */
    readonly socketMessagesPerSecond?: number;
    readonly runtime: RuntimeBundle;
    /** The 3D renderer chunk of `@punyts/stateui-3d`, served beside the runtime; absent when it is not installed */
    readonly chunk3d?: RuntimeChunk;
    /** The compiled host script, served as `/assets/host.js` */
    readonly hostScript: Buffer;
    readonly report: UseCaseReport;
}

/** The second listener of a server reached from the local network: its address and its TLS key and certificate (PEM) */
export interface NetworkListener {
    readonly host: string;
    readonly key: string;
    readonly cert: string;
}

/** Whether a request came over the network listener's TLS */
export function isNetworkRequest(request: IncomingMessage): boolean {
    return (request.socket as Partial<TLSSocket>).encrypted === true;
}

/** The two public origins of a server behind a proxy: the pages', and the runtime frame's, which must differ */
export interface PublicOrigins {
    readonly main: string;
    readonly runtime: string;
}

export interface RunningHttpServer {
    /** The origin the server listens on, such as `http://127.0.0.1:4100`. Known after `listen`, so a port of 0 works */
    readonly origin: string;
    readonly port: number;
    /** The port of the runtime origin */
    readonly runtimePort: number;
    /** The origin of the network listener, such as `https://192.168.1.20:4100`, when there is one */
    readonly networkOrigin?: string;
    close(): Promise<void>;
}

const MAX_REPORT_BODY_BYTES = 2 * 1024 * 1024;
/** An export request names columns, filters and a sort, never rows: the runtime caps its message at 64 KiB */
const MAX_EXPORT_BODY_BYTES = 64 * 1024;
/** The most a copy's body (`{ from }`) holds */
const MAX_COPY_BODY_BYTES = 8 * 1024;
const KEEP_ALIVE_MS = 15_000;
/** The path a load balancer checks; answered on both origins, whatever the Host */
export const HEALTH_PATH = '/healthz';
/**
 * How long an idle connection stays open. A load balancer in front (an AWS ALB keeps idle connections 300 s) must close
 * first: a server that closes first races a request the balancer sends on the closing connection, which answers 502
 */
export const IDLE_CONNECTION_MS = 310_000;
/** The largest sync frame: one sync message at its limit (`DEFAULT_SYNC_LIMITS.maxMessageSize`) */
const MAX_SYNC_FRAME_BYTES = DEFAULT_SYNC_LIMITS.maxMessageSize;
const SEGMENT = /^[A-Za-z0-9._-]+$/;

/** An error a route answers with: its status, and `{ error: code, message }` as the body */
export class HttpError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly code: string = 'bad_request'
    ) {
        super(message);
    }
}

function send(response: ServerResponse, status: number, contentType: string, body: string | Buffer, headers: Record<string, string> = {}): void {
    response.writeHead(status, { 'Content-Type': contentType, ...COMMON_HEADERS, ...headers });
    response.end(body);
}

function sendJson(response: ServerResponse, status: number, body: object): void {
    send(response, status, 'application/json; charset=utf-8', JSON.stringify(body), { 'Cache-Control': 'no-store' });
}

function sendError(response: ServerResponse, error: HttpError): void {
    sendJson(response, error.status, { error: error.code, message: error.message });
}

async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        size += buffer.length;
        if (size > limit) throw new HttpError(413, `The body is over ${limit} bytes`, 'too_large');
        chunks.push(buffer);
    }
    return Buffer.concat(chunks, size);
}

async function readJsonBody(request: IncomingMessage, limit: number): Promise<unknown> {
    const buffer = await readBody(request, limit);
    if (buffer.length === 0) return undefined;
    try {
        return JSON.parse(buffer.toString('utf8')) as unknown;
    } catch {
        throw new HttpError(400, 'The body is not valid JSON');
    }
}

function isUuid(value: string | null): value is string {
    return value !== null && isAppId(value);
}

/** A segment of a `/paths` URL: a key of a statenet address or path; an instance key may end in `.test` */
const PATH_SEGMENT = /^[A-Za-z0-9_-]{1,200}(?:\.test)?$/;

/** How long an upload may send nothing before it is cut off */
const UPLOAD_IDLE_MS = 30_000;

/** A file name as `filename*=UTF-8''` takes it */
function dispositionName(name: string): string {
    return encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** The category of the view server's reports: listening, and a view page served */
const PREVIEW_CATEGORY = 'statenet.preview';

/**
 * The browser endpoint of a server that serves its own view pages, for people and for Playwright: what an embedding
 * server with sign-in and many owners uses (Magnetic). The stateui-mcp server itself serves no HTTP: its views live
 * in a statenet (`StatenetViews`) and their pages come from Vite or a CDN.
 *
 * | Route | What |
 * |---|---|
 * | `GET /` | the app parts, with a link to each |
 * | `GET /apps/:appId` | the live view of an app part: assembled, with the owner's own instance |
 * | `GET /apps/:appId/sync?view=<uuid>&kind=browser\|headless` | the WebSocket of a view: the state-sync protocol with the app's authority, and `{ type: 'view', message }` frames for the document, commands, locale, theme and deletion |
 * | `POST /apps/:appId/report` | what a view tells the server: ready, rendered, errors |
 * | `POST /apps/:appId/export` | a CSV file of records in the person's own instance: `{ source, name, request }` (`RecordExportRequest`), filtered and sorted here; never rows from the browser |
 * | `GET /paths/<owner>/instance/<app>/<steps>` | the bytes of the stream record at a state path of a view's instance (`pathsRoute`): byte ranges, inline for pictures, audio and video, read with the session or a `/paths` token `?g=` (`PathTokens`) |
 * | `POST /paths/<owner>/instance/<app>/<steps>` | an upload to that path (multipart, one field `file`): the record is written there, or appended to the list there, through the instance's authority |
 * | `GET /assets/host.js`, `/assets/page.css` | the host script and the stylesheet |
 *
 * A second listener on `runtimePort` is the runtime origin. It serves only the app frame:
 *
 * | Route | What |
 * |---|---|
 * | `GET /runtime/<hash>.html`, `/runtime/<hash>.js`, `/runtime/runtime.css` | the content-hashed StateUI runtime page and bundle, and the page's stylesheet |
 * | `GET /runtime/<package hash>.js` | the other runtime packages (`standard`, `extended`, `graphics`), which `core` loads beside itself |
 * | `GET /runtime/<chunk hash>.js` | the content-hashed 3D renderer chunk, when `@punyts/stateui-3d` is installed; the app page names it in `data-chunk-3d` |
 *
 * The frame is sandboxed with `allow-scripts allow-same-origin`. Its own origin keeps it apart from the host page, and
 * browsers that refuse a frame with an opaque origin (some embedded browsers) still show it
 */
export async function startHttpServer(options: HttpServerOptions): Promise<RunningHttpServer> {
    const { runtime, chunk3d, report } = options;
    const fixed = typeof options.tenant === 'function' ? undefined : { tenant: options.tenant };
    const findTenant = fixed === undefined ? (options.tenant as (request: IncomingMessage) => Promise<TenantAnswer>) : async (): Promise<TenantAnswer> => fixed;

    /** The tenant of a request; a refusal is thrown, or redirected for a page with a location (then `undefined`) */
    async function tenantOf(request: IncomingMessage, response: ServerResponse, page: boolean): Promise<HttpTenant | undefined> {
        const answer = await findTenant(request);
        if ('tenant' in answer) return answer.tenant;
        if ('revoked' in answer) throw new HttpError(403, answer.revoked.message, 'revoked');
        if (page && answer.location !== undefined) {
            response.writeHead(303, { ...COMMON_HEADERS, Location: answer.location, 'Cache-Control': 'no-store' });
            response.end();
            return undefined;
        }
        if (answer.refuse === 404) throw new HttpError(404, 'Not found', 'not_found');
        throw new HttpError(answer.refuse, answer.refuse === 401 ? 'Sign in first' : 'Not allowed', answer.refuse === 401 ? 'unauthorized' : 'forbidden');
    }
    const grants = new PathTokens(options.grantKeys ?? new MemoryGrantKeys());
    const ownerTenant = options.ownerTenant ?? (async (owner: string): Promise<HttpTenant | undefined> => (fixed !== undefined && fixed.tenant.instances.owner === owner ? fixed.tenant : undefined));
    const runtimePageBuffer = Buffer.from(runtimePage(runtime.hash), 'utf8');
    const runtimeBase = '/runtime';
    // Both known after listen, so a port of 0 works
    let mainPort = 0;
    let runtimePort = 0;

    const publicHosts = options.publicOrigins === undefined ? undefined : new Set([new URL(options.publicOrigins.main).hostname, new URL(options.publicOrigins.runtime).hostname]);
    const hostAllowed = (request: IncomingMessage): boolean => {
        if (publicHosts !== undefined) return isPublicHost(request.headers.host, publicHosts);
        return isAllowedHost(request.headers.host, options.network !== undefined && isNetworkRequest(request) ? options.network.host : options.host);
    };
    /** The scheme a request came over: HTTPS on the network listener */
    const schemeOf = (request: IncomingMessage): string => (isNetworkRequest(request) ? 'https' : 'http');
    /**
     * The public origins of a request, or `undefined` for a request to a loopback name: one from this machine, such as
     * the server's own headless browser, is answered with the loopback origins, so its page and its runtime frame are
     * this server's and not whichever one the proxy picks
     */
    const publicOriginsOf = (request: IncomingMessage): PublicOrigins | undefined => (options.publicOrigins !== undefined && !LOOPBACK_NAMES.has(hostNameOf(request)) ? options.publicOrigins : undefined);
    /** The origin of the pages, as the browser of a request reaches it */
    const mainOriginOf = (request: IncomingMessage): string => publicOriginsOf(request)?.main ?? `${schemeOf(request)}://${hostNameOf(request)}:${mainPort}`;
    /** The origin of the runtime frame, as the browser of a request reaches it */
    const runtimeOriginOf = (request: IncomingMessage): string => publicOriginsOf(request)?.runtime ?? `${schemeOf(request)}://${hostNameOf(request)}:${runtimePort}`;

    /** The host name the request used, so the other origin is reached by the same name */
    function hostNameOf(request: IncomingMessage): string {
        const name = requestHostName(request.headers.host);
        if (name === undefined) throw new HttpError(400, 'The Host header is not a host name', 'bad_host');
        return name;
    }

    async function runtimeRoute(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const path = new URL(request.url ?? '/', 'http://localhost').pathname;
        if (request.method === 'GET' && path === `${runtimeBase}/${runtime.hash}.html`) {
            const csp = runtimeCsp(mainOriginOf(request));
            send(response, 200, 'text/html; charset=utf-8', runtimePageBuffer, { 'Content-Security-Policy': csp, 'Cache-Control': 'no-cache' });
            return;
        }
        if (request.method === 'GET' && path === `${runtimeBase}/runtime.css`) {
            send(response, 200, 'text/css; charset=utf-8', RUNTIME_CSS, { 'Cache-Control': 'no-cache' });
            return;
        }
        if (request.method === 'GET' && path === `${runtimeBase}/${runtime.hash}.js`) {
            send(response, 200, 'text/javascript; charset=utf-8', runtime.script, { 'Cache-Control': 'public, max-age=31536000, immutable' });
            return;
        }
        if (chunk3d !== undefined && request.method === 'GET' && path === `${runtimeBase}/${chunk3d.hash}.js`) {
            send(response, 200, 'text/javascript; charset=utf-8', chunk3d.script, { 'Cache-Control': 'public, max-age=31536000, immutable' });
            return;
        }
        const runtimePackage = request.method === 'GET' && path.startsWith(`${runtimeBase}/`) ? packageScript(runtime, path.slice(runtimeBase.length + 1)) : undefined;
        if (runtimePackage !== undefined) {
            send(response, 200, 'text/javascript; charset=utf-8', runtimePackage, { 'Cache-Control': 'public, max-age=31536000, immutable' });
            return;
        }
        throw new HttpError(404, 'Not found', 'not_found');
    }

    /** The script `/assets/page/<hash>.js` names: the page's `core` package, another runtime package or the 3D chunk; undefined for any other path */
    function pageAsset(path: string): Buffer | undefined {
        const page = runtime.page;
        if (path === `/assets/page/${page.hash}.js`) return page.script;
        if (chunk3d !== undefined && path === `/assets/page/${chunk3d.hash}.js`) return chunk3d.script;
        return path.startsWith('/assets/page/') ? packageScript(runtime, path.slice('/assets/page/'.length)) : undefined;
    }

    async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const path = url.pathname;
        const method = request.method ?? 'GET';

        if (options.routes !== undefined && (await options.routes(request, response))) return;
        if (method === 'GET' && path === '/') {
            const tenant = await tenantOf(request, response, true);
            if (tenant === undefined) return;
            // The owner's app parts, the most recently changed first
            const apps = [...(await tenant.instances.list())].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
            send(response, 200, 'text/html; charset=utf-8', indexPage(apps), { 'Content-Security-Policy': LIST_PAGE_CSP, 'Cache-Control': 'no-store' });
            return;
        }
        if (method === 'GET' && path === '/assets/host.js') {
            send(response, 200, 'text/javascript; charset=utf-8', options.hostScript, { 'Cache-Control': 'no-cache' });
            return;
        }
        // The page bundle and the 3D chunk it loads from its own folder, for an app that runs in the page (`?surface=page`)
        const pageScript = method === 'GET' ? pageAsset(path) : undefined;
        if (pageScript !== undefined) {
            send(response, 200, 'text/javascript; charset=utf-8', pageScript, { 'Cache-Control': 'public, max-age=31536000, immutable' });
            return;
        }
        if (method === 'GET' && path === '/assets/page.css') {
            send(response, 200, 'text/css; charset=utf-8', PAGE_CSS, { 'Cache-Control': 'no-cache' });
            return;
        }

        const parts = path.split('/').filter((part) => part !== '');
        if ((method === 'GET' || method === 'HEAD') && parts[0] === 'paths') return pathsRoute(request, response, url, parts.slice(1), method === 'HEAD');
        if (method === 'POST' && parts[0] === 'paths' && (request.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return copyRoute(request, response, url, parts.slice(1));
        if (method === 'POST' && parts[0] === 'paths') return uploadRoute(request, response, url, parts.slice(1));
        if (parts[0] === 'apps' && parts[1] !== undefined && SEGMENT.test(parts[1])) {
            const appId = parts[1];
            if (!isAppId(appId)) throw new HttpError(400, 'An app id is a UUID', 'invalid_id');
            const rest = parts.slice(2);
            const page = method === 'GET' && rest.length === 0;
            const known = page || (method === 'POST' && rest.length === 1 && (rest[0] === 'report' || rest[0] === 'export'));
            if (known) {
                if (page) {
                    const answer = await findTenant(request);
                    if ('revoked' in answer) return revokedRoute(answer.revoked, request, response, appId);
                }
                const tenant = await tenantOf(request, response, page);
                if (tenant === undefined) return;
                if (page) return appRoute(tenant, request, response, appId);
                if (rest[0] === 'report') return reportRoute(tenant, request, response, appId);
                return exportRoute(tenant, request, response, appId);
            }
        }
        throw new HttpError(404, 'Not found', 'not_found');
    }

    /** The page of an app taken back: it deletes what the browser keeps of the app and says why */
    function revokedRoute(revoked: RevokedApp, request: IncomingMessage, response: ServerResponse, appId: string): void {
        const runtimeOrigin = runtimeOriginOf(request);
        send(
            response,
            200,
            'text/html; charset=utf-8',
            appPage({ appId, name: revoked.title, runtimeUrl: `${runtimeOrigin}${runtimeBase}/${runtime.hash}.html`, viewKind: 'browser', namespace: revoked.namespace, revoked: revoked.message }),
            { 'Content-Security-Policy': hostPageCsp(runtimeOrigin), 'Cache-Control': 'no-store' }
        );
    }

    async function appRoute({ instances, person, forget, reader, streams, me }: HttpTenant, request: IncomingMessage, response: ServerResponse, appId: string): Promise<void> {
        const part = await instances.find(appId);
        if (part === undefined) throw new HttpError(404, 'No app with this id', 'not_found');
        const headless = /HeadlessChrome/.test(request.headers['user-agent'] ?? '');
        const runtimeOrigin = runtimeOriginOf(request);
        // `?surface=page`: the app runs in the page itself, with the page bundle, when the build made one
        const inPage = new URL(request.url ?? '/', 'http://localhost').searchParams.get('surface') === 'page' ? runtime.page : undefined;
        const locale = matchLanguage(request.headers['accept-language'], appLanguages(part.body));
        reportArea(PREVIEW_CATEGORY, 'View page served', { appId, viewKind: headless ? 'headless' : 'browser', surface: inPage === undefined ? 'frame' : 'page' });
        send(
            response,
            200,
            'text/html; charset=utf-8',
            appPage({
                appId,
                name: part.name,
                runtimeUrl: `${runtimeOrigin}${runtimeBase}/${runtime.hash}.html`,
                ...(chunk3d !== undefined && { chunk3d: chunk3d.hash }),
                ...(inPage !== undefined && { pageBundle: inPage.hash }),
                ...(locale !== undefined && { locale }),
                viewKind: headless ? 'headless' : 'browser',
                namespace: instances.namespace(part, person),
                ...(forget !== undefined && forget.length > 0 && { forget }),
                ...(me !== undefined && { me }),
                ...(streams !== undefined && { paths: streams.pathsOf(part.id, person), grant: await grants.issue(instances.owner, streams.addressOf(part.id, person), reader) })
            }),
            { 'Content-Security-Policy': inPage === undefined ? hostPageCsp(runtimeOrigin) : APP_PAGE_CSP, 'Cache-Control': 'no-store' }
        );
    }

    async function reportRoute(tenant: HttpTenant, request: IncomingMessage, response: ServerResponse, appId: string): Promise<void> {
        const outcome = await takeViewReport(tenant, appId, await readJsonBody(request, MAX_REPORT_BODY_BYTES));
        if (outcome.kind === 'invalid') throw new HttpError(400, outcome.message, 'invalid_report');
        if (outcome.kind === 'not-found') throw new HttpError(404, 'No app with this id', 'not_found');
        sendJson(response, 200, { ok: true });
    }

    /**
     * A CSV export (`fileExport` of the runtime, through the host page): the records at `source` in the requesting
     * person's own instance, so the file holds only what that person can read (a shared dataset whole, a person
     * binding's own records, another owner's share), filtered, sorted and cut to the columns as the grid shows them. The
     * browser sends the settings, never rows; nothing is stored. Logs the app, the source and the row count, never a value
     */
    async function exportRoute(tenant: HttpTenant, request: IncomingMessage, response: ServerResponse, appId: string): Promise<void> {
        const body = await readJsonBody(request, MAX_EXPORT_BODY_BYTES);
        const app = await tenant.instances.find(appId);
        if (app === undefined) throw new HttpError(404, 'No app with this id', 'not_found');
        const result = await buildRecordsCsv(appId, body, async (source) => (await tenant.instances.authority(app, tenant.person)).get(source), report);
        if (result.kind === 'refused') throw new HttpError(result.status, result.message, result.code);
        const { 'content-type': contentType, ...headers } = csvHeaders(result.name, result.rows);
        send(response, 200, contentType as string, result.csv, { ...headers, 'Content-Security-Policy': FILE_CSP });
    }

    /**
     * The place a `/paths` URL names and the tenant that may reach it: the segments must be a view's instance and a
     * state path in it (`MediaEdge.place`). With a token (`?g=`), checked first, the tenant of the owner who signed
     * it, when it lets its holder read that path; without, the tenant of the request's session (`401` before the path
     * is looked at), when the instance is the one its views sync with: the person's own, or the owner's test runs
     * (`.test`) for a session that may edit the app. Anything else is `404`, so the route does not tell which paths
     * exist. The query is only a token, `g`, and a read's width, `w`
     */
    async function placeOf(request: IncomingMessage, url: URL, segments: readonly string[], write: boolean): Promise<{ readonly tenant: HttpTenant; readonly streams: MediaEdge; readonly place: MediaPlace }> {
        const notFound = (): HttpError => new HttpError(404, 'Not found', 'not_found');
        const grant = url.searchParams.getAll('g');
        if ([...url.searchParams.keys()].some((key) => key !== 'g' && (write || key !== 'w')) || grant.length > 1 || url.searchParams.getAll('w').length > 1) throw new HttpError(400, "A /paths URL takes no query but its grant, g, and a raster image's width, w", 'bad_query');
        const token = write ? undefined : grant[0];
        let tenant: HttpTenant | undefined;
        if (token === undefined) {
            const answer = await findTenant(request);
            if ('refuse' in answer && answer.refuse === 401) throw new HttpError(401, 'Sign in first', 'unauthorized');
            tenant = 'tenant' in answer ? answer.tenant : undefined;
        }
        if (segments.length < 4 || !segments.every((segment) => PATH_SEGMENT.test(segment))) throw notFound();
        if (token !== undefined) {
            // the token is checked before its owner's tenant is made: a forged one costs no lookup
            const owner = tokenOwner(token);
            const path = pathsPath(segments.slice(0, 3).join('/'), `$.${segments.slice(3).join('.')}`);
            if (owner === undefined || !(await grants.allows(token, owner, path))) throw notFound();
            tenant = await ownerTenant(owner);
            if (tenant !== undefined && tenant.instances.owner !== owner) throw notFound();
        }
        const streams = tenant?.streams;
        const place = streams === undefined ? undefined : await streams.place(segments);
        if (tenant === undefined || streams === undefined || place === undefined) throw notFound();
        if (token === undefined) {
            const own = place.address === streams.addressOf(place.app.id, tenant.person);
            const testRun = (tenant.access ?? 'owner') === 'owner' && place.address === streams.addressOf(place.app.id);
            if (!own && !testRun) throw notFound();
        }
        return { tenant, streams, place };
    }

    /**
     * A raster image at a `/paths` place as one WebP picture (`MediaEdge.raster`, `RasterSizes`): at the width step `w`
     * asks for (never wider than the image), or at its own width. Lossy for a lossy image, lossless otherwise;
     * revalidated by a tag of its blocks and the width. Undefined when the place holds no raster image
     */
    async function rasterAnswer(request: IncomingMessage, response: ServerResponse, url: URL, streams: MediaEdge, place: MediaPlace, head: boolean): Promise<boolean> {
        const raster = await streams.raster(place);
        if (raster === undefined) return false;
        const asked = url.searchParams.get('w');
        const step = asked === null ? undefined : Number(asked);
        if (step !== undefined && !WIDTH_STEPS.includes(step)) throw new HttpError(400, `A width w is one of ${WIDTH_STEPS.join(', ')}`, 'bad_width');
        const width = servedWidth(raster.image, step);
        const cache = { ETag: `"${raster.tag}-${width}"`, 'Cache-Control': 'private, no-cache' };
        if (request.headers['if-none-match'] === cache.ETag) {
            response.writeHead(304, { ...COMMON_HEADERS, ...cache });
            response.end();
            return true;
        }
        const picture = await streams.picture(raster, width);
        response.writeHead(200, {
            'Content-Type': 'image/webp',
            'Content-Length': String(picture.byteLength),
            'Content-Disposition': `inline; filename*=UTF-8''${dispositionName('image.webp')}`,
            'Content-Security-Policy': FILE_CSP,
            ...cache,
            ...COMMON_HEADERS
        });
        response.end(head ? undefined : Buffer.from(picture.buffer, picture.byteOffset, picture.byteLength));
        return true;
    }

    /**
     * `GET` or `HEAD` of `/paths/<owner>/instance/<app>/<steps>`: the media record at that state path of the instance
     * (or of the app's definition), its `init` and segments joined, their bytes read from the owner's byte tier. The
     * record's type with `nosniff` and the file policy; inline for pictures, audio and video, an attachment otherwise; one
     * byte range (`206`, `416`); revalidated, with a tag of the pieces' hashes as the `ETag` (`304`), since a live record
     * grows. A raster image is served as one WebP picture, at a width step `w` (`rasterAnswer`). A path that holds
     * neither is `404`: a hash alone reads nothing
     */
    async function pathsRoute(request: IncomingMessage, response: ServerResponse, url: URL, segments: readonly string[], head: boolean): Promise<void> {
        const { streams, place } = await placeOf(request, url, segments, false);
        const found = await streams.read(place);
        if (found.kind === 'not-found') {
            if (await rasterAnswer(request, response, url, streams, place, head)) return;
            throw new HttpError(404, 'Not found', 'not_found');
        }
        if (url.searchParams.has('w')) throw new HttpError(400, 'A width w is for raster images only', 'bad_query');
        const cache = { ETag: `"${found.tag}"`, 'Cache-Control': 'private, no-cache' };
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
        const content = head ? undefined : await streams.open(found, range);
        if (!head && content === undefined) throw new HttpError(404, 'Not found', 'not_found');
        response.writeHead(range === undefined ? 200 : 206, {
            'Content-Type': found.type,
            'Content-Length': String(length),
            'Content-Disposition': `${found.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${dispositionName('file')}`,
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
        // a reader that goes away ends the read of the store too
        pipeline(Readable.from(content), response, (error) => {
            if (error !== undefined && error !== null && (error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') report.info('A media read failed', { error: error.name });
        });
    }

    /**
     * `POST /paths/<owner>/instance/<app>/<steps>` with JSON `{ "from": "/paths/<…>" }`: a copy of the media record at
     * `from` (read with the session, or with the grant `?g=` it carries) to a state path of the session's own instance,
     * done on the server: the record's bytes are held for the target's owner and the record written whole, its metadata
     * included (`MediaEdge.copy`). A live record is not copied until it ends. `201 { path, record }`
     */
    async function copyRoute(request: IncomingMessage, response: ServerResponse, url: URL, segments: readonly string[]): Promise<void> {
        const body = await readJsonBody(request, MAX_COPY_BODY_BYTES);
        const from = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>)['from'] : undefined;
        if (typeof from !== 'string' || !from.startsWith('/paths/')) throw new HttpError(400, 'Name the record to copy: { "from": "/paths/…" }', 'invalid_copy');
        const sourceUrl = new URL(from, 'http://copy.invalid');
        const source = await placeOf(request, sourceUrl, sourceUrl.pathname.split('/').filter((part) => part !== '').slice(1), false);
        const { tenant, streams, place } = await placeOf(request, url, segments, true);
        if (tenant.access === 'view') throw new HttpError(403, 'This app is shared with you to look at only', 'forbidden');
        const result = await streams.copy(source.streams, source.place, place);
        switch (result.kind) {
            case 'copied':
                sendJson(response, 201, { path: result.path, record: result.record });
                return;
            case 'not-found':
                throw new HttpError(404, 'Not found', 'not_found');
            case 'too-large':
                throw new HttpError(413, 'A record is at most 100 MiB', 'too_large');
            case 'quota':
                throw new HttpError(413, "The owner's storage is full", 'quota');
            case 'refused':
                throw new HttpError(409, 'The app refused the record at this path', 'refused');
        }
    }

    /**
     * `POST /paths/<owner>/instance/<app>/<steps>`: an upload (multipart, one field `file`) to a state path of the
     * session's own instance; a view that may only look (`view`) is refused. The record is written at the path, or
     * appended to the list there, through the instance's authority (`MediaEdge.upload`). `201 { path, record }`
     */
    async function uploadRoute(request: IncomingMessage, response: ServerResponse, url: URL, segments: readonly string[]): Promise<void> {
        const { tenant, streams, place } = await placeOf(request, url, segments, true);
        if (tenant.access === 'view') throw new HttpError(403, 'This app is shared with you to look at only', 'forbidden');
        const contentType = request.headers['content-type'] ?? '';
        if (!/^multipart\/form-data/i.test(contentType)) throw new HttpError(400, 'Send multipart/form-data with one field named file', 'invalid_upload');
        const result = await new Promise<MediaUploadAnswer | undefined>((resolve, reject) => {
            const parser = busboy({ headers: request.headers, limits: { files: 1, fields: 0, parts: 2, fileSize: MAX_MEDIA_BYTES + 1 } });
            let upload: Promise<MediaUploadAnswer> | undefined;
            let file: NodeJS.ReadableStream & { destroy(error?: Error): void } | undefined;
            parser.on('file', (field, stream, info) => {
                if (field !== 'file' || upload !== undefined) {
                    stream.resume();
                    return;
                }
                file = stream;
                // A refusal that comes before the bytes are read leaves the stream unread; drain it so the parser can finish
                upload = streams.upload(place, info.filename, stream).finally(() => stream.resume());
            });
            parser.on('close', () => {
                if (upload === undefined) resolve(undefined);
                else upload.then(resolve, reject);
            });
            // a sender that stops sending is cut off, and the store's put fails with the file stream
            request.setTimeout(UPLOAD_IDLE_MS, () => request.destroy(new HttpError(408, 'The upload stopped', 'upload_timeout')));
            pipeline(request, parser, (error) => {
                if (error === undefined || error === null) return;
                file?.destroy(error);
                if (upload === undefined) reject(error);
                else upload.then(() => reject(error), () => reject(error));
            });
        });
        if (result === undefined) throw new HttpError(400, 'The upload has no file field', 'invalid_upload');
        switch (result.kind) {
            case 'uploaded':
                sendJson(response, 201, { path: result.path, record: result.record });
                return;
            case 'not-found':
                throw new HttpError(404, 'Not found', 'not_found');
            case 'too-large':
                throw new HttpError(413, 'A file is at most 100 MiB, and text at most 1 MiB', 'too_large');
            case 'quota':
                throw new HttpError(413, "The owner's storage is full", 'quota');
            case 'unsupported-type':
                throw new HttpError(415, 'This file type is not allowed, or the file is empty (a Word, Excel or PowerPoint file is at most 16 MiB)', 'unsupported_type');
            case 'refused':
                throw new HttpError(409, 'The app refused the record at this path', 'refused');
        }
    }

    /** The error page for a browser opening a page, when the embedding server has one and it answered */
    async function answeredAsPage(request: IncomingMessage, response: ServerResponse, status: number): Promise<boolean> {
        if (options.htmlError === undefined || request.method !== 'GET' || !/text\/html/.test(request.headers.accept ?? '')) return false;
        try {
            return await options.htmlError(request, response, status);
        } catch {
            return false;
        }
    }

    /** The answer of a server: `pages` on the main origin, where an error a browser opens as a page may be a page */
    const handler = (handle: (request: IncomingMessage, response: ServerResponse) => Promise<void>, pages: boolean) => (request: IncomingMessage, response: ServerResponse) => {
        void (async () => {
            try {
                // A load balancer checks a server at its own address, so the health answer takes any Host
                if (request.method === 'GET' && request.url === HEALTH_PATH) {
                    response.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
                    response.end('ok');
                    return;
                }
                if (!hostAllowed(request)) throw new HttpError(403, 'The Host header is not one this server answers to', 'forbidden_host');
                if (request.method !== 'GET' && request.method !== 'HEAD' && !isSameOrigin(request) && !(request.method === 'POST' && options.crossOriginPost?.((request.url ?? '/').split('?')[0] as string) === true)) throw new HttpError(403, 'Cross-origin requests are refused', 'forbidden_origin');
                await handle(request, response);
            } catch (error) {
                if (response.headersSent) {
                    response.end();
                    return;
                }
                const failed = error instanceof HttpError ? error : new HttpError(500, 'Internal error', 'internal_error');
                if (!(error instanceof HttpError)) report.info('Request failed', { path: request.url?.split('?')[0], error: error instanceof Error ? error.message : String(error) });
                if (pages && (await answeredAsPage(request, response, failed.status))) return;
                sendError(response, failed);
            }
        })();
    };

    const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_SYNC_FRAME_BYTES });

    /**
     * For a view that may only look: a change is rejected at once (its path shows the authority's value again) and an
     * event is dropped. True when the frame was one of them, so it never reaches the authority
     */
    function refuseWrite(data: string | Uint8Array, refusals: SyncWire, ws: WebSocket): boolean {
        const type = wireTypeOf(data);
        if (type === 'emit') return true;
        if (type !== 'change') return false;
        // Every change of a read-only view comes here and none reaches the session, so this wire reads the paths
        // the view numbers; an ack carries no path, so its bytes are what the session's wire would write
        const read = refusals.read(data);
        if (read.ok && read.message.type === 'change' && ws.readyState === ws.OPEN) {
            ws.send(refusals.write({ type: 'ack', id: read.message.change.id, result: 'rejected', reason: 'This app is shared with you to look at only', code: 'access' }));
        }
        return true;
    }

    /** Refuses an upgrade with a plain HTTP answer and closes the socket */
    function refuseUpgrade(socket: Duplex, status: number, reason: string): void {
        socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    }

    /**
     * `GET /apps/:appId/sync`: the WebSocket of one view. The view joins the hub (document, commands, locale, theme and
     * deletion reach it as `{ type: 'view', message }` frames, the attach message first) and connects to the instance's
     * sync authority, which gets every other frame: its hello as text, then protocol 4's bytes. Closing the socket leaves both
     */
    async function syncUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
        if (!hostAllowed(request)) return refuseUpgrade(socket, 403, 'Forbidden');
        if (options.upgrades !== undefined && (await options.upgrades(request, socket, head))) return;
        // A browser always sends Origin with a WebSocket, so a page of another origin cannot open one
        if (!isSameOrigin(request)) return refuseUpgrade(socket, 403, 'Forbidden');
        const url = new URL(request.url ?? '/', 'http://localhost');
        const parts = url.pathname.split('/').filter((part) => part !== '');
        const appId = parts[1];
        const viewId = url.searchParams.get('view');
        if (parts.length !== 3 || parts[0] !== 'apps' || parts[2] !== 'sync' || appId === undefined || !isAppId(appId)) return refuseUpgrade(socket, 404, 'Not Found');
        if (!isUuid(viewId)) return refuseUpgrade(socket, 400, 'Bad Request');
        const answer = await findTenant(request);
        if ('revoked' in answer) {
            // Opened, so the view hears why: it deletes what it keeps of the app, and never reconnects
            const { message } = answer.revoked;
            sockets.handleUpgrade(request, socket, head, (ws: WebSocket) => {
                ws.send(JSON.stringify({ type: 'error', code: REVOKED_CODE, message }));
                ws.close(1008, 'Revoked');
            });
            return;
        }
        if (!('tenant' in answer)) return refuseUpgrade(socket, answer.refuse, answer.refuse === 404 ? 'Not Found' : answer.refuse === 401 ? 'Unauthorized' : 'Forbidden');
        const { instances, liveViews, hub, retain, person, reader } = answer.tenant;
        const readOnly = answer.tenant.access === 'view';
        const part = await instances.find(appId);
        if (part === undefined) return refuseUpgrade(socket, 404, 'Not Found');
        const first = await liveViews.attachMessage(appId);
        if (first === undefined) return refuseUpgrade(socket, 404, 'Not Found');
        // The view syncs with its person's instance of the app (the owner's own unless the tenant names another), here
        // or on the server that runs it; the session is asked for once the socket is open
        sockets.handleUpgrade(request, socket, head, (ws: WebSocket) => {
            const sendView = (message: ViewMessage): void => {
                if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'view', message }));
            };
            const connection: ViewConnection = { id: viewId, kind: url.searchParams.get('kind') === 'headless' ? 'headless' : 'browser', send: sendView };
            const detach = hub.attach(appId, connection);
            const release = retain?.((reason, revoked) => {
                if (revoked === true && ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'error', code: REVOKED_CODE, message: reason }));
                ws.close(1008, reason.slice(0, 120));
            });
            sendView(first);
            let session: AuthoritySession | undefined;
            let closed = false;
            /** What the view sent before its session was ready, passed on in order once it is */
            const early: (string | Uint8Array)[] = [];
            const refusals = createSyncWire();
            instances
                .connect(part, person, {
                    send: (data) => {
                        if (ws.readyState === ws.OPEN) ws.send(data);
                    },
                    close: () => ws.close()
                })
                .then(
                    (made) => {
                        if (closed) return made.close();
                        session = made;
                        for (const data of early.splice(0)) made.receive(data);
                    },
                    (error: unknown) => {
                        report.info('Sync connection failed', { app: appId, error: error instanceof Error ? error.message : String(error) });
                        ws.close(1011, 'The app is not available');
                    }
                );
            const timer = setInterval(() => ws.ping(), KEEP_ALIVE_MS);
            // The view reads its streams with a token that lasts minutes: a new one before it runs out, while the socket is open
            const streams = answer.tenant.streams;
            const renew = setInterval(() => {
                if (streams === undefined) return;
                grants.issue(instances.owner, streams.addressOf(part.id, person), reader).then(
                    (grant) => sendView({ type: 'grant', grant }),
                    (error: unknown) => report.info('A /paths token was not signed', { app: appId, error: error instanceof Error ? error.message : String(error) })
                );
            }, PATH_TOKEN_RENEW_MS);
            const rate = options.socketMessagesPerSecond;
            // A token bucket: `rate` frames a second, at most twice that many at once
            let tokens = rate === undefined ? 0 : rate * 2;
            let filledAt = Date.now();
            ws.on('message', (data, isBinary) => {
                if (rate !== undefined) {
                    const now = Date.now();
                    tokens = Math.min(rate * 2, tokens + ((now - filledAt) / 1000) * rate);
                    filledAt = now;
                    if (tokens < 1) {
                        ws.close(1008, 'Too many messages');
                        return;
                    }
                    tokens -= 1;
                }
                hub.touch(appId, viewId);
                const buffer = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
                const frame = isBinary ? new Uint8Array(buffer) : buffer.toString('utf8');
                if (readOnly && refuseWrite(frame, refusals, ws)) return;
                if (session === undefined) early.push(frame);
                else session.receive(frame);
            });
            ws.on('error', () => ws.terminate());
            ws.on('close', () => {
                clearInterval(timer);
                clearInterval(renew);
                closed = true;
                session?.close();
                detach();
                release?.();
            });
        });
    }

    const listen = (target: Server, port: number, host = options.host): Promise<AddressInfo> =>
        new Promise<AddressInfo>((resolve, reject) => {
            target.once('error', reject);
            target.listen(port, host, () => {
                target.off('error', reject);
                resolve(target.address() as AddressInfo);
            });
        });
    const stop = async (target: Server): Promise<void> => {
        if (!target.listening) return;
        target.closeAllConnections();
        await new Promise<void>((resolve) => target.close(() => resolve()));
    };

    const server: Server = createServer(handler(route, true));
    const runtimeServer: Server = createServer(handler(runtimeRoute, false));
    for (const target of [server, runtimeServer]) {
        target.keepAliveTimeout = IDLE_CONNECTION_MS;
    }
    const upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
        socket.on('error', () => socket.destroy());
        syncUpgrade(request, socket, head).catch((error: unknown) => {
            report.info('Sync connection failed', { path: request.url?.split('?')[0], error: error instanceof Error ? error.message : String(error) });
            if (!socket.destroyed) refuseUpgrade(socket, 500, 'Internal Server Error');
        });
    };
    server.on('upgrade', upgrade);
    const servers: Server[] = [server, runtimeServer];
    const address = await listen(server, options.port);
    mainPort = address.port;
    try {
        runtimePort = (await listen(runtimeServer, options.runtimePort)).port;
    } catch (error) {
        await stop(server);
        throw error instanceof Error ? new Error(`The runtime port ${options.runtimePort}: ${error.message}`) : error;
    }
    const urlHost = (info: AddressInfo): string => (info.family === 'IPv6' ? `[${info.address}]` : info.address);
    let networkOrigin: string | undefined;
    if (options.network !== undefined) {
        // The same two ports on the network address, over TLS
        const tls = { key: options.network.key, cert: options.network.cert };
        const networkServer = createSecureServer(tls, handler(route, true)) as unknown as Server;
        const networkRuntime = createSecureServer(tls, handler(runtimeRoute, false)) as unknown as Server;
        networkServer.on('upgrade', upgrade);
        try {
            const at = await listen(networkServer, mainPort, options.network.host);
            servers.push(networkServer);
            await listen(networkRuntime, runtimePort, options.network.host);
            servers.push(networkRuntime);
            networkOrigin = `https://${urlHost(at)}:${at.port}`;
        } catch (error) {
            await Promise.all(servers.map(stop));
            throw error instanceof Error ? new Error(`The network address ${options.network.host}: ${error.message}`) : error;
        }
    }
    reportArea(PREVIEW_CATEGORY, 'View server listening', { port: address.port, runtimePort, network: networkOrigin !== undefined });
    return {
        origin: `http://${urlHost(address)}:${address.port}`,
        port: address.port,
        runtimePort,
        ...(networkOrigin !== undefined && { networkOrigin }),
        close: async () => {
            // Upgraded sockets are no longer the HTTP server's connections
            for (const client of sockets.clients) client.terminate();
            sockets.close();
            await Promise.all(servers.map(stop));
        }
    };
}
