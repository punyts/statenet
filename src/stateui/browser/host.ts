/**
 * The live view of an app in a page. It runs in the page, not in Node: in the statenet view page (`statenetView.ts`,
 * served by Vite or a CDN) and in the page of a server that serves its own (`hostPage.ts`, `/assets/host.js` of
 * `startHttpServer`). How it reaches its server is its channel (`viewChannel.ts`): the sync protocol, the server's
 * view messages (the document, commands, locale, theme, deletion), its reports and app events, and the files.
 *
 * It does what the minion UI's preview host does for the runtime: it puts the content-hashed runtime page into a
 * sandboxed iframe served from the runtime origin (a second port, `allow-scripts allow-same-origin`: the frame keeps
 * that origin, which is not the page's, so it cannot reach the page; a browser that refuses frames with an opaque
 * origin still shows it), speaks the versioned message protocol of `@punyts/stateui-app/protocol` with a per-load
 * nonce, and checks every message by source, origin and nonce.
 *
 * A page with `data-surface="page"` that loaded the page bundle (`window.stateuiPage`, `@punyts/stateui-app`'s
 * `runtime-bundle/page-entry.ts`) runs the app in the page itself: the same runtime (`createRuntime`, `inPage`) on an
 * element, `[data-app-frame]` or the one the page attaches it to (`attach`, through `stateuiHost.apps`), with the
 * same messages handed over by call instead of posted. The app then shares the page's origin, so the page's policy
 * allows what the runtime frame's allows (`APP_PAGE_CSP`).
 *
 * The app runs in Full mode: the page's sync client syncs the app's state, and the server's view messages bring the
 * document. The sync client keeps the confirmed state and the changes not yet acknowledged in IndexedDB, with
 * the document beside them, so the app opens and takes changes offline and sends them when the connection is back.
 *
 * An owner app (`data-namespace` on the body, `instances.<person>.<ownerId>.<appId>`) syncs with the
 * person's instance: besides `$.data` and `$.app`, its state holds the articulation of each screen (`$.screens`) and
 * the route (`$.route`). A load lays that state over the assembled app as the runtime's `instance`; a route another
 * view moved arrives as a `navigate` command, since the runtime protects `$.route`. `?screen=<name>&params=<json>` in
 * the page URL navigates there once the app is ready.
 *
 * Media (docs/design/statenet-media.md, "Every byte is state"): an `upload` from the runtime goes through the channel to
 * the `/paths` URL of its state path (answered with `uploadProgress` and `uploaded`, the record's path and the media
 * record the server wrote). A `mediaWindow` over a record's segments is filled through it (`mediaWindow.ts`): the
 * referenced segments in the window (and `init`) are fetched as one byte range and their base64url text written to the
 * frame, one `write` each, then answered with `mediaWindowed`; while the window is open, segments appended in it are
 * filled as they arrive, until `mediaWindowClose` or a new `load`. A
 * `fileExport` (`fileExport.ts`) is answered with `fileExported` once the page has saved the CSV the server built. An
 * upload and an export wait until the sync client has no change waiting for its ack (at most `SETTLE_MS`), so the
 * write before them (the list item an upload goes into, the edit an export shows) reaches the server first. The
 * runtime's `load` names the view's instance on `/paths` as `paths`, for the URLs of pictures, audio and video.
 * Ready, rendered and errors go to the server as reports.
 *
 * The page it runs in can take part: `data-host-keys` on the body names key chords (`mod+shift+e`, space-separated)
 * the runtime gives the page instead of the app, each raised on `window` as a `stateui:key` event (`detail.key`),
 * and every event of a node of the app that carries an `@id` is raised there too, as a `stateui:raised` event whose
 * `detail` is the `RaisedReport` (`id`, `event`, `value?`, `row?`), as well as sent to the server as the app event
 * `<id>.<event>` with the report as its payload. Every change of the synced state is raised as `stateui:change` (`detail.path`,
 * `detail.value`, undefined for a delete, and `detail.origin`, `user` for the person's own change in this view, else
 * `server`; a whole state the sync client loads comes as one change of `$.data`).
 *
 * A frame stays hidden (`visibility: hidden`) until its runtime says `ready`. Its `load` carries the mode, the language and
 * the screen to open (the mode and motion from the body's `data-mode` and `data-motion`, the person's settings), which the runtime applies in the same task as the mount, so the first frame painted is the app
 * as the person chose it: no blank page, and no light theme before a dark one.
 *
 * `window.stateuiHost` serves an editor laid over the page:
 * - `inspect({ at: { x, y } } | { paths })` asks the app frame about its nodes (the `inspect` message of the runtime)
 *   and resolves with its `inspected` answer, or undefined when the frame does not answer within `INSPECT_TIMEOUT_MS`.
 * - `navigate(screen, params?)` moves the app frame to a screen, as `?screen=` does (once it is ready, if it is not yet).
 * - `draw(document)` shows a document drawn ahead of the server's (an editor's write before it is confirmed) and
 *   `undraw()` the server's again, for a write refused; the server's next document replaces a drawn one.
 * - `snapshot()` is a copy of what the app frame shows: the document and its icons and revision, the app part's
 *   revision it was assembled from (`part`, absent while the page shows the copy it kept from before), the synced
 *   `data` and `route`, and `locale`, the language the view shows the app in when it shows another than the app's
 *   own (the `live` ask's `view`, `?locale=`, `data-locale`), absent after the runtime refused it (undefined before the
 *   server sent a document). An editor draws its other screens with it, each
 *   a panel of its own (`mount`), and keeps their data in step from `stateui:change`.
 * - `mount(element, { document, icons?, keys?, inPage? })` puts a second runtime frame in `element` (with `inPage`, in
 *   the page surface, a runtime on an element of the page instead, whose `embeddedApp` nodes reach `apps`), driven by the page alone: it
 *   is loaded in `standalone` mode with the document given and the page's language and mode (`data-locale`,
 *   `data-mode`, `data-motion` on the body), takes the page's writes and commands, and raises the reports of its nodes with an
 *   `@id` on `element` (not on `window`) as `stateui:raised`, and what its store changed (its logic's writes, an effect's
 *   answer) as `stateui:change` ({ path, op, value }); a chord named in `keys` comes to `window` as `stateui:key`. It never syncs.
 *   The panel it returns also has `inspect` (as above, of its own frame), `watch(paths, listener)` (where those nodes
 *   are, now and whenever they move, and the popovers open in the frame), `view({ locale?, mode?, motion? })` and `frame()`. Magnetic draws its whole editor, and
 *   its sign-in and link pages, with it.
 *
 * - `apps` is the page's app host (`AppHost` of `@punyts/stateui-app`), for an `embeddedApp` in an app the page mounts
 *   with `stateuiPage.mountApp` or `mount` with `inPage` (never for one in the live app, whose runtime refuses every app,
 *   `NO_APPS`): the live app itself is attached in the asking element, and a
 *   preview of it is its document on the page bundle's library, following the live app's store, given once the live app
 *   is mounted. Each mount of the live app in the page (a load, an `attach`) has a new store and raises `stateui:ready`
 *   on `window`, so a page opens its previews again. In the page surface only. It also opens the page's own pages
 *   by name: `pages(provider)` gives it a provider whose `open(name)` answers a page's `{ document, icons?, title? }`
 *   (undefined for a name that is not one), mounted in the asking element as a panel in the page, sized to it. The
 *   provider's `mounted(name, panel, element)` is handed the panel (as `mount` returns it) and `disposed(name, panel)`
 *   is called when the `embeddedApp` lets it go; the reports of its nodes with an `@id` reach the `embeddedApp`
 *   and `stateui:raised` on the element. It refuses every other app.
 *
 * The live app is also an app's own to read and ask (docs/design/editor-all-stateui.md, 6p): an app the page mounts
 * (`stateuiPage.mountApp`, `mount`) is raised `message.live` with what the live view shows (`LiveShown`: the
 * document, its revision and part's revision, the base, the language, the screen and whether a write is drawn) each
 * time that changes, and its `live` browser effect asks the live view (`liveAsk`): navigate, view (a mode the editor
 * pins wins over the person's settings until it lets go; the person's settings as the app heard them), draw a node write (answered `{ added }`, or null for one it
 * cannot draw), undraw, follow a node's values and the data (raised `message.liveNode` and `message.liveData`, the
 * data at most every `LIVE_DATA_MS`), and set a value in the running app only.
 *
 * A page with no `data-app-id` has no app of its own: it only mounts panels.
 *
 * Each document the server sends is heard on `window` as `stateui:document` with `{ revision, part }`.
 *
 * `document.body.dataset` tells Playwright what the view shows: `status` is `loading`, `ready` or `failed`, `revision`
 * is the document revision the runtime rendered, and `sync` is the sync status (`connecting`, `online`, `offline`).
 */

import { createMemoryLocalStore, createSyncClient, forgetNamespace, openIndexedDbLocalStore, randomId } from '@punyts/state-sync';
import { isLanguageCode, isMountPath, mountOf, OWN_MOUNT } from '@punyts/stateui-app/protocol';
import type { InspectedNode, MountLayer } from '@punyts/stateui-app/protocol';
import { forgetListed } from './forgetListed.js';
import { readRuntimeMe } from '../domain/RuntimeMe.js';
import type { RuntimeMe } from '../domain/RuntimeMe.js';
import { MAX_WRITES, SEGMENT, copy, deepEqual, diffComplete, expandComposed, isJson, isRecord, planDocumentUpdate } from './documentUpdate.js';
import type { Json, JsonRecord, PathWrite } from './documentUpdate.js';
import { createSettleGate } from './settleGate.js';
import { followLive, liveAsk } from './liveAsk.js';
import type { LiveFollows, LiveLook, LiveShown } from './liveAsk.js';
import { assetRecord, mediaPieces, pathsSource, windowPieces } from './mediaWindow.js';
import type { MediaWindowOutcome } from './mediaWindow.js';
import { BOUND_ACCESS, BOUND_DECIDE, BOUND_REQUESTS, newRequests, requestEntries } from './requestsView.js';
import { renderedReport } from './renderedReport.js';
import type { ServerMessage, ViewChannel } from './viewChannel.js';
import type { ViewRun } from './fileExport.js';
import type { LocalChange, LocalStore, StoreBridge, SyncClient, SyncRequest, SyncState, SyncStatusReport } from '@punyts/state-sync';
import type { AppAsk, AppDocument, AppHost, AppOpenRequest, AttachedApp, EmbeddedApp, OpenedApp, RaisedReport, RuntimeCore, StateuiPage } from '@punyts/stateui-app';

/** A key chord the page may name in `data-host-keys`: modifiers (mod, shift, alt, in that order) and a letter or a digit */
const HOST_KEY = /^(mod\+)?(shift\+)?(alt\+)?([a-z0-9=-]|escape)$/;

/** The app events an app server's logic sends to the views: failures and `notify.<name>` */
function isLogicEvent(name: string): boolean {
    return name === 'logic.failed' || /^notify\.[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name);
}

/** The synced part of the runtime store that the frame shows; `screens` and `route` only for an owner app's instance */
interface ViewState {
    data: JsonRecord;
    app: JsonRecord;
    screens: JsonRecord;
    route?: Json;
    /** An instance's `{ active }`: the person's choice of theme and overlays (`$.theme.active`) */
    theme?: Json;
    /**
     * An org's team defaults of the app (`$.defaults`: `{ app, screens, theme }`), which the server writes into a member's
     * instance and the runtime lays between the definition and the instance (docs/design/instance-layers-and-history.md)
     */
    defaults?: Json;
    /**
     * The branches others shared that the person mounted, in order (`$.mounts`: `{ grant, owner, path, write }` by
     * key, `own: true` where the instance goes), and what each of them holds now (`$.mounted.<key>`), which the
     * runtime lays over the instance (docs/design/instance-layers-and-history.md, "Mounts")
     */
    mounts?: Json;
    mounted?: Json;
}

/** The person's mounts in order as the runtime lays them, with the key and whether it takes writes of each */
interface Mounts {
    readonly layers: MountLayer[];
    readonly keys: string[];
    readonly writes: boolean[];
}

/** The mounts of a view state, in order; none outside an instance or when it mounts nothing */
function mountsOf(state: ViewState): Mounts {
    const layers: MountLayer[] = [];
    const keys: string[] = [];
    const writes: boolean[] = [];
    if (!isRecord(state.mounts)) return { layers, keys, writes };
    const mounted = isRecord(state.mounted) ? state.mounted : {};
    for (const [key, entry] of Object.entries(state.mounts)) {
        if (key === OWN_MOUNT) {
            if (entry === true) {
                layers.push({ own: true });
                keys.push(OWN_MOUNT);
                writes.push(true);
            }
            continue;
        }
        if (!isRecord(entry) || typeof entry['path'] !== 'string' || !isMountPath(entry['path'])) continue;
        const value = mounted[key];
        layers.push(value === undefined ? { path: entry['path'] } : { path: entry['path'], value: value as never });
        keys.push(key);
        // a mount that holds nothing now (not read yet, or its share ended) takes no writes
        writes.push(entry['write'] === true && value !== undefined);
    }
    return layers.every((layer) => 'own' in layer) ? { layers: [], keys: [], writes: [] } : { layers, keys, writes };
}

