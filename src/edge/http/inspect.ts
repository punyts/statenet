import { SCRIPT_TEXTS } from './text.js';
import { LIBRARY_RANK_JS } from './libraryRank.js';
import { MAX_NODE_OPERATIONS } from '../inspector/constants.js';
import { CRUMBS_JS } from './crumbs.js';
import { HISTORY_JS } from './history.js';
import { localeRefusal } from '../locale/localeRefusal.js';

/**
 * `/assets/inspect.js`: the editor's inspector, after `/assets/host.js` and `/assets/shell.js`.
 *
 * The inspector's tabs are part of the editor app (`magneticShell.editor`): this script writes what they show into the
 * editor's data (its records, such as `$.data.inspector`, and the lists `components` and `partData`, the selected part's
 * links to state that the Data tab shows), fills its `propertyFields` panel with
 * a field per property, and acts on what it hears from the editor. The board draws the selection, the hover and where a
 * part lands over the live app (`magneticScreens.markSelected`, `magneticScreens.placing`: its card's inspect drawing
 * over the live app's boxes and drop zones, docs/design/editor-all-stateui.md 4d).
 * Every change goes to the server as one checked
 * `ui_nodes_write` (`POST /edit/<id>/nodes`) at the revision the page holds (`magneticShell.revision`), one write at a
 * time with the page's other writes of the app (`magneticShell.send`, the editor's write effects), and the app follows through its sync, as it does for the agent. A write refused because the app is at another
 * revision now (the agent or another window wrote it) reads the part again and says so in the person's words.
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
 *   onSection sends: a node write, then the logic units through `POST /edit/<id>/views/logic`, and what the section
 *   holds while the person works (`eventsHeld`) kept once the write is made. A link's Screen is a choice of the screens its params fit; a refused
 *   choice shows the screen the link holds again. The last name or action written can be taken back with Undo, at
 *   the top: one step, dropped by any other write of the page. A list's or a table's Data section is the editor's
 *   own composition (stateui-app `dataSection.ts`), whose writes onSection sends. A row or a cell is a slot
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
 * - The library (a panel of the editor beside the rail): drag a component onto the app, or press it and then click
 *   where it goes. Its Layout category starts with the layouts (row, column, grid, adhoc), each dropped as an empty
 *   bordered panel with that layout that takes all of its container (grow 1 in a row or a column, the whole area of an
 *   adhoc layout, the cell of a grid), a section that takes components and more layouts in turn. Placing, the live
 *   app's `embeddedApp` tiles every container of the screen with drop zones (`drop`, `dropZones`): between the
 *   children of a column or row, the halves of each child of a grid, all of an `adhoc` layout (at the point, in
 *   pixels), never the app node, whose children are the screens. The board draws them over the live card, the one under
 *   the pointer with its container and line, and every section dashed with its name and layout; a press on a zone, or
 *   a library card's drag let go on one, places it there (`shell.dropInto`), and a drag let go anywhere else (or
 *   Escape) is cancelled. Move places the selected part again the same way; Alt+Arrow moves it before or after its
 *   sibling.
 * - State: `$.data` as a tree, what shows, reads and writes each path (a part whose component writes a property linked
 *   to it, such as a field's value, and the logic units), and the changes as they happen.
 */
