import { SCRIPT_TEXTS } from './text.js';

/**
 * `/assets/inspect.js`: the editor's inspector, after `/assets/host.js` and `/assets/shell.js`.
 *
 * The inspector's tabs are part of the editor app (`magneticShell.editor`). What is selected and what the tabs show of
 * it is the editor's logic (`INSPECT_READ_LOGIC`, docs/design/editor-all-stateui.md 6i): this script hands it each
 * document of the live app (`inspectLive`), asks for a part (`inspectPath`), and writes the rest the tabs show into the
 * editor's data (its records, such as `$.data.inspector`, and the lists `components` and `partData`, the selected part's
 * links to state that the Data tab shows), fills its `propertyFields` panel with
 * a field per property, and acts on what it hears from the editor. The board draws the selection, the hover and where a
 * part lands over the live app.
 * What a person changes of the selected part is the editor's logic too (`INSPECT_WRITES_LOGIC`, 6j): its writes go
 * through the editor's write effects one at a time, each with its Undo step, and say a refusal in the person's words;
 * this script draws each node write in the live app before the server answers, the Blocks' placing writes
 * (`BLOCKS_LOGIC`, 6k) included. The app follows through its sync, as it does for the agent.
 *
 * - Select (S): hover outlines a node, a click selects it; the breadcrumb selects a parent; Escape lets go.
 * - Properties: first the part's State (its component's `state` properties as the live app holds them, followed while
 *   it is selected: changing one changes the running app only, and Start like this saves the live value as the part's
 *   own), then a field per property of the node's component a person sets (what the component keeps while it runs,
 *   such as a field's Touched, is left out), saved as a `set`; Delete removes the node. Each has a Link button
 *   beside it, and a property that takes no literal field (a union, an object, a list, a url) is a line "Not linked"
 *   with the same button. Link opens the chooser in its place: From (This row, Selected in a list, each binding of
 *   the app, Parts of this screen, The connection; only the groups with a target that fits, `linkChoices.ts`) and
 *   Field, which writes the link at once; with nothing to link to it says so and offers Open Statenet. A linked
 *   property is a line saying what it reads from, with Change and Unlink; Unlink writes back the literal the link
 *   replaced this session, else the default of a required property. A Text's chooser also offers "Shows a computed
 *   value" while the app has a dataset (`computedValue.ts`): a count, a sum, the smallest or the largest of a field,
 *   or an expression typed with Show this, written as the part's name and then a rule that sets the property through
 *   `POST /edit/<id>/views/logic`; the property's line then says what it shows, with Change and Remove (after a
 *   confirm), and a rule of another shape that sets it is named with Open in Logic. A part with a name (its `@id`)
 *   ends with its name line: the name, how many places use it (each listed; a part's selects it), and Rename, which
 *   opens a field with Save and Cancel and rewrites the links and `on` targets of the part's own tree in the same
 *   write. A part a rule names is not renamed here. What the part's events do (each a list of actions as sentences, the units its
 *   state triggers, Save a record) is the editor's own events section (stateui-app `eventsSection.ts`), whose writes
 *   the editor's logic sends: a node write, then the logic units through `POST /edit/<id>/views/logic`, and what the section
 *   holds while the person works (`eventsHeld`) kept once the write is made. A link's Screen is a choice of the screens its params fit; a refused
 *   choice shows the screen the link holds again. The last name or action written can be taken back with Undo, at
 *   the top: one step, dropped by any other write of the page. A list's or a table's Data section is the editor's
 *   own composition (stateui-app `dataSection.ts`), whose writes the editor's logic sends. A row or a cell is a slot
 *   node: the breadcrumb names it ("Row", "Cell of title") and it cannot be deleted or moved. A node
 *   that lays out parts has a Layout section (its type, then that type's settings, from stateui-app's `LAYOUTS`), and
 *   a node inside a layout has a Placement section (the fields its parent's layout gives a child). Changing the type
 *   keeps the settings both types share and drops the rest, and clears the children's placements the new type lacks,
 *   all in one write. Under each unlinked text the part holds or takes from its component (an `_` property `/node`
 *   lists in `translations`), while the app, the Locale view or the board has a language besides the default,
 *   Translations: a field per language, labelled with the text and the language ("Title in German"), holding the
 *   app's translation, with the component's own as its placeholder. The
 *   languages are the app's, the ones the Locale view holds unsaved (`magneticShell.languagesHeld`) and the one the
 *   board shows; that one comes first, and the text's own field then says it is in the default language
 *   ("Title (English)"). A translation is saved after a pause in typing as one `POST /edit/<id>/views/locale` write
 *   at the page's revision, a field cleared removes it, and saving one in a language the app lacks adds the language.
 *   A conflict or a refusal shows the field as the app holds it; a text typed while its field is being saved is
 *   compared with what is being sent; a server not reached keeps the text as typed and says it was not saved.
 *   A linked text has no Translations: its line says it is not translated.
 * - Text typed into a field of the inspector that the person has not left is kept as typed when the fields are drawn
 *   again (a later revision read, a write's answer), so the text and caret stay and the other fields show the new
 *   revision; once the field is left, it shows the part (the property inspector, stateui-components). A conflict on
 *   the field's own write, or its refusal, shows the app's value at once: the inspector's `drop` command lets go of
 *   what was typed, and the part is read and drawn again even when it reads as before.
 * - The Blocks modal and placing a block or a component are the editor's logic (`BLOCKS_LOGIC`, 6k).
 * - State: `$.data` as a tree, what shows, reads and writes each path (a part whose component writes a property linked
 *   to it, such as a field's value, and the logic units), and the changes as they happen.
 */