/** `top` laid over `base`: objects key by key, anything else replaced */
function layOver(base: Json | undefined, top: Json): Json {
    if (!isRecord(base) || !isRecord(top)) return copy(top);
    const laid: JsonRecord = { ...base };
    for (const [key, value] of Object.entries(top)) laid[key] = layOver(base[key], value);
    return laid;
}

/**
 * What the frame shows of a view state: the instance with each mounted branch laid over it in mount order, where the
 * instance's own place among them is `own` (first when the mounts do not name it)
 */
function composed(state: ViewState): ViewState {
    const { layers } = mountsOf(state);
    if (layers.length === 0) return state;
    const view: ViewState = { ...state, app: {}, screens: {} };
    const lay = (layer: MountLayer): void => {
        if ('own' in layer) {
            view.app = layOver(view.app, state.app) as JsonRecord;
            view.screens = layOver(view.screens, state.screens) as JsonRecord;
            return;
        }
        if (layer.value === undefined) return;
        const [, root, ...steps] = layer.path.split('.') as [string, 'app' | 'screens', ...string[]];
        const last = steps[steps.length - 1];
        if (last === undefined) {
            view[root] = layOver(view[root], layer.value as Json) as JsonRecord;
            return;
        }
        view[root] = { ...view[root] };
        let container = view[root];
        for (const step of steps.slice(0, -1)) {
            const next: JsonRecord = isRecord(container[step]) ? { ...(container[step] as JsonRecord) } : {};
            container[step] = next;
            container = next;
        }
        container[last] = layOver(container[last] as Json | undefined, layer.value as Json);
    };
    if (!layers.some((layer) => 'own' in layer)) lay({ own: true });
    for (const layer of layers) lay(layer);
    return view;
}

/** The value at a path of a view state's `data`, `app` or `screens` */
function stateValueAt(state: ViewState, path: string): Json | undefined {
    const [, root, ...steps] = path.split('.');
    let value: Json | undefined = root === 'data' ? state.data : root === 'app' ? state.app : root === 'screens' ? state.screens : undefined;
    for (const step of steps) value = isRecord(value) ? value[step] : undefined;
    return value;
}

/** A window the frame holds open over a record's segments: its range, the pieces filled by their reference, and whether a fill runs */
interface OpenWindow {
    from: string;
    count: number;
    readonly filled: Map<string, string>;
    filling: boolean;
    again: boolean;
}

/** The value at a path of a view state's `app` or `screens` */
function valueAt(state: ViewState, path: string): Json | undefined {
    const [, root, ...steps] = path.split('.');
    let value: Json | undefined = root === 'app' ? state.app : root === 'screens' ? state.screens : undefined;
    for (const step of steps) value = isRecord(value) ? value[step] : undefined;
    return value;
}

type ChangeOp = 'set' | 'replace' | 'merge' | 'delete';

const PROTOCOL_VERSION = 1;
/** The largest upload the runtime posts, its `MAX_UPLOAD_BYTES` */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** The most segments one window holds, the runtime's `MAX_WINDOW_SEGMENTS` */
const MAX_WINDOW_SEGMENTS = 64;
/** A key of a segment */
const SEGMENT_KEY = /^s(?:0|[1-9][0-9]*)$/;
/** The hash that names a chunk script beside the runtime page, as `load.chunks` takes it */
const CHUNK_HASH = /^[0-9a-f]{16}$/;
/** Keys of a node that belong to the document, never to the synced state */
const NODE_KEYS: readonly string[] = ['component', 'on', 'layout', 'placement', 'theme'];
const CONTENT_PREFIX = '_';
/** The runtime's answer to a language the app and the library lack */
const LOCALE_UNKNOWN = 'SUI-LOCALE-UNKNOWN';
/** How long `stateuiHost.inspect` waits for the frame to answer */
const INSPECT_TIMEOUT_MS = 2000;

type AppMessage = Extract<ServerMessage, { type: 'app' }>;

/**
 * The `local`, `secret` and `ephemeral` path lists assembly writes into a document from its nodes' metadata, empty when
 * absent. `$.defaults` (an org's defaults) and `$.mounted` (the mounts' branches), given again whenever the instance
 * starts, are always ephemeral
 */
function markedPaths(document: JsonRecord | undefined): { local: string[]; secret: string[]; ephemeral: string[] } {
    const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
    return { local: list(document?.['local']), secret: list(document?.['secret']), ephemeral: [...list(document?.['ephemeral']), '$.defaults', '$.mounted'] };
}
/** The report of a `raised` message of the runtime (validated there), without the protocol fields */
function raisedOf(message: RuntimeMessage): RaisedReport | undefined {
    const { id, event, value, row } = message as { id?: unknown; event?: unknown; value?: unknown; row?: unknown };
    if (typeof id !== 'string' || typeof event !== 'string') return undefined;
    return { id, event, ...(value === undefined ? {} : { value: value as RaisedReport['value'] }), ...(row === undefined ? {} : { row: row as RaisedReport['row'] }) };
}

/** What a page that attaches the live app to one of its elements gives with it */
type AttachRequest = Pick<AppOpenRequest, 'screen' | 'onRaised' | 'onNavigate'>;
/** A navigation replaces `$.route` or writes below it */
const ROUTE_PATHS = ['$.route', '$.route.$all'];

/** The live app's direct connections in the page (`live-app-connections`, the edge's `AppPageLive.connections`); none when it has no such block */
function readConnections(page: Document): Json[] {
    const text = page.getElementById('live-app-connections')?.textContent;
    if (text === undefined || text === null || text === '') return [];
    try {
        const value = JSON.parse(text) as unknown;
        return Array.isArray(value) ? (value as Json[]) : [];
    } catch {
        return [];
    }
}

/** The page bundle's global (`window.stateuiPage`), when the page loaded it */
function stateuiPage(): StateuiPage | undefined {
    const page = (window as unknown as { stateuiPage?: StateuiPage }).stateuiPage;
    return typeof page?.createRuntime === 'function' ? page : undefined;
}

interface RuntimeMessage {
    v?: unknown;
    nonce?: unknown;
    type?: unknown;
    [key: string]: unknown;
}

/**
 * The writes that turn the articulation `before` into `after` below `path` in `$.app`, where the frame holds the whole
 * node tree of the document and the synced state holds only the articulation. It descends while the document has an
 * object at the path (a node, or an object property) and writes a value whole below it, so the runtime store, which
 * creates no parents, finds the parent. A value the state no longer has cannot be put back by a write: false, a load
 */
/** The properties a record view takes its records in */
const RECORD_COLLECTIONS = ['records', 'items'];

/** `$.app` and `$.screens.{name}`: the root of a node tree, which only a load mounts */
function isTreeRoot(path: string): boolean {
    return path === '$.app' || /^\$\.screens\.[^.]+$/.test(path);
}

function diffArticulation(path: string, before: unknown, after: unknown, documentValue: unknown, writes: PathWrite[]): boolean {
    if (deepEqual(before, after)) return true;
    if (after === undefined || isTreeRoot(path) ? !isRecord(after) : false) return false;
    if (isRecord(after) && isRecord(documentValue)) {
        if (isRecord(before) && Object.keys(before).some((key) => !(key in after))) return false;
        for (const key of Object.keys(after)) {
            if (!SEGMENT.test(key)) return false;
            if (RECORD_COLLECTIONS.includes(key) && typeof documentValue['component'] === 'string') {
                // A record view's collection is written whole (a query), so it replaces the document's records
                if (!deepEqual(isRecord(before) ? before[key] : undefined, after[key])) writes.push({ path: `${path}.${key}`, value: after[key] as Json });
                continue;
            }
            if (!diffArticulation(`${path}.${key}`, isRecord(before) ? before[key] : undefined, after[key], documentValue[key], writes)) return false;
        }
        return writes.length <= MAX_WRITES;
    }
    if (isTreeRoot(path)) return false;
    writes.push({ path, value: after as Json });
    return writes.length <= MAX_WRITES;
}

/** Content and the structure keys of a node cut out of a value below `$.app`; undefined when nothing is left */
function articulation(value: Json): Json | undefined {
    if (Array.isArray(value)) {
        const items = value.map(articulation).filter((item): item is Json => item !== undefined);
        return items.length === 0 && value.length > 0 ? undefined : items;
    }
    if (!isRecord(value)) return value;
    const isNode = typeof value['component'] === 'string';
    const kept: JsonRecord = {};
    for (const [key, item] of Object.entries(value)) {
        if (key.startsWith(CONTENT_PREFIX) || (isNode && NODE_KEYS.includes(key))) continue;
        const part = articulation(item);
        if (part !== undefined) kept[key] = part;
    }
    return Object.keys(kept).length === 0 && Object.keys(value).length > 0 ? undefined : kept;
}

/**
 * The part of a runtime change that is synced, or undefined: `$.data`, and below `$.app` the articulation (no `_`
 * content, no `component`, `on`, `layout`, `placement` or `theme` of a node). An instance also syncs the articulation
 * below `$.screens.{name}`, `$.route` and `$.theme.active` (the person's choice of theme and overlays, never the
 * tokens). `$.locale` stays in the view
 */
/**
 * The document with each top-level data value the synced state holds taken from the state whole. The runtime lays the
 * state's data over the document's, key by key, so a record the state no longer has (a cart emptied since the app was
 * assembled) would show from the document; a value the state does not hold stays the document's
 */
function syncedData(document: JsonRecord, data: unknown): JsonRecord {
    const own = document['data'];
    if (!isRecord(own) || !isRecord(data)) return document;
    const taken = Object.keys(data).filter((key) => Object.hasOwn(own, key));
    if (taken.length === 0) return document;
    return { ...document, data: { ...own, ...Object.fromEntries(taken.map((key) => [key, data[key] as Json])) } };
}

function toSyncedChange(path: string, op: ChangeOp, value: Json | undefined, instance: boolean): { path: string; op: ChangeOp; value?: Json } | undefined {
    const segments = path.split('.');
    const branch = segments[1];
    // `raised`: the events the nodes raised (`@punyts/stateui-app`'s dom/on/raised.ts), which server logic triggers on
    const branches = instance ? ['data', 'app', 'screens', 'route', 'theme', 'raised'] : ['data', 'app', 'raised'];
    if (segments[0] !== '$' || branch === undefined || !branches.includes(branch) || !segments.every((segment) => SEGMENT.test(segment))) return undefined;
    if (branch === 'theme') {
        // Only the active names, one string per kind (and theme), as the instance keeps them
        if (segments[2] !== 'active' || segments.length > 4) return undefined;
        if (op === 'delete') return { path, op };
        if (segments.length === 4 ? typeof value !== 'string' : !isRecord(value) || !Object.values(value).every((name) => typeof name === 'string')) return undefined;
        return { path, op, value: value as Json };
    }
    let kept = value;
    if (branch === 'app' || branch === 'screens') {
        const below = segments.slice(branch === 'app' ? 2 : 3);
        if (below.some((segment) => segment.startsWith(CONTENT_PREFIX))) return undefined;
        if (below.length > 0 && NODE_KEYS.includes(below[below.length - 1] as string)) return undefined;
        if (kept !== undefined) {
            kept = articulation(kept);
            if (kept === undefined) return undefined;
        }
    }
    if (op === 'delete') return { path, op };
    return kept === undefined ? undefined : { path, op, value: kept };
}

/** The branches of the synced state that the frame shows */
const VIEW_BRANCHES: readonly string[] = ['data', 'app', 'screens', 'route', 'theme', 'defaults', 'mounts', 'mounted'];
/** The branches a view state holds whole or not at all */
const WHOLE_BRANCHES: readonly string[] = ['route', 'defaults', 'mounts', 'mounted'];

/**
 * One change applied to a view state, as the sync client does: missing parents are created, a delete below one does
 * nothing. Copy on write: the result shares every branch and record off the change's path with `state`, which it never
 * changes, so a change costs the depth of its path, not the size of the state, and `deepEqual` skips what it shares
 */
