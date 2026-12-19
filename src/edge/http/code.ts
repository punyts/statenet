import { SCRIPT_TEXTS } from './text.js';

/**
 * `/assets/code.js`: the editor's Code mode (docs/design/magnetic-code-mode.md), after `/assets/views.js`.
 *
 * The Preview/Code switch on the live screen's card (screens.js calls enter and leave) shows the Code pane over the area the panels leave. The
 * pane lists the app's parts (`GET /edit/<id>/views/code`): its screens, its app node, its own logic, and the modules,
 * themes and models it uses. Entering Code mode opens the part the view is about: the inspector's selection (its node
 * at the cursor), else the screen worked on, the theme chosen in the Theme view, or the app's logic in the Logic view.
 *
 * A part opens laid out with 4 spaces. What the person types is kept per part as a draft until it is saved or read
 * again, so switching parts loses nothing. Stored shows the part as it is kept and may be edited; Expanded shows what
 * the app runs (patterns, composed components, theme layers and model chains applied) and is read only. Save (or
 * Ctrl/Cmd+S in the editor) posts the whole part (`POST /edit/<id>/views/code`), which the server turns into the
 * operations of the tool that writes it; a write of the app goes after the page's other writes of it
 * (magneticShell.written). A refusal marks its problems on their lines; a part changed elsewhere since it was read
 * (409) is said, and Reload reads it again. Leaving Code mode selects the node at the cursor in the inspector.
 */
