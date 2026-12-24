import { escapeHtml } from '../../stateui/index.js';
import { FAVICON_LINK } from './logo.js';
import { htmlOpen, schemeCss } from './pages.js';
import type { PageLook } from './pages.js';
import { SCREENS_APP } from '../screens/ScreensPage.js';
import { SIDE_APP } from '../side/SidePage.js';
import { STATENET_APP } from '../statenet/StatenetPage.js';
import { ZOOM_CSS } from './zoom.js';
import { EDITOR, EDITOR_FIELDS, EDITOR_HEARING } from '../editor/EditorApp.js';
import { COMPONENTS_APP } from '../components/ComponentsPage.js';
import { LOCALE_APP } from '../locale/LocalePage.js';
import { LOGIC_APP } from '../logic/LogicPage.js';
import { THEME_APP } from '../theme/ThemePage.js';
import { HEARING_JS, hearingJs } from './raised.js';
import { SCRIPT_TEXTS, textBlock, textsOf } from './text.js';

export interface ShellPageOptions {
    readonly appId: string;
    readonly name: string;
    /** The service's name, a setting: the title's and the texts' `{brand}` */
    readonly brand: string;
    /** The runtime page the editor's panels load in their frames, on the runtime origin */
    readonly runtimeUrl: string;
    /** The hash of the page bundle (`/assets/page/<hash>.js`), which runs the app and the screens board in the page */
    readonly pageBundle: string;
    /** The hash of the 3D chunk, when the server has one */
    readonly chunk3d?: string;
    /**
     * The sync namespace of the page's instance: the test run's in the editor, the person's own (real use) for the running
     * app (docs/design/stateui-test-runs.md)
     */
    readonly namespace: string;
    /** The models the person may pick, the default first; no menu when there is one or none */
    readonly models?: readonly { readonly id: string; readonly label: string }[];
    /** True: the editor shows (`/edit/<appId>`); false: the app fills the window (`/apps/<appId>`) until Ctrl+Shift+- */
    readonly editing: boolean;
    /** True: the app has nothing on its screens yet, and the editor offers ideas to start from */
    readonly blank?: boolean;
    /** The person's language and mode */
    readonly look: PageLook;
    /** The org whose workspace holds the app, shown beside its name; absent for the person's own */
    readonly workspace?: string;
    /** The org whose workspace holds the app, by id; absent for the person's own. Zooming out of the editor goes to its board of apps */
    readonly org?: string;
    /** The language the app runs in (`data-locale`) when it is not the person's interface language (`look.language`) */
    readonly locale?: string;
    /**
     * True in the editor's "Team defaults" mode of an org's app (`/edit/<appId>?defaults=1`): the page runs the org's
     * defaults of the app (`data-run="defaults"`), and what the builder changes is every member's starting value
     */
    readonly defaults?: boolean;
    /** The `/paths` URL of the page's instance (`data-paths`), under which its stream records are read and uploaded */
    readonly paths?: string;
    /** The first read grant of `/paths` (`data-grant`); the view's socket sends the next ones */
    readonly grant?: string;
}

/**
 * The chords that zoom between levels, as the runtime names them (`mod` is Ctrl, or Cmd on a Mac): Ctrl+Shift+= in,
 * from the editor to the running app, and Ctrl+Shift+- out, from the running app to the editor and from the editor to
 * the person's apps
 */
export const ZOOM_KEYS = { in: 'mod+shift+=', out: 'mod+shift+-' } as const;

/**
 * `GET /apps/<appId>` and `GET /edit/<appId>`: the running app, alone in the window with nothing over it and no editor
 * loaded, and the editor around it. Ctrl+Shift+- (Cmd on a Mac) in the running app loads the editor on the screen
 * showing, and Ctrl+Shift+= in the editor loads the running app on the screen worked on: each zoom is a page of its own,
 * so the running app is the app as anyone opens it, synced with the person's own instance, and the editor syncs with
 * the test run (docs/design/stateui-test-runs.md).
 *
 * The app runs in the page (`data-surface="page"` and the page bundle): alone in `#alone`, which fills the window, and
 * in the editor on the screens board (`/assets/screens.js`). The editor is a StateUI app of the person's own
 * (`/assets/editor.json`, their `magnetic-editor`), in the page too, and the canvas is part of it: Magnetic's pages
 * `magnetic-screens` (the board, every screen of the app on it and the live app on the screen worked on),
 * `magnetic-statenet`, `magnetic-theme` and `magnetic-logic` are live embeddedApps first on its stage, and its panels
 * float over them. The stage lets presses through (`panel`'s `passThrough`), so the rest of the window is the canvas's. The page drives the editor through its data and the ids of its nodes. The body carries what the StateUI host script (`/assets/host.js`) reads to run the
 * app, so the app is live while the agent works on it
 */