function applyTo(state: ViewState, path: string, op: ChangeOp, value: Json | undefined): ViewState {
    const [, branch, ...rest] = path.split('.') as [string, keyof ViewState, ...string[]];
    // The view holds what the frame shows; a synced branch it does not show (`$.raised`, the events) stays out of it
    if (!VIEW_BRANCHES.includes(branch)) return state;
    if (WHOLE_BRANCHES.includes(branch) && rest.length === 0) {
        const next: ViewState = { ...state };
        if (op === 'delete' || value === undefined) delete next[branch];
        else (next as unknown as Record<string, Json | undefined>)[branch] = copy(value);
        return next;
    }
    if (rest.length === 0) return { ...state, [branch]: op === 'delete' || !isRecord(value) ? {} : copy(value) };
    const top = state[branch];
    if (!isRecord(top) && op === 'delete') return state;
    /** The container at `steps` below `container`, copied, with the change applied; undefined when a delete finds nothing */
    const put = (container: unknown, steps: readonly string[]): unknown => {
        const [step, ...below] = steps as [string, ...string[]];
        const at = (container as Record<string, unknown>)[step];
        let changed: unknown;
        if (below.length > 0) {
            if (typeof at !== 'object' || at === null) {
                if (op === 'delete') return undefined;
                changed = put({}, below);
            } else changed = put(at, below);
            if (changed === undefined) return undefined;
        }
        if (Array.isArray(container)) {
            const next = [...container];
            if (below.length > 0) next[Number(step)] = changed;
            else if (op === 'delete') {
                if (/^\d+$/.test(step)) next.splice(Number(step), 1);
                else return container;
            } else next[Number(step)] = copy(value);
            return next;
        }
        const next: Record<string, unknown> = { ...(container as Record<string, unknown>) };
        if (below.length > 0) next[step] = changed;
        else if (op === 'delete') delete next[step];
        else if (op === 'merge' && isRecord(at) && isRecord(value)) next[step] = { ...at, ...copy(value) };
        else next[step] = copy(value);
        return next;
    };
    const changed = put(isRecord(top) ? top : {}, rest);
    return changed === undefined ? state : { ...state, [branch]: changed };
}

/** An org's team defaults as the runtime lays them: an instance with values only (no data, no route) */
function defaultsLayer(defaults: JsonRecord): JsonRecord {
    return {
        app: isRecord(defaults['app']) ? defaults['app'] : {},
        screens: isRecord(defaults['screens']) ? defaults['screens'] : {},
        ...(isRecord(defaults['theme']) && { theme: defaults['theme'] })
    };
}

/**
 * The writes that show another view's choice of theme: `$.theme.active.theme` first, since switching the theme looks the
 * overlay names up again in the new theme, then each overlay kind that changed. A name removed is left as the view has it
 */
function themeWrites(before: Json | undefined, after: Json | undefined, writes: PathWrite[]): void {
    const was = isRecord(before) && isRecord(before['active']) ? before['active'] : {};
    const now = isRecord(after) && isRecord(after['active']) ? after['active'] : {};
    const kinds = Object.keys(now).sort((left, right) => (left === 'theme' ? -1 : right === 'theme' ? 1 : 0));
    for (const kind of kinds) {
        const name = now[kind];
        if (typeof name === 'string' && SEGMENT.test(kind) && name !== was[kind]) writes.push({ path: `$.theme.active.${kind}`, value: name });
    }
}

function viewState(state: SyncState): ViewState {
    const route = state['route'];
    return {
        data: isRecord(state['data']) ? copy(state['data']) : {},
        app: isRecord(state['app']) ? copy(state['app']) : {},
        screens: isRecord(state['screens']) ? copy(state['screens']) : {},
        ...(route !== undefined && { route: copy(route) }),
        ...(isRecord(state['theme']) && { theme: copy(state['theme']) }),
        ...(isRecord(state['defaults']) && { defaults: copy(state['defaults']) }),
        ...(isRecord(state['mounts']) && { mounts: copy(state['mounts']) }),
        ...(isRecord(state['mounted']) && { mounted: copy(state['mounted']) })
    };
}