export const INSPECT_JS = String.raw`${SCRIPT_TEXTS}
const appId = document.body.dataset.appId;
const base = '/edit/' + encodeURIComponent(appId);
const shell = window.magneticShell;
const host = window.stateuiHost;
const editor = shell ? shell.editor : null;
/** How long the selected part's links wait after a change of state before they are shown again */
const PART_DATA_MS = 150;

/** The app's state and what uses each path, read when the Data tab opens and kept up with each change of state */
let stateInfo = null;
let partDataTimer = null;

function says(message) {
    editor.set({ inspectorStatus: message || '' });
}

function lastKey(path) { return path.slice(path.lastIndexOf('.') + 1); }
function clip(text, size) { return text.length > size ? text.slice(0, size - 1) + '…' : text; }
function preview(value) { return clip(value === undefined ? T['inspect.nothing'] : JSON.stringify(value), 48); }
// What the page reads of its app (/assets/reads.js): without it, each read says it failed
const reads = window.magneticReads;
if (reads && document.body.classList.contains('editing')) reads.prepare();
/**
 * A read the page computes from the document the live view holds (/assets/reads.js): its answer, or an error with
 * status 404 where there is nothing to read
 */
async function readHeld(what, ...args) {
    const answer = await reads[what](...args);
    if (answer === undefined) throw Object.assign(new Error(T['inspect.requestFailed']), { status: 404 });
    return answer;
}

// The Select tool opens the inspector. Closing it, or going back to using the app, lets the selection go too: nothing
// stays outlined in an app you are using. Panning with the hand keeps both, to move around what you inspect
function closeInspector() {
    shell.showInspector(false);
    if (selected) unselect();
}

shell.onTool((tool) => {
    if (tool === 'select') shell.showInspector(true);
    if (tool === 'use') closeInspector();
});


/**
 * The part selected, as the editor's logic reads it (INSPECT_READ_LOGIC, docs/design/editor-all-stateui.md 6i): its path,
 * node, what it may name and its tag; null with none. The script follows it for the writes it still makes of the part
 */
let selected = null;
function selectionChanged() {
    const path = editor.state.inspectSelected;
    const info = editor.state.nodeInfo;
    const next = typeof path === 'string' && path !== '' && info && info.path === path ? { path, info, scope: editor.state.nodeScope, label: info.settings.component + ' · ' + lastKey(path) } : null;
    const was = selected ? selected.path : '';
    selected = next;
    if (!next || next.path !== was) followLive(next ? next.info : null);
    // The Data tab, once opened, shows the part's links as the document now has them: a write may have changed them
    if (stateInfo) void loadState(); else showPartData();
}
/** Asks the editor's logic for a part; an empty path lets the selection go */
function select(path) { editor.set({ inspectPath: typeof path === 'string' ? path : '' }); }
function unselect() { select(''); }
/**
 * The selected part is read again by the logic with each document the live app gets. again has it read once more as it
 * is: a write not made leaves the part as it was while its fields show what was typed or chosen
 */
function reread(redraw, inWrite, again) {
    if (again) editor.set({ inspectAgain: Date.now() });
    return Promise.resolve();
}
/** Hands what the live app shows, its document and part revision, to the editor's logic */
function feedLive() {
    const snapshot = host && host.snapshot ? host.snapshot() : undefined;
    editor.set({ inspectLive: snapshot ? { document: snapshot.document, ...(typeof snapshot.part === 'number' && { part: snapshot.part }) } : null });
}

/** The languages the properties section draws translations in besides the app's: those the Locale view holds unsaved and the one the board shows */
function languagesShown() {
    return { held: shell.languagesHeld ? shell.languagesHeld() : [], shown: shell.previewLocale ? shell.previewLocale() : null };
}

/**
 * The values the selected part's events write (its component's writtenOn properties) as the live app holds them,
 * followed while it is selected: the Events tab shows them and changes the running app, never the document
 */
let stopLive = () => undefined;
function followLive(info) {
    stopLive();
    stopLive = () => undefined;
    if (!info) { editor.set({ liveState: {} }); return; }
    const liveNode = host && host.liveNode;
    const properties = info && info.component && info.component.properties ? info.component.properties : {};
    const names = Object.keys(properties).filter((name) => properties[name] && Array.isArray(properties[name].writtenOn));
    if (!liveNode || names.length === 0) { editor.set({ liveState: {} }); return; }
    const path = info.path;
    const read = () => { if (selected && selected.path === path) editor.set({ liveState: liveNode.read(path, names) }); };
    read();
    stopLive = liveNode.follow(path, names, read);
}

/** The properties section's fields show what the part holds, the text typed in them let go of (its write was not made) */
function dropTyped() {
    const at = editor.pathOf('props');
    if (at) editor.command(at, 'drop');
}

function valueOf(payload) {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        if ('value' in payload) return payload.value;
        if ('checked' in payload) return payload.checked;
        if ('key' in payload) return payload.key;
        if ('selected' in payload) return payload.selected;
    }
    return payload;
}

// The State tab: $.data as a tree, and what uses the chosen path
function related(pattern, path) {
    const a = pattern.split('.');
    const b = path.split('.');
    for (let index = 0; index < Math.min(a.length, b.length); index++) {
        if (a[index] === '*' || /^\{.*\}$/.test(a[index])) continue;
        if (a[index] !== b[index]) return false;
    }
    return true;
}

function valueAt(path) {
    let value = stateInfo ? { data: stateInfo.data } : {};
    for (const step of path.slice(2).split('.')) value = value && typeof value === 'object' ? value[step] : undefined;
    return value;
}

function setValueAt(path, value) {
    if (!stateInfo) return;
    const steps = path.slice(2).split('.').slice(1);
    if (steps.length === 0) { stateInfo.data = value || {}; return; }
    let at = stateInfo.data;
    for (const step of steps.slice(0, -1)) {
        if (!at[step] || typeof at[step] !== 'object') at[step] = {};
        at = at[step];
    }
    if (value === undefined) delete at[steps[steps.length - 1]];
    else at[steps[steps.length - 1]] = value;
}

/**
 * The selected part's links to state, for the Data tab: each property linked to a path of $.data, with the path's value,
 * the logic that reads it and the parts and logic that write it; none while nothing is selected or the state is not read
 */
function showPartData() {
    const rows = {};
    if (stateInfo && selected) {
        const names = (list) => (list.length === 0 ? T['inspect.nothing'] : (list.length > 8 ? fill(T['inspect.andMore'], { list: list.slice(0, 8).join(', '), count: list.length - 8 }) : list.join(', ')));
        stateInfo.bindings.filter((binding) => binding.node === selected.path).forEach((binding, index) => {
            const path = binding.path;
            const readBy = stateInfo.logic.filter((unit) => unit.reads.some((read) => related(read, path))).map((unit) => unit.kind + ' ' + unit.name);
            // A link is two way: a part whose component writes the linked property (a field's value) writes the path too
            const writtenBy = [
                ...stateInfo.bindings.filter((other) => other.writes && related(other.path, path)).map((other) => lastKey(other.node) + '.' + other.property),
                ...stateInfo.logic.filter((unit) => unit.writes.some((write) => related(write, path))).map((unit) => unit.kind + ' ' + unit.name)
            ];
            const note = [fill(T['inspect.value'], { value: preview(valueAt(path)) }), fill(T['inspect.readBy'], { names: names(readBy) }), fill(T['inspect.writtenBy'], { names: names(writtenBy) })].join(' · ');
            rows['l' + index] = { id: 'l' + index, line: binding.property.replace(/^_/, '') + ' ← ' + path, note };
        });
    }
    editor.write([{ path: '$.data.partData', value: rows }]);
}

async function loadState() {
    try {
        stateInfo = await readHeld('state');
    } catch (error) {
        says(error.message, true);
        return;
    }
    showPartData();
}

addEventListener('stateui:change', (event) => {
    const change = event.detail;
    if (!change || typeof change.path !== 'string' || !change.path.startsWith('$.data') || !stateInfo) return;
    setValueAt(change.path, change.value);
    clearTimeout(partDataTimer);
    partDataTimer = setTimeout(showPartData, PART_DATA_MS);
});

/**
 * The screen a part is on, by its path ($.screens.home.children.title is on home); null for a part of the app's tree,
 * which every screen shows
 */
function screenOf(path) {
    const found = /^\$\.screens\.([^.]+)/.exec(path);
    return found ? found[1] : null;
}

// The live app goes to another screen (the Screens panel, a link pressed, Back): a part of the screen left is let go of
addEventListener('stateui:change', (event) => {
    const change = event.detail;
    if (!selected || !change || typeof change.path !== 'string' || !change.path.startsWith('$.route')) return;
    const snapshot = host && host.snapshot ? host.snapshot() : undefined;
    const shown = snapshot && snapshot.route ? snapshot.route.screen : null;
    const on = screenOf(selected.path);
    if (typeof shown === 'string' && on !== null && on !== shown) unselect();
});

/**
 * The inspector's and the Blocks' writes are the editor's logic (INSPECT_WRITES_LOGIC 6j, BLOCKS_LOGIC 6k). Until 6m
 * the page carries out what they ask of it: each node write drawn in the live app at once (reads.draw), before the
 * server answers, and taken back when it is refused; a view or a logic unit to open; the app changed
 */
const INSPECT_WRITES_AT = '$.data.writes.';
const INSPECT_HOLDER = /^\$\.data\.writes\.(inspectWrite|inspectViewsWrite|placeWrite|blocksWrite)(?:\.(request|status)(\.state)?)?$/;
/** The node writes the page draws in the live app before the server answers */
const DRAWN = ['inspectWrite', 'placeWrite'];
let drawnWrite = null;
function onWrites(change) {
    const at = INSPECT_HOLDER.exec(change.path);
    if (!at) return;
    const [, holder, part, state] = at;
    const value = change.value;
    const whole = part === undefined && value && typeof value === 'object' ? value : {};
    const request = part === 'request' ? value : part === undefined ? whole.request : undefined;
    const status = part === 'status' ? (state ? { state: value } : value) : part === undefined ? whole.status : undefined;
    if (DRAWN.includes(holder) && (part === 'request' || (part === undefined && 'request' in whole))) {
        if (!request || !Array.isArray(request.operations) || !reads) drawnWrite = null;
        else if (request.at !== drawnWrite) {
            drawnWrite = reads.draw(request.operations) ? request.at : null;
            if (drawnWrite !== null) feedLive();
        }
    }
    if (!status || (status.state !== 'ready' && status.state !== 'error')) return;
    if (DRAWN.includes(holder)) {
        if (status.state === 'error' && drawnWrite !== null) { reads.undraw(); feedLive(); }
        drawnWrite = null;
    }
    if (status.state === 'ready') {
        shell.editorChanged();
        shell.appChanged();
    }
}
function onWritesAsk(change) {
    if (change.path.endsWith('.writesView') && change.value && typeof change.value.view === 'string' && shell.showView) shell.showView(change.value.view);
    if (change.path.endsWith('.writesUnit') && change.value && typeof change.value.unit === 'string' && shell.openUnit) shell.openUnit(change.value.unit);
}

/**
 * The Events tab's values changed: they change the running app only. A property's value, its style and its Link button
 * are the editor's logic (INSPECT_WRITES_LOGIC)
 */
function onInspector(event, value) {
    if (!value || typeof value !== 'object') return;
    if (event === 'state' && typeof value.name === 'string' && selected && host && host.liveNode) host.liveNode.set(selected.path, value.name, value.value);
}

/** A press of a button this script draws into the editor, by its id */

/**
 * The controls this script draws into the editor, heard by their ids: a change of a field (a property's, a layout's
 * or a placement's, the layout type, an action's, the choices that add an action or an event's section), a press of a
 * button (Undo, the name line's, an action's Move up and Remove), and what is typed in the name field. A choice also
 * reports its value when it is drawn, so one that changes nothing is dropped
 */
function onRaised(report) {
    if (!report || typeof report.id !== 'string') return;
    // The Properties, Events and Style tabs each draw the part with a property inspector
    if (report.id === 'props' || report.id === 'eventValues' || report.id === 'styleProps') { onInspector(report.event, report.value); return; }
}

/** What the script hears of the editor's own nodes (EDITOR_HEARING) */
function onHeard(name, payload) {
    switch (name) {
        case 'tab': if (String(valueOf(payload)) === 'data') void loadState(); return;
        case 'inspectorClose': closeInspector(); if (shell.tool() !== 'use') shell.setTool('use'); return;
    }
}

/** Gives the selected node to the agent with the next request: it shows on the chat bar by its label, such as "button · save" */
/** The write effects' history (Undo and Redo, history.ts) */
const HISTORY_AT = '$.data.writes.history';
let replayed = 0;
/**
 * Undo or Redo replayed a step (the history's replayed counted up): the part is read again, the Logic view draws its
 * units again, and the app and the editor follow
 */
function historyChanged(change) {
    const count = change.path === HISTORY_AT ? (change.value && change.value.replayed) : change.path === HISTORY_AT + '.replayed' ? change.value : undefined;
    if (typeof count !== 'number' || count === replayed) return;
    replayed = count;
    shell.editorChanged();
    shell.appChanged();
}

/** The person is typing: the key's own target, inside any app's shadow DOM, is a field */
function typing(event) { const target = event.composedPath()[0]; return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)); }
/** Closes the properties section's Link chooser while it is open on the selected part; true when it was */
function closeLink() {
    const held = editor.state.propertiesHeld;
    if (!selected || !held || !held.linking || held.path !== selected.path) return false;
    editor.set({ propertiesIntent: { cancel: true } });
    return true;
}

// Escape closes an open Link chooser, then lets go of the selection (what is placed is the Blocks': BLOCKS_LOGIC)
function letGo() {
    if (closeLink()) return true;
    if (selected) { unselect(); return true; }
    return false;
}
shell.onEscape(letGo);
// The editor's keys (Undo, Redo, Delete, Alt+Arrow) are its logic, heard by the shell; Escape on the page is this
// script's: it closes an open Link chooser also from its From or Field, which hold the focus while it is open
document.addEventListener('keydown', (event) => {
    if (!shell.editing() || event.ctrlKey || event.metaKey || event.altKey || event.key !== 'Escape') return;
    if (closeLink()) { event.preventDefault(); return; }
    if (typing(event)) return;
    if (shell.escape()) event.preventDefault();
});

(async function start() {
    if (!host || !shell) return;
    editor.onRaised(onRaised);
    editor.onChange((change) => {
        if (change.path === '$.data.inspect.inspectSelected' || change.path === '$.data.inspect.nodeInfo' || change.path === '$.data.inspect.nodeScope') selectionChanged();
        else if (change.path.startsWith(HISTORY_AT)) historyChanged(change);
        else if (change.path.startsWith(INSPECT_WRITES_AT)) onWrites(change);
        else if (change.path === '$.data.inspect.writesView' || change.path === '$.data.inspect.writesUnit') onWritesAsk(change);
    });
    editor.onHeard(onHeard);
    // The live app's documents go to the editor's logic, which reads the selected part from them
    addEventListener('stateui:document', feedLive);
    feedLive();
    editor.set({ propertiesLanguages: languagesShown() });
    // The board shown in another language: the selected part's Translations put that one first
    if (shell.onShownIn) shell.onShownIn(() => editor.set({ propertiesLanguages: languagesShown() }));
    // The part an inspector-made rule is about, selected from the Logic view
    shell.inspectPart = (path) => { void select(path); };
    /** A part removed from its container by the Layout layer; the part selected goes with it when it is in it */
    shell.removePart = (path) => { editor.set({ inspectAsk: { kind: 'remove', path, at: Date.now() } }); };
    // The editor writes again what it shows each time it (re)loads
    editor.onReady(feedLive);
})();
`;