export function shellPage(options: ShellPageOptions): string {
    const t = textsOf(options.look.language);
    const models = (options.models ?? []).map((model) => ({ id: model.id, label: model.label }));
    return [
        '<!doctype html>',
        htmlOpen(options.look),
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escapeHtml(options.name)} · ${escapeHtml(options.brand)}</title>`,
        FAVICON_LINK,
        '<link rel="stylesheet" href="/assets/page.css">',
        '<link rel="stylesheet" href="/assets/shell.css">',
        '</head>',
        `<body class="view shell${options.editing ? ' editing' : ''}" data-host-keys="${ZOOM_KEYS.in} ${ZOOM_KEYS.out}" data-app-id="${escapeHtml(options.appId)}" data-app-name="${escapeHtml(options.name)}" data-board="${escapeHtml(boardOf(options))}"${options.workspace === undefined ? '' : ` data-workspace-name="${escapeHtml(options.workspace)}"`} data-runtime-url="${escapeHtml(options.runtimeUrl)}" data-surface="page"${options.chunk3d === undefined ? '' : ` data-chunk-3d="${escapeHtml(options.chunk3d)}"`} data-view-kind="browser" data-namespace="${escapeHtml(options.namespace)}"${options.editing ? ` data-run="${options.defaults === true ? 'defaults' : 'test'}"` : ''}${options.paths === undefined ? '' : ` data-paths="${escapeHtml(options.paths)}"`}${options.grant === undefined ? '' : ` data-grant="${escapeHtml(options.grant)}"`} data-mode="${options.look.mode}" data-motion="${options.look.motion ?? 'system'}" data-locale="${escapeHtml(options.locale ?? options.look.language)}"${options.blank === true ? ' data-blank="true"' : ''} data-status="loading">`,
        '<div class="editor" id="editor"></div>',
        '<div class="alone" id="alone"></div>',
        `<p class="hint" id="hint" role="status" hidden>${escapeHtml(t['shell.hintBefore'])} <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>-</kbd> ${escapeHtml(t['shell.hintAfter'])}</p>`,
        `<script type="application/json" id="magnetic-models">${JSON.stringify(models).replace(/</g, '\\u003c')}</script>`,
        `<script type="application/json" id="magnetic-editor-data">${JSON.stringify(editorData(options, t)).replace(/</g, '\\u003c')}</script>`,
        textBlock(options.look.language, options.brand),
        `<script src="/assets/page/${escapeHtml(options.pageBundle)}.js"></script>`,
        '<script type="module" src="/assets/host.js"></script>',
        '<script type="module" src="/assets/reads.js"></script>',
        '<script type="module" src="/assets/settings.js"></script>',
        '<script type="module" src="/assets/shell.js"></script>',
        '<script type="module" src="/assets/inspect.js"></script>',
        '<script type="module" src="/assets/screens.js"></script>',
        '</body>',
        '</html>',
        ''
    ].join('\n');
}

/**
 * What the editor is handed when it mounts, by field (`EDITOR_FIELDS`), written as changes its logic hears: the app it
 * edits, the app's name and its workspace's, whether it runs the org's team defaults, the board of apps zooming out goes
 * to and the language the page was made in. Its pages get them from it (their
 * embeddedApps' inputs)
 */
function editorData(options: ShellPageOptions, t: ReturnType<typeof textsOf>): Record<string, string | boolean> {
    return { appId: options.appId, appName: options.name, workspaceName: options.workspace ?? t['shell.ownWorkspace'], themesApp: options.appId, teamDefaults: options.defaults === true, boardUrl: boardOf(options), pageLanguage: options.look.language };
}

/** The board of apps of the app's workspace, with the app's tile selected: where zooming out of the editor goes */
function boardOf(options: ShellPageOptions): string {
    return '/orgs/' + (options.org === undefined ? 'me' : encodeURIComponent(options.org)) + '?app=' + encodeURIComponent(options.appId);
}

/** `/assets/shell.css`, after the host's `page.css`: the canvas, and the editor's frame around it */
export const SHELL_CSS = `${schemeCss(
    '--ink: #1b1d22; --muted: #5d6470; --paper: #ffffff; --soft: #f3f4f7; --accent: #3047d8; --dot: #c9cdd6; --shadow: 0 2px 6px rgba(20, 24, 40, 0.08), 0 8px 24px rgba(20, 24, 40, 0.1);',
    '--ink: #e8eaee; --muted: #a2a8b3; --paper: #15171c; --soft: #1e2128; --accent: #8c9cff; --dot: #353a45; --shadow: 0 2px 6px rgba(0, 0, 0, 0.35), 0 8px 24px rgba(0, 0, 0, 0.35);'
)}
html, body.shell { height: 100%; margin: 0; overflow: hidden; }
body.view.shell { display: block; font-family: system-ui, sans-serif; color: var(--ink); background: var(--paper); }
/* The editor covers the window above the canvas and takes only the presses on its panels: its stage lets the rest
   through (passThrough), and so does the element it is mounted on. Without the editor it is out of sight but loaded,
   to come back at once */
.editor { position: fixed; inset: 0; z-index: 3; pointer-events: none; }
.editor > .stateui-panel { position: absolute; inset: 0; overflow: hidden; }
body.shell:not(.editing) .editor { visibility: hidden; }
body.shell:not(.editing) .editor * { pointer-events: none !important; }
/* Without the editor the app is all there is: it fills the window */
.alone { position: fixed; inset: 0; z-index: 1; overflow: auto; background: var(--paper); }
body.shell.editing .alone { display: none; }
/* The whole page is what a zoom to or from a board grows or shrinks (zoom.ts) */
body.shell { view-transition-name: zoom; }
/* A screen's menu, opened from its tile */
body.view.shell[data-status]::after { top: 0.9rem; right: auto; left: 50%; transform: translateX(-50%); padding: 0.3rem 0.7rem; border-radius: 1rem; background: var(--paper); box-shadow: var(--shadow); z-index: 3; }
.hint { position: fixed; z-index: 4; left: 50%; bottom: 1rem; transform: translateX(-50%); margin: 0; padding: 0.45rem 0.9rem; border-radius: 1rem; background: var(--ink); color: var(--paper); font: 0.85rem system-ui, sans-serif; box-shadow: var(--shadow); transition: opacity 0.4s; pointer-events: none; }
.hint[hidden] { display: none; }
.hint.gone { opacity: 0; }
.hint kbd { font: inherit; font-weight: 600; }
body.shell.editing .hint { display: none; }
${ZOOM_CSS}`;


/**
 * `/assets/shell.js`, after the host script: mounts the editor and drives it (the chat, Share, the choices, the tools,
 * the frame size and the zoom), and runs the canvas. What it shows goes into the editor's data (a record per namespace,
 * `$.data.chat`, `$.data.inspector` and so on, each field at its path in `EDITOR_FIELDS`, and its lists); what the person
 * does there comes back as reports of the editor's nodes with an `@id`, read by `EDITOR_HEARING`
 * (`onHeard`, or `onRaised` for the report itself). `/assets/inspect.js` adds the selection, the
 * properties, the component library and the state, through the same editor (`magneticShell.editor`)
 */
export const SHELL_JS = String.raw`${SCRIPT_TEXTS}${HEARING_JS}${hearingJs('editorHearing', EDITOR_HEARING)}const appId = document.body.dataset.appId;
const base = '/edit/' + encodeURIComponent(appId);
const host = window.stateuiHost;
const holder = document.getElementById('editor');
const MODELS = JSON.parse(document.getElementById('magnetic-models').textContent || '[]');
/** What the editor is handed when it mounts (shellPage's editorData), by field */
const EDITOR_DATA = JSON.parse(document.getElementById('magnetic-editor-data').textContent || '{}');
const READY_MS = 10000;

/*
 * Magnetic's pages the editor places by name, as an embeddedApp's app: the page's app host opens each from its asset,
 * and the script that drives it takes its panel with magneticShell.page(name, { mounted, disposed }). Registered before
 * the editor mounts, so its embeddedApps find them
 */
const PLACED_PAGES = {
    [${JSON.stringify(SIDE_APP)}]: { url: '/assets/side.json', title: T['views.side'] },
    [${JSON.stringify(SCREENS_APP)}]: { url: '/assets/screens.json', title: T['screens.board'] },
    [${JSON.stringify(STATENET_APP)}]: { url: '/assets/statenet.json', title: T['shell.view.statenet'] },
    [${JSON.stringify(THEME_APP)}]: { url: '/assets/theme.json', title: T['shell.view.theme'] },
    [${JSON.stringify(COMPONENTS_APP)}]: { url: '/assets/components.json', title: T['shell.view.components'] },
    [${JSON.stringify(LOGIC_APP)}]: { url: '/assets/logic.json', title: T['shell.view.logic'] },
    [${JSON.stringify(LOCALE_APP)}]: { url: '/assets/locale.json', title: T['shell.view.locale'] }
};
/** The documents of the placed pages, by name, as last opened: a script finds its nodes in it */
const placedDocuments = {};
/** The placed pages mounted now, by name: { panel, element } */
const placed = {};
/** What each placed page's script does when it is mounted and let go, by name */
const placedScripts = {};
host.pages({
    open(name) {
        const page = PLACED_PAGES[name];
        if (!page) return undefined;
        return fetch(page.url, { headers: { Accept: 'application/json' } })
            .then((response) => { if (!response.ok) throw new Error(T['views.refused']); return response.json(); })
            .then((served) => {
                placedDocuments[name] = served.document;
                return { document: served.document, icons: served.icons, title: page.title, ...(page.keys && { keys: page.keys }) };
            });
    },
    mounted(name, panel, element) {
        placed[name] = { panel, element };
        if (placedScripts[name]) placedScripts[name].mounted(panel, element, placedDocuments[name]);
    },
    // An editor mounted again may mount the page again before the old one is let go: only the page mounted now counts
    disposed(name, panel) {
        if (!placed[name] || placed[name].panel !== panel) return;
        delete placed[name];
        if (placedScripts[name] && placedScripts[name].disposed) placedScripts[name].disposed();
    }
});


// The editor: a StateUI app the page drives through its data and hears through the ids of its nodes
let panel = null;
let editorDocument = null;
let editorId = null;
let ready = false;
const pending = [];
/** The icons the writes held until the editor is ready name */
const pendingIcons = {};
const heardListeners = [];
/** Who hears the editor's state change (stateui:change on its panel): the inspector's sections' writes */
const changeListeners = [];
const raisedListeners = [];
const readyListeners = [];
const editorState = {};
/** A view other than Screens shows (the editor's logic says): the line of the board's language goes */
let appView = false;

/** The fields that are a node's own state (a pane's hidden, a button's look), each with where it goes by id (src/pages/own.ts) */
const OWN = ${JSON.stringify(EDITOR.own)};
/** The data path of each field of the editor, in the namespace it belongs to (EDITOR_FIELDS: status is $.data.chat.status) */
const FIELDS = ${JSON.stringify(EDITOR_FIELDS)};
/** Each field by its data path: a change the app makes there is what ed compares its next write with */
const FIELD_AT = new Map(Object.entries(FIELDS).map(([name, path]) => [path, name]));

/**
 * Writes fields of the editor, each by its name alone, at its path in FIELDS; the same value written again changes
 * nothing, unless again (a section's input the logic is to run on once more). A field that is a node's own state
 * (noSelection, isNarrow) is written to that node by its id,
 * the others to their namespace of the editor's data ($.data.chat, $.data.inspector, ...). A name the editor does not
 * have is a mistake in this script
 */
function ed(fields, again) {
    const writes = [];
    for (const [name, value] of Object.entries(fields)) {
        const path = FIELDS[name];
        if (path === undefined) throw new Error('The editor has no field ' + name);
        if (!again && JSON.stringify(editorState[name]) === JSON.stringify(value)) continue;
        editorState[name] = value;
        writes.push({ path, value });
    }
    // What the inspector's sections read (the part read, its scope, an intent let go of), the Themes panel's app and
    // opening, and the inspector opened by the Select tool start the editor's logic, as the app's own writes do; the rest is only shown
    const reacts = (each) => LOGIC_AT.some((at) => each.path.startsWith(at));
    const sections = writes.filter(reacts);
    write(writes.filter((each) => !reacts(each)));
    if (sections.length > 0) write(sections, undefined, true);
}
/**
 * The records whose writes the editor's logic reacts to: the inspector's sections, the Themes panel, which side panel
 * shows, whether the side page shows, the sheets (shown, they read their routes), the chat (the agent's events heard,
 * a request sent, what the next request is about) and the frame (its size, the tool, the layers, whether the app is
 * blank or has screens, the look in use), the keys and what is open (a key heard, what the address asks to open, the
 * Blocks modal shown)
 */
const LOGIC_AT = ['$.data.inspect.', '$.data.themesPanel.', '$.data.rail.sidePanel', '$.data.canvas.sideHidden', '$.data.sheets.', '$.data.talk.', '$.data.choices.', '$.data.rail.layers', '$.data.canvas.size', '$.data.canvas.frame', '$.data.app.blank', '$.data.place.', '$.data.blocks.libraryOpen'];
/**
 * Writes paths of the editor's data, with the path data of icons by name that the data names (the Blocks cards'); with
 * logic, as the app's own writes, which its logic reacts to
 */
function write(writes, icons, logic) {
    if (writes.length === 0) return;
    if (panel && ready) panel.write(ownWrites(OWN, writes), { ...(icons ? { icons } : {}), ...(logic ? { logic: true } : {}) });
    else { pending.push(...writes); if (icons) Object.assign(pendingIcons, icons); }
}
/** Writes a list of the editor's data as records by id */
/**
 * Writes a list as records keyed by id, in order. A write merges into the records there, where a key keeps its place, so
 * a list whose ids changed (a screen moved, or renamed, which would put it last) is cleared first
 */
const listIds = new Map();
function list(name, records) {
    const path = '$.data.' + name;
    const ids = records.map((record) => record.id).join('\n');
    const changed = listIds.has(name) && listIds.get(name) !== ids;
    listIds.set(name, ids);
    const value = Object.fromEntries(records.map((record) => [record.id, record]));
    write(changed ? [{ path, value: null }, { path, value }] : [{ path, value }]);
}

/** The path of the first node kept under a key, anywhere in the editor's screens */
function pathOfKey(key) {
    const visit = (node, at) => {
        if (!node || typeof node !== 'object') return undefined;
        for (const slot of ['children', 'start', 'end', 'body', 'header', 'footer']) {
            const inner = node[slot];
            if (!inner || typeof inner !== 'object') continue;
            if (slot === 'children') {
                for (const [name, child] of Object.entries(inner)) {
                    if (name === key) return at + '.children.' + name;
                    const found = visit(child, at + '.children.' + name);
                    if (found) return found;
                }
            } else {
                const found = visit(inner, at + '.' + slot);
                if (found) return found;
            }
        }
        return undefined;
    };
    for (const [name, screen] of Object.entries((editorDocument && editorDocument.screens) || {})) {
        const found = visit(screen.root, '$.screens.' + name);
        if (found) return found;
    }
    return undefined;
}

function valueOf(payload) {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        if ('value' in payload) return payload.value;
        if ('checked' in payload) return payload.checked;
        if ('key' in payload) return payload.key;
        if ('selected' in payload) return payload.selected;
        if ('text' in payload) return payload.text;
    }
    return payload;
}