function createNonce(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

function iconsMessage(icons: Record<string, string>, skip: ReadonlySet<string>): Record<string, { outline: string[] }> | undefined {
    const map: Record<string, { outline: string[] }> = {};
    for (const [name, d] of Object.entries(icons)) if (!skip.has(name)) map[name] = { outline: [d] };
    return Object.keys(map).length > 0 ? map : undefined;
}

function isAppMessage(value: unknown): value is AppMessage {
    return isRecord(value) && value['type'] === 'app' && typeof value['revision'] === 'number' && isRecord(value['document']) && isRecord(value['icons']);
}

/**
 * The device's store of a namespace: IndexedDB (docs/design/state-definitions-and-instances.md, offline), or memory
 * when the page may not use it
 */
async function deviceStore(namespace: string): Promise<LocalStore> {
    try {
        return await openIndexedDbLocalStore([namespace], { name: 'stateui-sync' });
    } catch {
        return createMemoryLocalStore();
    }
}

/** The live view of one app in the page: the runtime frame, its sync client and the channel to the server */
/** The app host of the live app in the page: it opens no app, so an embeddedApp in the live app stays empty */
const NO_APPS: AppHost = { open: (ask: AppAsk) => Promise.reject(new Error(`No app ${ask.app} inside the live app`)) };

export class LiveView {
    readonly appId: string;
    readonly viewId = randomId();
    readonly viewKind: 'browser' | 'headless';
    /** The `/paths` URL of the view's instance (`data-paths`), under which its media are uploaded and read */
    readonly paths: string;
    private readonly runtimeUrl: string;
    private readonly runtimeOrigin: string;
    /** The hash of the 3D renderer chunk the runtime origin serves (`data-chunk-3d`), sent in `load` as `chunks`; undefined when there is none */
    private readonly chunk3d: string | undefined;
    private readonly namespace: string;
    /**
     * Which of the owner's instances the page's view is (`data-run`, sent as `run=` on the socket): `test`, the test
     * runs' (docs/design/stateui-test-runs.md), `defaults`, an org's team defaults of the app
     * (docs/design/instance-layers-and-history.md), or undefined, the one the page's tenant names
     */
    readonly run: ViewRun | undefined;
    /** The key chords the page handles itself (`data-host-keys`), sent in `load` as `keys` */
    private readonly hostKeys: string[];
    /** An owner app's view: the state is a person's instance */
    private readonly instance: boolean;
    /** `?screen=` and `?params=`: where the view navigates once the app is first ready */
    private openAt: { screen: string; params?: Json } | undefined;
    /** A load opened the screen asked for before the person's instance arrived: the instance lays it again */
    private openWaits = false;
    /** The device's store, memory until `start` has opened IndexedDB */
    private store: LocalStore = createMemoryLocalStore();
    /** The windows the frame holds open over records' segments, by their `segments` path (`onMediaWindow`) */
    private readonly windows = new Map<string, OpenWindow>();
    private readonly nonce = createNonce();
    private client: SyncClient | undefined;
    private frame: HTMLIFrameElement | undefined;
    private frameLoaded = false;
    /** A load was posted to the frame: from here on state goes to it as writes */
    private loaded = false;
    private ready = false;
    /** The document the view shows or will show */
    private app: AppMessage | undefined;
    /** The server's document while the frame shows one drawn ahead of it (`draw`), which `undraw` shows again */
    private drawnOver: AppMessage | undefined;
    /** Who hears what the live app shows (`onLive`): the apps with the window beside it */
    private readonly liveListeners = new Set<(shown: LiveShown) => void>();
    private sentDocument: JsonRecord | undefined;
    /** The synced state as the sync client shows it; undefined until it has one */
    private synced: ViewState | undefined;
    /** The synced part of what the frame holds, as far as the host knows */
    private shown: ViewState = { data: {}, app: {}, screens: {} };
    private expandedOf: { document: unknown; trees: { app: unknown; screens: Record<string, unknown> } } | undefined;
    /** The `$.mounts` the frame was last loaded with: a change of them loads it again */
    private mountsShown: Json | undefined;
    private readonly listeners = new Set<(changes: LocalChange[]) => void>();
    private syncStatus: { mode: 'full'; status: string; waiting: number };
    /** The requests the sync client knows, as the runtime's `$.runtime.requests` (docs/design/statenet-requests.md) */
    private requests: JsonRecord = {};
    /** The requests of the app's own namespace, as the sync client knows them */
    private ownRequests: readonly SyncRequest[] = [];
    /**
     * The requests of the instance's shared bindings, as the server's dataset sessions know them (`sync.requests`,
     * docs/design/statenet-requests.md, R3b), with paths below the binding
     */
    private boundRequests: readonly SyncRequest[] = [];
    /**
     * What the person may change of the instance's shared bindings (`sync.access`), as the runtime's
     * `$.runtime.access` `{ write, bound }`; undefined until the server tells it (docs/design/statenet-record-field-rights.md)
     */
    private access: JsonRecord | undefined;
    /** Who is using the app (`data-me`), written to `$.runtime.me` when it loads (docs/design/stateui-hard-ip-gaps.md, G1) */
    private readonly me: RuntimeMe | undefined;
    /**
     * The app's direct connections the edge put in the page (`live-app-connections`): the runtime in the page calls
     * their endpoints with `fetch` and relays every other call of its primitives to the edge (`LoadMessage.hardIp`)
     */
    private readonly connections: Json[];
    /** The next list of the bindings' requests answers the call made on going online: it announces nothing */
    private boundWelcome = true;
    /** The ids of this view's own requests it has told the app of with `sync.requested`, or found in a welcome */
    private readonly announced = new Set<string>();
    private readonly sentIcons = new Set<string>();
    private revision = 0;
    /** Counts the loads and in-place renders, so the server can drop the errors an earlier one reported */
    private load = 0;
    private mode: string | undefined;
    /** The app theme the view shows the app in (`view({ theme })`), the view's own: never synced */
    private shownTheme: string | undefined;
    /** True when the address asked for the mode (`?mode=`): it wins over the person's choice inside the app */
    private readonly modeAsked: boolean;
    /** The person's motion setting (`data-motion`), sent with each load as the mode is */
    private motion: string | undefined;
    /**
     * The overlay this view applied for the server (a screenshot's mode, `?mode=`), by kind: the change it causes stays
     * in this view and is not synced as the person's choice. Any other change of that kind clears it
     */
    private readonly viewThemes = new Map<string, string>();
    /** The language this view shows the app in, sent with each load; always a language code */
    private locale: string | undefined;
    /** The language before the last `locale` message, which the runtime keeps when it refuses that one */
    private localeBefore: string | undefined;
    private readonly queuedCommands: Extract<ServerMessage, { type: 'command' }>[] = [];
    private channel!: ViewChannel;
    /** Holds an upload or an export back until the frame's changes have reached the server (`settleGate.ts`) */
    private readonly settleGate = createSettleGate();
    /** The `inspect` messages waiting for their answer, by id */
    private readonly inspections = new Map<number, (answer: JsonRecord | undefined) => void>();
    private inspection = 0;
    /** Those the attached `embeddedApp` follows the document with (`EmbeddedApp.document`) */
    private readonly documentListeners = new Set<(document: Json) => void>();
    /** What the attached `embeddedApp` measures (`EmbeddedApp.measure`): told each time the runtime's `watched` comes */
    private measurer: (() => void) | undefined;
    private measuredPaths: string[] = [];
    /**
     * Where the app runs: `frame`, a sandboxed frame from the runtime origin, or `page`, the page itself
     * (`data-surface="page"` on the body and the page bundle loaded), where the runtime is mounted on an element
     */
    readonly surface: 'frame' | 'page';
    /** The runtime in the page and the element it is mounted on; page surface only */
    private runtime: RuntimeCore | undefined;
    private holder: Element | undefined;
    /** The page's request the app is attached with (`attach`), and the end of its route watch */
    private attached: AttachRequest | undefined;
    private routeWatch: (() => void) | undefined;
    /** Who waits for the app to be mounted in the page (`mountedStore`) */
    private readonly mountWaiters: (() => void)[] = [];

    constructor(private readonly body: HTMLElement) {
        this.appId = body.dataset['appId'] ?? '';
        this.paths = body.dataset['paths'] ?? `/apps/${this.appId}`;
        this.surface = body.dataset['surface'] === 'page' && stateuiPage() !== undefined ? 'page' : 'frame';
        this.viewKind = body.dataset['viewKind'] === 'headless' ? 'headless' : 'browser';
        this.runtimeUrl = body.dataset['runtimeUrl'] ?? '';
        this.runtimeOrigin = new URL(this.runtimeUrl, window.location.href).origin;
        const chunk3d = body.getAttribute('data-chunk-3d') ?? '';
        this.chunk3d = CHUNK_HASH.test(chunk3d) ? chunk3d : undefined;
        this.namespace = body.dataset['namespace'] || `apps.${this.appId.toLowerCase()}`;
        const run = body.dataset['run'];
        this.run = run === 'test' || run === 'defaults' ? run : undefined;
        this.instance = this.namespace.startsWith('instances.');
        this.hostKeys = (body.dataset['hostKeys'] ?? '').split(/\s+/).filter((key) => HOST_KEY.test(key)).slice(0, 16);
        this.syncStatus = { mode: 'full', status: 'connecting', waiting: 0 };
        const query = new URLSearchParams(window.location.search);
        // The address wins over what the page says (`data-mode`, `data-locale`): a page sets the person's choice
        this.modeAsked = query.get('mode') !== null;
        this.mode = query.get('mode') ?? body.dataset['mode'] ?? undefined;
        this.motion = body.dataset['motion'] || undefined;
        this.me = readRuntimeMe(body.dataset['me']);
        this.connections = readConnections(body.ownerDocument);
        const locale = query.get('locale') ?? body.dataset['locale'];
        this.locale = isLanguageCode(locale) ? locale : undefined;
        const screen = query.get('screen');
        if (screen !== null && screen !== '') {
            let params: Json | undefined;
            try {
                const parsed: unknown = JSON.parse(query.get('params') ?? 'null');
                params = isRecord(parsed) && isJson(parsed) ? parsed : undefined;
            } catch {
                params = undefined;
            }
            this.openAt = { screen, ...(params !== undefined && { params }) };
        }
    }

    /** Starts the view with the channel to its server, made for this view's id and kind */
    start(channelFor: (view: LiveView) => ViewChannel): void {
        this.channel = channelFor(this);
        void deviceStore(this.namespace).then((store) => {
            this.store = store;
            this.begin();
        });
    }

    /** Starts the view once the device's store is open */
    private begin(): void {
        forgetListed(this.store, this.body.dataset['forget'], this.namespace);
        const revoked = this.body.dataset['revoked'];
        if (revoked !== undefined) {
            // Taken back while this browser was away: nothing of the app may stay here
            this.forget(revoked);
            return;
        }
        this.setStatus('loading');
        this.body.dataset['sync'] = 'connecting';
        if (this.surface === 'frame') window.addEventListener('message', (event) => this.onRuntimeMessage(event));
        // In the page, the host's key chords are taken before the app sees them, as the frame's runtime takes them
        else window.addEventListener('keydown', (event) => this.runtime?.key(event), true);
        const cached: unknown = this.store.read(this.namespace, 'document');
        if (isAppMessage(cached)) this.onApp({ type: 'app', reason: 'attach', revision: cached.revision, document: cached.document, icons: cached.icons });
        this.connectClient();
    }

    /** Makes the sync client of the view's namespace over its channel and starts it */
    private connectClient(): void {
        this.client = createSyncClient({
            namespace: this.namespace,
            bridge: this.bridge(),
            transport: this.channel.transport((message) => this.onServerMessage(message)),
            localStore: this.store,
            clientId: this.viewId,
            // The paths the document's nodes mark @local (never sent), @secret (sent while online, never kept) and
            // @transient (never stored on the device)
            ...markedPaths(this.app?.document),
            onStatus: (report) => this.onSyncStatus(report),
            onEmit: (name, value) => {
                if (name === BOUND_REQUESTS && Array.isArray(value)) {
                    this.onBoundRequests(value as unknown as SyncRequest[]);
                    return;
                }
                if (name === BOUND_ACCESS) {
                    this.onAccess(value);
                    return;
                }
                if (this.channel.receive?.(name, value) === true) return;
                if (this.loaded && isLogicEvent(name)) this.post({ type: 'event', name, ...(value === undefined ? {} : { payload: value }) });
            },
            onRejected: (rejection) => {
                if (this.loaded) this.post({ type: 'event', name: 'sync.rejected', payload: { path: rejection.path, reason: rejection.reason, ...(rejection.code === undefined ? {} : { code: rejection.code }) } });
            },
            onRequests: (requests) => this.onRequests(requests),
            // The client has deleted its parts already; the frame still shows the app
            onRevoked: (message) => this.forget(message)
        });
        this.channel.started?.(this.client);
        this.client.start();
    }

    /** The sync client's view of the frame: state comes in as loads and writes, the frame's own changes go out */
    private bridge(): StoreBridge {
        return {
            load: (state) => {
                const next = viewState(state);
                this.showState(next);
                changed('$.data', next.data, 'server');
            },
            write: (path, value) => {
                const next = applyTo(this.synced ?? this.shown, path, value === undefined ? 'delete' : 'set', value);
                this.showState(next);
                changed(path, value, 'server');
            },
            subscribe: (onChanges) => {
                this.listeners.add(onChanges);
                return () => this.listeners.delete(onChanges);
            }
        };
    }

    private setStatus(status: 'loading' | 'ready' | 'failed', note?: string): void {
        this.body.dataset['status'] = status;
        if (note !== undefined) this.body.dataset['note'] = note;
        else delete this.body.dataset['note'];
    }

    /** `keepalive` bodies are limited to 64 KiB, so the state, which can be larger, goes without it */
    private report(body: Record<string, unknown>): void {
        this.channel.report({ viewId: this.viewId, ...body });
    }

    /**
     * Posts to the runtime; the buffers in `transfer` move to it. The runtime in the page is handed a copy, as a frame's
     * is by postMessage: its store keeps the document it loads and merges later writes into it, which must not change
     * the host's document (`sentDocument`, against which the next revision is planned)
     */
    private post(message: Record<string, unknown>, transfer: Transferable[] = []): void {
        if (this.surface === 'page') {
            this.runtime?.handle(structuredClone({ v: PROTOCOL_VERSION, nonce: this.nonce, ...message }, { transfer }));
            return;
        }
        this.frame?.contentWindow?.postMessage({ v: PROTOCOL_VERSION, nonce: this.nonce, ...message }, { targetOrigin: this.runtimeOrigin, transfer });
    }

    /** A message of the server: the document, a command, a locale or theme, the app's deletion, a refused change */
    private onServerMessage(message: ServerMessage): void {
        if (!isRecord(message as unknown)) return;
        switch (message.type) {
            case 'app':
                if (!isAppMessage(message)) return;
                try {
                    this.store.write(this.namespace, 'document', { type: 'app', reason: 'attach', revision: message.revision, document: message.document, icons: message.icons });
                } catch {
                    // a full local store keeps the app working in memory; the document comes again with the next connection
                }
                this.drawnOver = undefined;
                this.onApp(message);
                // The editor laid over the page hears each document the server sends, with the part revision it is of
                window.dispatchEvent(new CustomEvent('stateui:document', { detail: { revision: message.revision, ...(typeof message.part === 'number' && { part: message.part }) } }));
                break;
            case 'command':
                this.onCommand(message);
                break;
            case 'locale':
                if (!isLanguageCode(message.locale)) break;
                this.localeBefore = this.locale;
                this.locale = message.locale;
                if (this.ready) this.post({ type: 'locale', locale: message.locale });
                this.liveChanged();
                break;
            case 'theme':
                if (message.kind === 'mode') this.mode = message.name;
                if (this.ready) this.postViewTheme(message.kind, message.name);
                break;
            case 'deleted':
                this.forget('This app was deleted');
                break;
            case 'grant':
                // The read grant of `/paths` the frame appends to the URLs it loads; the first came with the page
                if (typeof message.grant !== 'string') break;
                this.body.dataset['grant'] = message.grant;
                if (this.loaded) this.post({ type: 'grant', grant: message.grant });
                break;
            case 'rejected':
                if (this.loaded) this.post({ type: 'event', name: 'sync.rejected', payload: { path: message.path, reason: message.reason, ...(message.code === undefined ? {} : { code: message.code }) } });
                break;
        }
    }

    /** Stops syncing, deletes what this browser keeps of the app, removes the frame and says why */
    private forget(note: string): void {
        this.client?.stop();
        forgetNamespace(this.store, this.namespace);
        this.setStatus('failed', note);
        this.frame?.remove();
        this.frame = undefined;
        this.unmount();
    }

    /**
     * The requests the sync client knows changed: the runtime gets them all at `$.runtime.requests`, and each of this
     * view's own that is new and pending raises `sync.requested`, so the app says it was sent for approval. A list that
     * comes before the client is online is a welcome's: those were made in an earlier session and raise nothing
     */
    private onRequests(requests: readonly SyncRequest[]): void {
        this.ownRequests = requests;
        this.publishRequests(newRequests(requests, this.announced, this.syncStatus.status !== 'online'));
    }

    /** The instance's shared bindings' requests changed: listed beside the app's own, announced as those are */
    private onBoundRequests(requests: readonly SyncRequest[]): void {
        this.boundRequests = requests;
        const welcome = this.boundWelcome;
        this.boundWelcome = false;
        this.publishRequests(newRequests(requests, this.announced, welcome));
    }

    private publishRequests(fresh: readonly { id: string; path: string }[]): void {
        this.requests = requestEntries([...this.ownRequests, ...this.boundRequests]);
        if (this.loaded) this.post({ type: 'write', writes: [{ path: '$.runtime.requests', value: this.requests }] });
        for (const payload of fresh) {
            if (this.loaded) this.post({ type: 'event', name: 'sync.requested', payload });
        }
    }

    /**
     * A `request.*` command of the app: the sync client sends the decision on a request of the app's namespace, or
     * drops it while offline; one of a shared binding goes to the server as `sync.decide`
     */
    private onDecide(message: Record<string, unknown>): void {
        const id = message['id'];
        if (this.client === undefined || typeof id !== 'string') return;
        const note = typeof message['note'] === 'string' ? message['note'] : undefined;
        const action = message['action'];
        if (action !== 'approve' && action !== 'reject' && action !== 'withdraw') return;
        if (!this.ownRequests.some((request) => request.id === id)) {
            this.client.emit(BOUND_DECIDE, { action, id, ...(note === undefined ? {} : { note }) });
            return;
        }
        if (action === 'approve') this.client.approve(id);
        else if (action === 'reject') this.client.reject(id, note);
        else this.client.withdraw(id);
    }

    /** What the person may change of the shared bindings, written to the runtime at `$.runtime.access` */
    private onAccess(value: unknown): void {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) return;
        const { write, bound } = value as { write?: unknown; bound?: unknown };
        const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((each): each is string => typeof each === 'string') : []);
        this.access = { write: strings(write), bound: strings(bound) };
        if (this.loaded) this.post({ type: 'write', writes: [{ path: '$.runtime.access', value: this.access }] });
    }

    private onSyncStatus(report: SyncStatusReport): void {
        // On going online the server is asked for the bindings' requests, which it sends only as they change
        if (report.status === 'online' && this.syncStatus.status !== 'online') {
            this.boundWelcome = true;
            this.client?.emit(BOUND_REQUESTS);
            this.client?.emit(BOUND_ACCESS);
        }
        this.syncStatus = { mode: 'full', status: report.status, waiting: report.waiting };
        this.channel.status?.(report.status);
        this.settleGate.update(report.status, report.waiting);
        this.body.dataset['sync'] = report.status;
        if (this.loaded) this.post({ type: 'write', writes: [{ path: '$.runtime.sync', value: this.syncStatus }] });
    }

    /** Makes the frame, or in the page the runtime on its element: the attached one, else `[data-app-frame]` */
    private ensureFrame(): void {
        if (this.surface === 'page') {
            const page = stateuiPage();
            const holder = this.holder ?? this.body.querySelector('[data-app-frame]') ?? undefined;
            if (this.runtime !== undefined || page === undefined || holder === undefined) return;
            this.holder = holder;
            // A message of the runtime is handled after the one it answers, as a frame's would be
            // The live app opens no app of the page's: an embeddedApp in it is refused here, so its request never reaches the
            // page's own mount around it (a page of the site, or the live app itself, which only one place may hold)
            this.runtime = page.createRuntime({ host: holder, nonce: this.nonce, post: (message) => queueMicrotask(() => this.onRuntimeData(message)), apps: NO_APPS });
            this.frameLoaded = true;
            return;
        }
        if (this.frame !== undefined) return;
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
        // A slide deck fills the screen from inside the frame
        frame.allow = 'fullscreen';
        frame.title = 'App';
        // Nothing shows until the app is mounted with its theme and language: no blank page, no light flash before dark
        frame.style.visibility = 'hidden';
        frame.addEventListener('load', () => {
            this.frameLoaded = true;
            if (this.app !== undefined) this.sendLoad();
        });
        frame.src = `${this.runtimeUrl}#${this.nonce}`;
        // A page that lays the frame out itself, such as a canvas, marks where it goes with `data-app-frame`
        (this.body.querySelector<HTMLElement>('[data-app-frame]') ?? this.body).append(frame);
        this.frame = frame;
    }

    private onApp(app: AppMessage): void {
        const previous = this.app;
        this.app = app;
        this.liveChanged();
        for (const listener of [...this.documentListeners]) listener(app.document as Json);
        this.client?.setPaths(markedPaths(app.document));
        this.ensureFrame();
        if (!this.frameLoaded) return;
        if (!this.loaded || this.sentDocument === undefined || previous === undefined) {
            this.sendLoad();
            return;
        }
        const plan = planDocumentUpdate(this.sentDocument, app.document);
        if (plan === 'load') {
            this.sendLoad();
            return;
        }
        if (plan !== 'none') {
            this.load++;
            const icons = iconsMessage(app.icons, this.sentIcons);
            this.post({ type: 'write', writes: plan, ...(icons !== undefined && { icons }) });
            Object.keys(app.icons).forEach((name) => this.sentIcons.add(name));
        }
        this.sentDocument = app.document;
        this.markRendered(app.revision);
    }

    /** Shows a synced state: as writes once the frame has a load, else it goes into the next load */
    private showState(synced: ViewState): void {
        this.synced = synced;
        if (!this.loaded || this.app === undefined) return;
        // The first instance after a load that opened a screen asked for: laid again, so the asked screen wins over the stored route
        if (this.instance && this.openWaits) {
            this.sendLoad();
            return;
        }
        // A change of the mounts themselves (added, removed, reordered) lays the app again; what they hold is shown as writes
        // compared as text: the same mounts in a new order are a change
        if (this.instance && JSON.stringify(this.mountsShown) !== JSON.stringify(synced.mounts)) {
            this.sendLoad();
            return;
        }
        const next = this.instance ? composed(synced) : synced;
        const writes: PathWrite[] = [];
        const ok =
            diffComplete('$.data', this.shown.data, next.data, writes) &&
            diffArticulation('$.app', this.shown.app, next.app, this.expanded().app, writes) &&
            this.diffScreens(next, writes);
        // A change of the org's defaults is laid again under the instance: the app loads again over them
        if (!ok || (this.instance && !deepEqual(this.shown.defaults, next.defaults))) {
            this.sendLoad();
            return;
        }
        const moved = this.instance && !deepEqual(this.shown.route, next.route) && isRecord(next.route) && typeof next.route['screen'] === 'string';
        if (this.instance) themeWrites(this.shown.theme, next.theme, writes);
        // The view states are never changed in place (applyTo copies on write): shown shares what did not change
        this.shown = next;
        if (writes.length > 0) this.post({ type: 'write', writes });
        if (this.windows.size > 0) this.refillWindows();
        // The runtime protects $.route: a route another view moved is followed with navigate
        if (moved && isRecord(next.route)) {
            const params = next.route['params'];
            this.post({ type: 'command', target: next.route['screen'] as string, command: 'navigate', ...(params !== undefined && { value: params }) });
        }
    }

    /**
     * The app node and each screen root of the document with its composed parts expanded, as the frame holds them; kept
     * for the document it was made from
     */
    private expanded(): { app: unknown; screens: Record<string, unknown> } {
        const document = this.app?.document;
        if (this.expandedOf?.document === document && this.expandedOf !== undefined) return this.expandedOf.trees;
        const composed = isRecord(document?.['composed']) ? document['composed'] : {};
        const screens: Record<string, unknown> = {};
        if (isRecord(document?.['screens'])) {
            for (const [name, screen] of Object.entries(document['screens'])) if (isRecord(screen)) screens[name] = expandComposed(screen['root'], composed);
        }
        const trees = { app: expandComposed(document?.['app'], composed), screens };
        this.expandedOf = { document, trees };
        return trees;
    }

    /** The writes of each screen's articulation, against the screen's root in the document; false when one needs a load */
    private diffScreens(next: ViewState, writes: PathWrite[]): boolean {
        if (!this.instance) return true;
        const screens = this.expanded().screens;
        for (const name of new Set([...Object.keys(this.shown.screens), ...Object.keys(next.screens)])) {
            if (!(name in screens) || !SEGMENT.test(name)) continue;
            const before = this.shown.screens[name] ?? {};
            const after = next.screens[name] ?? {};
            if (!diffArticulation(`$.screens.${name}`, before, after, screens[name], writes)) return false;
        }
        return true;
    }

    private sendLoad(): void {
        const app = this.app;
        if (app === undefined || !this.frameLoaded) return;
        const icons = iconsMessage(app.icons, new Set());
        const documentData = app.document['data'];
        this.shown = this.synced !== undefined ? copy(this.instance ? composed(this.synced) : this.synced) : { data: isRecord(documentData) ? copy(documentData) : {}, app: {}, screens: {} };
        this.mountsShown = this.synced?.mounts === undefined ? undefined : copy(this.synced.mounts);
        const mounts = this.synced !== undefined && this.instance ? mountsOf(this.synced).layers : [];
        this.ready = false;
        this.load++;
        this.setStatus('loading');
        // The mode, the language and the screen to open go with the document, so the first frame painted shows them
        // The screen asked for waits for the person's instance: a load before it arrives is laid again with its route
        const at = this.openAt;
        this.openWaits = this.instance && this.synced === undefined && at !== undefined;
        if (!this.openWaits) this.openAt = undefined;
        const paths = pathsSource(this.body.dataset['paths'], this.body.dataset['grant'], window.location.href);
        // The windows of the frame before this load are gone with it
        this.windows.clear();
        // The person's settings sit under their instance of the app: a mode or motion chosen inside it wins there
        const active: Record<string, string> = {};
        // The theme first: the overlays after it are looked up in it
        if (this.shownTheme !== undefined) active['theme'] = this.shownTheme;
        if (this.mode !== undefined && (this.modeAsked || !this.instanceChose('mode'))) active['mode'] = this.mode;
        if (this.motion !== undefined && !this.instanceChose('motion')) active['motion'] = this.motion;
        this.post({
            type: 'load',
            document: this.synced !== undefined ? syncedData(app.document, this.synced.data) : app.document,
            mode: 'full',
            ...(this.synced !== undefined && (this.instance ? { instance: this.instanceOf(this.synced) } : { state: { data: this.synced.data, app: this.synced.app } })),
            ...(this.synced !== undefined && this.instance && isRecord(this.synced.defaults) && { defaults: defaultsLayer(this.synced.defaults) }),
            ...(mounts.length > 0 && { mounts }),
            ...(icons !== undefined && { icons }),
            ...(this.chunk3d !== undefined && { chunks: { '3d': this.chunk3d } }),
            ...(this.hostKeys.length > 0 && { keys: this.hostKeys }),
            ...(Object.keys(active).length > 0 && { active }),
            ...(this.locale !== undefined && { locale: this.locale }),
            ...(at !== undefined && { open: at }),
            ...(paths !== undefined && { paths }),
            // The app in the page relays its primitives to the edge under its id; a frame calls no route
            ...(this.surface === 'page' && this.appId !== '' && { hardIp: { appId: this.appId, ...(this.connections.length > 0 && { connections: this.connections }) } })
        });
        this.post({
            type: 'write',
            writes: [{ path: '$.runtime.sync', value: this.syncStatus }, { path: '$.runtime.requests', value: this.requests }, ...(this.access === undefined ? [] : [{ path: '$.runtime.access', value: this.access }]), ...(this.me === undefined ? [] : [{ path: '$.runtime.me', value: { ...this.me } }])]
        });
        this.loaded = true;
        this.sentDocument = app.document;
        this.sentIcons.clear();
        Object.keys(app.icons).forEach((name) => this.sentIcons.add(name));
        this.revision = app.revision;
    }

    /** The synced state as the runtime's `instance`: the app node, the screens, the data and the route */
    private instanceOf(state: ViewState): JsonRecord {
        return {
            app: state.app,
            screens: state.screens,
            data: state.data,
            ...(isRecord(state.route) && { route: state.route }),
            ...(isRecord(state.theme) && { theme: state.theme })
        };
    }

    private markRendered(revision: number): void {
        this.revision = revision;
        this.body.dataset['revision'] = String(revision);
        // a view the server attached again after a reconnect counts as rendered only once it says ready
        this.report({ ...renderedReport(this.ready, revision, this.load) });
    }

    private onCommand(command: Extract<ServerMessage, { type: 'command' }>): void {
        if (Date.parse(command.expiresAt) <= Date.now()) return;
        if (!this.ready) {
            this.queuedCommands.push(command);
            return;
        }
        this.sendCommand(command);
    }

    private sendCommand(command: Extract<ServerMessage, { type: 'command' }>): void {
        // A navigate target is a screen name, not a path
        const target = command.command === 'navigate' || command.target.startsWith('$.') ? command.target : `$.${command.target}`;
        this.post({ type: 'command', target, command: command.command, ...(command.value !== undefined && { value: command.value }) });
    }

    private onRuntimeMessage(event: MessageEvent<unknown>): void {
        if (this.frame === undefined || event.source !== this.frame.contentWindow || event.origin !== this.runtimeOrigin) return;
        this.onRuntimeData(event.data);
    }

    /** A message of the runtime, from its frame or from the runtime in the page */
    private onRuntimeData(data: unknown): void {
        const message = data as RuntimeMessage;
        if (!isRecord(message) || message['v'] !== PROTOCOL_VERSION || message['nonce'] !== this.nonce) return;
        switch (message['type']) {
            case 'ready':
                this.onReady();
                break;
            case 'change':
                this.onChange(message['change']);
                break;
            case 'decide':
                this.onDecide(message);
                break;
            case 'history':
                // undo or redo of the person's instance; dropped while offline, as the client refuses it
                if (message['step'] === 'undo') this.client?.undo();
                else if (message['step'] === 'redo') this.client?.redo();
                break;
            case 'raised': {
                const report = raisedOf(message);
                if (report !== undefined) {
                    this.channel.event(`${report.id}.${report.event}`, report as unknown as Json);
                    window.dispatchEvent(new CustomEvent('stateui:raised', { detail: report }));
                    this.attached?.onRaised(report);
                }
                break;
            }
            case 'key':
                if (typeof message['key'] === 'string' && this.hostKeys.includes(message['key'])) window.dispatchEvent(new CustomEvent('stateui:key', { detail: { key: message['key'] } }));
                break;
            case 'inspected':
                if (typeof message['id'] === 'number') this.inspections.get(message['id'])?.({ ...message } as JsonRecord);
                break;
            case 'watched':
                this.measurer?.();
                break;
            case 'error':
                if (Array.isArray(message['errors'])) this.onRuntimeErrors(message['errors']);
                break;
            case 'upload':
                this.onUpload(message);
                break;
            case 'uploadCancel':
                if (typeof message['requestId'] === 'number') this.channel.cancelUpload(message['requestId']);
                break;
            case 'mediaWindow':
                this.onMediaWindow(message);
                break;
            case 'mediaWindowClose':
                if (typeof message['path'] === 'string') this.windows.delete(message['path']);
                break;
            case 'fileExport':
                this.onFileExport(message);
                break;
            default:
                break;
        }
    }

    /**
     * The runtime's errors, reported for this load. `SUI-LOCALE-UNKNOWN` answers this view's own choice of language, not
     * the app: the view goes back to the language the runtime shows (the one before, after a refused `locale` message;
     * the app's own, after a refused load) and does not report it
     */
    private onRuntimeErrors(errors: readonly unknown[]): void {
        const appErrors = errors.filter((error) => !(isRecord(error) && error['code'] === LOCALE_UNKNOWN));
        if (appErrors.length < errors.length) {
            this.locale = this.ready ? this.localeBefore : undefined;
            this.liveChanged();
        }
        if (appErrors.length > 0) this.report({ type: 'errors', errors: appErrors, revision: this.revision, load: this.load });
    }

    /** Moves the frame to a screen: at once when the app is ready, else once it is (as `?screen=` does) */
    navigate(screen: string, params?: Json): void {
        if (this.ready) this.post({ type: 'command', target: screen, command: 'navigate', ...(params !== undefined && { value: params }) });
        else this.openAt = { screen, ...(params !== undefined && { params }) };
    }

    /**
     * Shows the app in another language, as the server's `locale` message does: posted to the runtime when it is ready,
     * else held and sent with the next load. Nothing is synced. Text that is not a language code is ignored
     */
    view(change: { readonly locale?: string; readonly mode?: string; readonly motion?: string; readonly theme?: string }): void {
        if (change.locale !== undefined) this.onServerMessage({ type: 'locale', locale: change.locale });
        if (change.theme !== undefined) {
            this.shownTheme = change.theme;
            if (this.ready) this.postViewTheme('theme', change.theme);
        }
        if (change.mode !== undefined && !this.modeAsked) {
            this.mode = change.mode;
            if (this.ready && !this.instanceChose('mode')) this.postViewTheme('mode', change.mode);
        }
        if (change.motion !== undefined) {
            this.motion = change.motion;
            if (this.ready && !this.instanceChose('motion')) this.postViewTheme('motion', change.motion);
        }
    }

    /** True when the person chose an overlay of this kind inside the app: their synced instance holds it */
    private instanceChose(kind: string): boolean {
        const theme = this.synced?.theme;
        return this.instance && isRecord(theme) && isRecord(theme['active']) && typeof theme['active'][kind] === 'string';
    }

    /**
     * A copy of what the frame shows: the document, the synced data and route, and the language the view asked for and
     * the runtime did not refuse; undefined before there is a document
     */
    /**
     * Shows a document drawn ahead of the server's (an editor's write, before it is confirmed) as the frame's writes,
     * keeping the server's to show again if the write is refused. The snapshot keeps the server's part revision, so
     * the editor's reads wait for the server's own document once the write moved the revision on
     */
    draw(document: JsonRecord): void {
        const app = this.app;
        if (app === undefined) return;
        this.drawnOver ??= app;
        this.onApp({ ...app, document } as AppMessage);
    }

    /** Shows the server's document again after a drawn one (`draw`) whose write was refused */
    undraw(): void {
        const before = this.drawnOver;
        if (before === undefined) return;
        this.drawnOver = undefined;
        this.onApp(before);
    }

    /**
     * Hears what the live app shows (`LiveShown`): now when there is a document, and with each document (the server's,
     * one drawn ahead, the server's again), language and screen after. Returns the stop
     */
    onLive(listener: (shown: LiveShown) => void): () => void {
        this.liveListeners.add(listener);
        const shown = this.liveShown();
        if (shown !== undefined) listener(shown);
        return () => this.liveListeners.delete(listener);
    }

    private liveChanged(): void {
        if (this.liveListeners.size === 0) return;
        const shown = this.liveShown();
        if (shown === undefined) return;
        for (const listener of [...this.liveListeners]) listener(shown);
    }

    private liveShown(): LiveShown | undefined {
        const app = this.app;
        if (app === undefined) return undefined;
        const route = (this.synced ?? this.shown).route;
        const screen = this.runtime?.app()?.visibleScreen() ?? (isRecord(route) && typeof route['screen'] === 'string' ? route['screen'] : null);
        const base = typeof app.document['locale'] === 'string' && app.document['locale'] !== '' ? app.document['locale'] : 'en';
        return {
            document: copy(app.document),
            revision: app.revision,
            ...(typeof app.part === 'number' && { part: app.part }),
            base,
            ...(this.locale !== undefined && this.locale !== base && { locale: this.locale }),
            screen,
            drawn: this.drawnOver !== undefined
        };
    }

    snapshot(): { document: JsonRecord; icons?: Record<string, string>; revision: number; part?: number; data: JsonRecord; route?: Json; locale?: string } | undefined {
        const app = this.app;
        if (app === undefined) return undefined;
        const state = this.synced ?? this.shown;
        return {
            document: copy(app.document),
            ...(app.icons !== undefined && { icons: copy(app.icons) }),
            revision: app.revision,
            ...(typeof app.part === 'number' && { part: app.part }),
            data: copy(state.data),
            ...(state.route !== undefined && { route: copy(state.route) }),
            ...(this.locale !== undefined && { locale: this.locale })
        };
    }

    private onReady(): void {
        this.ready = true;
        // A new runtime knows nothing of what the attached embeddedApp measures: ask it to watch again
        if (this.measurer !== undefined) {
            this.post({ type: 'watch', paths: this.measuredPaths });
            this.measurer();
        }
        this.body.dataset['revision'] = String(this.revision);
        this.setStatus('ready');
        if (this.frame !== undefined) this.frame.style.visibility = '';
        this.watchRoute();
        this.liveChanged();
        if (this.surface === 'page') {
            for (const waiter of this.mountWaiters.splice(0)) waiter();
            // Each mount has a store of its own: a page whose previews follow the live app opens them again
            window.dispatchEvent(new CustomEvent('stateui:ready'));
        }
        for (const command of this.queuedCommands.splice(0)) {
            if (Date.parse(command.expiresAt) > Date.now()) this.sendCommand(command);
        }
        this.report({ type: 'ready', revision: this.revision, load: this.load });
    }

    /**
     * Mounts the live app on `element`, a node of the page (an `embeddedApp`'s element), on `request.screen`; page
     * surface only. A mount elsewhere is disposed first, and the app loads again from the synced state. The reports of
     * its nodes with an `@id` and the screens it moves to itself go to the request as well. Disposing it unmounts the app; the view keeps
     * syncing, and the next `attach` shows it again
     */
    attach(element: Element, request: AttachRequest): EmbeddedApp {
        if (this.surface !== 'page') throw new Error(`The app ${this.appId} runs in a frame and cannot be attached`);
        this.unmount();
        this.holder = element;
        this.attached = request;
        if (request.screen !== undefined) this.openAt = { screen: request.screen };
        this.ensureFrame();
        if (this.app !== undefined) this.sendLoad();
        return {
            navigate: (screen) => {
                this.navigate(screen);
                return undefined;
            },
            // A copy: the follower writes it into a store, which merges the next revision into the object it was
            // given; the host's own document is what the next revision is planned against
            document: (changed) => {
                const listener = (document: Json): void => {
                    if (this.attached === request) changed(copy(document) as never);
                };
                this.documentListeners.add(listener);
                if (this.app !== undefined) listener(this.app.document as Json);
                return () => this.documentListeners.delete(listener);
            },
            measure: (paths, report) => this.measure(paths, report),
            dispose: () => {
                if (this.attached !== request) return;
                this.measure([], () => undefined);
                this.unmount();
                this.holder = undefined;
                this.attached = undefined;
            }
        };
    }

    /** The store of the app mounted in the page, which previews of it follow; undefined in a frame or before a load */
    liveStore(): OpenedApp['follows'] {
        return this.runtime?.app()?.store;
    }

    /** The store of the app mounted in the page, once it is: now when it is ready, else at its next ready */
    mountedStore(): Promise<OpenedApp['follows']> {
        if (this.ready && this.runtime?.app()?.store !== undefined) return Promise.resolve(this.liveStore());
        return new Promise((resolve) => this.mountWaiters.push(() => resolve(this.liveStore())));
    }

    /** Disposes the runtime in the page; the next `ensureFrame` makes a new one, which a load then fills */
    private unmount(): void {
        this.routeWatch?.();
        this.routeWatch = undefined;
        if (this.runtime === undefined) return;
        this.runtime.dispose();
        this.runtime = undefined;
        this.frameLoaded = false;
        this.loaded = false;
        this.ready = false;
    }

    /** Tells the attached request the screen the app shows whenever the app moves itself */
    private watchRoute(): void {
        this.routeWatch?.();
        this.routeWatch = undefined;
        const app = this.runtime?.app();
        const store = app?.store;
        const request = this.attached;
        if (app === undefined || store === undefined || request === undefined) return;
        let shown = app.visibleScreen();
        const moved = (): void => {
            const screen = app.visibleScreen();
            if (screen === undefined || screen === shown) return;
            shown = screen;
            request.onNavigate(screen);
            this.liveChanged();
        };
        store.on(ROUTE_PATHS, moved);
        this.routeWatch = () => store.off(ROUTE_PATHS, moved);
    }

    /** A change the user made in the frame: what is synced goes to the sync client, which sends it or keeps it for later */
    private onChange(change: unknown): void {
        if (!isRecord(change) || typeof change['path'] !== 'string') return;
        const op = change['op'];
        if (op !== 'set' && op !== 'replace' && op !== 'merge' && op !== 'delete') return;
        const value = change['value'];
        if (value !== undefined && !isJson(value)) return;
        if (this.isViewTheme(change['path'], value)) return;
        let synced = toSyncedChange(change['path'], op, value, this.instance);
        if (synced === undefined) return;
        // A change goes to the layer that wins at its path: the instance, a mount that takes writes, or a read-only mount
        const mounts = this.instance && this.synced !== undefined ? mountsOf(this.synced) : undefined;
        const layer = mounts === undefined || mounts.layers.length === 0 ? OWN_MOUNT : mountOf(synced.path, mounts.layers);
        if (layer !== OWN_MOUNT && mounts !== undefined) {
            const mount = mounts.layers[layer] as { path: string };
            if (mounts.writes[layer] !== true) {
                // refused: the frame shows the mount's value again
                const shown = valueAt(this.shown, synced.path);
                if (shown === undefined) this.sendLoad();
                else this.post({ type: 'write', writes: [{ path: synced.path, value: shown }] });
                return;
            }
            this.shown = applyTo(this.shown, synced.path, synced.op, synced.value);
            synced = { ...synced, path: `$.mounted.${mounts.keys[layer] as string}${synced.path.slice(mount.path.length)}` };
        } else this.shown = applyTo(this.shown, synced.path, synced.op, synced.value);
        if (this.synced !== undefined) this.synced = applyTo(this.synced, synced.path, synced.op, synced.value);
        const local: LocalChange = { id: randomId(), ...synced };
        for (const listener of [...this.listeners]) listener([local]);
        changed(synced.path, synced.value, 'user');
    }

    /**
     * Follows where some nodes of the app are (`EmbeddedApp.measure`): the runtime's `watch` says when they move, and
     * each time their descriptions are asked for and reported, every rect in the app's own pixels. An empty list stops
     */
    private measure(paths: readonly string[], report: (nodes: readonly InspectedNode[]) => void): () => void {
        const asked = paths.slice();
        let asking = false;
        let again = false;
        const ask = (): void => {
            if (asking) {
                again = true;
                return;
            }
            asking = true;
            void this.inspect({ paths: asked }).then((answer) => {
                asking = false;
                if (this.measurer !== measurer) return;
                if (answer !== undefined && Array.isArray(answer['nodes'])) report(answer['nodes'] as unknown as InspectedNode[]);
                if (again) {
                    again = false;
                    ask();
                }
            });
        };
        const measurer = asked.length === 0 ? undefined : ask;
        this.measurer = measurer;
        this.measuredPaths = asked;
        if (this.ready) this.post({ type: 'watch', paths: asked });
        return () => {
            if (this.measurer !== measurer) return;
            this.measurer = undefined;
            if (this.ready) this.post({ type: 'watch', paths: [] });
        };
    }

    /** Asks the frame about its nodes; undefined when it is not loaded or does not answer in time */
    inspect(query: { at: { x: number; y: number } } | { paths: string[] }): Promise<JsonRecord | undefined> {
        if (!this.ready) return Promise.resolve(undefined);
        const id = ++this.inspection;
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.inspections.delete(id);
                resolve(undefined);
            }, INSPECT_TIMEOUT_MS);
            this.inspections.set(id, (answer) => {
                clearTimeout(timer);
                this.inspections.delete(id);
                resolve(answer);
            });
            this.post({ type: 'inspect', id, ...query });
        });
    }

    /** Applies an overlay in this view only: the change it causes is not synced */
    private postViewTheme(kind: string, name: string): void {
        this.viewThemes.set(kind, name);
        this.post({ type: 'theme', kind, name });
    }

    /** True for the change a view-only overlay caused (and forgets it); any other change of that kind clears it */
    private isViewTheme(path: string, value: unknown): boolean {
        const match = /^\$\.theme\.active\.([^.]+)$/.exec(path);
        const kind = match?.[1];
        if (kind === undefined || !this.viewThemes.has(kind)) return false;
        const expected = this.viewThemes.get(kind);
        this.viewThemes.delete(kind);
        return value === expected;
    }

    /**
     * A component uploads a file to a state path of the view's instance: posted to that path's `/paths` URL once the
     * frame's changes before it are acknowledged, answered with `uploadProgress` and `uploaded`. The server checks the
     * type by the bytes; the host only refuses what is too large
     */
    private onUpload(message: RuntimeMessage): void {
        const requestId = message['requestId'];
        const path = message['path'];
        const name = message['name'];
        const size = message['size'];
        const mediaType = message['mediaType'];
        const data = message['data'];
        if (typeof requestId !== 'number' || typeof path !== 'string' || typeof name !== 'string' || typeof size !== 'number' || typeof mediaType !== 'string') return;
        if (!(data instanceof ArrayBuffer)) return;
        if (size > MAX_UPLOAD_BYTES) {
            this.uploadFailed(requestId, 'too_large', 'The file is larger than 100 MiB');
            return;
        }
        const bare = (mediaType.split(';')[0] ?? '').trim().toLowerCase();
        void this.settleGate
            .settled()
            .then(() => this.channel.upload(requestId, { path, name, type: bare, data }, (loaded, total) => this.post({ type: 'uploadProgress', requestId, loaded, total })))
            .then((outcome) => {
                if (outcome === undefined) return;
                if (outcome.ok) this.post({ type: 'uploaded', requestId, ok: true, path: outcome.path, record: outcome.record });
                else this.uploadFailed(requestId, outcome.code, outcome.message);
            });
    }

    /**
     * A component opens a window over the segments of a record (`<record>.segments`): the page fetches the referenced
     * pieces in it and writes their text to the frame, then answers `mediaWindowed`. The runtime sends the union of its
     * windows over a path, so a new range replaces the one before
     */
    private onMediaWindow(message: RuntimeMessage): void {
        const requestId = message['requestId'];
        const path = message['path'];
        const from = message['from'];
        const count = message['count'];
        if (typeof requestId !== 'number' || typeof path !== 'string' || !path.endsWith('.segments')) return;
        if (typeof from !== 'string' || !SEGMENT_KEY.test(from) || typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > MAX_WINDOW_SEGMENTS) return;
        const open = this.windows.get(path);
        if (open === undefined) this.windows.set(path, { from, count, filled: new Map(), filling: false, again: false });
        else {
            open.from = from;
            open.count = count;
        }
        void this.fillWindow(path).then((outcome) => {
            if (outcome.ok) this.post({ type: 'mediaWindowed', requestId, ok: true });
            else this.post({ type: 'mediaWindowed', requestId, ok: false, code: outcome.code, message: outcome.message });
        });
    }

    /**
     * Fills the referenced pieces of an open window the frame does not have yet, by their reference: each piece's text in
     * its own `write`. A fill asked for while one runs runs again after it
     */
    private async fillWindow(path: string): Promise<MediaWindowOutcome> {
        const open = this.windows.get(path);
        if (open === undefined) return { ok: true, writes: [] };
        if (open.filling) {
            open.again = true;
            return { ok: true, writes: [] };
        }
        const recordPath = path.slice(0, -'.segments'.length);
        // An asset's record (a model's or texture's file) is the document's, read from `/assets`; any other is the view's state
        const asset = assetRecord(this.app?.document['assets'], recordPath);
        const pieces = mediaPieces(asset === undefined ? stateValueAt(this.shown, recordPath) : asset.record);
        if (pieces === undefined) return { ok: false, code: 'not_found', message: 'No record is at this path' };
        const wanted = windowPieces(pieces, open.from, open.count).filter((piece) => open.filled.get(piece.key) !== piece.hash);
        if (wanted.length === 0) return { ok: true, writes: [] };
        open.filling = true;
        const outcome = await this.channel.fillWindow(recordPath, wanted, asset?.url);
        open.filling = false;
        if (this.windows.get(path) !== open) return outcome;
        if (outcome.ok) {
            for (const piece of wanted) open.filled.set(piece.key, piece.hash ?? '');
            for (const write of outcome.writes) this.post({ type: 'write', writes: [write] });
        }
        if (open.again) {
            open.again = false;
            void this.fillWindow(path);
        }
        return outcome;
    }

    /** After a synced state is shown: the open windows take the segments appended or replaced in them */
    private refillWindows(): void {
        for (const path of this.windows.keys()) void this.fillWindow(path);
    }

    /**
     * A grid asks for its records as a CSV file: the server builds it from the person's own instance and the page saves
     * it (the frame cannot download), answered with `fileExported`. It waits until the frame's changes before it are
     * acknowledged, so an edit made just before is in the file
     */
    private onFileExport(message: RuntimeMessage): void {
        const requestId = message['requestId'];
        if (typeof requestId !== 'number') return;
        void this.settleGate.settled().then(() => this.channel.exportFile({ source: message['source'], name: message['name'], request: message['request'] })).then((outcome) => {
            this.post({ type: 'fileExported', requestId, ...outcome });
        });
    }

    private uploadFailed(requestId: number, code: string, message: string): void {
        this.post({ type: 'uploaded', requestId, ok: false, code, message });
    }
}

