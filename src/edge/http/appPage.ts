import { escapeHtml } from '../../stateui/index.js';
import type { PageAppDocument } from '../pages/SeedPages.js';
import { FAVICON_LINK } from './logo.js';
import { htmlOpen, schemeCss } from './pages.js';
import type { PageLook } from './pages.js';

export interface AppPageOptions {
    readonly look: PageLook;
    readonly title: string;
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
     * A page of a signed-in person: it hears their settings while it is open (`/assets/settings.js`), and its app's
     * nodes `settingsMode`, `settingsMotion`, `settingsLanguage` and `settingsPersona` write them
     */
    readonly settings?: boolean;
    /**
     * Where a `POST` opens this page's app in the editor, answering `{ id }` or `{ next }`: the person's own copy (`/home`), or for an
     * admin the draft of one of Magnetic's pages (`/admin/pages/<name>/edit`). With it, Ctrl+Shift+- (Cmd on a Mac)
     * zooms out to the editor, as it does from any app
     */
    readonly edit?: string;
}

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
        `<body class="view app-page" data-runtime-url="${escapeHtml(options.runtimeUrl)}" data-surface="page" data-mode="${options.look.mode}" data-motion="${options.look.motion ?? 'system'}" data-locale="${options.look.language}"${options.edit === undefined ? '' : ` data-edit="${escapeHtml(options.edit)}"`}>`,
        '<div class="page-app" id="page-app"></div>',
        block('page-app-document', options.app),
        block('page-app-data', options.data),
        `<script src="/assets/page/${escapeHtml(options.pageBundle)}.js"></script>`,
        '<script type="module" src="/assets/host.js"></script>',
        ...(options.settings === true ? ['<script type="module" src="/assets/settings.js"></script>'] : []),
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
`;

/**
 * `/assets/app-page.js`, after the host script: mounts the app, may leave the page, and writes the server's data. On a
 * page with the person's settings (`/assets/settings.js`), a change of a settings menu (`settingsMode`,
 * `settingsMotion`, `settingsLanguage`, `settingsPersona`, its value '-' for the base settings) writes them, and a new
 * mode or motion is shown in the app
 */
export const APP_PAGE_JS = String.raw`const read = (id) => JSON.parse(document.getElementById(id).textContent);
const app = read('page-app-document');
const data = read('page-app-data');
const holder = document.getElementById('page-app');
const panel = window.stateuiHost.mount(holder, { ...app, inPage: true, window: true }, document.title);
holder.addEventListener('stateui:ready', () => {
    panel.write(Object.entries(data).map(([path, value]) => ({ path, value })), { logic: true });
}, { once: true });
const SETTINGS = { settingsMode: 'mode', settingsMotion: 'motion', settingsLanguage: 'language', settingsPersona: 'persona' };
holder.addEventListener('stateui:raised', (event) => {
    const report = event.detail || {};
    const key = SETTINGS[report.id];
    if (key === undefined || report.event !== 'change' || window.magneticSettings === undefined) return;
    const value = report.value !== null && typeof report.value === 'object' ? report.value.value : report.value;
    if (typeof value !== 'string') return;
    // A menu linked to the look or language in use raises a change when the page sets it (a persona, another page):
    // that is no choice of the person's, so only a value other than the one in use is written
    const root = document.documentElement;
    const inUse = key === 'language' ? root.lang : key === 'persona' ? undefined : root.dataset[key] || 'system';
    if (value === inUse) return;
    // A choice that is not saved is taken back: the app shows the look the page has
    window.magneticSettings.write({ [key]: key === 'persona' && value === '-' ? '' : value }).catch(() => {
        panel.view({ mode: document.documentElement.dataset.mode || 'system', motion: document.documentElement.dataset.motion || 'system' });
    });
});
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
window.addEventListener('magnetic:settings', (event) => {
    const changed = event.detail.changed;
    if (Object.keys(changed).length > 0) panel.view(changed);
});
`;
