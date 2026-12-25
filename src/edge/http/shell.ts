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

// The person's settings changed (here, on another page or another device): the editor and the app show the new look,
// and the Appearance sheet the look in use and the persona this device uses among the person's personas ('-' for the
// base settings). A choice of another is the editor's logic's to write (magnetic's FRAME_LOGIC); the page applies the
// answer (lookGo)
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
    // a mode the Themes panel chose for the screens wins over the person's there (the host keeps it)
    host.view(changed);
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

holder.addEventListener('stateui:change', (event) => {
    const change = event.detail;
    if (!change || typeof change.path !== 'string') return;
    // A field the app wrote (a section's intent, set by its on commands) is no longer what the page last wrote there
    const field = FIELD_AT.get(change.path);
    if (field !== undefined) editorState[field] = change.op === 'delete' ? undefined : change.value;
    for (const listener of changeListeners) listener(change);
});

// The side panel open, which the frame's room follows; a write of the app while the editor edits itself draws it again
changeListeners.push((change) => {
    if (change.path === FIELDS.sidePanel && typeof change.value === 'string') sideChanged(change.value);
    if (change.path === FIELDS.editorWritten && typeof change.value === 'number' && change.value > 0) editorChanged();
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
    onEscape: (listener) => escapeListeners.push(listener),
    showInspector: (open) => openSide('inspector', open),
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

/*
 * The editor's views (docs/design/magnetic-show-views.md) are the editor's logic (magnetic's CANVAS_LOGIC). Escape in a
 * view other than Screens closes its side, until the keys go with the shell (6q)
 */
(function views() {
const editor = window.magneticShell.editor;
let view = 'screens';
let sideHidden = true;
window.magneticShell.onEscape(() => { if (view !== 'screens' && !sideHidden) { editor.set({ sideHidden: true }); return true; } return false; });
editor.onChange((change) => {
    if (change.path === '$.data.canvas.view' && typeof change.value === 'string') view = change.value;
    if (change.path === '$.data.canvas.sideHidden') sideHidden = change.value !== false;
});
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
}

// The running app's page loads no editor: Ctrl+Shift+- loads the editor's page
if (host && editing()) {
    const asked = new URLSearchParams(location.search).get('editor');
    const which = asked === 'default' || asked === 'code' ? asked : 'own';
    mountEditor(which).then(showAll, () => { if (NEXT_EDITOR[which]) void mountEditor(NEXT_EDITOR[which]).then(showAll); });
}
`;