/** Raises a change of the synced state on the page, for an editor that shows the state as it changes */
function changed(path: string, value: Json | undefined, origin: 'user' | 'server'): void {
    window.dispatchEvent(new CustomEvent('stateui:change', { detail: { path, value, origin } }));
}

/**
 * A runtime frame the page drives alone: loaded in `standalone` mode with a document the page gives, it takes the
 * page's writes and commands and raises the reports of its nodes with an `@id` on its element. Nothing of it is synced or stored
 */
/** What `stateuiHost.mount` puts in an element: a document, its icons, the chords the page takes, and where it runs */
interface PanelApp {
    readonly document: JsonRecord;
    readonly icons?: Record<string, string>;
    readonly keys?: string[];
    /**
     * True: the panel runs in the page, on an element, rather than in a frame from the runtime origin (the page
     * surface only; elsewhere it is a frame). Its `embeddedApp` nodes reach the page's app host (`apps`)
     */
    readonly inPage?: boolean;
    /** True: the panel's element in the page takes the whole of `element` and scrolls (a site page in an `embeddedApp`) */
    readonly fill?: boolean;
    /**
     * True: the panel is the page itself, so it has the window (the runtime's `window`): its `navigate` to a `/…` page
     * of the origin loads that page or opens it in a new tab, and its browser effects write the clipboard and keep values
     * in this browser. In the page only; any other panel has none of these
     */
    readonly window?: boolean;
    /** The page's name, with `window`: the values it keeps in this browser are its own, apart from other pages' */
    readonly kept?: string;
}