// Which editor loads when one does not: the person's own, then Magnetic's (what an admin published), then the code's
const NEXT_EDITOR = { own: 'default', default: 'code' };

async function mountEditor(which) {
    if (panel) { panel.dispose(); panel = null; }
    ready = false;
    const response = await fetch('/assets/editor.json' + (which === 'own' ? '' : '?editor=' + which));
    if (!response.ok) throw new Error('The editor could not load');
    const editor = await response.json();
    // The writes out are lost with the panel whose logic sent them: each fails as a dropped connection does
    for (const waiter of writeWaiters.splice(0)) { clearTimeout(waiter.timer); wroteBack(); waiter.reject(new TypeError('The editor reloaded')); }
    for (const name of Object.keys(writesMirror)) delete writesMirror[name];
    editorDocument = editor.document;
    editorId = editor.id;
    holder.replaceChildren();
    for (const name of Object.keys(editorState)) delete editorState[name];
    panel = host.mount(holder, { document: editor.document, icons: editor.icons, inPage: true, window: true }, T['editor.title']);
    const timer = setTimeout(() => { if (!ready && NEXT_EDITOR[which]) void mountEditor(NEXT_EDITOR[which]); }, READY_MS);
    holder.onstateuiready = null;
    return new Promise((resolve) => {
        const onReady = () => {
            holder.removeEventListener('stateui:ready', onReady);
            clearTimeout(timer);
            ready = true;
            panel.write(Object.entries(EDITOR_DATA).map(([name, value]) => ({ path: FIELDS[name], value })), { logic: true });
            const queued = ownWrites(OWN, pending.splice(0));
            const icons = Object.keys(pendingIcons).length > 0 ? { icons: { ...pendingIcons } } : {};
            for (const name of Object.keys(pendingIcons)) delete pendingIcons[name];
            if (queued.length > 0) panel.write(queued, icons);
            if (editor.fallback) ed({ notice: T['editor.fallback'], noNotice: false });
            // The editor's write effects send the revision the page holds
            if (appRevision !== null) ed({ heldRevision: appRevision });
            for (const resolve of readyWaiters.splice(0)) resolve();
            for (const listener of readyListeners) listener();
            resolve();
        };
        holder.addEventListener('stateui:ready', onReady);
    });
}

