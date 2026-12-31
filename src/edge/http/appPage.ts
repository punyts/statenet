import { escapeHtml } from '../../stateui/index.js';
import type { RuntimeMe } from '../../stateui/index.js';
import type { HttpConnection } from '@punyts/stateui-app/core';
import type { PageAppDocument } from '../pages/SeedPages.js';
import { FAVICON_LINK } from './logo.js';
import { htmlOpen, schemeCss } from './pages.js';
import type { PageLook } from './pages.js';

export interface AppPageOptions {
    readonly look: PageLook;
    readonly title: string;
    /** The page's name (`data-page`): the values its app keeps in the browser are kept under it, apart from other pages' */
    readonly page: string;
    /** The runtime page, on the runtime origin, which the host script is given */
    readonly runtimeUrl: string;
    /** The hash of the page bundle (`/assets/page/<hash>.js`), which runs the app in the page */
    readonly pageBundle: string;
    /** The page's app, as the system seed has it (`SeedPages`) */
    readonly app: PageAppDocument;
    /** What the page writes into the app's data once it is ready, by state path */
    readonly data: Readonly<Record<string, unknown>>;
    /**
     * A level of the zoom between boards and the editor (the apps boards): the page takes part in the zoom's view
     * transition (`/assets/zoom.css`), as the shell it zooms to and from does
     */
    readonly zoom?: boolean;
    /**
     * The app takes the whole window and is what a zoom grows or shrinks (the editor's page and the running app's): it
     * does not scroll, and the live app's sync status shows over it, at the top
     */
    readonly whole?: boolean;
    /**
     * Where a `POST` opens this page's app in the editor, answering `{ id }` or `{ next }`: the person's own copy (`/home`), or for an
     * admin the draft of one of Magnetic's pages (`/admin/pages/<name>/edit`). With it, Ctrl+Shift+- (Cmd on a Mac)
     * zooms out to the editor, as it does from any app
     */
    readonly edit?: string;
    /**
     * The live app the page runs beside its app, synced (the editor's page and the running app's): the host runs it
     * (`data-app-id`), and an app of the page with the window shows it (an `embeddedApp` with `live`), hears it
     * (`message.live`) and asks of it (`live`)
     */
    readonly live?: AppPageLive;
    /**
     * Magnetic's pages the page's app places by name, as an `embeddedApp`'s app: each is read from its asset when the
     * app opens it (`stateuiHost.pages`)
     */
    readonly pages?: Readonly<Record<string, { readonly url: string; readonly title: string }>>;
}

/** The live app of a page (`AppPageOptions.live`): what the host script reads of the body to run it */
export interface AppPageLive {
    readonly appId: string;
    /** The sync namespace of its instance (docs/design/stateui-test-runs.md) */
    readonly namespace: string;
    /** The run it syncs with in the editor: the test run's, or the org's team defaults */
    readonly run?: 'test' | 'defaults';
    /** The `/paths` URL of its instance (`data-paths`) and the first read grant (`data-grant`) */
    readonly paths?: string;
    readonly grant?: string;
    /** The hash of the 3D chunk, when the server has one */
    readonly chunk3d?: string;
    /** The language it runs in when it is not the page's */
    readonly locale?: string;
    /** The key chords the page takes from it (`data-host-keys`), heard by the page's app as `message.hostKey` */
    readonly hostKeys?: readonly string[];
    /** Who is using the app (`data-me`), which the host writes to `$.runtime.me` (docs/design/stateui-hard-ip-gaps.md, G1) */
    readonly me?: RuntimeMe;
    /**
     * The connections of the app's workspace with the endpoints the browser calls itself (`directConnections`: `direct`,
     * no secret, no header, no sign-in), in the `live-app-connections` block, which the host gives the runtime
     */
    readonly connections?: readonly HttpConnection[];
}

/** The id of the block that holds the live app's direct connections (`AppPageLive.connections`) */
export const LIVE_CONNECTIONS = 'live-app-connections';

/** JSON in a page, never run: `<` is escaped so nothing in it can close the block */
function block(id: string, value: unknown): string {
    return `<script type="application/json" id="${id}">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`;
}

/**
 * One of Magnetic's seeded pages (sign in, a share link): the app of the system seed fills the window, run in the page
 * itself on the page bundle (`stateuiHost.mount` with `inPage`, nothing synced). The page writes the server's data
 * into it once it is ready (`/assets/app-page.js`); the rest is the app's own logic: request effects to the server's
 * routes, and `navigate` to a page of the origin, which leaves this one (`window`)
 */