/** The panel `stateuiHost.mount` returns, and a site page's provider is handed */
interface Panel {
    /**
     * Writes paths of the app's state; with `logic`, in an app that is the page itself, its logic runs on them as on a
     * user's; with `icons`, the path data (`d`) of icons by name the written data names, which the core set lacks
     */
    write(writes: PathWrite[], options?: { readonly logic?: boolean; readonly icons?: Record<string, string> }): void;
    command(target: string, command: string, value?: Json): void;
    inspect(query: { at: { x: number; y: number } } | { paths: string[] }): Promise<JsonRecord | undefined>;
    watch(paths: string[], listener: (nodes: { path: string; rect: JsonRecord }[], floating: JsonRecord[]) => void): void;
    view(change: { locale?: string; mode?: string; motion?: string }): void;
    frame(): HTMLElement;
    /** Raises an app event in the panel's app (`message.<name>`), as the runtime's `event` message does */
    event(name: string, payload: Json): void;
    /** A copy of a value of the panel's state, for a panel in the page (`inPage`); undefined in a frame or before it is mounted */
    read(path: string): Json | undefined;
    dispose(): void;
}

/** The page's own pages, by name, that its `embeddedApp` nodes open (`stateuiHost.pages`) */
interface SitePages {
    /** The page's document, icons and title; undefined when the name is not one of the site's pages */
    open(name: string): Promise<PanelApp & { readonly title?: string }> | undefined;
    /** Called with the panel of a page once it is mounted, and the element it is in */
    mounted?(name: string, panel: Panel, element: HTMLElement): void;
    /** Called when the page's `embeddedApp` lets it go, with the panel it was handed */
    disposed?(name: string, panel: Panel): void;
}