holder.addEventListener('stateui:raised', (event) => {
    for (const listener of raisedListeners) listener(event.detail);
    const heard = editorHearing.heard(event.detail);
    if (!heard) return;
    for (const listener of heardListeners) listener(heard.name, heard.payload);
});

/*
 * The chat is the editor's own logic (magnetic's CHAT_LOGIC), which reads the agent's events itself. The page keeps the
 * app read again once a turn ends (the conversation's count of turns done, chatHeld.done, moving on)
 */
let turnsDone;
changeListeners.push((change) => {
    if (change.path !== '$.data.talk.chatHeld') return;
    const done = change.value && typeof change.value.done === 'number' ? change.value.done : 0;
    if (turnsDone !== undefined && done > turnsDone) editorChanged();
    turnsDone = done;
});

/** Sends a request to the agent as if typed in the chat bar (the editor's logic sends it) */
function sendRequest(text) { ed({ chatSent: String(text || '') }, true); }

/** Points the next request at a path as well, by the name it was given; the last five are kept */
function addFocus(path, label) {
    const focus = (Array.isArray(editorState.chatFocus) ? editorState.chatFocus : []).filter((entry) => entry && typeof entry.path === 'string');
    if (focus.some((entry) => entry.path === path)) return;
    ed({ chatFocus: [...focus, { path, label: label || '' }].slice(-5) });
}

/**
 * The Blocks modal (docs/design/magnetic-editor-blocks.md): the components and the library's screens, themes, data and
 * logic, opened by the rail's button or A over the editor. The button is soft while it shows. inspect.js fills it
 */
/**
 * The side panel beside the rail (Screens, Connections, Shared data, Themes, the inspector): the editor page's own sidePanel, which its
 * buttons, closes and rules keep, one open at a time (magnetic's SIDE_LOGIC; the editor's logic reads the lists, SHEETS_LOGIC).
 * The page script follows it for the room the frame has; the editor's logic keeps it in the address (6n)
 */
let sidePanel = '';
function sideChanged(name) { sidePanel = name; }
function openSide(name, open) {
    const next = open ? name : sidePanel === name ? '' : sidePanel;
    ed({ sidePanel: next });
    sideChanged(next);
}
// The chat, the agent's activity and the blank app's hint open and close by the editor's logic (magnetic's FRAME_LOGIC)
function showChat(open) { ed({ chatHidden: !open }); }
/** Something was put on the app (inspect.js): it is no longer blank, and the hint goes */
function appChanged() { if (editorState.blank) ed({ blank: false, notBlank: true }); }

// The person's settings changed (here, on another page or another device): the editor and the app show the new look,
// and the Appearance sheet the look in use and the persona this device uses among the person's personas ('-' for the
// base settings). A choice of another is the editor's logic's to write (magnetic's FRAME_LOGIC); the page applies the
// answer (lookGo)
/** The mode the screens show (the Themes panel's): system follows the person's mode, light or dark wins over it */
// The mode the Themes panel chose for the screens, which the editor's logic keeps for the app in this browser (WINDOW_LOGIC)
let screensMode = 'system';
/**
 * The look in use, which the Appearance sheet's menus show (the appearance record): the editor's own $.theme.active
 * and $.locale are not set while a setting is the system's, and the editor runs in the app's language
 */