export const CODE_JS = String.raw`${SCRIPT_TEXTS}(function code() {
const shell = window.magneticShell;
if (!shell) return;
const editor = shell.editor;
const appId = document.body.dataset.appId;
const base = '/edit/' + encodeURIComponent(appId) + '/views/code';
/** The kinds of part that are the app itself: they are written at the app's revision, after the page's other writes of it */
const OF_APP = ['screen', 'app', 'appLogic'];
const INDENT = 4;

let mode = 'preview';
/** The part open, "<kind>:<name>" */
let open = '';
let shown = 'stored';
/** Each part read this visit: { kind, name, revision, body, expanded, text } (text is the draft, the stored JSON laid out until edited) */
const parts = new Map();
/** The path of the value at the cursor in the part open */
let cursor = '$';
let readTurn = 0;

function keyOf(kind, name) { return kind + ':' + name; }
function split(key) { const at = key.indexOf(':'); return { kind: key.slice(0, at), name: key.slice(at + 1) }; }
function laid(value) { return JSON.stringify(value === undefined ? {} : value, null, INDENT); }
function fill(text, values) { return String(text).replace(/\{(\w+)\}/g, (all, name) => (values[name] === undefined ? all : String(values[name]))); }
function says(text) { editor.set({ codeStatus: text || '', noCodeStatus: !text }); }
function edited(part) { return part.text !== laid(part.body); }
/** Runs a command of the pane's codeEditor */
function runCommand(command) { const at = editor.pathOf('codeEditor'); if (at) editor.command(at, command); }

function labelOf(kind, name) {
    const what = T['code.kind.' + kind] || kind;
    return kind === 'app' || kind === 'appLogic' ? what : what + ' · ' + name;
}

async function getJson(query) {
    const response = await fetch(base + query);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || T['code.loadFailed']);
    return body;
}

/** Lists the parts in the selector; the answer's parts */
async function listParts() {
    const answer = await getJson('');
    const listed = Array.isArray(answer.parts) ? answer.parts : [];
    editor.set({ codeParts: Object.fromEntries(listed.map((part) => [keyOf(part.kind, part.name), { _label: labelOf(part.kind, part.name) }])) });
    return listed;
}

/** Reads a part from the server; a draft of it is dropped only when asked (Reload) */
async function readPart(key, dropDraft) {
    const { kind, name } = split(key);
    const answer = await getJson('?kind=' + encodeURIComponent(kind) + '&name=' + encodeURIComponent(name));
    const before = parts.get(key);
    const keep = before && !dropDraft && edited(before);
    const part = { kind, name, revision: answer.revision, body: answer.body, expanded: answer.expanded, text: keep ? before.text : laid(answer.body) };
    parts.set(key, part);
    if (OF_APP.includes(kind)) shell.revised(answer.revision);
    return part;
}

/** Shows the part open as Stored (its draft, editable) or Expanded (read only) */
function show() {
    const part = parts.get(open);
    if (!part) { editor.set({ codeText: '', codeReadonly: true, codeProblems: {} }); return; }
    const readonly = shown === 'expanded';
    editor.set({ codePart: open, codeShown: shown, codeReadonly: readonly, codeText: readonly ? laid(part.expanded) : part.text, codeProblems: {} });
    if (readonly) says(T['code.readonly']);
    else says(part.revisionMoved ? T['code.changedElsewhere'] : '');
}

async function openPart(key, path) {
    const turn = ++readTurn;
    open = key;
    try {
        if (!parts.has(key)) await readPart(key, false);
    } catch (error) {
        if (turn === readTurn) { says(error.message); show(); }
        return;
    }
    if (turn !== readTurn) return;
    show();
    cursor = path || '$';
    // Written through '' so the same path as the part before still moves the cursor in this one
    editor.set({ codePath: '' });
    editor.set({ codePath: cursor });
}

/** The part and the path in it of a state path the inspector selected ($.screens.home.children.title is $.root.children.title of the screen home) */
function codePlaceOf(statePath) {
    if (typeof statePath !== 'string') return null;
    const screen = /^\$\.screens\.([^.[]+)(.*)$/.exec(statePath);
    if (screen) return { key: keyOf('screen', screen[1]), path: '$.root' + screen[2] };
    if (statePath === '$.app' || statePath.startsWith('$.app.') || statePath.startsWith('$.app[')) return { key: keyOf('app', 'app'), path: '$' + statePath.slice('$.app'.length) };
    return null;
}

/** The node at a path of a part, as the inspector names it; null when the path is in no node */
function nodePathOf(key, path) {
    const { kind, name } = split(key);
    const step = '(?:\\.children(?:\\.[^.[\\]]+|\\[(?:"(?:[^"\\\\]|\\\\.)*")\\]))';
    if (kind === 'screen') {
        const found = new RegExp('^\\$\\.root(' + step + '*)').exec(path);
        return found ? '$.screens.' + name + found[1] : null;
    }
    if (kind === 'app') {
        const found = new RegExp('^\\$(' + step + '*)').exec(path);
        return found ? '$.app' + found[1] : null;
    }
    return null;
}

/** The part the view shown is about: the inspector's selection, the screen worked on, the theme chosen, the app's logic */
function defaultPlace(listed) {
    const has = (key) => listed.some((part) => keyOf(part.kind, part.name) === key);
    const views = window.magneticViews;
    const view = views ? views.view() : 'screens';
    if (view === 'theme' && views.theme && views.theme() && has(keyOf('theme', views.theme()))) return { key: keyOf('theme', views.theme()) };
    if (view === 'logic' && has(keyOf('appLogic', 'logic'))) return { key: keyOf('appLogic', 'logic') };
    const selected = codePlaceOf(shell.selectedPath ? shell.selectedPath() : null);
    if (selected && has(selected.key)) return selected;
    const screens = window.magneticScreens;
    const current = screens && screens.current ? screens.current() : null;
    if (current && has(keyOf('screen', current))) return { key: keyOf('screen', current) };
    if (open && has(open)) return { key: open };
    const first = listed[0];
    return first ? { key: keyOf(first.kind, first.name) } : null;
}

async function enter() {
    mode = 'code';
    editor.set({ codeMode: 'code', codeHidden: false });
    // the live screen card's switch shows the mode (screens.js)
    if (window.magneticScreens) window.magneticScreens.redraw();
    let listed;
    try { listed = await listParts(); } catch (error) { says(error.message); return; }
    const place = defaultPlace(listed);
    if (place) await openPart(place.key, place.path);
    else show();
    runCommand('focus');
}

function leave() {
    mode = 'preview';
    editor.set({ codeMode: 'preview', codeHidden: true });
    if (window.magneticScreens) window.magneticScreens.redraw();
    const node = nodePathOf(open, cursor);
    const selected = shell.selectedPath ? shell.selectedPath() : null;
    if (node && node !== selected && shell.inspectPart && shown === 'stored') shell.inspectPart(node);
}

async function save() {
    if (shown !== 'stored') return;
    const part = parts.get(open);
    if (!part) return;
    let body;
    try { body = JSON.parse(part.text); } catch { says(T['code.notJson']); return; }
    if (!body || typeof body !== 'object' || Array.isArray(body)) { says(T['code.notObject']); return; }
    const key = open;
    const sentText = part.text;
    const send = async () => {
        says(T['code.saving']);
        // The body it was read from goes too: a revision moved by another write that left this part as read is no conflict
        const response = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: part.kind, name: part.name, revision: part.revision, base: part.body, body }) });
        const answer = await response.json().catch(() => ({}));
        return { response, answer };
    };
    let result;
    try {
        // A part of the app carries its own revision: it goes after the page's writes of the app before it
        if (OF_APP.includes(part.kind)) await shell.written();
        result = await send();
    } catch {
        says(T['code.unreachable']);
        return;
    }
    if (!result) return;
    const { response, answer } = result;
    if (response.status === 409) { part.revisionMoved = true; if (open === key) says(T['code.changedElsewhere']); return; }
    if (!response.ok) {
        const errors = Array.isArray(answer.errors) ? answer.errors : [];
        if (open === key) {
            editor.set({ codeProblems: Object.fromEntries(errors.map((error, index) => ['p' + (index + 1), { path: error.path || '$', message: error.message || '' }])) });
            says(errors.length > 0 ? fill(T['code.refused'], { count: errors.length }) : (answer.message || T['code.refusedOne']));
        }
        return;
    }
    if (answer.appRevision !== undefined) shell.revised(answer.appRevision);
    part.revisionMoved = false;
    // What was typed after Save was pressed stays a draft over what was saved
    const typedSince = part.text !== sentText ? part.text : null;
    try {
        const read = await readPart(key, true);
        if (typedSince !== null) read.text = typedSince;
    } catch { /* what shows stays */ }
    if (open === key) {
        if (typedSince === null) show();
        says(answer.unchanged ? T['code.unchanged'] : T['code.saved']);
    }
}

editor.onHeard((name, payload) => {
    const value = payload && typeof payload === 'object' && 'value' in payload ? payload.value : payload;
    if (name === 'codeMode') {
        if (value === 'code' && mode !== 'code') void enter();
        else if (value === 'preview' && mode !== 'preview') leave();
        return;
    }
    if (mode !== 'code') return;
    if (name === 'codePart' && typeof value === 'string' && value !== open) { void openPart(value); return; }
    if (name === 'codeShown' && (value === 'stored' || value === 'expanded') && value !== shown) { shown = value; show(); return; }
    if (name === 'codeInput' && typeof value === 'string' && shown === 'stored') {
        const part = parts.get(open);
        if (part) part.text = value;
        return;
    }
    if (name === 'codeCursor') {
        const path = payload && typeof payload === 'object' && typeof payload.path === 'string' ? payload.path : null;
        if (path) cursor = path;
        return;
    }
    if (name === 'codeFormat') { runCommand('format'); return; }
    if (name === 'codeReload') {
        const key = open;
        void readPart(key, true).then((part) => { part.revisionMoved = false; if (open === key) show(); }, (error) => says(error.message));
        return;
    }
    if (name === 'codeSave') void save();
});

/**
 * A write of the app (here, the agent, the inspector, another window) moves the revision of every part of the app: one
 * not edited here is read again; an edited one keeps its draft and takes the new revision when what it was read from is
 * unchanged, else it is marked changed elsewhere until Reload
 */
shell.onRevision((next) => {
    for (const [key, part] of parts) {
        if (!OF_APP.includes(part.kind) || part.revision >= next) continue;
        if (!edited(part)) {
            parts.delete(key);
            if (mode === 'code' && open === key) void openPart(key, cursor);
            continue;
        }
        const { kind, name } = split(key);
        void getJson('?kind=' + encodeURIComponent(kind) + '&name=' + encodeURIComponent(name)).then((answer) => {
            if (parts.get(key) !== part) return;
            if (JSON.stringify(answer.body) === JSON.stringify(part.body)) { part.revision = answer.revision; part.expanded = answer.expanded; return; }
            part.revisionMoved = true;
            if (mode === 'code' && open === key && shown === 'stored') says(T['code.changedElsewhere']);
        }, () => undefined);
    }
});

window.magneticCode = { mode: () => mode, enter, leave };
})();
`;