class PageView {
    private readonly nonce = createNonce();
    /** The frame from the runtime origin; undefined in the page */
    private readonly frame: HTMLIFrameElement | undefined;
    /** The frame, or in the page the element the runtime is mounted on */
    private readonly holder: HTMLElement;
    /** The runtime in the page (`inPage`); undefined for a frame */
    private readonly runtime: RuntimeCore | undefined;
    private readonly keys: ((event: KeyboardEvent) => void) | undefined;
    private ready = false;
    private readonly queued: Record<string, unknown>[] = [];
    private readonly listener = (event: MessageEvent<unknown>): void => this.onMessage(event);
    private readonly inspections = new Map<number, (answer: JsonRecord | undefined) => void>();
    private inspection = 0;
    private watcher: ((nodes: { path: string; rect: JsonRecord }[], floating: JsonRecord[]) => void) | undefined;

    constructor(
        private readonly element: HTMLElement,
        private readonly runtimeUrl: string,
        private readonly runtimeOrigin: string,
        app: PanelApp,
        title: string,
        apps: AppHost,
        live?: (request: Record<string, Json>) => Promise<Json>
    ) {
        const page = app.inPage === true ? stateuiPage() : undefined;
        if (page !== undefined) {
            // In the page: the runtime on an element of its own, its messages handed over by call as a frame's are posted
            const holder = document.createElement('div');
            holder.className = 'stateui-panel';
            // An attached site page fills its embeddedApp's frame, which page CSS does not reach; a scrollbar takes room only
            // when the page overflows, so a page that fits (the editor's board) reaches the frame's far edge
            if (app.fill === true) holder.style.cssText = 'block-size: 100%; overflow: auto;';
            holder.setAttribute('role', 'region');
            holder.setAttribute('aria-label', title);
            element.append(holder);
            this.holder = holder;
            this.frame = undefined;
            const runtime = page.createRuntime({ host: holder, nonce: this.nonce, post: (message) => { const copy = structuredClone(message); queueMicrotask(() => this.receive(copy)); }, apps, ...(app.window === true && { window: true }), ...(app.window === true && live !== undefined && { live }), ...(app.window === true && app.kept !== undefined && { kept: app.kept }) });
            this.runtime = runtime;
            this.keys = (event) => runtime.key(event);
            if ((app.keys ?? []).length > 0) window.addEventListener('keydown', this.keys, true);
            this.send(PageView.loadOf(app));
            return;
        }
        this.runtime = undefined;
        this.keys = undefined;
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
        // A slide deck fills the screen from inside the frame
        frame.allow = 'fullscreen';
        frame.title = title;
        frame.style.visibility = 'hidden';
        frame.addEventListener('load', () => this.send(PageView.loadOf(app)));
        frame.src = `${this.runtimeUrl}#${this.nonce}`;
        window.addEventListener('message', this.listener);
        element.append(frame);
        this.frame = frame;
        this.holder = frame;
    }

    /** A panel's `load`: its document in `standalone` mode, with the page's language and mode (`data-locale`, `data-mode`) */
    private static loadOf(app: PanelApp): Record<string, unknown> {
        const icons = iconsMessage(app.icons ?? {}, new Set());
        const keys = (app.keys ?? []).filter((key) => HOST_KEY.test(key)).slice(0, 16);
        const { locale, mode, motion } = document.body.dataset;
        return {
            type: 'load',
            document: app.document,
            mode: 'standalone',
            ...(icons !== undefined && { icons }),
            ...(keys.length > 0 && { keys }),
            ...((mode || motion) && { active: { ...(mode && { mode }), ...(motion && { motion }) } }),
            ...(locale && { locale })
        };
    }

    /**
     * Writes paths of the frame's store (`$.data`, whole nodes below `$.screens`), once it is ready. With `logic` the
     * app's logic runs on them, which the runtime honours only for an app in the page (`inPage`): it has no other writer
     */
    write(writes: PathWrite[], options: { readonly logic?: boolean; readonly icons?: Record<string, string> } = {}): void {
        const icons = options.icons === undefined ? undefined : iconsMessage(options.icons, new Set());
        for (let start = 0; start < writes.length; start += MAX_WRITES)
            this.later({ type: 'write', writes: writes.slice(start, start + MAX_WRITES), ...(options.logic === true && { logic: true }), ...(start === 0 && icons !== undefined && { icons }) });
    }

    /** Runs a command of a node, or `navigate` to a screen */
    command(target: string, command: string, value?: Json): void {
        this.later({ type: 'command', target, command, ...(value !== undefined && { value }) });
    }