function lookNow() {
    const root = document.documentElement;
    return { mode: root.dataset.mode || 'system', motion: root.dataset.motion || 'system', language: root.lang || 'en' };
}
readyListeners.push(() => ed({ lookApplied: lookNow() }));
window.addEventListener('magnetic:settings', (event) => {
    const detail = event.detail;
    if (Array.isArray(detail.personas)) {
        const names = detail.personas.filter((name) => typeof name === 'string');
        const persona = typeof detail.persona === 'string' && detail.persona !== '' ? detail.persona : '-';
        ed({ personas: Object.fromEntries([['-', { _label: T['prefs.basePersona'] }], ...names.map((name) => [name, { _label: name }])]), personaApplied: persona, noPersonas: names.length === 0, noPersonaNote: persona === '-' });
    }
    ed({ lookApplied: lookNow() });
    const changed = detail.changed;
    if (Object.keys(changed).length === 0) return;
    if (panel) panel.view(changed);
    // a mode the Themes panel chose for the screens wins over the person's there
    const { mode, ...rest } = changed;
    host.view(screensMode === 'system' ? changed : rest);
});
let lookGoAt = 0;
changeListeners.push((change) => {
    if (change.path !== FIELDS.lookGo) return;
    const answer = change.value;
    if (!answer || typeof answer !== 'object' || answer.at === lookGoAt || !answer.change || !answer.look) return;
    lookGoAt = answer.at;
    window.magneticSettings.written(answer.change, answer.look);
});


// The tool in use is the editor's logic's (magnetic's FRAME_LOGIC); the inspector follows it
let tool = 'use';

/** The tool, as the editor's logic settles it, and whether a view other than Screens shows */
changeListeners.push((change) => {
    if (change.path === FIELDS.appView) { appView = change.value === true; showShownIn(); return; }
    // The icons the Blocks' cards name that the core set lacks (BLOCKS_LOGIC): the runtime's icons, which logic does not write
    if (change.path === FIELDS.blocksIcons) {
        if (change.value && typeof change.value === 'object' && Object.keys(change.value).length > 0) write([{ path: FIELDS.blocksIcons, value: change.value }], change.value);
        return;
    }
    if (change.path === FIELDS.toolNow && typeof change.value === 'string' && change.value !== tool) { tool = change.value; for (const listener of toolListeners) listener(tool); }
});

const toolListeners = [];
function setTool(name) { tool = name; ed({ toolNow: name }); for (const listener of toolListeners) listener(name); }

/**
 * The editor's keys are its own key bindings (magnetic's KEY_ON and PLACE_LOGIC). Escape closes the Blocks modal there,
 * else comes back (escapeAt) for what the page still holds, in turn, and closes the chat when none of it took the key
 */
let escapeAt = 0;
changeListeners.push((change) => {
    if (change.path !== FIELDS.escapeAt || typeof change.value !== 'number' || change.value === escapeAt) return;
    escapeAt = change.value;
    for (const listener of escapeListeners) if (listener()) return;
    showChat(false);
});
/** What Escape lets go of, in turn: inspect.js adds placing and the selection, screens.js the selected screen */
const escapeListeners = [];

// Without the editor, Ctrl+Shift+- (Cmd on a Mac) zooms out to it; in the editor the zoom chords are its key bindings
document.addEventListener('keydown', (event) => {
    if (editing() || zoomChord(event) !== 'out') return;
    event.preventDefault();
    zoomOut();
});

// The editor shows and hides by zooming (Ctrl+Shift+= and Ctrl+Shift+-), from the page or, through the runtime, from
// the app or the editor
function editing() { return document.body.classList.contains('editing'); }

/** 'in' for Ctrl+Shift+= (Ctrl+Shift++ on the keypad), 'out' for Ctrl+Shift+-, else null; Cmd on a Mac */
function zoomChord(event) {
    if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return null;
    if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') return 'in';
    if (event.key === '_' || event.key === '-' || event.code === 'NumpadSubtract') return 'out';
    return null;
}

/** Zooming out of the running app: to the editor's page, on the screen that was showing (the editor zooms by its own logic) */
function zoomOut() {
    if (!editing()) location.assign('/edit/' + location.pathname.slice('/apps/'.length) + location.search);
}

// A chord an app in the page names comes as stateui:key (data-host-keys): the live app's zoom chords, which the live
// app's runtime keeps from the page, go to the editor's logic as its keys
addEventListener('stateui:key', (event) => {
    const key = event.detail && event.detail.key;
    const zoom = key === ${JSON.stringify(ZOOM_KEYS.in)} ? 'appZoomIn' : key === ${JSON.stringify(ZOOM_KEYS.out)} ? 'appZoomOut' : null;
    if (zoom === null) return;
    if (editing()) ed({ keyPress: zoom });
    else if (zoom === 'appZoomOut') zoomOut();
});

// Editing the editor itself: each change shows in the editor around it, a moment after it is saved
let reloadTimer = null;
function editorChanged() {
    if (appId !== editorId) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => void mountEditor('own').then(showAll), 800);
}

// The app's revision as this page last read or wrote it: one for all the page's writers (the inspector, the Screens
// panel, the views), so a change of one is not a conflict for the next. Each sets it from the answer of its write and
// from what it draws from, and sends it with its next write; a write by the agent or another window is then a conflict.
// A revision only moves on: an answer that was read before a write of the page and arrives after it does not put the
// page back. read says the page read the revision (a view's load, a list read again after a conflict) instead of
// getting it as the answer of its own write: what another script drew at the revision before may be stale, and its
// listener reads that again
let appRevision = null;
const revisionListeners = [];
// A revision read while a write of the page is out is held until its answer: the write's own revision, read before
// its answer came back, is then not taken for a change made elsewhere
let heldRead = null;
/** The revision held moves on (never back), in the editor's state too, where the write effects send it from */
function revised(next, read) {
    if (typeof next !== 'number' || (appRevision !== null && next <= appRevision)) return;
    if (read === true && writesOut > 0 && appRevision !== null) { heldRead = heldRead === null ? next : Math.max(heldRead, next); return; }
    appRevision = next;
    ed({ heldRevision: next });
    for (const listener of revisionListeners) listener(next, read === true);
}
// The app's revision comes with each document the live view gets over its sync (stateui:document, the app part's
// revision the document was assembled from): the page asks the server for none
let documentWaiters = [];
addEventListener('stateui:document', (event) => {
    const part = event.detail ? event.detail.part : undefined;
    if (typeof part !== 'number') return;
    revised(part, true);
    const waiting = documentWaiters;
    documentWaiters = [];
    for (const resolve of waiting) resolve();
});
/** How long a read of the revision waits for the live view's next document before it answers with the one it has */
const REVISION_WAIT_MS = 5000;
/**
 * The app's revision, newer than the one the page holds when there is one: the part revision of the document the live
 * view shows or one heard while a write was out, else of the next document it gets (a refused write's newer revision
 * is on its way over the sync). The one the page then holds, null when none came
 */
