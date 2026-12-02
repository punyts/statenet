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
}

/** JSON in a page, never run: `<` is escaped so nothing in it can close the block */
function block(id: string, value: unknown): string {
    return `<script type="application/json" id="${id}">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`;
}

/**
 * One of Magnetic's seeded pages (sign in, a share link): the app of the system seed fills the window, run in the page
 * itself on the page bundle (`stateuiHost.mount` with `inPage`, nothing synced). The page writes the server's data
 * into it once it is ready (`/assets/app-page.js`); the rest is the app's own logic: request effects to the server's
 * routes, and `navigate` to a page of the origin, which leaves this one (`leave`)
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
        `<body class="view app-page" data-runtime-url="${escapeHtml(options.runtimeUrl)}" data-surface="page" data-mode="${options.look.mode}" data-locale="${options.look.language}">`,
        '<div class="page-app" id="page-app"></div>',
        block('page-app-document', options.app),
        block('page-app-data', options.data),
        `<script src="/assets/page/${escapeHtml(options.pageBundle)}.js"></script>`,
        '<script type="module" src="/assets/host.js"></script>',
        '<script type="module" src="/assets/app-page.js"></script>',
        '</body>',
        '</html>',
        ''
    ].join('\n');
}

/** `/assets/app-page.css` */
export const APP_PAGE_CSS = `${schemeCss('--paper: #ffffff;', '--paper: #15171c;')}
html, body.app-page { height: 100%; margin: 0; overflow: hidden; background: var(--paper); }
.page-app { position: fixed; inset: 0; }
.page-app > .stateui-panel { position: absolute; inset: 0; overflow: auto; }
`;

/** `/assets/app-page.js`, after the host script: mounts the app, may leave the page, and writes the server's data */
export const APP_PAGE_JS = String.raw`const read = (id) => JSON.parse(document.getElementById(id).textContent);
const app = read('page-app-document');
const data = read('page-app-data');
const holder = document.getElementById('page-app');
const panel = window.stateuiHost.mount(holder, { ...app, inPage: true, leave: true }, document.title);
holder.addEventListener('stateui:ready', () => {
    panel.write(Object.entries(data).map(([path, value]) => ({ path, value })), { logic: true });
}, { once: true });
`;