export function appPage(options: AppPageOptions): string {
    const live = options.live;
    const attributes = live === undefined ? '' : [
        ` data-app-id="${escapeHtml(live.appId)}" data-namespace="${escapeHtml(live.namespace)}" data-view-kind="browser" data-status="loading"`,
        live.run === undefined ? '' : ` data-run="${live.run}"`,
        live.paths === undefined ? '' : ` data-paths="${escapeHtml(live.paths)}"`,
        live.grant === undefined ? '' : ` data-grant="${escapeHtml(live.grant)}"`,
        live.chunk3d === undefined ? '' : ` data-chunk-3d="${escapeHtml(live.chunk3d)}"`,
        (live.hostKeys ?? []).length === 0 ? '' : ` data-host-keys="${escapeHtml((live.hostKeys ?? []).join(' '))}"`,
        live.me === undefined ? '' : ` data-me="${escapeHtml(JSON.stringify(live.me))}"`
    ].join('');
    return [
        '<!doctype html>',
        htmlOpen(options.look),
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escapeHtml(options.title)}</title>`,
        FAVICON_LINK,
        '<link rel="stylesheet" href="/assets/page.css">',
        '<link rel="stylesheet" href="/assets/app-page.css">',
        ...(options.zoom === true ? ['<link rel="stylesheet" href="/assets/zoom.css">'] : []),
        '</head>',
        `<body class="view app-page${options.whole === true ? ' whole' : ''}" data-runtime-url="${escapeHtml(options.runtimeUrl)}" data-surface="page" data-mode="${options.look.mode}" data-motion="${options.look.motion ?? 'system'}" data-locale="${escapeHtml(live?.locale ?? options.look.language)}" data-page="${escapeHtml(options.page)}"${options.edit === undefined ? '' : ` data-edit="${escapeHtml(options.edit)}"`}${attributes}>`,
        '<div class="page-app" id="page-app"></div>',
        block('page-app-document', options.app),
        block('page-app-data', options.data),
        block('page-app-pages', options.pages ?? {}),
        ...((live?.connections ?? []).length === 0 ? [] : [block(LIVE_CONNECTIONS, live?.connections)]),
        `<script src="/assets/page/${escapeHtml(options.pageBundle)}.js"></script>`,
        '<script type="module" src="/assets/host.js"></script>',
        '<script type="module" src="/assets/app-page.js"></script>',
        '</body>',
        '</html>',
        ''
    ].join('\n');
}

/**
 * `/assets/app-page.css`. The page's scroller keeps the scrollbar's room whether or not it scrolls: a layout that
 * collapses below a width would otherwise flip for ever at a width where the scrollbar's coming and going crosses it
 */
export const APP_PAGE_CSS = `${schemeCss('--paper: #ffffff;', '--paper: #15171c;')}
html, body.app-page { height: 100%; margin: 0; overflow: hidden; background: var(--paper); }
.page-app { position: fixed; inset: 0; }
.page-app > .stateui-panel { position: absolute; inset: 0; overflow: auto; scrollbar-gutter: stable; }
body.whole .page-app > .stateui-panel { overflow: hidden; scrollbar-gutter: auto; }
body.whole { view-transition-name: zoom; }
body.view.whole[data-status]::after { top: 0.9rem; right: auto; left: 50%; transform: translateX(-50%); padding: 0.3rem 0.7rem; border-radius: 1rem; background: var(--paper); box-shadow: 0 2px 6px rgba(20, 24, 40, 0.08), 0 8px 24px rgba(20, 24, 40, 0.1); z-index: 3; }
`;

/**
 * `/assets/app-page.js`, after the host script: mounts the app, may leave the page, and writes the server's data. It
 * hands the host the pages the app places by name (`page-app-pages`) before the app mounts. The person's settings are
 * the app's own to hear and write (docs/design/person-settings.md). `window.stateuiPageApp` is the app's panel
 * (`stateuiHost.mount`), which tests read
 */
export const APP_PAGE_JS = String.raw`const read = (id) => JSON.parse(document.getElementById(id).textContent);
const app = read('page-app-document');
const data = read('page-app-data');
const pages = read('page-app-pages');
const holder = document.getElementById('page-app');
if (Object.keys(pages).length > 0) {
    window.stateuiHost.pages({
        open(name) {
            const page = Object.hasOwn(pages, name) ? pages[name] : undefined;
            if (page === undefined) return undefined;
            return fetch(page.url, { headers: { Accept: 'application/json' } })
                .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
                .then((served) => ({ document: served.document, icons: served.icons, title: page.title }));
        }
    });
}
const panel = window.stateuiHost.mount(holder, { ...app, inPage: true, window: true, kept: document.body.dataset.page }, document.title);
window.stateuiPageApp = panel;
holder.addEventListener('stateui:ready', () => {
    panel.write(Object.entries(data).map(([path, value]) => ({ path, value })), { logic: true });
}, { once: true });
// Ctrl+Shift+- (Cmd on a Mac) zooms out from the page to its app in the editor, as from any app, where the page names
// how (data-edit): asked for once, then the editor opens on the app
let editing = false;
window.addEventListener('keydown', (event) => {
    const edit = document.body.dataset.edit;
    if (!edit || !(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return;
    if (event.key !== '_' && event.key !== '-' && event.code !== 'NumpadSubtract') return;
    event.preventDefault();
    if (editing) return;
    editing = true;
    fetch(edit, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: '{}' })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
        .then((body) => { location.assign(typeof body.next === 'string' ? body.next : '/edit/' + encodeURIComponent(body.id)); })
        .catch(() => { editing = false; });
}, true);
`;

/** What a page made by `appPage` carries, read back from its HTML: its app, the data it writes, the pages it places and the live app's direct connections (tests) */
export function appPageOf(html: string): { readonly app: PageAppDocument; readonly data: Record<string, unknown>; readonly pages: Record<string, { readonly url: string; readonly title: string }>; readonly connections: HttpConnection[] } {
    const read = <T>(id: string): T => JSON.parse(new RegExp(`<script type="application/json" id="${id}">(.*?)</script>`, 's').exec(html)?.[1] ?? 'null') as T;
    return { app: read('page-app-document'), data: read('page-app-data') ?? {}, pages: read('page-app-pages') ?? {}, connections: read<HttpConnection[] | null>(LIVE_CONNECTIONS) ?? [] };
}