async function readRevision() {
    const held = appRevision;
    const newest = () => {
        const shown = host && host.snapshot ? host.snapshot() : undefined;
        const part = shown && typeof shown.part === 'number' ? shown.part : null;
        return [part, heldRead].reduce((most, each) => (each !== null && (most === null || each > most) ? each : most), null);
    };
    const take = () => {
        const next = newest();
        if (next === null || (appRevision !== null && next <= appRevision)) return false;
        appRevision = next;
        ed({ heldRevision: next });
        for (const listener of revisionListeners) listener(next, true);
        return true;
    };
    if (take() || (appRevision !== null && appRevision !== held)) return appRevision;
    await new Promise((resolve) => {
        const timer = setTimeout(resolve, REVISION_WAIT_MS);
        documentWaiters.push(() => { clearTimeout(timer); resolve(); });
    });
    take();
    return appRevision;
}
// The page's writes of the app are the editor's document write effects (docs/design/editor-all-stateui.md, stage 3):
// nodesWrite, screensWrite and viewsWrite, sent one at a time in the order asked, each at the revision the one before
// it left. send(kind, fields) writes the request in the editor's state once the writes before it answered, and answers
// once the effect has
const WRITES_AT = '$.data.writes.';
let writesSent = 0;
let writesOut = 0;
let writeWaiters = [];
let writesDone = [];
const writesMirror = {};
/** The value at a path of what the editor's logic wrote of its writes, kept from its changes */
function mirrored(path) {
    let current = writesMirror;
    for (const step of path.slice(WRITES_AT.length).split('.')) {
        if (!current || typeof current !== 'object') return undefined;
        current = current[step];
    }
    return current;
}
function mirror(path, op, value) {
    const steps = path.slice(WRITES_AT.length).split('.');
    let current = writesMirror;
    for (const step of steps.slice(0, -1)) {
        if (!current[step] || typeof current[step] !== 'object') current[step] = {};
        current = current[step];
    }
    const last = steps[steps.length - 1];
    if (op === 'delete' || value === undefined) delete current[last];
    else if (op === 'merge' && current[last] && typeof current[last] === 'object') Object.assign(current[last], value);
    else current[last] = value;
}
function wroteBack() {
    writesOut -= 1;
    if (writesOut > 0) return;
    const held = heldRead;
    heldRead = null;
    if (held !== null) revised(held, true);
    const done = writesDone;
    writesDone = [];
    for (const resolve of done) resolve();
}
holder.addEventListener('stateui:change', (event) => {
    const change = event.detail;
    if (change && typeof change.path === 'string') {
        // A field the app wrote (a section's intent, set by its on commands) is no longer what the page last wrote there
        const field = FIELD_AT.get(change.path);
        if (field !== undefined) editorState[field] = change.op === 'delete' ? undefined : change.value;
        for (const listener of changeListeners) listener(change);
    }
    if (!change || typeof change.path !== 'string' || !change.path.startsWith(WRITES_AT)) return;
    mirror(change.path, change.op, change.value);
    const moved = mirrored(WRITES_AT + 'heldRevision');
    if (typeof moved === 'number' && (appRevision === null || moved > appRevision)) {
        appRevision = moved;
        editorState.heldRevision = moved;
        for (const listener of revisionListeners) listener(moved, false);
    }
    const first = writeWaiters[0];
    if (!first) return;
    const status = mirrored(first.holder + '.status');
    if (!status || typeof status !== 'object') return;
    if (first.token === undefined) {
        if (status.state === 'loading' && status.token !== first.before) { first.token = status.token; clearTimeout(first.timer); }
        return;
    }
    if (status.token !== first.token || (status.state !== 'ready' && status.state !== 'error')) return;
    writeWaiters.shift();
    wroteBack();
    startNext();
    if (status.state === 'ready') {
        const value = mirrored(first.holder + '.value');
        first.resolve({ ok: true, status: 200, json: () => Promise.resolve(value === undefined ? {} : value) });
        return;
    }
    const error = mirrored(first.holder + '.error') || {};
    // A write the server never answered fails as fetch does, with a TypeError
    if (typeof error.status !== 'number') { first.reject(new TypeError(error.reason || 'The write was not answered')); return; }
    first.resolve({ ok: false, status: error.status, json: () => Promise.resolve(error.value && typeof error.value === 'object' ? error.value : { message: error.reason }) });
});
/** How long the first write waiting may take to leave before it is taken for one the editor's logic never sent */
const WRITE_START_MS = 10000;
/**
 * Writes the request of the first write waiting, which must leave soon: one that does not fails as a dropped connection
 * does, and the next is first. A request path holds one request, so each is written once the one before it answered
 */
function startNext() {
    const first = writeWaiters[0];
    if (!first || first.token !== undefined || first.timer !== undefined) return;
    first.before = (mirrored(first.holder + '.status') || {}).token;
    panel.write([{ path: first.holder + '.request', value: first.request }], { logic: true });
    first.timer = setTimeout(() => {
        if (writeWaiters[0] !== first || first.token !== undefined) return;
        writeWaiters.shift();
        wroteBack();
        first.reject(new TypeError('The write was not sent'));
        startNext();
    }, WRITE_START_MS);
}
/** The editor's panel, once it is ready: a write effect runs in its logic */
function panelReady() {
    return panel && ready ? Promise.resolve() : new Promise((resolve) => readyWaiters.push(resolve));
}
const readyWaiters = [];
/**
 * Sends one write of the app (kind nodes, screens or views; a views write names its view's route in what) with the
 * revision held when it leaves: a response's ok, status and json(), as fetch gives them
 */