export const INSPECT_JS = String.raw`${SCRIPT_TEXTS}${LIBRARY_RANK_JS}${HISTORY_JS}${CRUMBS_JS}${localeRefusal.toString()}
const appId = document.body.dataset.appId;
const base = '/edit/' + encodeURIComponent(appId);
const shell = window.magneticShell;
const host = window.stateuiHost;
// The zones of a block over the board, in the board's own pixels: each takes the press that places the block there
const zoneLayer = document.createElement('div');
zoneLayer.className = 'zone-layer';
zoneLayer.hidden = true;
if (shell) shell.boardLayer(zoneLayer);
/** The live app on the board: its element and screen, or null while none is on it */
function liveApp() { return window.magneticScreens ? window.magneticScreens.liveApp() : null; }
const editor = shell ? shell.editor : null;
const TEXT_SAVE_MS = 600;
/** How long the selected part's links wait after a change of state before they are shown again */
const PART_DATA_MS = 150;

let selected = null;
let placing = null;
/** Bumped by each start and stop of placing, so a late read for an earlier one is dropped */
let placingRun = 0;
/**
 * While a block other than a component is placed, its zones on the board, outside the live app: the whole board for a
 * theme, a logic module or a dataset the screen has no part for, the gaps between the screens' cards for a screen
 */
let zones = null;
let crumbPaths = [];
/** A name logic, links and on targets find a part by */
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
/** True while a computed value is written and read again: a second change waits, or it would be built from what the part was */
let savingActions = false;
/** The changes made while one is written, in order: each runs from the part as read again once the one before ends */
const actionQueue = [];
let library = [];
/** stateui-app's layouts, by type: each with its settings and the placement fields of a child */
let layouts = {};
/** The key of a select's "not set" choice */
const UNSET = '_unset';
let search = '';
let category = 'all';
/** The Blocks modal's layer shown: components, or the library's screens, themes, data or logic */
let blockLayer = 'components';
/** The library's blocks of each layer, read once when the layer is first shown (GET views/blocks) */
const blocksOf = {};
/** The path data of the icons the cards show, by name, which the core set lacks: sent with the cards that name them */
const blockIcons = {};
/** The component categories, in the library's order (GET /components) */
let categories = [];
/** The app's state and what uses each path, read when the Data tab opens and kept up with each change of state */
let stateInfo = null;
let partDataTimer = null;
const saveTimers = new Map();
/** The property saves waiting out the typing delay, by the path they write: flushPropertySaves sends them at once */
const propertySaves = new Map();
const languageNames = (() => { try { return new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }); } catch { return null; } })();
/** A language's name in the editor's language, or its code where the browser has none */
function languageName(code) { try { return (languageNames && languageNames.of(code)) || code; } catch { return code; } }

function says(message) {
    editor.set({ inspectorStatus: message || '' });
}

/** Shows a tab of the editor's sidebar, also when it shows it already */
function showTab(name) {
    editor.set({ tab: '' });
    editor.set({ tab: name });
}

function lastKey(path) { return path.slice(path.lastIndexOf('.') + 1); }
function parentOf(path) { const match = /^(.*)\.children\.[^.]+$/.exec(path); return match ? match[1] : null; }
function clip(text, size) { return text.length > size ? text.slice(0, size - 1) + '…' : text; }
function preview(value) { return clip(value === undefined ? T['inspect.nothing'] : JSON.stringify(value), 48); }
function labelFor(name) {
    const words = name.replace(/^_/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}
function nodeLabel(node) { return node.component + ' · ' + lastKey(node.path); }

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

async function getJson(path) {
    const response = await fetch(base + path);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.message || T['inspect.requestFailed']), { status: response.status });
    return body;
}

/** The most operations one node write holds (the tool's limit): a rename that needs more is not sent */
const MAX_NODE_OPERATIONS = ${MAX_NODE_OPERATIONS};


/**
 * One checked write of nodes, after the page's writes before it (the inspector's, the Screens panel's, a view's): each
 * goes at the revision the page holds then, which the answer moves on. way is how a setting write is taken back,
 * { what, operations } (the node write back) or { what, back } (the writes back, history.ts), and makes it the next
 * Undo of the write effects' history; a write without one empties Undo and Redo. drawn hears the node paths the write's adds made once it is drawn in
 * the live app, before the server answers (a drop selects its node then)
 */
function writeNodes(operations, way, drawn) {
    const undo = way ? undoOf(appId, way.what, way.back || [{ operations: way.operations }]) : undefined;
    return sendNodes(operations, undo, drawn);
}

/** What a refusal says in the person's words, by its code; any other shows the tool's message */
function refusalText(error, operations) {
    if (error && error.code === 'SUI-NODE-ID-TWICE') {
        const named = operations.find((operation) => operation.op === 'set' && /\.@id$/.test(operation.path));
        if (named) return fill(T['inspect.nameTaken'], { name: named.value });
    }
    if (error && (error.code === 'SUI-ROUTE-SCREEN' || error.code === 'SUI-ROUTE-PARAMS')) {
        // The write's own navigate or screen (a link's params are refused beside its screen), or one elsewhere in the
        // app, which is named by its path
        const at = typeof error.statePath === 'string' ? error.statePath : '';
        const own = operations.some((operation) => at === operation.path || at.startsWith(operation.path + '.') || at === operation.path.replace(/\.screen$/, '.params'));
        if (!own) return fill(T['inspect.refused.elsewhere'], { path: at });
        return T[error.code === 'SUI-ROUTE-SCREEN' ? 'inspect.refused.screen' : 'inspect.refused.params'];
    }
    if (error && error.code === 'SUI-LINK-MISSING' && operations.some((operation) => /\.<-[^.]+$/.test(operation.path))) return T['inspect.refused.link'];
    if (error && error.code === 'SUI-ON-LINKED') return T['inspect.refused.onLinked'];
    return error && error.message;
}

/**
 * Sends one node write. The live app draws it at once (reads.draw), before the server answers; the server's document
 * confirms it, and a write refused or not sent shows the server's again
 */
async function sendNodes(operations, undo, heard) {
    says(T['inspect.saving']);
    let drawn = false;
    let response;
    try {
        const added = reads ? reads.draw(operations) : undefined;
        drawn = Boolean(added);
        if (added && heard) heard(added);
        response = await shell.send('nodes', { operations, ...(undo ? { undo } : {}) });
    } catch (error) {
        if (drawn) reads.undraw();
        throw error;
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok && drawn) reads.undraw();
    if (response.status === 409) {
        // The app changed elsewhere: what is shown is read again, the field written included (what was typed was not
        // written); the write effects empty Undo and Redo
        dropTyped();
        await reread(true, true, true);
        says(T['views.changedElsewhere']);
        return undefined;
    }
    if (!response.ok) {
        const first = Array.isArray(body.errors) ? body.errors.find((error) => error.severity !== 'warning') || body.errors[0] : undefined;
        says(refusalText(first, operations) || body.message || T['inspect.changeRefused'], true);
        // What the part holds is read again and shown, the field refused included
        dropTyped();
        await reread(true, true, true);
        return undefined;
    }
    shell.revised(body.revision);
    says(T['inspect.saved']);
    shell.editorChanged();
    shell.appChanged();
    setTimeout(() => { if (editor.state.inspectorStatus === T['inspect.saved']) says(''); }, 1500);
    return body;
}

function rectStyle(element, rect) {
    element.style.left = rect.x + 'px';
    element.style.top = rect.y + 'px';
    element.style.width = rect.width + 'px';
    element.style.height = rect.height + 'px';
}

/** The line over the board while a component is being placed (the stage's placing); none hides it */
function placingLine(message) {
    editor.set(message ? { placingHint: message, notPlacing: false } : { notPlacing: true });
}

/** What the line says while a block is placed, by what it is */
function placingMessage(what) {
    if (what.block) {
        const key = { data: 'inspect.placeData', themes: 'inspect.placeTheme', logic: 'inspect.placeLogic', screens: 'inspect.placeScreen' }[what.layer];
        return fill(T[key], { title: what.label });
    }
    if (what.move) return fill(T['inspect.placeMove'], { part: what.label });
    return what.component ? fill(T['inspect.placeComponent'], { component: what.label || what.component }) : T['inspect.placeDrop'];
}

/**
 * Starts placing what was chosen, with its zones: a component or a moved part goes in a layout section of the screen
 * (the live app's drop zones, drawn by the board: magneticScreens.placing), a dataset on a part that shows records (or
 * the board, when the screen shows none), a theme or a logic module on the board, a screen in a gap between the
 * screens' cards
 */
function startPlacing(what) {
    // A block goes back to the tool it was picked with; a component placed is selected
    placing = what.block ? { ...what, tool: shell.tool() } : what;
    placingRun += 1;
    zones = null;
    shell.setTool('place');
    const message = placingMessage(what);
    says(message);
    placingLine(message);
    if (!what.block) placeOnApp({ kind: 'part', ...(what.move ? { move: what.move } : {}) });
    else if (what.layer === 'data') void placeRecords();
    else showZones(what.layer === 'screens' ? 'gaps' : 'board');
}

/** The live card shows the drop zones of what is placed; null hides them */
function placeOnApp(what) {
    if (window.magneticScreens && window.magneticScreens.placing) window.magneticScreens.placing(what);
}

/** A dataset goes on the parts of the screen shown that show records; a screen with none takes it on the board */
async function placeRecords() {
    const run = placingRun;
    const live = liveApp();
    let records = [];
    try {
        const info = live && live.screen ? await reads.screen(live.screen) : null;
        records = info && Array.isArray(info.records) ? info.records : [];
    } catch { records = []; }
    if (run !== placingRun) return;
    if (records.length > 0) { placeOnApp({ kind: 'records' }); return; }
    const message = fill(T['inspect.placeDataApp'], { title: placing.label });
    says(message);
    placingLine(message);
    showZones('board');
}

/**
 * Shows the zones of a block on the board: board, one over all of it (the app); gaps, one before the first screen's
 * card and one after each card, in the room between them. They follow the board while it pans and zooms
 */
function showZones(kind) {
    const mine = { kind, drawn: '' };
    zones = mine;
    zoneLayer.hidden = false;
    requestAnimationFrame(() => followZones(mine));
}
function clearZones() {
    zones = null;
    zoneLayer.replaceChildren();
    zoneLayer.hidden = true;
}
/** The zones where they are now, in the board's pixels: each its rect, its tag and what dropping there means */
function zonesNow() {
    const whole = (label, at) => [{ rect: { x: 12, y: 12, width: zoneLayer.clientWidth - 24, height: zoneLayer.clientHeight - 24 }, label, at, whole: true }];
    if (zones.kind === 'board') return whole(T['inspect.zoneApp'], {});
    const origin = zoneLayer.getBoundingClientRect();
    const cards = (window.magneticScreens ? window.magneticScreens.cards() : []).map((card) => ({ name: card.name, box: card.element.getBoundingClientRect(), zoom: card.element.getBoundingClientRect().width / (card.element.offsetWidth || 1) || 1 }));
    if (cards.length === 0) return whole(T['inspect.zoneFirst'], { first: true });
    // The room between two cards is 160 of the screens' pixels; a zone takes the middle of it
    const room = (card) => 160 * card.zoom;
    const zone = (card, left, label, at) => ({ rect: { x: left - origin.left, y: card.box.top - origin.top, width: room(card) * 0.6, height: card.box.height }, label, at });
    const first = cards.reduce((a, b) => (b.box.top < a.box.top - 1 || (Math.abs(b.box.top - a.box.top) <= 1 && b.box.left < a.box.left) ? b : a));
    return [
        zone(first, first.box.left - room(first) * 0.8, T['inspect.zoneFirst'], { first: true }),
        ...cards.map((card) => zone(card, card.box.right + room(card) * 0.2, fill(T['inspect.zoneAfter'], { screen: card.name }), { after: card.name }))
    ];
}
/** Keeps the zones on the board; ends once they are no longer the ones shown */
function followZones(mine) {
    if (zones !== mine) return;
    const now = zonesNow();
    const signature = JSON.stringify(now.map((each) => [Math.round(each.rect.x), Math.round(each.rect.y), Math.round(each.rect.width), Math.round(each.rect.height), each.label]));
    if (signature !== zones.drawn) {
        zones.drawn = signature;
        zoneLayer.replaceChildren(...now.map((each) => {
            const box = document.createElement('div');
            box.className = each.whole ? 'zone whole' : 'zone';
            rectStyle(box, each.rect);
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = each.label;
            box.append(tag);
            box.addEventListener('click', (event) => { event.stopPropagation(); void commitBlock(each.at); });
            return box;
        }));
    }
    requestAnimationFrame(() => followZones(mine));
}

/**
 * The container a + of the Layout layer aimed the library at (shell.placeInto): the next component pressed in the
 * library is added at its end. A drag from the library, Cancel and Escape let go of it
 */
let aimed = null;
function aimAt(path, key, layout, accepts) {
    if (placing) stopPlacing();
    aimed = { path, key, layout, accepts: Array.isArray(accepts) ? accepts : null };
    if (blockLayer !== 'components') void showLayer('components');
    else showLibrary();
    shell.showBlocks(true);
    const message = fill(T['inspect.placeInto'], { part: key });
    says(message);
    placingLine(message);
}
function letGoOfAim(message) {
    if (!aimed) return false;
    aimed = null;
    placingLine(null);
    showLibrary();
    if (message !== undefined) says(message);
    return true;
}
/** Adds a component pressed in the library at the end of the container aimed at, as a drop there would, and selects it */
async function addInto(target, name) {
    const what = libraryPick(name, false);
    const value = what.value ? JSON.parse(JSON.stringify(what.value)) : { component: what.component };
    if (what.value && (target.layout === 'row' || target.layout === 'column')) value.placement = { grow: 1 };
    else if (what.value && target.layout === 'adhoc') value.placement = { x: '0px', y: '0px', width: '100%', height: '100%' };
    else if (target.layout === 'adhoc') value.placement = { x: '0px', y: '0px' };
    let chosen = false;
    const result = await writeNodes([{ op: 'add', path: target.path, value }], undefined, (added) => {
        if (typeof added[0] !== 'string') return;
        chosen = true;
        requestAnimationFrame(() => select(added[0], true));
    });
    const key = result && !chosen ? addedKey(result) : null;
    if (key) setTimeout(() => select(target.path + '.children.' + key), 300);
}

function stopPlacing(message) {
    const back = placing && placing.block && placing.tool !== 'place' ? placing.tool : 'select';
    placing = null;
    placingRun += 1;
    placeOnApp(null);
    placingLine(null);
    clearZones();
    if (shell.tool() === 'place') shell.setTool(back);
    if (message !== undefined) says(message);
}

function addedKey(result) {
    const added = Array.isArray(result.added) ? result.added[0] : result.added;
    if (typeof added === 'string') return lastKey(added);
    if (added && typeof added.key === 'string') return added.key;
    if (added && typeof added.path === 'string') return lastKey(added.path);
    return null;
}

/**
 * A drop zone of the live card pressed, or a drag let go on it (the board hears it: shell.dropInto): the zone says the
 * container (target), its layout (flow) and where the part goes (before or after a child, the point in an adhoc
 * layout), or for records the part that shows them
 */
async function commitDrop(where) {
    const what = placing;
    if (!what) return;
    if (what.block) {
        if (what.layer === 'data' && where.part) await commitBlock({ part: where.part });
        return;
    }
    const position = where.before ? { before: where.before } : where.after ? { after: where.after } : {};
    const kind = where.flow;
    const at = where.at && typeof where.at.x === 'number' ? where.at : null;
    const x = at ? Math.max(0, Math.round(at.x - (where.innerX || 0))) : 0;
    const y = at ? Math.max(0, Math.round(at.y - (where.innerY || 0))) : 0;
    stopPlacing();
    if (what.component) {
        const value = what.value ? JSON.parse(JSON.stringify(what.value)) : { component: what.component };
        // A layout takes all of its container: the space left in a row or a column, the whole area of an adhoc layout;
        // a grid's cell stretches it already. A component lands at its own size, at the point in an adhoc layout
        const preset = what.value && !what.asset;
        if (preset && (kind === 'row' || kind === 'column')) value.placement = { grow: 1 };
        else if (preset && kind === 'adhoc') value.placement = { x: '0px', y: '0px', width: '100%', height: '100%' };
        else if (kind === 'adhoc') value.placement = { x: x + 'px', y: y + 'px' };
        // The page names the new node, so Undo can take it away again
        const key = await freeKey(where.target, what.component);
        const way = key ? { what: fill(T['inspect.undoPlace'], { part: what.label || what.component }), operations: [{ op: 'remove', path: where.target + '.children.' + key }] } : undefined;
        // The new node is selected once it is drawn; when it could not be drawn, once the server answers
        let chosen = false;
        const result = await writeNodes([{ op: 'add', path: where.target, value, ...(key ? { key } : {}), ...position }], way, (added) => {
            if (typeof added[0] !== 'string') return;
            chosen = true;
            requestAnimationFrame(() => select(added[0], true));
        });
        const added = result && !chosen ? addedKey(result) : null;
        if (added) setTimeout(() => select(where.target + '.children.' + added), 300);
        return;
    }
    const key = lastKey(what.move);
    const moved = where.target + '.children.' + key;
    const operations = [{ op: 'move', path: what.move, to: where.target + '.children', ...position }];
    if (kind === 'adhoc') operations.push({ op: 'merge', path: moved, value: { placement: { x: x + 'px', y: y + 'px' } } });
    const back = await moveBack(what.move, moved, kind === 'adhoc');
    const way = back ? { what: fill(T['inspect.undoMove'], { part: what.label || key }), operations: back } : undefined;
    if (await writeNodes(operations, way)) setTimeout(() => select(moved), 300);
}

/** A child key of the container not taken yet, from the component's name: the name of a part the page adds */
async function freeKey(container, component) {
    const answer = await host.inspect({ paths: [container] });
    const node = answer && answer.nodes[0];
    if (!node) return null;
    const taken = new Set(node.children.map((child) => lastKey(child.path)));
    const base = String(component).replace(/[^A-Za-z0-9]/g, '') || 'part';
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(base + n)) return base + n;
}

/**
 * The node writes that take a move back: the part goes back into its old container before the sibling it was before
 * (last when it was last), with the placement it had there when the move set one
 */
async function moveBack(from, moved, placed) {
    const parent = parentOf(from);
    if (parent === null) return null;
    const answer = await host.inspect({ paths: [parent, from] });
    const container = answer && answer.nodes[0];
    if (!container) return null;
    const keys = container.children.map((child) => lastKey(child.path));
    const at = keys.indexOf(lastKey(from));
    if (at < 0) return null;
    const next = keys[at + 1];
    const back = [{ op: 'move', path: moved, to: parent + '.children', ...(next ? { before: next } : {}) }];
    if (placed) {
        const node = answer.nodes[1];
        const placement = node && node.settings && node.settings.placement;
        back.push(placement ? { op: 'set', path: from + '.placement', value: placement } : { op: 'remove', path: from + '.placement' });
    }
    return back;
}
shell.dropInto = (zone) => void commitDrop(zone);

/**
 * A drag from the library let go: on a drop zone the board hears the drop first and places it (shell.dropInto); let go
 * anywhere else, or cancelled, the drag ends and nothing is placed
 */
function dragEnded() {
    if (!placing || !placing.dragged) return;
    const was = placing;
    setTimeout(() => { if (placing === was) stopPlacing(T['inspect.cancelled']); }, 120);
}

// The Select tool opens the inspector. Closing it, or going back to using the app, lets the selection go too: nothing
// stays outlined in an app you are using. Panning with the hand keeps both, to move around what you inspect
function closeInspector() {
    shell.showInspector(false);
    if (selected) unselect();
}

shell.onTool((tool) => {
    if (tool !== 'place' && placing) { placing = null; placingRun += 1; placeOnApp(null); placingLine(null); clearZones(); }
    if (tool === 'select') shell.showInspector(true);
    if (tool === 'use') closeInspector();
});

/** The words of the breadcrumb (crumbsOf) */
const CRUMB_WORDS = { app: T['inspect.app'], row: T['inspect.slotRow'], empty: T['inspect.slotEmpty'], cell: T['inspect.slotCell'] };


























/** One write of logic units after the page's writes before it; the part is read again, and the form closes, once it is made */
async function writeUnits(units) {
    const node = selected;
    const answer = await sendUnits(units);
    if (!answer) return false;
    if (node && selected === node) await reread(true);
    return true;
}

/** The code of the error the last refused write of logic units was refused with */
let unitsRefused = null;

/** Logic units written; undo makes the write a step of Undo (history.ts) */
async function sendUnits(units, undo) {
    says(T['inspect.saving']);
    unitsRefused = null;
    const response = await shell.send('views', { what: 'logic', units, ...(undo ? { undo } : {}) });
    const body = await response.json().catch(() => ({}));
    if (response.status === 409) {
        await reread(true, true);
        says(T['views.changedElsewhere']);
        return undefined;
    }
    if (!response.ok) {
        const first = Array.isArray(body.errors) ? body.errors.find((error) => error.severity !== 'warning') || body.errors[0] : undefined;
        unitsRefused = first ? first.code : null;
        const words = first && first.code === 'SUI-LOGIC-PATH' ? T['inspect.refused.rule'] : first && first.code === 'SUI-LOGIC-EXPRESSION' ? T['inspect.expressionInvalid'] : null;
        says(words || (first && first.message) || body.message || T['inspect.changeRefused'], true);
        await reread(false, true);
        return undefined;
    }
    shell.revised(body.appRevision);
    says(T['inspect.saved']);
    shell.editorChanged();
    shell.appChanged();
    setTimeout(() => { if (editor.state.inspectorStatus === T['inspect.saved']) says(''); }, 1500);
    return body;
}










/**
 * Translations of one language written through the Locale view's route at the page's revision: true when they were.
 * A conflict reads the part again; a refusal says why, in words for a text that is gone or a linked one, and draws the
 * fields again; both call drop first, when given, so the fields show what the app holds. When the server is not
 * reached, the text stays as typed and the status says it was not saved. step is what the write does to Undo
 * (a step, history.ts)
 */
async function sendLocale(code, writes, drop, step) {
    says(T['inspect.saving']);
    let response;
    let body;
    try {
        response = await shell.send('views', { what: 'locale', language: code, writes, ...(step ? { undo: undoOf(appId, step.what, step.back) } : {}) });
        body = await response.json().catch(() => ({}));
    } catch {
        says(T['inspect.translationNotSaved'], true);
        return false;
    }
    if (response.status === 409) {
        // The person's own write was not made: the fields show what the app holds, not the text typed
        if (drop) drop();
        // Again: the part may read as before, and its fields still hold the text typed
        await reread(true, true, true);
        says(T['views.changedElsewhere']);
        return false;
    }
    if (!response.ok) {
        const errors = Array.isArray(body.errors) ? body.errors : [];
        const refused = localeRefusal(errors);
        const first = errors.find((error) => error && error.severity !== 'warning');
        says(refused ? fill(T[refused.key], { path: refused.path || writes[0].path, name: languageName(code) }) : (first && first.message) || body.message || T['inspect.changeRefused'], true);
        if (drop) drop();
        await reread(true, true, true);
        return false;
    }
    shell.revised(body.appRevision);
    says(T['inspect.saved']);
    shell.editorChanged();
    shell.appChanged();
    setTimeout(() => { if (editor.state.inspectorStatus === T['inspect.saved']) says(''); }, 1500);
    return true;
}

/** A field for a setting of a layout or a placement (a FieldSpec of stateui-app), heard by its id (onRaised) */


function showProperties(info, again) {
    // The trail to the part's parent: the heading below it names the part itself
    const crumbs = crumbsOf(info.path, CRUMB_WORDS, labelFor).slice(0, -1);
    crumbPaths = crumbs.map((crumb) => crumb.path);
    const items = Object.fromEntries(crumbs.map((crumb, index) => ['c' + index, { _label: crumb.label }]));
    const summary = info.component && info.component.summary ? '. ' + info.component.summary : '';
    editor.set({ crumbs: items, crumb: '', noCrumbs: crumbs.length === 0, noSelection: false, hasSelection: true, heading: info.settings.component + summary, propertiesLanguages: languagesShown(), styleTokens: (info.component && info.component.tokens) || [], styleNoteHidden: Boolean(info.component && info.component.tokens && info.component.tokens.length > 0), styleTheme: info.settings.theme || {}, nodeScope: selected && selected.path === info.path ? selected.scope : null });
    // The part read starts the sections' computes; again, also when it reads as before
    editor.set({ nodeInfo: info }, again);
    followLive(info);
    // The Data tab, once opened, shows the part's links as the document now has them: a write may have changed them
    if (stateInfo) void loadState();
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
    const liveNode = host && host.liveNode;
    const properties = info && info.component && info.component.properties ? info.component.properties : {};
    const names = Object.keys(properties).filter((name) => properties[name] && Array.isArray(properties[name].writtenOn));
    if (!liveNode || names.length === 0) { editor.set({ liveState: {} }); return; }
    const path = info.path;
    const read = () => { if (selected && selected.path === path) editor.set({ liveState: liveNode.read(path, names) }); };
    read();
    stopLive = liveNode.follow(path, names, read);
}

function clearProperties() {
    stopLive();
    stopLive = () => undefined;
    editor.set({ liveState: {}, styleTokens: [], styleTheme: {}, styleNoteHidden: true });
    crumbPaths = [];
    actionQueue.length = 0;
    editor.set({ crumbs: {}, crumb: '', noCrumbs: true, noSelection: true, hasSelection: false, heading: T['inspect.pressS'], nodeInfo: null, nodeScope: null });
    showPartData();
}

/**
 * A node and what it may name, read together, once the page's writes sent so far are done: a read that started before
 * a write of the page would show the part as it was before it. inWrite is true for a read a write makes itself (after
 * a refusal), which does not wait for the write it is part of. The page's revision moves on to the one both were read at
 */
async function readNode(path, inWrite) {
    if (!inWrite) await shell.written();
    const [info, scope] = await Promise.all([readHeld('node', path), readHeld('scope', path)]);
    shell.revised(Math.min(info.revision, scope.revision));
    return { info, scope };
}

/**
 * Reads the selected part and what it may name again, after a refusal or a write that changed more than a setting.
 * redraw draws its fields again; an open name field keeps what was typed. A part that is gone is let go of. With no
 * part to read, the app's revision alone is read (the screens answer it), so the next write is not refused again.
 * inWrite is true when a write of the page reads again itself (readNode)
 */
/** The properties section's fields show what the part holds, the text typed in them let go of (its write was not made) */
function dropTyped() {
    const at = editor.pathOf('props');
    if (at) editor.command(at, 'drop');
}

/**
 * Reads the selected part again; with redraw its sections are drawn from it, and with again also when it reads as
 * before (a write not made leaves the part as it was, while its fields show what was typed or chosen). A read
 * answered after a later one was asked for is dropped: it holds the part as it was before a write since made
 */
let readsAsked = 0;
async function reread(redraw, inWrite, again) {
    const node = selected;
    const asked = ++readsAsked;
    let read;
    try {
        if (!node) throw new Error('nothing selected');
        read = await readNode(node.path, inWrite);
    } catch {
        if (node && selected === node) unselect();
        await shell.readRevision();
        return;
    }
    if (selected !== node || asked !== readsAsked) return;
    node.info = read.info;
    node.scope = read.scope;
    if (redraw) showProperties(node.info, again);
}

/**
 * Selects a part. Given the paths a click went through, innermost first, it selects the first the document holds: a
 * part a component draws itself, such as a list's record view, is not one, so a click on it selects the list. It reads
 * after the page's writes on their way, unless drawn says the part is in the document the live app draws already (a
 * dropped node, selected before the server answers)
 */
async function select(pathOrPaths, drawn) {
    const paths = Array.isArray(pathOrPaths) ? pathOrPaths : [pathOrPaths];
    let read;
    let path;
    try {
        if (!drawn) await shell.written();
        // Each path alone first (a part the document does not hold answers 404); what it may name only for the one found
        let found;
        for (const each of paths) {
            try {
                found = await readHeld('node', each);
                path = each;
                break;
            } catch (error) {
                if (error.status !== 404 || each === paths[paths.length - 1]) throw error;
            }
        }
        const scope = await readHeld('scope', path);
        shell.revised(Math.min(found.revision, scope.revision));
        read = { info: found, scope };
    } catch (error) {
        says(error.message, true);
        return;
    }
    const info = read.info;
    selected = { path, info, scope: read.scope, rect: null, label: info.settings.component + ' · ' + lastKey(path) };
    showProperties(info);
    markOnBoard();
    shell.showInspector(true);
    showTab('properties');
}

/** Tells the board which part is selected, which it outlines on the live card */
function markOnBoard() {
    if (window.magneticScreens && window.magneticScreens.markSelected) window.magneticScreens.markSelected(selected ? { path: selected.path, tag: selected.label } : null);
}

function unselect() {
    selected = null;
    markOnBoard();
    clearProperties();
}

async function removeSelected() {
    if (!selected || parentOf(selected.path) === null) return;
    const path = selected.path;
    if (await writeNodes([{ op: 'remove', path }])) unselect();
}

async function nudge(step) {
    if (!selected) return;
    const parent = parentOf(selected.path);
    if (parent === null) return;
    const answer = await host.inspect({ paths: [parent] });
    const node = answer && answer.nodes[0];
    if (!node) return;
    const keys = node.children.map((child) => lastKey(child.path));
    const from = keys.indexOf(lastKey(selected.path));
    const to = from + step;
    if (from < 0 || to < 0 || to >= keys.length) return;
    if (await writeNodes([{ op: 'move', path: selected.path, ...(step < 0 ? { before: keys[to] } : { after: keys[to] }) }]));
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

// A field also reports its value when it is first written into the inspector: only a different value is saved
function currentValue(name) {
    const settings = selected.info.settings;
    if (name in settings) return settings[name];
    const shape = selected.info.component && selected.info.component.properties[name];
    return shape ? shape.default : undefined;
}

/** Saves the selected part's theme, its own values for its component's tokens; an empty one is taken out */
async function saveTheme(theme) {
    if (!selected) return;
    const node = selected;
    const empty = Object.keys(theme).length === 0;
    if (JSON.stringify(theme) === JSON.stringify(node.info.settings.theme || {})) return;
    if (empty && node.info.settings.theme === undefined) return;
    const path = node.path + '.theme';
    if (await writeNodes([empty ? { op: 'remove', path } : { op: 'set', path, value: theme }])) {
        const settings = { ...node.info.settings };
        if (empty) delete settings.theme;
        else settings.theme = theme;
        node.info.settings = settings;
        if (selected === node) editor.set({ styleTheme: theme, nodeInfo: { ...node.info, settings } });
    } else if (selected === node) {
        editor.set({ styleTheme: node.info.settings.theme || {} });
    }
}

function saveProperty(name, value, wait) {
    if (!selected) return;
    const path = selected.path + '.' + name;
    clearTimeout(saveTimers.get(path));
    propertySaves.delete(path);
    if (value === undefined || JSON.stringify(value) === JSON.stringify(currentValue(name)) || ((value === '' || value === null) && currentValue(name) === undefined)) return;
    const node = selected;
    const run = async () => {
        saveTimers.delete(path);
        propertySaves.delete(path);
        if (await writeNodes([{ op: 'set', path, value }])) {
            node.info.settings[name] = value;
            if (selected === node) editor.set({ nodeInfo: { ...node.info, settings: { ...node.info.settings } } });
        } else if (selected === node) {
            // Refused: the field shows again what the part holds, not what was typed or chosen
            editor.set({ nodeInfo: { ...node.info } });
        }
    };
    propertySaves.set(path, run);
    saveTimers.set(path, setTimeout(run, wait));
}

/** Sends at once the property saves still waiting out the typing delay, so a change made next does not lose them */
function flushPropertySaves() {
    for (const [path, run] of [...propertySaves]) {
        clearTimeout(saveTimers.get(path));
        void run();
    }
}

/**
 * The layouts the library offers beside the components, first in its Layout category: each an empty panel with that
 * layout, a section to drop components or more layouts into. A region is left out: its children need a region each,
 * so nothing can be dropped into one
 */
const LAYOUT_PRESETS = {
    row: { type: 'row', gap: 'md', align: 'center' },
    column: { type: 'column', gap: 'md' },
    grid: { type: 'grid', cols: 2, gap: 'md' },
    adhoc: { type: 'adhoc' }
};
/** The icon of each layout's card (the server sends their path data with the components', src/server/startEdge.ts) */
const LAYOUT_ICONS = { row: 'layout-columns', column: 'layout-rows', grid: 'layout-grid', adhoc: 'layout-board' };
function layoutEntries() {
    return Object.entries(LAYOUT_PRESETS).filter(([type]) => layouts[type]).map(([type, layout]) => ({
        name: fill(T['library.layoutName'], { type }),
        category: 'layout',
        summary: T['library.layout.' + type],
        layout: true,
        icon: LAYOUT_ICONS[type],
        value: { component: 'panel', bordered: true, layout, children: {} }
    }));
}

/** What a library card places, by the name it shows: a component, or a layout as the panel it makes */
function libraryPick(name, dragged) {
    const entry = library.find((component) => component.name === name);
    return { component: entry && entry.value ? entry.value.component : name, ...(entry && entry.value && { value: entry.value }), label: name, dragged };
}

/**
 * The blocks of the layer shown, as entries the search ranks: a component by its name, a library block by its title,
 * each in its group (a component's category, the first part of a library name)
 */
function layerEntries() {
    if (blockLayer === 'components') {
        // Aimed at a container that takes only some components (a menu's items), the library is those
        const fits = aimed && aimed.accepts ? library.filter((component) => aimed.accepts.includes(libraryPick(component.name, false).component)) : library;
        return fits.map((component) => ({ ...component, title: component.name }));
    }
    return (blocksOf[blockLayer] || []).map((block) => ({ name: block.title, category: block.group, summary: block.summary, purposes: block.purposes, title: block.title, icon: block.icon, block }));
}

/** The groups of the layer shown, as the chips over the cards: All, then the categories or the library's groups */
function layerGroups() {
    const groups = blockLayer === 'components' ? categories : [...new Set((blocksOf[blockLayer] || []).map((block) => block.group))];
    const label = (group) => T[(blockLayer === 'components' ? 'inspector.cat.' : 'blocks.group.') + group] || group;
    return Object.fromEntries([['all', { _label: T['blocks.all'] }], ...groups.map((group) => [group, { _label: label(group) }])]);
}

// The Blocks modal's cards: the layer's blocks, within the group, ranked by the search (rankLibrary,
// src/http/libraryRank.ts): the name typed first, then names that start with it, names that have it, and summaries and
// purposes that have it. Each card names its icon; the path data of those the core set lacks goes with it
function showLibrary() {
    const shown = rankLibrary(layerEntries(), search, category, blockLayer === 'components' ? 200 : 120);
    const icons = {};
    for (const entry of shown) if (entry.icon && blockIcons[entry.icon]) icons[entry.icon] = blockIcons[entry.icon];
    const rows = Object.fromEntries(shown.map((entry, index) => ['k' + index, { id: 'k' + index, name: entry.block ? entry.block.name : entry.name, title: entry.title, summary: brief(entry.summary), icon: entry.icon || 'box' }]));
    editor.write([{ path: '$.data.components', value: null }, { path: '$.data.components', value: rows }], Object.keys(icons).length > 0 ? icons : undefined);
    // Aimed at a container, the library is its components only: no screen, theme, dataset or logic goes inside a block
    const hint = aimed ? fill(T['inspect.placeIntoHint'], { part: aimed.key }) : T[blockLayer === 'components' ? 'inspector.pick' : 'blocks.hint'];
    editor.set({ blockLayer, blockGroup: category, blockGroups: layerGroups(), blockHint: hint, blockAimed: aimed !== null });
}

/** Shows a layer of the Blocks modal, reading its blocks the first time */
async function showLayer(next) {
    blockLayer = next;
    category = 'all';
    if (blockLayer !== 'components' && !blocksOf[blockLayer]) {
        blocksOf[blockLayer] = [];
        showLibrary();
        try {
            const answer = await getJson('/views/blocks?layer=' + encodeURIComponent(blockLayer));
            blocksOf[blockLayer] = Array.isArray(answer.blocks) ? answer.blocks : [];
            Object.assign(blockIcons, answer.icons || {});
        } catch {
            delete blocksOf[blockLayer];
            says(T['blocks.failed'], true);
        }
    }
    if (blockLayer === next) showLibrary();
}

/**
 * A press of a block that is no component: a theme preset becomes the app's theme and a library dataset is bound in
 * the app, by the server at the revision the page holds; a library screen or logic module is asked of the agent, which
 * binds the data it reads
 */
/** A library block pressed: the modal closes and the block is placed, in the zones of what it is */
function pickBlock(name) {
    const block = (blocksOf[blockLayer] || []).find((each) => each.name === name);
    if (!block) return;
    shell.showBlocks(false);
    if (blockLayer === 'assets') { void placeAsset(block); return; }
    startPlacing({ block, layer: blockLayer, label: block.title });
}

/**
 * An asset pressed (docs/design/assets.md): the server links it into the owner's assets, once, and answers the node
 * that places it; a shape, a prop or an image is then placed as a component is. A clip has no node: a figure plays it
 */
async function placeAsset(block) {
    if (block.type === 'clip') { says(T['blocks.clip']); return; }
    says(T['inspect.saving']);
    try {
        const response = await shell.send('views', { what: 'blocks', layer: 'assets', name: block.name });
        const body = await response.json().catch(() => ({}));
        if (!response.ok || !body.node || typeof body.node.component !== 'string') { says(body.message || T['blocks.failed'], true); return; }
        says('');
        startPlacing({ component: body.node.component, label: block.title, ...(Object.keys(body.node).length > 1 && { value: body.node, asset: true }) });
    } catch {
        says(T['blocks.failed'], true);
    }
}

/**
 * A block dropped in one of its zones: a screen or a logic module is asked of the agent (a screen with its place among
 * the others), a theme becomes the app's default, a dataset is bound in the app and, dropped on a part that shows
 * records, linked from that part's records property in place of what it held
 */
async function commitBlock(at) {
    if (!placing || !placing.block) return;
    const { block, layer: shown } = placing;
    stopPlacing();
    if (shown === 'screens' || shown === 'logic') {
        const where = shown !== 'screens' ? '' : at.first ? ' ' + T['blocks.screenFirst'] : at.after ? ' ' + fill(T['blocks.screenAfter'], { screen: at.after }) : '';
        await shell.request(fill(T[shown === 'screens' ? 'blocks.askScreen' : 'blocks.askLogic'], { title: block.title, from: block.from || block.name }) + where);
        return;
    }
    const name = block.name;
    says(T['inspect.saving']);
    try {
        // After the page's writes before it, at the revision they leave
        const response = await shell.send('views', { what: 'blocks', layer: shown, name, ...(at.part && at.part.bare ? { component: at.part.component } : {}) });
        const body = await response.json().catch(() => ({}));
        const { ok, status } = response;
        if (ok) shell.revised(body.appRevision);
        if (!ok) { says(status === 409 ? T['views.changedElsewhere'] : body.message || T['blocks.failed'], true); return; }
        const part = at.part;
        if (shown === 'data' && part && typeof body.path === 'string') {
            // A part that names no fields takes them from the dataset's: a table its columns, a chart its x and series
            const fills = part.bare && body.fill ? Object.entries(body.fill).map(([property, value]) => ({ op: 'set', path: part.node + '.' + property, value })) : [];
            const operations = [...(part.literal ? [{ op: 'remove', path: part.node + '.' + part.property }] : []), { op: 'set', path: part.node + '.<-' + part.property, value: body.path }, ...fills];
            if (!(await writeNodes(operations))) return;
            says(fill(T['blocks.linked'], { part: part.key, title: block.title }));
            return;
        }
        says(fill(T[shown === 'themes' ? 'blocks.themed' : 'blocks.bound'], { title: block.title }));
    } catch {
        says(T['blocks.failed'], true);
    }
}

/** A component's summary cut to what fits two lines of a card: its first clause, at most 64 characters on a word */
function brief(summary) {
    const clause = String(summary || '').split(/[:;(]/)[0].trim().replace(/,$/, '');
    if (clause.length <= 64) return clause;
    return clause.slice(0, 64).replace(/[\s,]+\S*$/, '') + '…';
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
 * The inspector's sections (compositions of the editor, docs/design/editor-all-stateui.md 4c) write what a person did
 * as data: a section's write (<section>Write: what, operations, back) is sent as the page's own node writes are, with
 * its Undo step, and the part read again; a problem (problem, values) is said. goTo selects a part. Each is emptied
 * once taken, with the section's intent. Until 4d moves Undo into state

 */
const SECTION_WRITE = /^\$\.data\.inspect\.(\w+)Write$/;
/** The section write being sent: the next waits for it, so writes reach the app in the order they were made */
let sectionOut = Promise.resolve();
async function onSection(change) {
    const at = SECTION_WRITE.exec(change.path);
    if (at && change.value && typeof change.value === 'object') {
        const section = at[1];
        const written = change.value;
        editor.set({ [section + 'Intent']: null, [section + 'Write']: null });
        const out = sectionOut.then(() => sendSection(section, written));
        sectionOut = out.catch(() => undefined);
        await out;
        return;
    }
    if (change.path === '$.data.inspect.goTo' && typeof change.value === 'string' && change.value !== '') {
        editor.set({ goTo: '' });
        void select(change.value);
    }
}

/**
 * A link chooser opened on a property the part's events write (a field's Value) is drawn with the values its events
 * write, on the Events tab: the inspector shows that tab, as Show data in… and Change showed Properties
 */
function showChooser(section, held) {
    const name = section === 'properties' && held && held.linking && typeof held.linking.name === 'string' ? held.linking.name : null;
    const shape = name !== null && selected && selected.info && selected.info.component && selected.info.component.properties ? selected.info.component.properties[name] : null;
    // Once, as the chooser opens: its later steps leave the tab as it is
    if (shape && Array.isArray(shape.writtenOn) && held.linking.group == null && editor.state.tab !== 'events') showTab('events');
}

/** Sends one section write of onSection; an events write has the part read again as soon as it is drawn in the live app */
async function sendSection(section, written) {
    if (typeof written.problem === 'string') { says(fill(T['inspect.' + written.problem], written.values || {}), true); return; }
    // A part to select (a list's row) or a view to show, in place of a write
    if (typeof written.select === 'string') { void select(written.select); return; }
    if (typeof written.view === 'string') { if (written.held !== undefined) editor.set({ [section + 'Held']: written.held }); if (shell.showView) shell.showView(written.view); return; }
    if (typeof written.unit === 'string') { if (shell.openUnit) shell.openUnit(written.unit); return; }
    const operations = Array.isArray(written.operations) ? written.operations : [];
    const units = Array.isArray(written.units) ? written.units : [];
    // What the section holds is kept once its write is made: at once with none, and not after a refusal
    const keep = () => { if (written.held !== undefined) editor.set({ [section + 'Held']: written.held }); };
    const locale = written.locale && typeof written.locale.language === 'string' && Array.isArray(written.locale.writes) ? written.locale : null;
    if (operations.length === 0 && units.length === 0 && !locale) { keep(); showChooser(section, written.held); return; }
    if (!selected) return;
    const node = selected;
    const what = fill(T['inspect.' + written.what] || written.what, written.values || {});
    // A translation: one write of the Locale view's route, which Undo takes back to what the text held
    if (locale) {
        if (!(await sendLocale(locale.language, locale.writes, dropTyped, translationStep(what, locale.language, locale.writes[0], locale.held)))) return;
        keep();
        if (selected === node) await reread(true);
        return;
    }
    const back = Array.isArray(written.back) ? written.back : [];
    const way = Array.isArray(written.undo) ? { what, back: written.undo } : back.length > 0 ? { what, operations: back } : undefined;
    if (operations.length > 0) {
        const sent = writeNodes(operations, way);
        // Drawn in the live app at once: an action added next is computed from the actions as written
        if (section === 'events' && selected === node) void reread(true, true);
        if (!(await sent)) return;
    }
    if (units.length > 0 && !(await sendUnits(units))) { if (selected === node) await reread(true); return; }
    keep();
    if (selected === node) await reread(true);
}

/**
 * The property inspectors' events: a property's value changed (typed text once typing paused), its link button
 * pressed, a group opened or closed, a value its events write changed in the running app, its style changed
 */
function onInspector(event, value) {
    if (!value || typeof value !== 'object') return;
    if (event === 'change' && typeof value.name === 'string') { void saveProperty(value.name, value.value, 0); return; }
    // A field of the Style tab gives the node's new theme
    if (event === 'style' && value.theme && typeof value.theme === 'object') { void saveTheme(value.theme); return; }
    // A value of the Events tab changes the running app only
    if (event === 'state' && typeof value.name === 'string' && selected && host && host.liveNode) { host.liveNode.set(selected.path, value.name, value.value); return; }
    // A field's Link button opens the properties section's chooser on it
    if (event === 'link' && typeof value.name === 'string') editor.set({ propertiesIntent: { link: value.name } });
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
        case 'crumb': {
            const index = Number(String(valueOf(payload)).replace(/^c/, ''));
            if (crumbPaths[index]) void select(crumbPaths[index]);
            return;
        }
        // Move: the selected part is placed again, in a drop zone of the live card (its own place and what it holds have none)
        case 'search': search = String(valueOf(payload) ?? ''); showLibrary(); return;
        case 'category': category = String(valueOf(payload) ?? 'all'); showLibrary(); return;
        case 'blockLayer': { const next = String(valueOf(payload) ?? 'components'); if (next !== blockLayer) void showLayer(next); return; }
        case 'place':
            if (typeof payload !== 'string') return;
            if (blockLayer !== 'components') { letGoOfAim(); pickBlock(payload); return; }
            shell.showBlocks(false);
            if (aimed) { const target = aimed; letGoOfAim(''); void addInto(target, payload); return; }
            startPlacing(libraryPick(payload, false));
            return;
        case 'grab':
            if (typeof payload !== 'string' || blockLayer !== 'components') return;
            letGoOfAim();
            shell.showBlocks(false);
            startPlacing(libraryPick(payload, true));
            return;
        case 'placingCancel': if (placing) stopPlacing(T['inspect.cancelled']); else if (letGoOfAim(T['inspect.cancelled'])) shell.showBlocks(false); return;
        case 'dragEnd': dragEnded(); return;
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
    void reread(true);
    if (shell.logicReplayed) shell.logicReplayed();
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

// Escape lets go of what is being placed, then closes an open Link chooser, then lets go of the selection
function letGo() {
    if (placing) { stopPlacing(T['inspect.cancelled']); return true; }
    if (letGoOfAim(T['inspect.cancelled'])) { shell.showBlocks(false); return true; }
    if (closeLink()) return true;
    if (selected) { unselect(); return true; }
    return false;
}
shell.onEscape(letGo);
document.addEventListener('keydown', (event) => {
    if (!shell.editing()) return;
    // Ctrl+Z takes the last setting write back and Ctrl+Shift+Z makes it again, while no text field has the focus
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z' && !typing(event)) {
        event.preventDefault();
        shell.stepHistory(event.shiftKey ? 'redo' : 'undo');
        return;
    }
    if (event.ctrlKey || event.metaKey) return;
    // Escape closes an open Link chooser also from its From or Field, which hold the focus while it is open
    if (event.key === 'Escape' && closeLink()) { event.preventDefault(); return; }
    if (typing(event)) return;
    if (event.key === 'Escape') {
        if (shell.escape()) event.preventDefault();
        return;
    }
    if (!selected) return;
    if (event.altKey && /^Arrow(Up|Left|Down|Right)$/.test(event.key)) {
        event.preventDefault();
        void nudge(event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1);
    } else if (!event.altKey && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        void removeSelected();
    }
});

(async function start() {
    if (!host || !shell) return;
    editor.onRaised(onRaised);
    editor.onChange((change) => {
        if (change.path.startsWith('$.data.inspect.')) void onSection(change);
        // the inspector closed, or another side panel opened in its place, lets the selection go, as its close does
        else if (change.path === '$.data.rail.sidePanel' && change.value !== 'inspector' && selected) unselect();
        else if (change.path.startsWith(HISTORY_AT)) historyChanged(change);
    });
    editor.onHeard(onHeard);
    // Any other write of the page (a property, the Screens panel, a view) moves the revision on and empties Undo and Redo.
    // A revision the page read (a view's load, a list read again) instead of getting as its own write's answer means
    // the app may have changed elsewhere: the selected part is read again, so a setting built from what it shows
    // (a layout, a rename) is not built from what the part was
    // The board shown in another language: the selected part's Translations put that one first
    if (shell.onShownIn) shell.onShownIn(() => editor.set({ propertiesLanguages: languagesShown() }));
    shell.onRevision((next, read) => {
        if (read && selected && selected.info.revision !== next) void reread(true);
    });
    // The part an inspector-made rule is about, selected from the Logic view
    shell.inspectPart = (path) => { void select(path); };
    /** A part removed from its container by the Layout layer; the part selected goes with it when it is in it */
    shell.removePart = async (path) => {
        if (parentOf(path) === null) return;
        const held = selected && (selected.path === path || selected.path.startsWith(path + '.'));
        if ((await writeNodes([{ op: 'remove', path }])) && held) unselect();
    };
    /** The state path of the part selected, or null: the Code pane opens it (/assets/code.js) */
    shell.selectedPath = () => (selected ? selected.path : null);
    /** A + of the Layout layer: the library opens aimed at the container, and the component pressed goes at its end */
    shell.placeInto = (path, key, layout, accepts) => aimAt(path, key, layout, accepts);
    // The editor writes again what it shows each time it (re)loads
    editor.onReady(() => { showLibrary(); if (selected) showProperties(selected.info); else clearProperties(); });
    try {
        const listed = await getJson('/components');
        layouts = listed.layouts || {};
        categories = Array.isArray(listed.categories) ? listed.categories : [];
        Object.assign(blockIcons, listed.icons || {});
        library = [...layoutEntries(), ...(listed.components || [])];
        showLibrary();
    } catch {
        says(T['inspect.failed']);
    }
})();
`;