    /** Asks the frame about its nodes, as the app view's `inspect`; undefined when it does not answer in time */
    inspect(query: { at: { x: number; y: number } } | { paths: string[] }): Promise<JsonRecord | undefined> {
        const id = ++this.inspection;
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.inspections.delete(id);
                resolve(undefined);
            }, INSPECT_TIMEOUT_MS);
            this.inspections.set(id, (answer) => {
                clearTimeout(timer);
                this.inspections.delete(id);
                resolve(answer);
            });
            this.later({ type: 'inspect', id, ...query });
        });
    }

    /**
     * Follows where some nodes of the frame are: the listener gets their boxes now and each time they move or change
     * size, with the boxes of the popovers open in the frame (tips, menus, option lists; empty when none is). A new watch
     * replaces the last; an empty list stops
     */
    watch(paths: string[], listener: (nodes: { path: string; rect: JsonRecord }[], floating: JsonRecord[]) => void): void {
        this.watcher = listener;
        this.later({ type: 'watch', paths });
    }

    /** Raises an app event in the panel's app: a `message.<name>` the page sends in */
    event(name: string, payload: Json): void {
        this.later({ type: 'event', name, payload });
    }

    /** A copy of a value of the app's state, for an app in the page; undefined in a frame */
    read(path: string): Json | undefined {
        const value = this.runtime?.app()?.store?.get(path as never) as Json | undefined;
        return value === undefined ? undefined : copy(value);
    }

    /** Switches the frame's language, or its mode or motion (`system` follows the device) */
    view(change: { locale?: string; mode?: string; motion?: string }): void {
        if (change.mode !== undefined) this.later({ type: 'theme', kind: 'mode', name: change.mode });
        if (change.motion !== undefined) this.later({ type: 'theme', kind: 'motion', name: change.motion });
        if (change.locale !== undefined) this.later({ type: 'locale', locale: change.locale });
    }

    /** The frame itself, or in the page the element the panel is mounted on, for a page that sizes or focuses it */
    frameElement(): HTMLElement {
        return this.holder;
    }

    dispose(): void {
        window.removeEventListener('message', this.listener);
        if (this.keys !== undefined) window.removeEventListener('keydown', this.keys, true);
        this.runtime?.dispose();
        this.holder.remove();
    }

    private later(message: Record<string, unknown>): void {
        if (this.ready) this.send(message);
        else this.queued.push(message);
    }

    /**
     * A message to the runtime. The runtime in the page is handed a copy, as a frame's is by postMessage: its store keeps
     * what it is written, and a write merged into it later must not change an object of the host's (a library entry)
     */
    private send(message: Record<string, unknown>): void {
        if (this.runtime !== undefined) this.runtime.handle(structuredClone({ v: PROTOCOL_VERSION, nonce: this.nonce, ...message }));
        else this.frame?.contentWindow?.postMessage({ v: PROTOCOL_VERSION, nonce: this.nonce, ...message }, this.runtimeOrigin);
    }

    private onMessage(event: MessageEvent<unknown>): void {
        if (this.frame === undefined || event.source !== this.frame.contentWindow || event.origin !== this.runtimeOrigin) return;
        this.receive(event.data);
    }

    /** A message of the runtime: posted by the frame, or handed over by the runtime in the page */
    private receive(data: unknown): void {
        const message = data as RuntimeMessage;
        if (!isRecord(message) || message['v'] !== PROTOCOL_VERSION || message['nonce'] !== this.nonce) return;
        if (message['type'] === 'ready') {
            this.ready = true;
            this.holder.style.visibility = '';
            for (const queued of this.queued.splice(0)) this.send(queued);
            this.element.dispatchEvent(new CustomEvent('stateui:ready'));
        } else if (message['type'] === 'raised') {
            const report = raisedOf(message);
            if (report !== undefined) this.element.dispatchEvent(new CustomEvent('stateui:raised', { detail: report }));
        } else if (message['type'] === 'error') {
            this.element.dispatchEvent(new CustomEvent('stateui:error', { detail: { errors: message['errors'] } }));
        } else if (message['type'] === 'inspected' && typeof message['id'] === 'number') {
            this.inspections.get(message['id'])?.({ ...message } as JsonRecord);
        } else if (message['type'] === 'watched' && Array.isArray(message['nodes'])) {
            this.watcher?.(message['nodes'] as { path: string; rect: JsonRecord }[], Array.isArray(message['floating']) ? (message['floating'] as JsonRecord[]) : []);
        } else if (message['type'] === 'key' && typeof message['key'] === 'string') {
            window.dispatchEvent(new CustomEvent('stateui:key', { detail: { key: message['key'] } }));
        } else if (message['type'] === 'change' && isRecord(message['change'])) {
            // What the panel's own logic changed (an effect's answer): the page hears it on the element
            this.element.dispatchEvent(new CustomEvent('stateui:change', { detail: message['change'] }));
        }
    }
}

/**
 * The page's app host (`MountOptions.apps`) for the live app in the page: the live app itself is attached where it is
 * asked for (`LiveView.attach`), and a preview of it is its document as the page last had it, on the page bundle's
 * library, following the live app's store. It knows no other app
 */
function appHost(live: LiveView | undefined, pages: () => SitePages | undefined, panelOf: (element: HTMLElement, app: PanelApp, title: string) => Panel): AppHost {
    return {
        open: (ask: AppAsk): Promise<OpenedApp | AttachedApp> => {
            const page = stateuiPage();
            // One of the page's own pages, by name: never the live app's
            const site = live?.appId === ask.app ? undefined : pages();
            const served = page === undefined ? undefined : site?.open(ask.app);
            if (site !== undefined && served !== undefined) return served.then((app) => ({ attach: (request) => attachPage(ask.app, app, request, site, panelOf) }));
            if (live === undefined || page === undefined || live.surface !== 'page' || ask.app !== live.appId) return Promise.reject(new Error(`No app ${ask.app} in this page`));
            if (ask.live) return Promise.resolve({ attach: (request) => live.attach(request.element, request) });
            // A preview waits for the live app it follows to be mounted, and for the runtime packages its components are in
            return live.mountedStore().then(async (follows) => {
                const snapshot = live.snapshot();
                if (snapshot === undefined) throw new Error(`The app ${ask.app} has no document yet`);
                const document = { ...snapshot.document, data: snapshot.data } as unknown as AppDocument;
                await page.loadPackages(document);
                return {
                    document,
                    library: page.library,
                    options: { functions: page.functions() },
                    ...(follows !== undefined && { follows })
                };
            });
        }
    };
}

/**
 * A site page in the element an `embeddedApp` gives: a panel in the page that fills it, the reports of its nodes with an
 * `@id` handed to the `embeddedApp` as well as raised on the element, and the provider told when it is mounted and let go.
 * The `embeddedApp` writes into the page's state with `write` (changes its logic hears) and follows what the page's own
 * logic changes with `state`
 */
function attachPage(
    name: string,
    app: PanelApp & { readonly title?: string },
    request: Pick<AppOpenRequest, 'element' | 'onRaised'>,
    site: SitePages,
    panelOf: (element: HTMLElement, app: PanelApp, title: string) => Panel
): EmbeddedApp {
    const element = request.element as HTMLElement;
    const onRaised = (event: Event): void => {
        request.onRaised((event as CustomEvent<RaisedReport>).detail);
    };
    element.addEventListener('stateui:raised', onRaised);
    const panel = panelOf(element, { document: app.document, ...(app.icons !== undefined && { icons: app.icons }), ...(app.keys !== undefined && { keys: app.keys }), inPage: true, fill: true }, app.title ?? name);
    site.mounted?.(name, panel, element);
    // What the page's own logic changed, as the panel hears it: kept for `state.get`, and told to its followers
    const heard: JsonRecord = {};
    const followers = new Set<{ readonly root: string; readonly changed: (path: string, value: Json | undefined) => void }>();
    const onChange = (event: Event): void => {
        const change = (event as CustomEvent<unknown>).detail;
        if (!isRecord(change) || typeof change['path'] !== 'string') return;
        const path = change['path'];
        const value = change['op'] === 'delete' || !isJson(change['value']) ? undefined : (change['value'] as Json);
        if (value === undefined) delete heard[path];
        else heard[path] = copy(value);
        for (const follower of [...followers]) {
            if (path === follower.root || path.startsWith(`${follower.root}.`)) follower.changed(path, value === undefined ? undefined : copy(value));
        }
    };
    element.addEventListener('stateui:change', onChange);
    let disposed = false;
    return {
        navigate: (screen) => {
            panel.command(screen, 'navigate');
            return undefined;
        },
        write: (writes) => {
            if (!disposed) panel.write(writes.map(({ path, value }) => ({ path, value: copy(value as Json) })), { logic: true });
        },
        // A page runs in a runtime of its own: what it holds is known here as far as its changes were heard
        state: {
            get: (path) => (path in heard ? (copy(heard[path] as Json) as never) : undefined),
            follow: (root, changed) => {
                const follower = { root, changed: changed as (path: string, value: Json | undefined) => void };
                followers.add(follower);
                return () => followers.delete(follower);
            }
        },
        dispose: () => {
            if (disposed) return;
            disposed = true;
            followers.clear();
            element.removeEventListener('stateui:change', onChange);
            element.removeEventListener('stateui:raised', onRaised);
            panel.dispose();
            site.disposed?.(name, panel);
        }
    };
}

/** `window.stateuiHost`: what an editor laid over the page uses */
export function installHostApi(live: LiveView | undefined): void {
    let pages: SitePages | undefined;
    /** A mode an app with the window chose for the live app's screens (`live` view), which the page's settings leave */
    const look: LiveLook = { mode: document.body.dataset['mode'] || 'system', motion: document.body.dataset['motion'] || 'system' };
    const panelOf = (element: HTMLElement, app: PanelApp, title: string): Panel => {
        const runtimeUrl = document.body.dataset['runtimeUrl'] ?? '';
        // An app with the window beside the live app in the page hears it (`message.live`) and asks of it (`live`)
        const beside = app.window === true && live !== undefined && live.surface === 'page' ? live : undefined;
        const follows: LiveFollows = { data: false, stop: () => undefined };
        let view: PageView | undefined = undefined;
        const raise = (name: string, payload: Json): void => view?.event(name, payload);
        // An app with the window asks the page for the person's settings even with no live app beside it
        const ask = app.window !== true ? undefined : (request: Record<string, Json>): Promise<Json> => Promise.resolve().then(() => liveAsk(beside, request, raise, follows, look));
        view = new PageView(element, runtimeUrl, new URL(runtimeUrl, window.location.href).origin, app, title, apps, ask);
        const stopLive = beside?.onLive((shown) => raise('message.live', shown as unknown as Json));
        // A new mount of the live app has a new store: what is followed is followed there
        const remount = (): void => {
            if (beside !== undefined && (follows.node !== undefined || follows.data)) followLive(beside, raise, follows);
        };
        if (beside !== undefined) window.addEventListener('stateui:ready', remount);
        // An app with the window hears the chords the page takes from the live app (`data-host-keys`) as `message.hostKey`
        const hostKey = (event: Event): void => {
            const key = (event as CustomEvent<{ key?: unknown }>).detail?.key;
            if (typeof key === 'string') raise('message.hostKey', { key });
        };
        if (app.window === true) window.addEventListener('stateui:key', hostKey);
        const shown = view;
        return {
            write: (writes, options) => shown.write(writes, options),
            command: (target, command, value) => shown.command(target, command, value),
            inspect: (query) => shown.inspect(query),
            watch: (paths, listener) => shown.watch(paths, listener),
            view: (change) => shown.view(change),
            frame: () => shown.frameElement(),
            event: (name, payload) => shown.event(name, payload),
            read: (path) => shown.read(path),
            dispose: () => {
                window.removeEventListener('stateui:key', hostKey);
                stopLive?.();
                follows.stop();
                window.removeEventListener('stateui:ready', remount);
                shown.dispose();
            }
        };
    };
    const apps = appHost(live, () => pages, panelOf);
    (window as unknown as { stateuiHost: unknown }).stateuiHost = {
        inspect: (query: { at: { x: number; y: number } } | { paths: string[] }) => (live === undefined ? Promise.resolve(undefined) : live.inspect(query)),
        navigate: (screen: string, params?: Json) => live?.navigate(screen, params),
        snapshot: () => live?.snapshot(),
        /**
         * A node's own state as the live app in the page holds it, for an editor's State group: `read` its values by
         * name, `set` one (the running app only: nothing is saved or synced, as a press in the app would change it),
         * `follow` them as they change (returns the stop). Nothing while no app is mounted in the page
         */
        liveNode: {
            read: (path: string, names: readonly string[]): Record<string, unknown> => {
                const store = live?.liveStore();
                if (store === undefined) return {};
                // A value the node does not hold yet is left out before it is copied: undefined is not JSON
                return Object.fromEntries(names.map((name) => [name, store.peek(`${path}.${name}`) as Json | undefined]).filter(([, value]) => value !== undefined).map(([name, value]) => [name, copy(value)]));
            },
            set: (path: string, name: string, value: Json): void => {
                live?.liveStore()?.set(`${path}.${name}`, copy(value) as never);
            },
            follow: (path: string, names: readonly string[], changed: () => void): (() => void) => {
                const store = live?.liveStore();
                if (store === undefined || names.length === 0) return () => undefined;
                const paths = names.map((name) => `${path}.${name}`);
                const listener = (): void => changed();
                store.on(paths, listener);
                return () => store.off(paths, listener);
            }
        },
        draw: (document: JsonRecord) => live?.draw(document),
        undraw: () => live?.undraw(),
        apps,
        /** The page's own pages, which its embeddedApp nodes open by name */
        pages: (provider: SitePages) => {
            pages = provider;
        },
        mount: (element: HTMLElement, app: PanelApp, title = 'Panel') => panelOf(element, app, title)
    };
}