async function send(kind, fields) {
    writesOut += 1;
    try {
        if (appRevision === null) await readRevision();
        await panelReady();
    } catch (error) {
        wroteBack();
        throw error;
    }
    writesSent += 1;
    const holder = WRITES_AT + kind + 'Write';
    return new Promise((resolve, reject) => {
        writeWaiters.push({ holder, request: { app: appId, ...fields, sent: writesSent }, before: undefined, token: undefined, timer: undefined, resolve, reject });
        startNext();
    });
}
/** Undo or Redo of the write effects' history: the next step's writes go back (or forward again) in the editor's logic */
function stepHistory(direction) {
    if (!panel) return;
    panel.write([{ path: WRITES_AT + 'history.run', value: direction }], { logic: true });
}
/** Done when the writes sent so far have their answers */
function written() {
    return writesOut === 0 ? Promise.resolve() : new Promise((resolve) => writesDone.push(resolve));
}
// The page holds a revision from the start, so its first write is never sent without one
if (document.body.classList.contains('editing')) void readRevision();

// The language the board shows the app in, and the app's default. The live app's language is the live view's own
// (stateuiHost.view, ?locale=, else the page's data-locale: the person's language), which nothing syncs and nothing
// saves. It is read from the live view after each load of the app (its snapshot's locale, absent when the runtime
// refused it), so it follows a load that changed the app's default or removed the language shown. The line in the chat
// bar says it while it is not the app's default, in the Screens view, with Back to the default
let previewLocale = null;
let previewBase = 'en';
/** Who hears the board's language change (the inspector, whose Translations put that language first) */
const shownInListeners = [];
const languageNames = (() => { try { return new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }); } catch { return null; } })();
function languageName(code) { try { return (languageNames && languageNames.of(code)) || code; } catch { return code; } }
/** previewLocale and previewBase from what the live view shows now, and the line drawn from them */
function readShownIn() {
    const shown = host && host.snapshot ? host.snapshot() : undefined;
    if (!shown) return;
    const base = shown.document && typeof shown.document.locale === 'string' && shown.document.locale ? shown.document.locale : 'en';
    const was = previewLocale;
    previewBase = base;
    previewLocale = typeof shown.locale === 'string' && shown.locale !== base ? shown.locale : null;
    drawShownIn();
    if (previewLocale !== was) for (const listener of shownInListeners) listener(previewLocale);
}
function drawShownIn() {
    if (previewLocale !== null) ed({ shownIn: fill(T['shell.shownIn'], { language: languageName(previewLocale) }), backToDefault: fill(T['shell.backToDefault'], { language: languageName(previewBase) }) });
    showShownIn();
}
function showShownIn() { ed({ noShownIn: previewLocale === null || appView }); }
/**
 * Shows the board's live app in a language: the shell's choice from now on, so a ?locale= the page was opened with
 * leaves the address (a reload shows the app's default again)
 */
function showIn(change) {
    if (!change || typeof change.locale !== 'string' || !host || !host.view) return;
    const query = new URLSearchParams(location.search);
    if (query.has('locale')) {
        query.delete('locale');
        const search = query.toString().replace(/%2C/g, ',');
        history.replaceState(history.state, '', location.pathname + (search ? '?' + search : '') + location.hash);
    }
    host.view({ locale: change.locale });
    readShownIn();
}
/**
 * The Themes panel is the editor page's own (magnetic's editor.mjs, THEMES_LOGIC): opened, the other panels beside the
 * rail close; the theme its choice names is the one the screens show, the live view's own (view({ theme }))
 */
changeListeners.push((change) => {
    // A page of the canvas kept a revision of its own write in the editor (its embeddedApp's outputs)
    if (change.path === FIELDS.heldRevision && typeof change.value === 'number') revised(change.value);
    if (change.path === FIELDS.sidePanel && typeof change.value === 'string') sideChanged(change.value);
    if (change.path === FIELDS.themesShownName && typeof change.value === 'string' && change.value !== '' && host && host.view) host.view({ theme: change.value });
    // The mode the screens show, apart from the editor's: system gives them the person's mode again
    if (change.path === FIELDS.themesShownMode && typeof change.value === 'string' && change.value !== '' && host && host.view) {
        screensMode = change.value;
        host.view({ mode: screensMode === 'system' ? document.documentElement.dataset.mode || 'system' : screensMode });
    }
});
// Each load of the live app (the first, and one a change of the app's document needs) says again what it shows
window.addEventListener('stateui:ready', readShownIn);
heardListeners.push((name) => {
    if (name === 'previewBack') showIn({ locale: previewBase });
});

// What /assets/inspect.js uses of the editor: the tools, the editor and the paths the next turn is about
const magneticShell = {
    /**
     * A placed page's script: mounted(panel, element, document) now if it is mounted, and each time it is; disposed()
     * when it goes
     */
    page(name, script) {
        placedScripts[name] = script;
        if (placed[name]) script.mounted(placed[name].panel, placed[name].element, placedDocuments[name]);
    },
    tool: () => tool,
    setTool,
    onTool: (listener) => toolListeners.push(listener),
    editing,
    /** Points the next request at a path; the State tab opens the chat to ask, a node added to the chat leaves it as it is */
    ask(path, label, open = true) {
        addFocus(path, label);
        if (open) showChat(true);
    },
    editorChanged,
    appChanged,
    /**
     * The app's revision the page holds, or null before it read one. revised(next, read) moves it on (never back);
     * onRevision(listener(next, read)) hears it move; readRevision() reads it from the server. send(kind, fields) makes one
     * write of the app through the editor's write effects (nodes, screens or views), after the ones before it, at the
     * revision held then, and answers as fetch does; written() is done when those sent so far are
     */
    revision: () => appRevision,
    /** Sends a request to the agent as if typed in the chat bar: the Blocks modal asks for a library screen or module */
    request: (text) => sendRequest(text),
    /** Shows or hides the Blocks modal */
    revised,
    readRevision,
    onRevision: (listener) => revisionListeners.push(listener),
    send,
    /** Undo (undo) or Redo (redo) of the write effects' history */
    stepHistory,
    written,
    onEscape: (listener) => escapeListeners.push(listener),
    showInspector: (open) => openSide('inspector', open),
    /**
     * Shows the board's live app in a language (the Locale view's Show on the board): { locale }. Held by the live view,
     * not saved and not kept across a reload; while it is not the app's default a line in the chat bar says it, with
     * the way back to the default
     */
    showIn,
    /** The language the board shows the app in when it is not the app's default; else null */
    previewLocale: () => previewLocale,
    /** Hears the board's language change: listener(previewLocale) */
    onShownIn: (listener) => shownInListeners.push(listener),
    /** The languages the Locale view holds, added and not yet saved with a first translation: set by the views */
    languagesHeld: null,
    /** Shows a view by its name (statenet, as the inspector's Open Statenet asks): set by the views */
    showView: null,
    /** Shows the Logic view with a unit open at the side, by its id (rules.addBookPressed, as the inspector's Open in Logic asks): set by the views */
    openUnit: null,
    editor: {
        set: ed,
        list,
        write,
        state: editorState,
        pathOf: pathOfKey,
        onHeard: (listener) => heardListeners.push(listener),
        onRaised: (listener) => raisedListeners.push(listener),
        onReady: (listener) => readyListeners.push(listener),
        onChange: (listener) => changeListeners.push(listener),
        frame: () => (panel ? panel.frame() : null),
        /** Runs a command of a node of the editor by its state path (focus on a control the inspector drew) */
        command: (target, command, value) => { if (panel && ready) panel.command(target, command, value); },
        inspect: (query) => (panel ? panel.inspect(query) : Promise.resolve(undefined))
    }
};
window.magneticShell = magneticShell;

/**
 * The editor's views (docs/design/magnetic-show-views.md) are the editor's logic (magnetic's CANVAS_LOGIC): the view
 * shown, kept per app in this browser, the pages on the stage, the zoom, Back and where the side panel and the Locale
 * view ask to go. This glue keeps what still needs the live app until the editor holds it (docs/design/editor-all-stateui.md,
 * 6p): the app scope the side's unit forms choose places from, the board's language, and drawing the editor again
 * after a write of Statenet or the Components view lands while the editor edits itself
 */
(function views() {
const shell = window.magneticShell;
const editor = shell.editor;
let view = 'screens';
let sideHidden = true;
/** A field of the editor's canvas record, whole or one of its fields, as each change gives it: the record kept here follows */
function follow(record, at, change) {
    if (change.path === at) { if (change.value && typeof change.value === 'object') Object.assign(record, change.value); return true; }
    if (!change.path.startsWith(at + '.')) return false;
    record[change.path.slice(at.length + 1)] = change.value;
    return true;
}
/** A view shown, by its name (the inspector's Open Statenet) */
shell.showView = (name) => editor.set({ view: name });
/** The Logic view, with a unit open at the side: the side panel reads the logic and opens it */
shell.openUnit = (id) => { editor.set({ view: 'logic' }); void askUnit({ go: 'open', unit: id }); };
shell.onEscape(() => { if (view !== 'screens' && !sideHidden) { editor.set({ sideHidden: true }); return true; } return false; });
/** A unit the Logic view or the inspector asks the side to open, with the app scope its forms choose places from */
async function askUnit(ask) {
    let scope = {};
    try { scope = (window.magneticReads && (await window.magneticReads.scope())) || {}; } catch { /* the forms still offer a typed path */ }
    editor.set({ sideUnitAsk: { go: '', unit: '', group: '', name: '', ...ask, scope, at: Date.now() } });
}
const logicAsk = { go: '', unit: '', group: '', name: '', at: 0 };
const localeAsk = { go: '', locale: '', at: 0 };
let languagesHeld = [];
editor.onChange((change) => {
    if (change.path === '$.data.canvas.view') { if (typeof change.value === 'string') view = change.value; return; }
    if (change.path === '$.data.canvas.sideHidden') { sideHidden = change.value !== false; return; }
    // Statenet or the Components view wrote: the editor shows the change when it edits itself
    if (change.path === '$.data.canvas.statenetAgain') { shell.editorChanged(); return; }
    if (change.path.startsWith('$.data.canvas.componentsWritten')) {
        const state = change.value && typeof change.value === 'object' ? change.value.state : change.value;
        if (state === 'ready') shell.editorChanged();
        return;
    }
    if (change.path === '$.data.canvas.languagesHeld') { languagesHeld = Array.isArray(change.value) ? change.value.filter((code) => typeof code === 'string') : []; return; }
    // The Logic view asks the side to open a unit or a new one
    const askAt = logicAsk.at;
    if (follow(logicAsk, '$.data.canvas.logicAsk', change)) {
        if (logicAsk.at !== askAt && logicAsk.go) void askUnit({ go: logicAsk.go, unit: logicAsk.unit || '', group: logicAsk.group || '', name: logicAsk.name || '' });
        return;
    }
    // Show on the board: the board's live app in the language chosen (the view goes to Screens by the editor's logic)
    const at = localeAsk.at;
    if (follow(localeAsk, '$.data.canvas.localeAsk', change) && localeAsk.at !== at && localeAsk.go === 'board' && localeAsk.locale) shell.showIn({ locale: localeAsk.locale });
});
shell.languagesHeld = () => languagesHeld.slice();
// The board's language, which Show the app in starts at
const boardShown = (code) => editor.set({ boardLocale: code || '' });
shell.onShownIn(boardShown);
boardShown(shell.previewLocale());
})();

// Without the editor, a hint says once in this browser how to open it
const hint = document.getElementById('hint');
if (/Mac|iPhone|iPad/.test(navigator.platform)) hint.querySelector('kbd').textContent = 'Cmd';
function hideHint() { hint.classList.add('gone'); setTimeout(() => { hint.hidden = true; }, 400); }
let hinted = false;
try { hinted = localStorage.getItem('magnetic.hinted') === '1'; localStorage.setItem('magnetic.hinted', '1'); } catch { /* storage may be blocked */ }
if (!editing() && !hinted) { hint.hidden = false; setTimeout(hideHint, 5000); }

/** Everything the editor shows, written again after it (re)loads */
function showAll() {
    const blank = document.body.dataset.blank === 'true';
    ed({
        toolNow: tool,
        blank,
        notBlank: !blank,
        models: Object.fromEntries(MODELS.map((item) => [item.id, { _label: item.label }]))
    });
    drawShownIn();
}

// The running app's page loads no editor: Ctrl+Shift+- loads the editor's page
if (host && editing()) {
    const asked = new URLSearchParams(location.search).get('editor');
    const which = asked === 'default' || asked === 'code' ? asked : 'own';
    mountEditor(which).then(showAll, () => { if (NEXT_EDITOR[which]) void mountEditor(NEXT_EDITOR[which]).then(showAll); });
}
`;
