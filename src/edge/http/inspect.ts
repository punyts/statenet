import { SCRIPT_TEXTS } from './text.js';
import { LIBRARY_RANK_JS } from './libraryRank.js';
import { MAX_NODE_OPERATIONS } from '../inspector/constants.js';
import { PRESS_ACTIONS_JS } from './pressActions.js';
import { LINK_CHOICES_JS } from './linkChoices.js';
import { DATA_CHOICES_JS } from './dataChoices.js';
import { CRUMBS_JS } from './crumbs.js';
import { SAVE_RECORD_JS } from './saveRecord.js';
import { COMPUTED_VALUE_JS } from './computedValue.js';
import { HISTORY_JS } from './history.js';
import { TYPED_FIELDS_JS } from './typedFields.js';
import { PLURAL_FIELD_JS } from './pluralField.js';
import { LOGIC_FUNCTION_NAMES } from '@punyts/stateui-app/core';
import { localeRefusal } from '../locale/localeFields.js';

/**
 * `/assets/inspect.js`: the editor's inspector, after `/assets/host.js` and `/assets/shell.js`.
 *
 * The inspector's tabs are part of the editor app (`magneticShell.editor`): this script writes what they show into the
 * editor's data (its records, such as `$.data.inspector`, and the lists `components`, `paths`, `feed`), fills its
 * `propertyFields` panel with
 * a field per property, and acts on what it hears from the editor. It asks the live app about its nodes with `stateuiHost.inspect` and
 * draws the hover, the selection and where a node lands on an overlay above it, in the app's own pixels: a layer that
 * follows the live app's element on its card (`magneticScreens.liveApp`) and scales with the canvas. With the Move
 * tool a drag on the layer pans the board (`magneticScreens.panBy`), which leaves the live app's own presses to it.
 * Every change goes to the server as one checked
 * `ui_nodes_write` (`POST /edit/<id>/nodes`) at the revision the page holds (`magneticShell.revision`), one write at a
 * time with the page's other writes of the app (`magneticShell.write`), and the app follows through its sync, as it does for the agent. A write refused because the app is at another
 * revision now (the agent or another window wrote it) reads the part again and says so in the person's words.
 *
 * - Select (S): hover outlines a node, a click selects it; the breadcrumb selects a parent; Escape lets go.
 * - Properties: a field per property of the node's component a person sets (what the component keeps while it runs,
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
 *   write. A part a rule names is not renamed here. A part with a `press` event starts with "When pressed": the
 *   actions of the press in order (the node's `on.press`), each a sentence with Move up and Remove (icons, whose
 *   names say which action of which event), and Add… for one more: Go to a screen ("Go to About", a choice of the
 *   screens that need no route param), Undo, Redo, and, for a part with a `pressed` property, Save a record: a form
 *   (Into, a source for each field of the model or the form's fields, Then clear the fields, Then go to, the names it
 *   writes) that writes the missing names, then the rules `<name>Pressed` and `<name>Saved` as one `units` write of
 *   `POST /edit/<id>/views/logic`. The units the part's state triggers (`/scope` `units`) are listed last: a save read
 *   back as its sentence, which reopens the form, any other as "Runs {unit}" with Open in Logic, each with Remove
 *   after a confirm; while a save is listed, the press's actions say they run before it. An action the sentences do
 *   not cover is one read-only line, moved and removed but never rewritten. A change of actions made while one is
 *   written waits for it. Any other event of
 *   the component gets such a section once it has an action, or from "Add something that happens when…" under the
 *   properties; events are shown in words. A link's Screen is a choice of the screens its params fit; a refused
 *   choice shows the screen the link holds again. The last name or action written can be taken back with Undo, at
 *   the top: one step, dropped by any other write of the page. A list or a table starts with its Data section
 *   (`dataChoices.ts`): Shows, "Nothing" or one of the app's datasets, written with a one-text row for a list that has
 *   none and up to six columns for a table that has none; a list's "Each row shows" (a row made of parts is never
 *   replaced, and Edit the row selects it), a table's switch and title for each field. A row or a cell is a slot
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
 * - Text typed into any field of the inspector that the person has not left is drawn as typed when the fields are
 *   drawn again (a later revision read, a write's answer), so the text and caret stay and the other fields show the
 *   new revision; once the field is left and the saves are written, the fields are drawn from the part
 *   (`typedFields.ts`). A conflict on the field's own write, or a refusal of its translation, shows the app's value at once.
 * - The library (a panel of the editor beside the rail): drag a component onto the app, or press it and then click
 *   where it goes. Its Layout category starts with the layouts (row, column, grid, adhoc), each dropped as an empty
 *   bordered panel with that layout that takes all of its container (grow 1 in a row or a column, the whole area of an
 *   adhoc layout, the cell of a grid), a section that takes components and more layouts in turn. A card holds the pointer while it is dragged and is heard as `grab`, `dragMove` and `dragEnd` with the
 *   pointer in the editor's frame, which covers the window, so in the page's own pixels: over the app frame the drop
 *   shows where it would land, let go there it lands, and anywhere else (or Escape) it is cancelled. It lands in the
 *   innermost node under the pointer whose component lays out children, an empty one too, and never in the app node,
 *   whose children are the screens. Dragging the
 *   selected node moves it; Alt+Arrow moves it before or after its sibling. Where it lands: between the children of a column or row, beside the nearest child in a
 *   grid, at the point in an `adhoc` layout (its placement in pixels). While a component is placed or a part moved,
 *   every layout section of the screen is outlined with its name and layout, so the places it can go show.
 * - State: `$.data` as a tree, what shows, reads and writes each path (a part whose component writes a property linked
 *   to it, such as a field's value, and the logic units), and the changes as they happen.
 */
export const INSPECT_JS = String.raw`${SCRIPT_TEXTS}${LIBRARY_RANK_JS}${PRESS_ACTIONS_JS}${LINK_CHOICES_JS}${DATA_CHOICES_JS}${SAVE_RECORD_JS}${COMPUTED_VALUE_JS}${HISTORY_JS}${TYPED_FIELDS_JS}${PLURAL_FIELD_JS}${CRUMBS_JS}${localeRefusal.toString()}
const appId = document.body.dataset.appId;
const base = '/edit/' + encodeURIComponent(appId);
const shell = window.magneticShell;
const host = window.stateuiHost;
// The inspector's layer over the live app: the shield takes the tools' presses and the overlay draws, both in the app's
// own pixels. The layer follows the element the live app runs on, on its card (magneticScreens.liveApp), and scales
// with the canvas around it
const layer = document.createElement('div');
layer.className = 'inspect-layer';
layer.hidden = true;
const shield = document.createElement('div');
shield.className = 'shield';
shield.hidden = true;
const overlay = document.createElement('div');
overlay.className = 'overlay';
overlay.setAttribute('aria-hidden', 'true');
layer.append(shield, overlay);
// On the board page the editor places: the layer is part of the canvas, under the editor's panels
if (shell) shell.boardLayer(layer);
// The zones of a block over the board, in the board's own pixels: each takes the press that places the block there
const zoneLayer = document.createElement('div');
zoneLayer.className = 'zone-layer';
zoneLayer.hidden = true;
if (shell) shell.boardLayer(zoneLayer);
/** How many frames the live app's element is kept before it is looked for again */
const LOOK_AGAIN_FRAMES = 20;
/** The live app: its element and screen, or null while none is on the board */
let live = null;
let looked = 0;
let placed = '';
function follow() {
    if (!live || !live.element.isConnected || ++looked >= LOOK_AGAIN_FRAMES) {
        looked = 0;
        live = window.magneticScreens ? window.magneticScreens.liveApp() : null;
    }
    let next = 'none';
    if (live) {
        const box = live.element.getBoundingClientRect();
        const scale = box.width / (live.element.offsetWidth || 1) || 1;
        // The layer is placed from the board's own element, which it is drawn in
        const origin = shell.boardOrigin();
        const left = box.left - origin.left;
        const top = box.top - origin.top;
        next = [left, top, live.element.offsetWidth, live.element.offsetHeight, scale].join(' ');
        if (next !== placed) {
            layer.style.width = live.element.offsetWidth + 'px';
            layer.style.height = live.element.offsetHeight + 'px';
            layer.style.transform = 'translate(' + left + 'px, ' + top + 'px) scale(' + scale + ')';
            layer.style.setProperty('--zoom', String(scale));
        }
    }
    if (next !== placed) { placed = next; layer.hidden = live === null; }
    requestAnimationFrame(follow);
}
requestAnimationFrame(follow);
/** The live app's element, or the layer while there is none (its box is then empty) */
function appElement() { return live ? live.element : layer; }
const editor = shell ? shell.editor : null;
const TEXT_SAVE_MS = 600;
const FLASH_MS = 1200;
const MAX_PATHS = 400;
const MAX_FEED = 40;

let selected = null;
let hover = null;
/** Where the pointer was when hover was found: over the gaps of a layout rather than one of its children, the layout shows */
let hoverAt = null;
let placing = null;
let drop = null;
/** While a component is placed or a part moved: the screen's layout sections, each a box with its name and layout */
let sections = [];
/** Bumped by each start and stop of placing, so a late answer for an earlier one is dropped */
let sectionsRun = 0;
/**
 * While a block other than a component is placed, its zones on the board, outside the live app: the whole board for a
 * theme, a logic module or a dataset the screen has no part for, the gaps between the screens' cards for a screen
 */
let zones = null;
let crumbPaths = [];
let fieldNames = [];
/** A name logic, links and on targets find a part by */
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
/**
 * Undo and Redo: the last setting writes of the inspector (history.ts), each with its way back and forward. A write
 * the stacks cannot take back, a conflict and a reload empty them
 */
let history = { undo: [], redo: [] };
/** The app's revision the stacks fit: the one the page's last write they know of left; any other empties them */
let stackRevision = null;
/** Undo and Redo pressed run one after the other, each on the stacks as the one before left them */
let historyRun = Promise.resolve();
/** What sendNodes and sendLocale are given for a write of Undo or Redo: the stacks follow its revision, nothing is added */
const REPLAY = 'replay';
/**
 * Text typed into a field of the inspector that has not been left: the part's path and the values by the field's @id.
 * A redraw draws them as typed (keepTyped, typedFields.ts), so the person's text and caret stay
 */
let typedFields = { path: null, values: {} };
/** A redraw drew typed text over what the part holds: once the field is left and the saves are written, it is drawn again */
let redrawLeft = false;
/** The open name field: { path, typed }, or null. It stays open, with what was typed, when the part is read again */
let naming = null;
/** The parts the name line lists, by the index of their button */
let placePaths = [];
/** The selected part's events, by the index their controls carry (actAdd<e>, actA<e>_<n>) */
let eventNames = [];
/** What the sentences of each drawn event may write (actionChoices), by the same index */
let eventChoices = [];
/** The events "Add something that happens when…" lists, by the index of their choice */
let moreEvents = [];
/** The events whose section was opened while they have no action yet: { path, events } */
let openedEvents = { path: null, events: [] };
/** An action chosen under Add… that waits for its field: { path, event, kind }, or null. Nothing half-made is written */
let draft = null;
/** True while a change of actions is written and read again: a second change waits, or it would be built from what the part was */
let savingActions = false;
/**
 * The Save a record form while it is open: the part it is for, the binding path saved into, each model field's source
 * part by path, whether the form's fields make the record, the clear, the screen gone to after, the names typed by
 * path, and the units it rewrites ({ press, result }, null for a new save)
 */
let saving = null;
/** What the form's controls name by index: the datasets, the model fields, the field parts offered and the parts it names */
let saveLists = { datasets: [], fields: [], parts: [], named: [] };
/** The logic units the selected part's lines show, by the index of their line */
let unitLines = [];
/** The changes of actions made while one is written, in order: each runs from the part as read again once the one before ends */
const actionQueue = [];
/** The properties drawn as a choice of the app's screens: their change is saved at once, and "Not set" is the empty text */
let screenChoices = [];
/**
 * The Link chooser while it is open: the part, the property and the key of the group chosen under From (null before);
 * with an expression being typed, what is typed and what is wrong with it once Show this was pressed
 */
let linking = null;
/** The keys of the groups and the targets the open chooser offers, by the index of their options */
let linkGroupKeys = [];
let linkTargets = [];
/** The literal each link replaced this session, by the property's path: what Unlink writes back */
const keptLiterals = new Map();
/** The properties (<node path>.<name>) whose Unlink is being written */
const unlinking = new Set();
/** The fields panel as last drawn, so a control in it can be found to take the focus */
let drawnFields = null;
/** The group of each property field drawn, by its index (fieldNames): where focusIn finds it */
let fieldGroups = [];
/** The datasets Data's Shows offers, by the index of their options (d<i>) */
let dataSets = [];
/** The fields Data's "Each row shows" offers, by the index of their options (r<i>) */
let rowChoices = [];
/** A table's column switches as drawn (columnsOf), by the index their controls carry (col<i>, colTitle<i>) */
let columnChoices = [];
/** The column titles typed and not yet written, by their path (<node path>.columns.<key>._title) */
const typedTitles = new Map();
/** The table whose switches past the twelfth were used: they stay open when its fields are drawn again */
let columnsOpen = null;
/** The most column switches listed before the rest are folded away */
const COLUMNS_SHOWN = 12;
/**
 * The words for the library's common events (text.ts); any other event is shown through its name in words. An alias
 * (changed, submitted) has its event's words only on a component that does not have that event too
 */
const EVENT_WORDS = new Map([['change', 'change'], ['changed', 'change'], ['input', 'input'], ['select', 'select'], ['activate', 'activate'], ['submit', 'submit'], ['submitted', 'submit'], ['invalid', 'invalid']]);
let library = [];
/** stateui-app's layouts, by type: each with its settings and the placement fields of a child */
let layouts = {};
let layoutFieldNames = [];
let placeFieldNames = [];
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
let stateInfo = null;
let pathKeys = [];
let chosenPath = null;
const flashing = new Map();
const feed = [];
let feedCount = 0;
const saveTimers = new Map();
/** The property saves waiting out the typing delay, by the path they write: flushPropertySaves sends them at once */
const propertySaves = new Map();
/** The languages the Translations fields are drawn in, by the index their ids carry (tr<i>_<n>) */
let translationLanguages = [];
/** The translations typed and not yet written, by <node path>.<property>|<language>: drawn as typed until written */
const typedTranslations = new Map();
/** The translation each write sending holds, by the same key: a text typed meanwhile is compared with it, not with the app's */
const sendingTranslations = new Map();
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

/** The functions a logic expression may call by name: the fixed library and the logic engine's lookup */
const EXPRESSION_FUNCTIONS = ${JSON.stringify(LOGIC_FUNCTION_NAMES)};

/**
 * One checked write of nodes, after the page's writes before it (the inspector's, the Screens panel's, a view's): each
 * goes at the revision the page holds then, which the answer moves on. way is how a setting write is taken back,
 * { what, operations } (the node write back) or { what, back } (the writes back, history.ts), and makes it the next
 * Undo; a write without one empties Undo and Redo. drawn hears the node paths the write's adds made once it is drawn in
 * the live app, before the server answers (a drop selects its node then)
 */
function writeNodes(operations, way, drawn) {
    const step = way ? { what: way.what, forward: [{ operations }], back: way.back || [{ operations: way.operations }] } : undefined;
    return shell.write((revision) => sendNodes(operations, step, revision, drawn));
}

/**
 * Keeps what a write of the page did to Undo and Redo, before the revision it left moves the page on: a step written
 * is the next Undo, a write of Undo or Redo (REPLAY) leaves the stacks to the caller, and any other write empties them
 */
function keepStep(step, revision) {
    if (step === REPLAY) stackRevision = revision;
    else if (step) {
        history = recorded(history, step, UNDO_STEPS);
        stackRevision = revision;
    } else forgetUndo();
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
async function sendNodes(operations, step, revision, heard) {
    says(T['inspect.saving']);
    let drawn = false;
    let response;
    try {
        const added = reads ? reads.draw(operations) : undefined;
        drawn = Boolean(added);
        if (added && heard) heard(added);
        response = await fetch(base + '/nodes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operations, revision }) });
    } catch (error) {
        if (drawn) reads.undraw();
        throw error;
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok && drawn) reads.undraw();
    if (response.status === 409) {
        // The app changed elsewhere: what is shown is read again, the field written included (what was typed was not
        // written), and the step back no longer fits
        forgetUndo();
        typedFields = { path: null, values: {} };
        await reread(true, true);
        says(T['views.changedElsewhere']);
        return undefined;
    }
    if (!response.ok) {
        const first = Array.isArray(body.errors) ? body.errors.find((error) => error.severity !== 'warning') || body.errors[0] : undefined;
        says(refusalText(first, operations) || body.message || T['inspect.changeRefused'], true);
        // What the part may name is read again; the fields stay as the person left them
        await reread(false, true);
        return undefined;
    }
    // Undo and Redo follow the write first, so the revision it leaves is the one they fit
    keepStep(step, body.revision);
    shell.revised(body.revision);
    showUndo();
    redrawWhenSaved();
    says(T['inspect.saved']);
    shell.editorChanged();
    shell.appChanged();
    setTimeout(() => { if (editor.state.inspectorStatus === T['inspect.saved']) says(''); }, 1500);
    return body;
}

// The app's own pixels: the overlay fills the layer, which is the live app's element scaled as the canvas scales it
function zoom() { const element = appElement(); return element.getBoundingClientRect().width / element.offsetWidth || 1; }
function framePoint(event) {
    const box = appElement().getBoundingClientRect();
    const scale = zoom();
    return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
}
function inside(rect, point) { return point.x >= rect.x && point.y >= rect.y && point.x <= rect.x + rect.width && point.y <= rect.y + rect.height; }

function rectStyle(element, rect) {
    element.style.left = rect.x + 'px';
    element.style.top = rect.y + 'px';
    element.style.width = rect.width + 'px';
    element.style.height = rect.height + 'px';
}

function addBox(rect, className, label) {
    const box = document.createElement('div');
    box.className = 'box ' + className;
    rectStyle(box, rect);
    if (label) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = label;
        box.append(tag);
    }
    overlay.append(box);
}

function draw() {
    overlay.replaceChildren();
    if (selected && selected.rect && !(placing && placing.move)) addBox(selected.rect, 'selected', selected.label);
    if (!placing && hover && overLayout(hover, hoverAt)) drawLayout(hover);
    else if (!placing && hover && !(selected && hover.path === selected.path)) addBox(hover.rect, 'hover', nodeLabel(hover));
    if (placing) for (const section of sections) addBox(section.rect, 'section', section.label);
    if (placing && drop && drop.part) addBox(drop.rect, 'target', drop.label);
    else if (placing && drop) {
        addBox(drop.target.rect, 'target', 'into ' + nodeLabel(drop.target));
        if (drop.line) {
            const line = document.createElement('div');
            line.className = 'drop';
            rectStyle(line, drop.line);
            overlay.append(line);
        }
        if (drop.kind === 'adhoc') {
            const dot = document.createElement('div');
            dot.className = 'dot';
            dot.style.left = drop.point.x + 'px';
            dot.style.top = drop.point.y + 'px';
            overlay.append(dot);
        }
    }
}

// A layout shows itself when the pointer is over the layout and not over one of its children: in a gap, an empty
// track or the empty part of the area. Its area is outlined, its children are boxes, its gaps hatched and, in a grid,
// every cell outlined, filled or not; the tag says the layout and its settings
function overLayout(node, point) {
    return Boolean(node.area && point && inside(node.area.rect, point) && !node.children.some((child) => inside(child.rect, point)));
}

function layoutLabel(node) {
    const settings = Object.entries(node.area.settings).map(([name, value]) => (value === '' || value === 'true' ? name : name + ' ' + value));
    return [nodeLabel(node), [node.layout || 'column', ...settings].join(' ')].join(' · ');
}

function piece(className, rect) {
    if (!(rect.width > 0.5 && rect.height > 0.5)) return;
    const element = document.createElement('div');
    element.className = className;
    rectStyle(element, rect);
    overlay.append(element);
}

function drawLayout(node) {
    const { rect, flow, gap, columns, rows } = node.area;
    addBox(rect, 'layout', layoutLabel(node));
    if (flow === 'grid' && columns) {
        const heights = rows && rows.length > 0 ? rows : [rect.height];
        let y = rect.y;
        heights.forEach((height, row) => {
            if (row > 0) piece('gutter', { x: rect.x, y: y - gap.row, width: rect.width, height: gap.row });
            let x = rect.x;
            columns.forEach((width, column) => {
                if (column > 0 && row === 0) piece('gutter', { x: x - gap.column, y: rect.y, width: gap.column, height: rect.height });
                piece('cell', { x, y, width, height });
                x += width + gap.column;
            });
            y += height + gap.row;
        });
    } else if (flow === 'row' || flow === 'column') {
        const across = flow === 'row';
        const items = node.children.map((child) => child.rect).sort((a, b) => (across ? a.x - b.x : a.y - b.y));
        for (let index = 1; index < items.length; index++) {
            const a = items[index - 1];
            const b = items[index];
            // Only between neighbours on the same line: a wrapped row starts a new line
            if (across && (b.y >= a.y + a.height || a.y >= b.y + b.height)) continue;
            if (!across && (b.x >= a.x + a.width || a.x >= b.x + b.width)) continue;
            if (across) piece('gutter', { x: a.x + a.width, y: Math.min(a.y, b.y), width: b.x - a.x - a.width, height: Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y) });
            else piece('gutter', { x: Math.min(a.x, b.x), y: a.y + a.height, width: Math.max(a.x + a.width, b.x + b.width) - Math.min(a.x, b.x), height: b.y - a.y - a.height });
        }
    }
    for (const child of node.children) piece('item', child.rect);
}

// One question to the frame at a time; the last point asked for wins
let asking = false;
let waiting = null;
async function inspectAt(point) {
    waiting = point;
    if (asking) return;
    asking = true;
    try {
        while (waiting) {
            const at = waiting;
            waiting = null;
            const answer = await host.inspect({ at });
            if (placing && placing.block) drop = partAt(at);
            else if (placing) dropAt(answer, at);
            else {
                hover = answer && answer.nodes[0] ? answer.nodes[0] : null;
                hoverAt = at;
            }
            draw();
        }
    } finally {
        asking = false;
    }
}

/** True when a node's component lays out children of its own (a panel, card, form...), also while it holds none */
function takesChildren(node) {
    const entry = library.find((component) => component.name === node.component);
    return Boolean(node.layout || node.children.length > 0 || (entry && entry.layout));
}

// Where a node lands: the innermost node under the pointer that lays out children, but never the node being moved,
// and never the app node, whose children are the screens
function dropAt(answer, point) {
    drop = null;
    if (!answer) return;
    const moving = placing.move;
    for (const node of answer.nodes) {
        if (moving && (node.path === moving || node.path.startsWith(moving + '.'))) continue;
        if (node.path === '$.app') continue;
        if (!takesChildren(node)) continue;
        if (node.layout === 'region') continue;
        drop = landing(node, point, moving);
        return;
    }
}

function landing(node, point, moving) {
    const kind = node.layout || 'column';
    const children = node.children.filter((child) => child.path !== moving);
    if (kind === 'adhoc') return { target: node, kind, point, x: Math.round(point.x - node.rect.x), y: Math.round(point.y - node.rect.y) };
    if (children.length === 0) return { target: node, kind, line: { x: node.rect.x + 4, y: node.rect.y + 4, width: Math.max(8, node.rect.width - 8), height: 3 } };
    if (kind === 'grid') {
        let nearest = children[0];
        let best = Infinity;
        for (const child of children) {
            const distance = Math.hypot(child.rect.x + child.rect.width / 2 - point.x, child.rect.y + child.rect.height / 2 - point.y);
            if (distance < best) { best = distance; nearest = child; }
        }
        const before = point.x < nearest.rect.x + nearest.rect.width / 2;
        const edge = before ? nearest.rect.x - 3 : nearest.rect.x + nearest.rect.width;
        return { target: node, kind, ...(before ? { before: lastKey(nearest.path) } : { after: lastKey(nearest.path) }), line: { x: edge, y: nearest.rect.y, width: 3, height: nearest.rect.height } };
    }
    const across = kind === 'row';
    for (const child of children) {
        const middle = across ? child.rect.x + child.rect.width / 2 : child.rect.y + child.rect.height / 2;
        if ((across ? point.x : point.y) < middle) {
            const line = across ? { x: child.rect.x - 3, y: child.rect.y, width: 3, height: child.rect.height } : { x: child.rect.x, y: child.rect.y - 3, width: child.rect.width, height: 3 };
            return { target: node, kind, before: lastKey(child.path), line };
        }
    }
    const last = children[children.length - 1];
    const line = across ? { x: last.rect.x + last.rect.width, y: last.rect.y, width: 3, height: last.rect.height } : { x: last.rect.x, y: last.rect.y + last.rect.height, width: last.rect.width, height: 3 };
    return { target: node, kind, after: lastKey(last.path), line };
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
    return what.component ? fill(T['inspect.placeComponent'], { component: what.label || what.component }) : T['inspect.placeDrop'];
}

/**
 * Starts placing what was chosen, with its zones: a component or a moved part goes in a layout section of the screen,
 * a dataset on a part that shows records (or the board, when the screen has none), a theme or a logic module on the
 * board, a screen in a gap between the screens' cards
 */
function startPlacing(what) {
    // A block goes back to the tool it was picked with; a component placed is selected
    placing = what.block ? { ...what, tool: shell.tool() } : what;
    drop = null;
    hover = null;
    zones = null;
    shell.setTool('place');
    const message = placingMessage(what);
    says(message);
    placingLine(message);
    draw();
    if (!what.block || what.layer === 'data') void showSections();
    else showZones(what.layer === 'screens' ? 'gaps' : 'board');
}

/** The smallest part that shows records under a point of the live app, as a drop */
function partAt(point) {
    let best = null;
    for (const section of sections) {
        if (!section.part || !inside(section.rect, point)) continue;
        if (!best || section.rect.width * section.rect.height < best.rect.width * best.rect.height) best = section;
    }
    return best;
}

/** The nodes of a layout tree that lay out others, and the screen's root even while it is empty */
function sectionsOf(box, out = [], root = true) {
    if (root || box.layout !== null) out.push(box);
    for (const child of box.children) sectionsOf(child, out, false);
    return out;
}

/**
 * Shows where a component can go: every layout section of the screen worked on, outlined with its name and layout,
 * from the screen's layout tree (the page's reads) measured in the live frame. A dataset goes on the screen's parts that
 * show records instead (its records); a screen with none shown takes it on the board
 */
async function showSections() {
    const run = ++sectionsRun;
    sections = [];
    const data = Boolean(placing && placing.block);
    const screen = live ? live.screen : null;
    if (!screen) { if (data) showZones('board'); return; }
    try {
        const info = await reads.screen(screen);
        if (!info || !info.layout || run !== sectionsRun) return;
        const boxes = data ? (info.records || []).slice(0, MAX_PATHS) : sectionsOf(info.layout).slice(0, MAX_PATHS);
        const pathOf = (box) => (data ? box.node : box.path);
        const answer = await host.inspect({ paths: boxes.map(pathOf) });
        if (!answer || run !== sectionsRun) return;
        const rects = new Map(answer.nodes.filter((node) => node.rect && node.rect.width > 0 && node.rect.height > 0).map((node) => [node.path, node.rect]));
        const shown = boxes.filter((box) => rects.has(pathOf(box)));
        sections = data
            ? shown.map((box) => ({ rect: rects.get(box.node), label: box.key + ' · ' + box.component, part: box }))
            : shown.map((box) => ({ rect: rects.get(box.path), label: box.layout === null ? box.key : box.key + ' · ' + box.layout }));
        if (data && sections.length === 0) {
            const message = fill(T['inspect.placeDataApp'], { title: placing.label });
            says(message);
            placingLine(message);
            showZones('board');
        }
        draw();
    } catch { if (data && run === sectionsRun) showZones('board'); }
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
    drop = null;
    placingLine(null);
    clearZones();
    sections = [];
    sectionsRun += 1;
    if (shell.tool() === 'place') shell.setTool(back);
    if (message !== undefined) says(message);
    draw();
}

function addedKey(result) {
    const added = Array.isArray(result.added) ? result.added[0] : result.added;
    if (typeof added === 'string') return lastKey(added);
    if (added && typeof added.key === 'string') return added.key;
    if (added && typeof added.path === 'string') return lastKey(added.path);
    return null;
}

async function commitDrop() {
    const what = placing;
    const where = drop;
    // A block's drop on the live app: a dataset on a part that shows records; a screen, theme or logic goes on the board
    if (what.block) {
        if (what.layer === 'data' && where && where.part) { await commitBlock({ part: where.part }); return; }
        const point = T[what.layer === 'data' && !zones ? 'inspect.pointData' : what.layer === 'screens' ? 'inspect.pointGap' : 'inspect.pointInside'];
        says(point, true);
        placingLine(point);
        return;
    }
    // A click outside every layout keeps the component in hand and says where it can go; a drag let go there drops it
    if (!where && !what.dragged) { says(T['inspect.pointInside'], true); placingLine(T['inspect.pointInside']); return; }
    if (!where) { stopPlacing(); says(T['inspect.pointInside'], true); return; }
    const position = where.before ? { before: where.before } : where.after ? { after: where.after } : {};
    stopPlacing();
    if (what.component) {
        const value = what.value ? JSON.parse(JSON.stringify(what.value)) : { component: what.component };
        // A layout takes all of its container: the space left in a row or a column, the whole area of an adhoc layout;
        // a grid's cell stretches it already. A component lands at its own size, at the point in an adhoc layout
        if (what.value && (where.kind === 'row' || where.kind === 'column')) value.placement = { grow: 1 };
        else if (what.value && where.kind === 'adhoc') value.placement = { x: '0px', y: '0px', width: '100%', height: '100%' };
        else if (where.kind === 'adhoc') value.placement = { x: where.x + 'px', y: where.y + 'px' };
        // The new node is selected once it is drawn; when it could not be drawn, once the server answers
        let chosen = false;
        const result = await writeNodes([{ op: 'add', path: where.target.path, value, ...position }], undefined, (added) => {
            if (typeof added[0] !== 'string') return;
            chosen = true;
            requestAnimationFrame(() => select(added[0], true));
        });
        const key = result && !chosen ? addedKey(result) : null;
        if (key) setTimeout(() => select(where.target.path + '.children.' + key), 300);
        return;
    }
    const key = lastKey(what.move);
    const operations = [{ op: 'move', path: what.move, to: where.target.path + '.children', ...position }];
    if (where.kind === 'adhoc') operations.push({ op: 'merge', path: where.target.path + '.children.' + key, value: { placement: { x: where.x + 'px', y: where.y + 'px' } } });
    if (await writeNodes(operations)) setTimeout(() => select(where.target.path + '.children.' + key), 300);
}

// A component dragged from the library: where the pointer is, in the page's pixels, as a point of the app frame when
// it is over it
function overFrame(payload) {
    if (!payload || typeof payload.x !== 'number' || typeof payload.y !== 'number') return null;
    if (!live) return null;
    const box = live.element.getBoundingClientRect();
    if (payload.x < box.left || payload.x > box.right || payload.y < box.top || payload.y > box.bottom) return null;
    return framePoint({ clientX: payload.x, clientY: payload.y });
}
function dragMoved(payload) {
    if (!placing || !placing.dragged) return;
    const point = overFrame(payload);
    if (point) void inspectAt(point);
    else if (drop) { drop = null; draw(); }
}
async function dragEnded(payload) {
    if (!placing || !placing.dragged) return;
    const point = payload && payload.cancelled !== true ? overFrame(payload) : null;
    if (!point) { stopPlacing(T['inspect.cancelled']); return; }
    dropAt(await host.inspect({ at: point }), point);
    await commitDrop();
}

/** Takes the focus out of the field that has it, in whichever app's shadow DOM it is */
function leaveField() {
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    if (active instanceof HTMLElement && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) active.blur();
}

/** The control that has the focus, through the shadow roots that hold it: its tag, type and value; null for none */
function focusedControl() {
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    if (!(active instanceof HTMLElement) || !/^(INPUT|TEXTAREA)$/.test(active.tagName)) return null;
    return { tag: active.tagName, type: String(active.type || '').toLowerCase(), value: String(active.value) };
}

/** A field of the selected part typed in: what it holds is drawn as typed until the field is left */
function noteTyped(id, value) {
    if (!selected) return;
    if (typedFields.path !== selected.path) typedFields = { path: selected.path, values: {} };
    typedFields.values[id] = value;
}

/**
 * A field left: what was typed is no longer drawn over the part. When a redraw drew it over a later revision, the
 * fields are drawn again from the part once the saves sent so far are written, so the field shows the server's value
 */
function fieldLeft() {
    if (focusedControl() === null) typedFields = { path: null, values: {} };
    else typedFields = { path: typedFields.path, values: {} };
    redrawWhenSaved();
}
function redrawWhenSaved() {
    if (!redrawLeft || Object.keys(typedFields.values).length > 0 || saveTimers.size > 0) return;
    redrawLeft = false;
    void shell.written().then(() => setTimeout(redrawFields, 0));
}
document.addEventListener('focusout', () => setTimeout(fieldLeft, 0));

// The Select tool works on the shield over the live app, and the Move tool pans the board from it
function selecting() { const tool = shell.tool(); return tool === 'select' || tool === 'place'; }
let press = null;
let pan = null;
function showShield() {
    const tool = shell.tool();
    shield.hidden = tool === 'use';
    layer.classList.toggle('moving', tool === 'move');
    layer.classList.toggle('selecting', tool === 'select' || tool === 'place');
}
shield.addEventListener('pointerdown', (event) => {
    if (shell.tool() === 'move' && event.button === 0) {
        event.preventDefault();
        shield.setPointerCapture(event.pointerId);
        pan = { x: event.clientX, y: event.clientY };
        layer.classList.add('dragging');
        return;
    }
    if (!selecting() || event.button !== 0) return;
    event.preventDefault();
    // The press is kept from the browser, so it would leave the focus in a field of the inspector: Delete and Alt+Arrow
    // would then go to that field, not to the part pressed. The field is left, which also saves what was typed in it
    leaveField();
    shield.setPointerCapture(event.pointerId);
    press = { x: event.clientX, y: event.clientY, point: framePoint(event), dragging: false };
});
shield.addEventListener('pointermove', (event) => {
    if (pan) {
        window.magneticScreens.panBy(event.clientX - pan.x, event.clientY - pan.y);
        pan = { x: event.clientX, y: event.clientY };
        return;
    }
    if (!selecting()) return;
    const point = framePoint(event);
    if (press && !press.dragging && !placing && selected && selected.rect && inside(selected.rect, press.point) && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) {
        press.dragging = true;
        startPlacing({ move: selected.path });
    }
    void inspectAt(point);
});
function endPan() { pan = null; layer.classList.remove('dragging'); }
shield.addEventListener('pointercancel', endPan);
shield.addEventListener('pointerup', async (event) => {
    if (pan) { endPan(); return; }
    if (!press) return;
    const was = press;
    press = null;
    const point = framePoint(event);
    if (placing) {
        if (placing.block) drop = partAt(point);
        else dropAt(await host.inspect({ at: point }), point);
        await commitDrop();
        return;
    }
    if (was.dragging) return;
    const answer = await host.inspect({ at: point });
    if (answer && answer.nodes.length > 0) void select(answer.nodes.map((node) => node.path));
});
shield.addEventListener('pointerleave', () => { if (!press) { hover = null; draw(); } });

// The Select tool opens the inspector. Closing it, or going back to using the app, lets the selection go too: nothing
// stays outlined in an app you are using. Panning with the hand keeps both, to move around what you inspect
function closeInspector() {
    shell.showInspector(false);
    if (selected) unselect();
}

showShield();
shell.onTool((tool) => {
    showShield();
    if (tool !== 'place' && placing) { placing = null; drop = null; placingLine(null); clearZones(); }
    if (tool !== 'select' && tool !== 'place') hover = null;
    if (tool === 'select') shell.showInspector(true);
    if (tool === 'use') closeInspector();
    draw();
});

/** The words of the breadcrumb (crumbsOf) */
const CRUMB_WORDS = { app: T['inspect.app'], row: T['inspect.slotRow'], empty: T['inspect.slotEmpty'], cell: T['inspect.slotCell'] };

/** The words of the connection's targets */
const SYNC_WORDS = { status: 'inspect.syncStatus', mode: 'inspect.syncMode', waiting: 'inspect.syncWaiting' };

/** A link's target in words, as its linked line says it ("Selected in Books › title", "This row › title") */
function linkWords(target, scope) {
    const said = describeLink(target, scope || {});
    if (said.kind === 'row') return T['inspect.fromRow'] + ' › ' + said.field;
    if (said.kind === 'selected') return fill(T['inspect.fromSelected'], { part: said.part }) + ' › ' + said.field;
    if (said.kind === 'records') return said.name + ' › ' + T['inspect.allRecords'];
    if (said.kind === 'field') return said.name + ' › ' + said.field;
    if (said.kind === 'record') return said.name + ' › ' + said.key + ' › ' + said.field;
    if (said.kind === 'part') return said.part + ' › ' + labelFor(said.property);
    if (said.kind === 'sync') return T['inspect.fromSync'] + ' › ' + T[SYNC_WORDS[said.which]];
    return said.text;
}

/** A group of the chooser's From in words */
function groupWords(group) {
    if (group.kind === 'row') return T['inspect.fromRow'];
    if (group.kind === 'selected') return fill(T['inspect.fromSelected'], { part: group.title });
    if (group.kind === 'parts') return T['inspect.fromParts'];
    if (group.kind === 'sync') return T['inspect.fromSync'];
    if (group.kind === 'computed') return T['inspect.computed'];
    return group.title;
}

/** A target of the chooser's Field in words */
function targetWords(target) {
    if (target.computed) return computedWords(target.computed, null, null);
    if (target.word) return T['inspect.' + target.word];
    if (target.part) return target.part + ' › ' + labelFor(target.property);
    return target.field;
}

/**
 * A computed value in words: "Count of Books", "Sum of pages in Books", or the expression. A choice read back names
 * its dataset by path, which the scope's datasets turn into its name
 */
function computedWords(choice, expression, scope) {
    const found = choice.into && scope ? (scope.datasets || []).find((each) => each.path === choice.into) : undefined;
    const dataset = choice.dataset || (found ? found.name : choice.into || '');
    if (choice.kind === 'count') return fill(T['inspect.countOf'], { dataset });
    if (choice.kind === 'sum') return fill(T['inspect.sumOf'], { field: choice.field, dataset });
    if (choice.kind === 'min') return fill(T['inspect.smallestOf'], { field: choice.field, dataset });
    if (choice.kind === 'max') return fill(T['inspect.largestOf'], { field: choice.field, dataset });
    return expression ? fill(T['inspect.expressionOf'], { expression: clip(expression, 60) }) : T['inspect.expression'];
}

/** The rule that sets a property of the selected part by its name (/scope computed), undefined when none does */
function computedAt(scope, name) {
    return ((scope && scope.computed) || []).find((each) => each.property === name);
}

/** An example of what an expression reads, from the app's first dataset */
function expressionExample(scope) {
    const dataset = ((scope && scope.datasets) || []).find((each) => each.kind === 'dataset');
    return 'size(' + (dataset ? dataset.path : '$.data.books') + ')';
}

/**
 * The groups the Link chooser offers a property: the link groups, then "Shows a computed value" for a Text that is not
 * linked while the app has a dataset. A property a rule computes is offered the computed values only: it is linked
 * once the rule is removed
 */
function chooserGroups(scope, info, name, shape) {
    const settings = info.settings || {};
    const offered = computedTakes(name, shape) && typeof settings['<-' + name] !== 'string' ? computedChoices(scope) : [];
    const computed = offered.length > 0 ? [{ key: 'computed', kind: 'computed', targets: offered.map((choice) => ({ path: '', computed: choice })) }] : [];
    if (computedAt(scope, name) && typeof settings['<-' + name] !== 'string') return computed;
    return [...linkGroups(scope || {}, info.path, name, shape), ...computed];
}

/**
 * A property a rule sets: what it shows in words, then Change and Remove when "Shows a computed value" wrote the rule,
 * else the rule's name and Open in Logic. A text a rule sets is not translated either
 */
function computedLine(index, name, label, computed, scope) {
    const words = computed.choice ? computedWords(computed.choice, computed.expression, scope) : fill(T['inspect.setByRule'], { unit: lastKey(computed.unit) });
    const buttons = computed.choice
        ? {
              change: { component: 'button', variant: 'soft', size: 'sm', _title: T['inspect.linkChange'], '@id': 'link' + index },
              unlink: { component: 'button', variant: 'soft', size: 'sm', icon: 'trash', _title: T['inspect.actRemove'], '@id': 'unlink' + index }
          }
        : { open: { component: 'button', variant: 'soft', size: 'sm', _title: T['inspect.openLogic'], '@id': 'logic' + index } };
    return {
        component: 'panel',
        padding: 'none',
        children: {
            linkedTo: { component: 'text', _text: fill(T['inspect.linkedTo'], { label, target: words }) },
            buttons: { component: 'panel', padding: 'none', layout: { type: 'row', gap: 'sm' }, children: buttons },
            ...(name.startsWith('_') && { notTranslated: { component: 'text', muted: true, _text: T['inspect.notTranslated'] } })
        }
    };
}

/** The Link button of a property: an icon whose name says which property it links */
function linkButton(index, label) {
    return { component: 'button', variant: 'soft', icon: 'link', iconPosition: 'only', _title: fill(T['inspect.link'], { label }), '@id': 'link' + index };
}

/** Whether a property takes a text or a number and nothing else, such as a stat's value */
function textOrNumber(shape) {
    return Array.isArray(shape.type) && shape.type.includes('string') && shape.type.some((each) => each === 'number' || each === 'integer') && shape.type.every((each) => each === 'string' || each === 'number' || each === 'integer');
}

/** What a field of a text or a number saves: a number when the text typed is one, else the text */
function textOrNumberValue(raw) {
    const text = raw === null || raw === undefined ? '' : String(raw);
    return text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : text;
}

/** A property's field with its Link button beside it, in one row */
function withLink(field, index, label) {
    return { component: 'panel', padding: 'none', layout: { type: 'row', gap: 'sm', align: 'end' }, children: { field: { ...field, placement: { grow: 1 } }, link: linkButton(index, label) } };
}

/**
 * A linked property: what it reads from in words, then Change and Unlink. Unlink is left out when the property must
 * have a value and there is none to write back (unlinkWrites). A link to the row chosen in a list says it is empty
 * until one is chosen; a linked text says it is not translated (a locale may not set a linked property)
 */
function linkedLine(index, name, label, target, scope, unlinkable) {
    const children = {
        linkedTo: { component: 'text', _text: fill(T['inspect.linkedTo'], { label, target: linkWords(target, scope) }) },
        buttons: {
            component: 'panel',
            padding: 'none',
            layout: { type: 'row', gap: 'sm' },
            children: {
                change: { component: 'button', variant: 'soft', size: 'sm', _title: T['inspect.linkChange'], '@id': 'link' + index },
                ...(unlinkable && { unlink: { component: 'button', variant: 'soft', size: 'sm', icon: 'x', _title: T['inspect.unlink'], '@id': 'unlink' + index } })
            }
        }
    };
    if (describeLink(target, scope || {}).kind === 'selected') children.empty = { component: 'text', muted: true, _text: T['inspect.emptyUntilChosen'] };
    if (name.startsWith('_')) children.notTranslated = { component: 'text', muted: true, _text: T['inspect.notTranslated'] };
    return { component: 'panel', padding: 'none', children };
}

/**
 * The Link chooser in place of a property's field: From, Field (open once a group is chosen) and Cancel, always in
 * that order: the editor's store keeps the keys of a panel written again in their places and adds new ones last. With
 * no group, an app with no dataset is told it has no data yet, with Open Statenet, and, when the screen has no list or
 * table, to place one; an app that has data is told nothing in it fits the property
 */
function linkChooser(label, groups, scope, path) {
    const children = { linkTitle: { component: 'text', textRole: 'label', _text: label } };
    linkGroupKeys = groups.map((group) => group.key);
    linkTargets = [];
    if (groups.length === 0 && ((scope && scope.datasets) || []).length > 0) {
        children.noData = { component: 'text', _text: fill(T['inspect.nothingFits'], { label }) };
    } else if (groups.length === 0) {
        const tree = (at) => (/^\$\.(app|screens\.[^.]+)/.exec(at) || [])[1];
        const hasList = ((scope && scope.parts) || []).some((part) => tree(part.path) === tree(path) && Array.isArray(part.records) && part.records.length > 0);
        children.noData = { component: 'text', _text: T['inspect.noData'] };
        children.dataOpen = { component: 'button', size: 'sm', _title: T['inspect.openStatenet'], '@id': 'dataOpen' };
        if (!hasList) children.noList = { component: 'text', muted: true, _text: T['inspect.noList'] };
    } else {
        const at = groups.findIndex((group) => group.key === linking.group);
        children.linkFrom = {
            component: 'selectField',
            size: 'sm',
            _label: T['inspect.linkFrom'],
            options: { [UNSET]: { _label: '…' }, ...Object.fromEntries(groups.map((group, index) => ['g' + index, { _label: groupWords(group) }])) },
            value: at < 0 ? UNSET : 'g' + at,
            '@id': 'linkFrom'
        };
        linkTargets = at >= 0 ? groups[at].targets : [];
        // An expression being typed keeps "An expression…" chosen, with its field and Show this under it
        const typing = linking.expression !== undefined && groups[at] && groups[at].kind === 'computed';
        const typed = typing ? linkTargets.findIndex((target) => target.computed && target.computed.kind === 'expression') : -1;
        // One key whatever the group: written again for another group, it holds that group's fields with nothing chosen
        children.linkField = {
            component: 'selectField',
            size: 'sm',
            _label: T['inspect.linkField'],
            options: { [UNSET]: { _label: '…' }, ...Object.fromEntries(linkTargets.map((target, index) => ['t' + index, { _label: targetWords(target) }])) },
            value: typed >= 0 ? 't' + typed : UNSET,
            disabled: at < 0,
            '@id': 'linkField'
        };
        if (typed >= 0) {
            // What is wrong with the expression is the field's own error: shown under it in full, and read with it
            const problem = { error: linking.problem ? 'expression' : '', _errors: { expression: linking.problem || '' } };
            children.computedExpr = { component: 'textField', size: 'sm', _label: T['inspect.expressionField'], value: linking.expression, ...problem, '@id': 'computedExpr' };
            children.computedHint = { component: 'text', muted: true, _text: fill(T['inspect.expressionHint'], { example: expressionExample(scope) }) };
            children.computedApply = { component: 'button', size: 'sm', _title: T['inspect.computedApply'], '@id': 'computedApply' };
        }
    }
    children.linkCancel = { component: 'button', variant: 'soft', size: 'sm', _title: T['screens.cancel'], '@id': 'linkCancel' };
    return { component: 'panel', padding: 'none', bordered: true, children };
}

/**
 * Moves the focus to a control of a property's row, by its keys below the row (['linkFrom']), when a redraw took
 * away the control that had it; true when the control is there
 */
function focusIn(name, steps) {
    const index = fieldNames.indexOf(name);
    const at = editor.pathOf('propertyFields');
    if (index < 0 || !at || !editor.command || !drawnFields) return false;
    let node = drawnFields;
    const route = ['g_' + fieldGroups[index], 'f' + index, ...steps];
    for (const step of route) node = node && node.children ? node.children[step] : undefined;
    if (!node) return false;
    // A field in a closed group is opened to, so the control can take the focus
    if (!groupOpen(fieldGroups[index])) { groupToggled(fieldGroups[index], true); writeFields(drawnFields); }
    editor.command(at + route.map((step) => '.children.' + step).join(''), 'focus');
    return true;
}

/** After a link, an Unlink or a Cancel: the focus goes to the property's Change button, else its Link button */
function focusProperty(name) {
    if (!focusIn(name, ['buttons', 'change'])) focusIn(name, ['link']);
}

/** Opens the Link chooser of a property of the selected part in place of its field, with the focus on From */
function openLink(name) {
    if (!selected || name === undefined) return;
    // A text typed just before (a field's Label) is saved first: the chooser draws the fields again
    flushPropertySaves();
    linking = { path: selected.path, name, group: null };
    // Change on a computed value opens on its group, an expression with what it computes
    const computed = computedAt(selected.scope, name);
    if (computed && computed.choice) {
        linking.group = 'computed';
        if (computed.choice.kind === 'expression') linking.expression = computed.expression || '';
    }
    writeFields(fieldsOf(selected.info));
    if (!focusIn(name, ['linkFrom'])) focusIn(name, ['dataOpen']);
}

/** Closes an open Link chooser, with the focus back on the property's own buttons; true when one was open */
function closeLink() {
    if (!linking) return false;
    const name = linking.name;
    linking = null;
    if (selected) {
        writeFields(fieldsOf(selected.info));
        focusProperty(name);
    }
    return true;
}

/**
 * Writes the link chosen: the link in place of the literal (kept for Unlink), with the list's name and selectable a
 * Selected group needs, as one write that Undo takes back. The part is read again, so its line shows the link
 */
async function applyLink(target) {
    if (!selected || !linking || linking.path !== selected.path) return;
    const node = selected;
    const name = linking.name;
    const shape = (node.info.component && node.info.component.properties[name]) || {};
    const group = linkGroups(node.scope || {}, node.path, name, shape).find((each) => each.key === linking.group);
    if (!group) return;
    const settings = node.info.settings || {};
    const writes = linkWrites(node.path, name, settings, group, target);
    // The literal the link replaces is what Unlink writes back; with none, a literal of an earlier link goes too
    if (name in settings) keptLiterals.set(node.path + '.' + name, settings[name]);
    else keptLiterals.delete(node.path + '.' + name);
    linking = null;
    // The link drops the text's translations (an overlay may not set a linked property): Undo puts them back after it
    const back = linkBack(writes.back, node.info.translations && node.info.translations[name], node.info.tree, overlayPath(node.path, node.info.tree) + '.' + name);
    if (await writeNodes(writes.operations, { what: fill(T['inspect.link'], { label: labelFor(name) }), back })) await reread(true);
    else if (selected === node) writeFields(fieldsOf(node.info));
    if (selected === node) focusProperty(name);
}

/**
 * Takes a property's link away: the literal it replaced this session comes back, else the value a property that must
 * have one gets (unlinkWrites). The literal stays kept, so after Undo puts the link back Unlink writes it again. A
 * second press while the first is being written does nothing
 */
async function unlinkProperty(name) {
    if (!selected || name === undefined) return;
    const node = selected;
    const at = node.path + '.' + name;
    const settings = node.info.settings || {};
    if (computedAt(node.scope, name) && typeof settings['<-' + name] !== 'string') { void removeComputed(name); return; }
    if (unlinking.has(at) || typeof settings['<-' + name] !== 'string') return;
    const properties = (node.info.component && node.info.component.properties) || {};
    const writes = unlinkWrites(node.path, name, settings, properties, keptLiterals.get(at));
    if (!writes) return;
    unlinking.add(at);
    try {
        if (await writeNodes(writes.operations, { what: fill(T['inspect.unlinkWhat'], { label: labelFor(name) }), operations: writes.back })) await reread(true);
    } finally {
        unlinking.delete(at);
    }
    if (selected === node) focusProperty(name);
}

/**
 * Shows a computed value in a property of the selected part: its name first when it has none (a node write of its
 * own), then the rule that sets the property, as one write of the Logic view's route at the revision that answer
 * left. A computed value shown before is rewritten under its own unit name; a new one takes <name>Text (a number
 * added when the app has a unit of that name). A refused write keeps the chooser open with what was chosen
 */
async function applyComputed(choice, expression) {
    if (!selected || !linking || linking.path !== selected.path || savingActions) return;
    const node = selected;
    const info = node.info;
    const scope = node.scope || {};
    const name = linking.name;
    if (scope.row) return;
    if (choice.kind === 'expression') {
        const problem = expressionWords(expression || '', scope);
        if (problem) { showProblem(node, problem); return; }
    }
    const own = typeof info.id === 'string' ? info.id : scope.suggested;
    const rule = computedRule(own, name, choice, expression);
    if (!rule || !own) return;
    const held = computedAt(scope, name);
    const stem = 'rules.' + own + name.replace(/^_/, '').charAt(0).toUpperCase() + name.replace(/^_/, '').slice(1);
    const unit = held ? held.unit : freeUnit(scope.unitNames || [], stem);
    const open = linking;
    savingActions = true;
    try {
        if (typeof info.id !== 'string' && !(await writeNodes([{ op: 'set', path: info.path + '.@id', value: own }]))) return;
        linking = null;
        if (!(await writeUnits([{ unit, value: rule }]))) {
            if (selected === node) {
                linking = open;
                if (choice.kind === 'expression' && unitsRefused === 'SUI-LOGIC-EXPRESSION') showProblem(node, T['inspect.expressionInvalid']);
                else redrawFields();
            }
            return;
        }
        if (selected === node) focusProperty(name);
    } finally {
        savingActions = false;
        while (!savingActions && actionQueue.length > 0) actionQueue.shift()();
    }
}

/**
 * What is wrong with a typed expression in words, null when a rule can be made of it: its text, then the functions it
 * calls and the data it reads against what the app has
 */
function expressionWords(expression, scope) {
    const datasets = scope.datasets || [];
    const fields = Object.fromEntries(datasets.filter((each) => each.kind === 'dataset').map((each) => [each.path, each.fields.map((field) => field.name)]));
    const known = { functions: EXPRESSION_FUNCTIONS, data: datasets.map((each) => each.path), fields };
    const problem = expressionProblem(expression, known);
    if (problem === null) return null;
    if (problem === 'braces') return T['inspect.expressionBraces'];
    if (problem === 'brackets') return T['inspect.expressionBrackets'];
    if (problem === 'function') return fill(T['inspect.expressionFunction'], { name: expressionCalls(expression).find((each) => !EXPRESSION_FUNCTIONS.includes(each)) || '' });
    if (problem === 'data') return fill(T['inspect.expressionData'], { path: expressionPaths(expression).find((each) => each.startsWith('$.data.') && !known.data.some((bound) => each === bound || each.startsWith(bound + '.'))) || '' });
    if (problem === 'field') {
        const miss = expressionFieldMiss(expression, fields);
        const dataset = miss && datasets.find((each) => each.path === miss.path);
        return fill(T['inspect.expressionNoField'], { field: miss ? miss.field : '', dataset: dataset ? dataset.name || dataset.binding : '' });
    }
    return fill(T['inspect.expressionReads'], { example: expressionExample(scope) });
}

/** Draws the chooser again with a problem under the expression field, which takes the focus */
function showProblem(node, problem) {
    if (!linking || selected !== node) return;
    linking.problem = problem;
    redrawFields();
    focusIn(linking.name, ['computedExpr']);
}

/**
 * Removes the rule that computes a property once the person confirms it; the literal the part holds shows again, and
 * the focus goes to the property's Link button
 */
async function removeComputed(name) {
    const node = selected;
    const computed = node && computedAt(node.scope, name);
    if (!computed || !computed.choice || savingActions) return;
    if (!window.confirm(fill(T['inspect.ruleRemove'], { unit: lastKey(computed.unit) }))) return;
    if ((await writeUnits([{ unit: computed.unit, remove: true }])) && selected === node) focusProperty(name);
}

/** Undo and Redo, in a row at the top: each says what it takes back or makes again, and shows while it has a step */
function historyRow() {
    const back = history.undo[history.undo.length - 1];
    const again = history.redo[history.redo.length - 1];
    return {
        component: 'panel',
        padding: 'none',
        layout: { type: 'row', gap: 'sm' },
        hidden: !back && !again,
        children: {
            undo: { component: 'button', variant: 'soft', size: 'sm', icon: 'arrow-back-up', _title: back ? fill(T['inspect.undo'], { what: back.what }) : '', hidden: !back, '@id': 'undoLast' },
            redo: { component: 'button', variant: 'soft', size: 'sm', icon: 'arrow-forward-up', _title: again ? fill(T['inspect.redo'], { what: again.what }) : '', hidden: !again, '@id': 'redoLast' }
        }
    };
}

/** Shows Undo and Redo as the stacks are, without drawing the fields again: a field being typed in keeps its focus */
function showUndo() {
    const at = editor.pathOf('propertyFields');
    if (!at || !selected) return;
    const row = historyRow();
    const where = at + '.children.history';
    editor.write([
        { path: where + '.hidden', value: row.hidden },
        { path: where + '.children.undo._title', value: row.children.undo._title },
        { path: where + '.children.undo.hidden', value: row.children.undo.hidden },
        { path: where + '.children.redo._title', value: row.children.redo._title },
        { path: where + '.children.redo.hidden', value: row.children.redo.hidden }
    ]);
}

function forgetUndo() {
    stackRevision = null;
    if (history.undo.length === 0 && history.redo.length === 0) return;
    history = { undo: [], redo: [] };
    showUndo();
}

/** Undo (or Redo, again true) pressed: after the ones pressed before it */
function stepHistory(again) {
    historyRun = historyRun.then(() => replay(again)).catch(() => undefined);
}

/**
 * Takes the next Undo step back (or makes the next Redo step again): its writes in order, each at the page's revision.
 * Done, the step moves to the other stack and the part is read again; a write refused or in conflict empties both
 */
async function replay(again) {
    const list = again ? history.redo : history.undo;
    const step = list[list.length - 1];
    if (!step) return;
    for (const write of again ? step.forward : step.back) {
        const done = await shell.write((revision) => (write.operations ? sendNodes(write.operations, REPLAY, revision) : write.units ? sendUnits(write.units, revision, REPLAY) : sendLocale(write.language, write.writes, revision, null, REPLAY)));
        if (!done) { forgetUndo(); return; }
    }
    // A write of the page between them empties the stacks, and the step is gone with them
    const now = again ? history.redo : history.undo;
    if (now[now.length - 1] === step) history = again ? redone(history) : undone(history);
    showUndo();
    await reread(true);
}

/** A part by its path, as the name line calls it: its component and its label, or its name */
function partLabel(scope, path) {
    const part = (scope.parts || []).find((each) => each.path === path);
    return part ? part.component + ' · ' + (part.label || part.name) : lastKey(path);
}

/**
 * The name line of a part: the name, the places that use it, and Rename; a part with no name has Name it, so logic and
 * links can name it. Both open a field with Save and Cancel; a part a logic unit names is not renamed here, and says why
 */
function nameSection(info, scope) {
    placePaths = [];
    if (!scope) return {};
    if (typeof info.id !== 'string') {
        if (naming && naming.path === info.path) return {
            nameField: { component: 'textField', size: 'sm', _label: T['inspect.nameIt'], value: naming.typed, '@id': 'nameField' },
            nameApply: { component: 'button', size: 'sm', _title: T['inspect.nameSave'], '@id': 'nameApply' },
            nameCancel: { component: 'button', variant: 'soft', size: 'sm', _title: T['screens.cancel'], '@id': 'nameCancel' }
        };
        return { nameEdit: { component: 'button', variant: 'soft', size: 'sm', _title: T['inspect.nameIt'], '@id': 'nameEdit' } };
    }
    const namedBy = Array.isArray(scope.namedBy) ? scope.namedBy : [];
    const fixed = namedBy.some((entry) => entry.kind === 'logic');
    const children = {
        nameLine: { component: 'text', _text: fill(T['inspect.named'], { name: info.id }) + (namedBy.length > 0 ? ', ' + fill(T['inspect.namedBy'], { count: namedBy.length }) : '') }
    };
    namedBy.forEach((entry, index) => {
        if (entry.kind === 'logic') { children['namePlace' + index] = { component: 'text', muted: true, _text: String(entry.unit) }; return; }
        placePaths[index] = entry.node;
        children['namePlace' + index] = { component: 'button', variant: 'link', size: 'sm', _title: entry.node === info.path ? T['inspect.thisPart'] : partLabel(scope, entry.node), '@id': 'namePlace' + index };
    });
    if (naming && naming.path === info.path) {
        children.nameField = { component: 'textField', size: 'sm', _label: T['inspect.rename'], value: naming.typed, '@id': 'nameField' };
        children.nameApply = { component: 'button', size: 'sm', _title: T['inspect.nameSave'], '@id': 'nameApply' };
        children.nameCancel = { component: 'button', variant: 'soft', size: 'sm', _title: T['screens.cancel'], '@id': 'nameCancel' };
    } else {
        children.nameEdit = { component: 'button', variant: 'soft', size: 'sm', _title: T['inspect.rename'], disabled: fixed, '@id': 'nameEdit' };
        if (fixed) children.nameFixed = { component: 'text', muted: true, _text: T['inspect.nameFixed'] };
    }
    return children;
}

/** A reference that starts with #old (#old.hidden) with the name made next; what follows the name stays */
function renamedReference(text, old, next) {
    return '#' + next + String(text).slice(old.length + 1);
}

/**
 * What a rename writes for something that names the part: a link's target, or a node's on with only the places that
 * name the part changed (entry.at: each a command's target or from). Every other text of the on, such as a value a
 * command writes that happens to hold #old, stays as it is
 */
function renamedIn(entry, old, next) {
    if (entry.kind !== 'on') return renamedReference(entry.value, old, next);
    const on = JSON.parse(JSON.stringify(entry.value));
    for (const [event, index, key] of entry.at || []) {
        const command = index === null ? on[event] : on[event][index];
        command[key] = renamedReference(command[key], old, next);
    }
    return on;
}

/**
 * Writes the name typed: the part's @id with every link and on target of its tree that names it, in one write. The
 * name is checked here first, in the person's words: its letters, and that no other part of the app has it (the
 * validator looks at one tree only). An emptied name takes the @id away, while nothing names the part
 */
async function applyName() {
    if (!selected || !naming || naming.path !== selected.path) return;
    const node = selected;
    const old = node.info.id;
    const next = String(naming.typed === undefined || naming.typed === null ? '' : naming.typed).trim();
    const namedBy = (node.scope && node.scope.namedBy) || [];
    if (next === old || (old === undefined && next === '')) { naming = null; writeFields(fieldsOf(node.info)); return; }
    const at = node.path + '.@id';
    let operations;
    let back;
    if (next === '') {
        if (namedBy.length > 0) { says(fill(T['inspect.nameInUse'], { count: namedBy.length }), true); return; }
        operations = [{ op: 'remove', path: at }];
        back = [{ op: 'set', path: at, value: old }];
    } else {
        if (!NAME.test(next)) { says(T['inspect.nameShape'], true); return; }
        if (((node.scope && node.scope.takenNames) || []).includes(next)) { says(fill(T['inspect.nameTaken'], { name: next }), true); return; }
        if (namedBy.some((entry) => entry.kind === 'logic')) { says(T['inspect.nameFixed'], true); return; }
        // One write renames the part and everything that names it; more than the tool takes is said, not sent
        if (1 + namedBy.length > MAX_NODE_OPERATIONS) { says(fill(T['inspect.nameTooMany'], { count: namedBy.length }), true); return; }
        // A part with no @id goes by its key: what names it names the key
        const goesBy = old === undefined ? node.scope.name : old;
        operations = [{ op: 'set', path: at, value: next }, ...namedBy.map((entry) => ({ op: 'set', path: entry.path, value: renamedIn(entry, goesBy, next) }))];
        back = [old === undefined ? { op: 'remove', path: at } : { op: 'set', path: at, value: old }, ...namedBy.map((entry) => ({ op: 'set', path: entry.path, value: entry.value }))];
    }
    if (await writeNodes(operations, { what: T['inspect.rename'], operations: back })) {
        naming = null;
        await reread(true);
    }
}

/**
 * An event in words: the library's common ones from the texts, any other from its name ("column resize"), never raw.
 * events are the component's: an alias that shares its words with another event of the component is shown by its name
 */
function eventWords(event, events) {
    const key = EVENT_WORDS.get(event);
    const own = key && !(key !== event && events.includes(key));
    return own ? T['inspect.event.' + key] : labelFor(event).replace(/[-_]+/g, ' ').toLowerCase();
}

function eventTitle(event, events) {
    return event === 'press' ? T['inspect.whenPressed'] : fill(T['inspect.whenEvent'], { event: eventWords(event, events) });
}

/** The events of the selected part's component */
function eventsOf(info) {
    const events = info.component && info.component.events;
    return Array.isArray(events) ? events.filter((event) => typeof event === 'string') : [];
}

function isOpened(info, event) {
    return (openedEvents.path === info.path && openedEvents.events.includes(event)) || Boolean(draft && draft.path === info.path && draft.event === event);
}

/** The names of the route params a link gives (its params), null when they are known only when it runs */
function linkParams(settings) {
    const params = settings.params;
    if (typeof params === 'string') return null;
    return params && typeof params === 'object' && !Array.isArray(params) ? Object.keys(params) : [];
}

/**
 * A choice of the app's screens that fit the route params given (none for a Go to a screen, which gives none), with
 * "not set" first when unset is its label. A screen that needs a param is left out until params can be given. label
 * makes an option's words from the screen's title
 */
function screenOptions(scope, unset, given, label) {
    const screens = ((scope && scope.screens) || []).filter((screen) => screenFits(screen, given));
    const words = label || ((title) => title);
    return { ...(unset !== undefined && { [UNSET]: { _label: unset } }), ...Object.fromEntries(screens.map((screen) => [screen.name, { _label: words(screen.title) }])) };
}

/** A Go to a screen's options: "Go to About", the screens it can go to */
function goToOptions(scope, unset) {
    return screenOptions(scope, unset, [], (title) => fill(T['inspect.goTo'], { screen: title }));
}

/** A button of an action's row: its icon, with the words that say which action of which event as its name */
function actionButton(title, icon, id) {
    return { component: 'button', variant: 'soft', size: 'sm', icon, iconPosition: 'only', _title: title, '@id': id };
}

/** What the sentences of an event of the selected part may write (actionChoices), from the part as read and its scope */
function choicesFor(info, scope, event) {
    return actionChoices(scope || {}, info.path, event);
}

/** The words of each sentence, by its kind */
const SENTENCES = { navigate: 'inspect.actNavigate', set: 'inspect.actSet', toggle: 'inspect.actToggle', show: 'inspect.actShowHide', tell: 'inspect.actTell', undo: 'inspect.actUndo', redo: 'inspect.actRedo' };

/** A place a value is set or switched, in words: its group of the Link chooser and the target in it ("Settings › seen", "Title › Value") */
function whereWords(place) {
    return place.group.kind === 'parts' ? targetWords(place.target) : groupWords(place.group) + ' › ' + targetWords(place.target);
}

/** A command in words: the library's common ones from the texts, any other from its name ("focus first error"), never raw */
function commandWords(name) {
    return T['inspect.command.' + name] || labelFor(name).replace(/[-_.]+/g, ' ').toLowerCase();
}

/** The item of a list an option's key names (w3 is list[3] for the prefix w); undefined for any other key */
function pick(list, raw, prefix) {
    const key = String(raw);
    const index = key.slice(prefix.length);
    return key.startsWith(prefix) && /^[0-9]+$/.test(index) ? list[Number(index)] : undefined;
}

/** A choice of an action's row: its words are its options, and its name says which action of which event it is */
function actionChoice(label, options, value, id, disabled) {
    return { component: 'selectField', size: 'sm', titlePosition: 'hidden', _label: label, options, value, ...(disabled && { disabled: true }), '@id': id };
}

/** Where a value is set or switched: the places offered (only yes-or-no ones for a switch), with "Where…" while none is chosen */
function whereChoice(choices, kind, chosen, label, id) {
    const options = chosen === undefined ? { [UNSET]: { _label: T['inspect.where'] + '…' } } : {};
    choices.where.forEach((place, index) => {
        if (kind !== 'toggle' || place.type === 'boolean') options['w' + index] = { _label: whereWords(place) };
    });
    const at = choices.where.findIndex((place) => place.path === chosen);
    return actionChoice(label, options, at < 0 ? UNSET : 'w' + at, id);
}

/**
 * The value a Set a value writes, by its place's kind, keyed by that kind so a field of another kind is drawn anew: a
 * choice of a text's closed values, a switch, a number or a text
 */
function valueField(place, value, label, id) {
    if (place.values) return ['evBv', actionChoice(label, Object.fromEntries(place.values.map((each, index) => ['v' + index, { _label: each }])), 'v' + Math.max(0, place.values.indexOf(value)), id)];
    if (place.type === 'boolean') return ['evBb', { component: 'switchField', size: 'sm', _label: label, checked: value === true, '@id': id }];
    if (place.type === 'number') return ['evBn', { component: 'numberField', size: 'sm', titlePosition: 'hidden', _label: label, _placeholder: T['inspect.setTo'], value: typeof value === 'number' ? value : '', '@id': id }];
    return ['evBt', { component: 'textField', size: 'sm', titlePosition: 'hidden', _label: label, _placeholder: T['inspect.setTo'], value: typeof value === 'string' ? value : '', '@id': id }];
}

/** Show it, Hide it, or both in turn */
function showOptions() {
    return { show: { _label: T['inspect.show'] }, hide: { _label: T['inspect.hide'] }, toggle: { _label: T['inspect.switchShown'] } };
}

/** How a Show or hide a part action shows its part: show, hide or toggle */
function showHow(action) {
    return action.command === 'toggle' ? 'toggle' : action.value === true ? 'hide' : 'show';
}

/** The parts Tell a part to… offers, with "Part…" while none is chosen */
function tellChoice(choices, chosen, label, id) {
    const at = chosen === undefined ? -1 : choices.tell.findIndex((entry) => entry.target === chosen);
    const options = at < 0 ? { [UNSET]: { _label: T['inspect.part'] + '…' } } : {};
    choices.tell.forEach((entry, index) => { options['t' + index] = { _label: tellWords(entry, T) }; });
    return actionChoice(label, options, at < 0 ? UNSET : 't' + at, id);
}

/** What a part is told: its commands in words, with "What…" while none is chosen */
function whatChoice(entry, chosen, label, id) {
    const commands = entry ? entry.commands : [];
    const at = commands.indexOf(chosen);
    const options = at < 0 ? { [UNSET]: { _label: T['inspect.what'] + '…' } } : {};
    commands.forEach((command, index) => { options['c' + index] = { _label: commandWords(command) }; });
    return actionChoice(label, options, at < 0 ? UNSET : 'c' + at, id, !entry);
}

/**
 * The fields of a written action, keyed by what they are and where (evA0_1): Go to a screen is one choice of the
 * screens; Set a value is its sentence, Where and the value; Switch a value on or off its sentence and Where; Show or
 * hide a part its sentence, the part and how; Tell a part to… its sentence, the part, what and, when the command takes
 * one of a map's keys, the value. Undo and Redo, and an action the sentences do not cover, are one line
 */
function actionFields(kind, action, e, n, named, choices, scope) {
    const at = e + '_' + n;
    const fields = {};
    if (kind === 'navigate') {
        fields['evA' + at] = actionChoice(named('inspect.actNavigateAt', n), goToOptions(scope), action.target, 'actA' + at);
        return fields;
    }
    if (kind === 'undo' || kind === 'redo' || kind === 'other') {
        fields['evS' + at] = { component: 'text', _text: kind === 'other' ? fill(T['inspect.actOther'], { commands: commandsText(action) }) : T[SENTENCES[kind]] };
        return fields;
    }
    fields['evS' + at] = { component: 'text', _text: T[SENTENCES[kind]] };
    if (kind === 'set' || kind === 'toggle') {
        fields['evA' + at] = whereChoice(choices, kind, action.target, named('inspect.whereAt', n), 'actA' + at);
        const place = choices.where.find((each) => each.path === action.target);
        if (kind === 'set' && place) {
            const [key, field] = valueField(place, action.value, named('inspect.setToAt', n), 'actB' + at);
            fields[key + at] = field;
        }
    } else if (kind === 'show') {
        const at2 = choices.parts.findIndex((part) => part.path === action.target);
        fields['evA' + at] = actionChoice(named('inspect.partAt', n), Object.fromEntries(choices.parts.map((part, index) => ['p' + index, { _label: part.component + ' · ' + part.label }])), 'p' + at2, 'actA' + at);
        fields['evB' + at] = actionChoice(named('inspect.showHideAt', n), showOptions(), showHow(action), 'actB' + at);
    } else if (kind === 'tell') {
        const target = action.target === undefined ? null : action.target;
        const entry = choices.tell.find((each) => each.target === target);
        fields['evA' + at] = tellChoice(choices, target, named('inspect.partAt', n), 'actA' + at);
        fields['evB' + at] = whatChoice(entry, action.command, named('inspect.whatAt', n), 'actB' + at);
        const keys = entry && entry.values[action.command];
        if (keys) {
            // The command takes one of the keys: "…" shows only while an action written elsewhere has none
            const chosen = keys.indexOf(action.value);
            const options = { ...(chosen < 0 && { [UNSET]: { _label: '…' } }), ...Object.fromEntries(keys.map((each, index) => ['k' + index, { _label: each }])) };
            fields['evC' + at] = actionChoice(named('inspect.valueAt', n), options, chosen < 0 ? UNSET : 'k' + chosen, 'actC' + at);
        }
    }
    return fields;
}

/**
 * The fields of the action being made, keyed apart from a written one's so that one is drawn anew in its place:
 * nothing is written until what the sentence needs is chosen (the screen, the place, the part, what the part is told)
 */
function draftFields(made, e, n, named, choices, scope) {
    const at = e + '_' + n;
    const fields = {};
    if (made.kind === 'navigate') {
        fields['evD' + at] = actionChoice(named('inspect.actNavigateAt', n), goToOptions(scope, T['inspect.actNavigate']), UNSET, 'actA' + at);
        return fields;
    }
    fields['evDs' + at] = { component: 'text', _text: T[SENTENCES[made.kind]] };
    if (made.kind === 'set' || made.kind === 'toggle') fields['evDa' + at] = whereChoice(choices, made.kind, undefined, named('inspect.whereAt', n), 'actA' + at);
    if (made.kind === 'show') {
        fields['evDa' + at] = actionChoice(named('inspect.partAt', n), { [UNSET]: { _label: T['inspect.part'] + '…' }, ...Object.fromEntries(choices.parts.map((part, index) => ['p' + index, { _label: part.component + ' · ' + part.label }])) }, UNSET, 'actA' + at);
        fields['evDb' + at] = actionChoice(named('inspect.showHideAt', n), showOptions(), made.how, 'actB' + at);
    }
    if (made.kind === 'tell') {
        const entry = made.told === undefined ? undefined : choices.tell.find((each) => each.target === made.told);
        fields['evDa' + at] = tellChoice(choices, entry ? entry.target : undefined, named('inspect.partAt', n), 'actA' + at);
        fields['evDb' + at] = whatChoice(entry, undefined, named('inspect.whatAt', n), 'actB' + at);
    }
    return fields;
}

/** Add…: the sentences, each offered only where it has something to act on; Save a record last, where save is true */
function addOptions(choices, save) {
    const options = { [UNSET]: { _label: T['inspect.actAdd'] }, navigate: { _label: T['inspect.actNavigate'] } };
    if (choices.where.length > 0) options.set = { _label: T['inspect.actSet'] };
    if (choices.where.some((place) => place.type === 'boolean')) options.toggle = { _label: T['inspect.actToggle'] };
    if (choices.parts.length > 0) options.show = { _label: T['inspect.actShowHide'] };
    if (choices.tell.length > 0) options.tell = { _label: T['inspect.actTell'] };
    options.undo = { _label: T['inspect.actUndo'] };
    options.redo = { _label: T['inspect.actRedo'] };
    if (save) options.save = { _label: T['inspect.actSave'] };
    return options;
}

// ---- Save a record: rules on the button's press, written through the Logic view's route ----

/** Whether a component can be pressed: it has a pressed property (a button), which a rule may listen to */
function pressable(info) {
    const properties = (info.component && info.component.properties) || {};
    return Object.prototype.hasOwnProperty.call(properties, 'pressed');
}

/** A new form: the first dataset, its fields' sources preselected, the fields cleared after, staying on the screen */
function newSave(info, scope) {
    const datasets = ((scope && scope.datasets) || []).filter((each) => each.kind === 'dataset');
    const made = { path: info.path, dataset: datasets.length > 0 ? datasets[0].path : null, sources: {}, form: true, clear: true, then: null, names: {}, units: null };
    preselect(made, scope);
    return made;
}

/** The form filled from a save read back (/scope units[].save), rewriting its units; a field added to the model since has no source */
function editSave(info, scope, unit) {
    const save = unit.save;
    const sources = {};
    for (const [field, name] of Object.entries(save.fields)) {
        const part = ((scope && scope.parts) || []).find((each) => each.name === name);
        if (part) sources[field] = part.path;
    }
    return { path: info.path, dataset: save.into, sources, form: save.form !== null, clear: save.clear, then: save.then, names: {}, units: { press: unit.unit, result: save.result, required: save.required } };
}

/** The parts the save names that have no name yet: the button, then the form or each source chosen */
function namesNeeded(info, scope, made) {
    const dataset = savedDataset(scope, made.dataset);
    const form = made.form ? recordForm(scope, dataset) : null;
    const paths = [...new Set([info.path, ...(form ? [form.path] : chosenSources(scope, made).map((entry) => entry[1]))])];
    return paths.filter((path) => {
        if (path === info.path) return typeof info.id !== 'string';
        const part = partByPath(scope, path);
        return Boolean(part) && !part.named;
    });
}

/** The name the form writes for a part that has none: what was typed, else the one the scope suggests */
function nameAt(info, scope, made, path) {
    if (made.names[path] !== undefined) return made.names[path];
    if (path === info.path) return scope.suggested || scope.name;
    const part = partByPath(scope, path);
    return part ? part.suggested : lastKey(path);
}

/** A part the form names, as the name line calls it: the selected one by its component and its title or label */
function namedLabel(info, scope, path) {
    if (path !== info.path) return partLabel(scope, path);
    const settings = info.settings || {};
    const words = [settings._title, settings._label, settings._text].find((each) => typeof each === 'string' && each !== '');
    return settings.component + ' · ' + (words || lastKey(path));
}

/**
 * The Save a record form: Into, the form's fields or a source for each field of the model (an optional number left
 * out, and said), Then clear the fields, Then go to, the names it will write, Save this and Cancel. The lists its
 * controls name by index are kept in saveLists
 */
function saveFormFields(info, scope) {
    const made = saving;
    const datasets = ((scope && scope.datasets) || []).filter((each) => each.kind === 'dataset');
    const dataset = savedDataset(scope, made.dataset);
    const parts = sourceParts(scope);
    const form = dataset ? recordForm(scope, dataset) : null;
    saveLists = { datasets, fields: [], parts, named: [] };
    const fields = { svTitle: { component: 'text', _text: T['inspect.actSave'] } };
    if (datasets.length === 0) {
        fields.svNoData = { component: 'text', _text: T['inspect.noData'] };
        fields.svOpen = { component: 'button', size: 'sm', _title: T['inspect.openStatenet'], '@id': 'dataOpen' };
    } else {
        const at = dataset ? datasets.indexOf(dataset) : -1;
        const options = { ...(at < 0 && { [UNSET]: { _label: '…' } }), ...Object.fromEntries(datasets.map((each, index) => ['d' + index, { _label: each.name }])) };
        fields.svInto = { component: 'selectField', size: 'sm', _label: T['inspect.saveInto'], options, value: at < 0 ? UNSET : 'd' + at, '@id': 'saveInto' };
    }
    if (dataset) {
        if (form) fields.svForm = { component: 'switchField', size: 'sm', _label: T['inspect.saveForm'], checked: made.form, '@id': 'saveForm' };
        if (!form || !made.form) {
            dataset.fields.forEach((field, i) => {
                saveLists.fields[i] = field.name;
                const out = leftOut(field);
                if (out !== null) {
                    const key = out === 'number' ? 'inspect.saveNoNumber' : field.required ? 'inspect.saveNoKindNeeded' : 'inspect.saveNoKind';
                    fields['svK' + i] = { component: 'text', muted: true, _text: fill(T[key], { field: field.name }) };
                    return;
                }
                // A part is offered for a field only when its value fits the field's type, or the model refuses every record
                const options = { [UNSET]: { _label: T['inspect.saveNothing'] } };
                parts.forEach((part, index) => { if (partFits(field, part)) options['p' + index] = { _label: part.component + ' · ' + (part.label || part.name) }; });
                const chosen = parts.findIndex((part) => part.path === made.sources[field.name] && partFits(field, part));
                fields['svF' + i] = { component: 'selectField', size: 'sm', _label: fill(T[field.required ? 'inspect.saveRequired' : 'inspect.saveFrom'], { field: field.name }), options, value: chosen < 0 ? UNSET : 'p' + chosen, '@id': 'saveFrom' + i };
            });
        }
    }
    const guarded = guardedFields(scope, made);
    if (guarded.length > 0) fields.svGuard = { component: 'text', muted: true, _text: fill(T['inspect.saveGuard'], { fields: guarded.join(', ') }) };
    fields.svClear = { component: 'switchField', size: 'sm', _label: T['inspect.saveClear'], checked: made.clear, '@id': 'saveClear' };
    const then = made.then && ((scope && scope.screens) || []).some((screen) => screen.name === made.then) ? made.then : UNSET;
    fields.svThen = { component: 'selectField', size: 'sm', _label: T['inspect.saveThen'], options: screenOptions(scope, T['inspect.stayHere'], []), value: then, '@id': 'saveThen' };
    namesNeeded(info, scope, made).forEach((path, k) => {
        saveLists.named[k] = path;
        fields['svName' + k] = { component: 'textField', size: 'sm', _label: fill(T['inspect.saveNames'], { part: namedLabel(info, scope, path) }), value: nameAt(info, scope, made, path), '@id': 'saveName' + k };
    });
    fields.svApply = { component: 'button', size: 'sm', _title: T['inspect.saveApply'], disabled: !saveReady(scope, made), '@id': 'saveApply' };
    fields.svCancel = { component: 'button', variant: 'soft', size: 'sm', _title: T['screens.cancel'], '@id': 'saveCancel' };
    return fields;
}

/**
 * The logic units the part's state triggers (/scope units), one line each: a save of the shape the form writes as its
 * sentence, which reopens the form, any other as "Runs {unit}" with Open in Logic; each with Remove. The unit the open
 * form rewrites is not listed
 */
function unitLinesOf(info, scope) {
    unitLines = (scope && scope.units) || [];
    const children = {};
    unitLines.forEach((unit, n) => {
        if (saving && saving.path === info.path && saving.units && saving.units.press === unit.unit) return;
        if (unit.save) {
            const dataset = savedDataset(scope, unit.save.into);
            children['unS' + n] = { component: 'button', variant: 'link', size: 'sm', _title: fill(T['inspect.saveInto.sentence'], { dataset: dataset ? dataset.name : unit.save.into }), '@id': 'saveEdit' + n };
            if (staleSave(unit.save, scope)) children['unW' + n] = { component: 'text', muted: true, _text: T['inspect.saveStale'] };
        } else {
            children['unT' + n] = { component: 'text', _text: fill(T['inspect.actRuns'], { unit: lastKey(unit.unit) }) };
            children['unO' + n] = { component: 'button', variant: 'soft', size: 'sm', _title: T['inspect.openLogic'], '@id': 'unitOpen' + n };
        }
        children['unR' + n] = actionButton(T['inspect.actRemove'] + ' ' + lastKey(unit.unit), 'trash', 'unitRemove' + n);
    });
    return children;
}

function redrawFields() { if (selected) writeFields(fieldsOf(selected.info)); }

/** The value a cleared source takes: false for a yes-or-no value, else "", what an emptied field holds */
function clearedValue(scope, path) {
    const part = partByPath(scope, path);
    const value = part && (part.properties || []).find((property) => property.name === 'value');
    return value && value.type === 'boolean' ? false : '';
}

/**
 * Save this: the names the save needs, typed and checked here first, as one node write; then the units as one write of
 * the Logic view's route at the revision that answer left. The press rule saves (with as when something follows), the
 * result rule clears the fields and goes to a screen once the save is accepted. With neither, only the press rule is
 * written, and a result rule the form wrote before is removed in the same write. While the source of a required text or
 * number field is empty the press rule's guard refuses the save, and a browser rule marks that field required; with
 * nothing to guard, neither is written and a required rule written before is removed. A refusal keeps the form open
 */
async function applySave() {
    if (!selected || !saving || saving.path !== selected.path || savingActions) return;
    const node = selected;
    const info = node.info;
    const scope = node.scope || {};
    const made = saving;
    if (!saveReady(scope, made)) return;
    const dataset = savedDataset(scope, made.dataset);
    const form = made.form ? recordForm(scope, dataset) : null;
    const needed = namesNeeded(info, scope, made);
    const names = needed.map((path) => String(nameAt(info, scope, made, path) || '').trim());
    for (const [k, name] of names.entries()) {
        if (!NAME.test(name)) { says(T['inspect.nameShape'], true); return; }
        const takenElsewhere = (scope.takenNames || []).includes(name) && name !== lastKey(needed[k]);
        if (takenElsewhere || names.indexOf(name) !== k) { says(fill(T['inspect.nameTaken'], { name }), true); return; }
    }
    const nameOf = (path) => {
        const k = needed.indexOf(path);
        if (k >= 0) return names[k];
        if (path === info.path) return info.id;
        const part = partByPath(scope, path);
        return part ? part.name : lastKey(path);
    };
    savingActions = true;
    try {
        if (needed.length > 0 && !(await writeNodes(needed.map((path, k) => ({ op: 'set', path: path + '.@id', value: names[k] }))))) return;
        const button = nameOf(info.path);
        const { press, result, required } = saveUnits(scope, made, button);
        const guarded = guardedParts(scope, made, nameOf);
        const sources = chosenSources(scope, made);
        const value = form ? { form: '#' + nameOf(form.path) } : Object.fromEntries(sources.map(([field, path]) => [field, '#' + nameOf(path) + '.value']));
        const after = [];
        if (made.clear && form) after.push({ command: 'reset', target: '#' + nameOf(form.path) });
        else if (made.clear) for (const path of [...new Set(sources.map((entry) => entry[1]))]) after.push({ command: 'set', target: '#' + nameOf(path) + '.value', value: clearedValue(scope, path) });
        if (made.then) after.push({ command: 'navigate', target: made.then });
        const save = { command: 'save-data', into: dataset.path, value, ...(after.length > 0 && { as: lastKey(result), await: 'applied' }) };
        const when = { path: '#' + button + '.pressed', ...(guarded.length > 0 && { if: saveGuard(guarded) }) };
        // In the browser: the fields it reads may show values only the page holds (a table's current record), and the server checks the record it saves
        const units = [{ unit: press, value: { when, runs: 'browser', do: [save] } }];
        if (after.length > 0) units.push({ unit: result, value: { when: { result: lastKey(result), is: 'accepted' }, runs: 'browser', do: after } });
        else if (made.units && made.units.result) units.push({ unit: made.units.result, remove: true });
        if (guarded.length > 0) units.push({ unit: required, value: { when: { path: '#' + button + '.pressed' }, runs: 'browser', do: requiredMarks(guarded) } });
        else if (made.units && made.units.required) units.push({ unit: made.units.required, remove: true });
        await writeUnits(units);
    } finally {
        savingActions = false;
        while (!savingActions && actionQueue.length > 0) actionQueue.shift()();
    }
}

/** Removes a unit line's units (a save's rules, and the rules on the results it names) once the person confirms the rules named; the names stay */
function removeUnits(n) {
    const unit = unitLines[n];
    if (!unit || !selected || savingActions) return;
    const units = [...new Set([unit.unit, ...unit.results, ...(unit.save && unit.save.result ? [unit.save.result] : []), ...(unit.save && unit.save.required ? [unit.save.required] : [])])];
    if (!window.confirm(fill(T['inspect.rulesRemove'], { units: units.map(lastKey).join(', ') }))) return;
    void writeUnits(units.map((each) => ({ unit: each, remove: true })));
}

/** One write of logic units after the page's writes before it; the part is read again, and the form closes, once it is made */
async function writeUnits(units) {
    const node = selected;
    const answer = await shell.write((revision) => sendUnits(units, revision));
    if (!answer) return false;
    if (saving && node && saving.path === node.path) saving = null;
    if (node && selected === node) await reread(true);
    settle();
    return true;
}

/** The code of the error the last refused write of logic units was refused with */
let unitsRefused = null;

/** Logic units written, with what the write does to Undo and Redo (keepStep): an Undo or Redo of a unit is REPLAY */
async function sendUnits(units, revision, step) {
    says(T['inspect.saving']);
    unitsRefused = null;
    const response = await fetch(base + '/views/logic', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, units }) });
    const body = await response.json().catch(() => ({}));
    if (response.status === 409) {
        forgetUndo();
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
    if (step !== undefined) keepStep(step, body.appRevision);
    shell.revised(body.appRevision);
    if (step !== undefined) showUndo();
    // The Logic view draws its units again when Undo or Redo wrote one
    if (step === REPLAY && shell.logicReplayed) shell.logicReplayed();
    says(T['inspect.saved']);
    shell.editorChanged();
    shell.appChanged();
    setTimeout(() => { if (editor.state.inspectorStatus === T['inspect.saved']) says(''); }, 1500);
    return body;
}

/** A change of the Save a record form, heard by its id; one that changes nothing (a choice reports its value when drawn) is dropped */
function chooseSave(name, raw) {
    if (!selected || !saving || saving.path !== selected.path) return;
    const scope = selected.scope || {};
    if (name === 'saveInto') {
        const dataset = pick(saveLists.datasets, raw, 'd');
        if (!dataset || dataset.path === saving.dataset) return;
        saving.dataset = dataset.path;
        saving.sources = {};
        preselect(saving, scope);
        redrawFields();
        return;
    }
    if (name === 'saveForm') {
        if ((raw === true) === saving.form) return;
        saving.form = raw === true;
        redrawFields();
        return;
    }
    if (name === 'saveClear') { saving.clear = raw === true; return; }
    if (name === 'saveThen') { saving.then = raw === UNSET || raw === null || raw === undefined ? null : String(raw); return; }
    const from = /^saveFrom(\d+)$/.exec(name);
    const field = from ? saveLists.fields[Number(from[1])] : undefined;
    if (field === undefined) return;
    const part = raw === UNSET ? null : pick(saveLists.parts, raw, 'p');
    const path = part ? part.path : undefined;
    if (raw !== UNSET && !part) return;
    if ((saving.sources[field] || undefined) === path) return;
    if (path) saving.sources[field] = path;
    else delete saving.sources[field];
    redrawFields();
}

/**
 * The "When …" sections: one for press, where the component has it, and one for every other event that has an action
 * or was opened. Each lists the event's actions in order, one field to a row: an action as its sentence with its
 * fields under it (actionFields), or one read-only line for one the sentences do not cover; Move up and Remove under
 * it; and Add… last. An action chosen under Add… is written once what it needs is chosen (draftFields)
 */
function eventSections(info, scope) {
    const children = {};
    eventNames = eventsOf(info);
    eventChoices = [];
    const on = info.settings && info.settings.on;
    const names = ((scope && scope.screens) || []).map((screen) => screen.name);
    unitLines = [];
    // A save listed runs after the press reaches the server: the actions of the press run at once, before it
    const saves = ((scope && scope.units) || []).some((unit) => unit.save);
    const savingHere = Boolean(saving && saving.path === info.path);
    eventNames.forEach((event, e) => {
        if (event !== 'press' && actionsOf(on, event).length === 0 && !isOpened(info, event)) return;
        const choices = choicesFor(info, scope, event);
        eventChoices[e] = choices;
        // A part named #name that an action names by its path is shown as the same sentence
        const actions = actionsOf(on, event).map((action) => spelled(action, choices));
        const title = eventTitle(event, eventNames);
        children['ev' + e] = { component: 'text', textRole: 'label', _text: title };
        // Each control's name says which action of which event it is; what shows is the sentence and an icon
        const named = (key, n) => fill(T[key], { n: n + 1, event: title });
        actions.forEach((action, n) => {
            const at = e + '_' + n;
            Object.assign(children, actionFields(actionKind(action, names, choices), action, e, n, named, choices, scope));
            if (event === 'press' && (saves || savingHere)) children['evN' + at] = { component: 'text', muted: true, _text: T['inspect.beforeSave'] };
            if (n > 0) children['evU' + at] = actionButton(named('inspect.actUpAt', n), 'arrow-up', 'actUp' + at);
            children['evR' + at] = actionButton(named('inspect.actRemoveAt', n), 'trash', 'actRemove' + at);
        });
        if (draft && draft.path === info.path && draft.event === event) {
            const n = actions.length;
            Object.assign(children, draftFields(draft, e, n, named, choices, scope));
            children['evR' + e + '_' + n] = actionButton(named('inspect.actRemoveAt', n), 'trash', 'actRemove' + e + '_' + n);
        }
        // The units the press triggers, then the Save a record form while it is open: always last, with no Move up
        if (event === 'press') {
            Object.assign(children, unitLinesOf(info, scope));
            if (savingHere) Object.assign(children, saveFormFields(info, scope));
        }
        const offerSave = event === 'press' && pressable(info) && !saves && !savingHere;
        children['evAdd' + e] = { ...actionChoice(T['inspect.actAdd'], addOptions(choices, offerSave), UNSET, 'actAdd' + e) };
    });
    // A part with no press section still lists the units its state triggers
    if (!eventNames.includes('press')) Object.assign(children, unitLinesOf(info, scope));
    return children;
}

/** "Add something that happens when…": the component's other events that have no section yet, in words */
function moreEventsField(info) {
    const on = info.settings && info.settings.on;
    moreEvents = eventsOf(info).filter((event) => event !== 'press' && actionsOf(on, event).length === 0 && !isOpened(info, event));
    if (moreEvents.length === 0) return {};
    const events = eventsOf(info);
    const options = { [UNSET]: { _label: '…' }, ...Object.fromEntries(moreEvents.map((event, index) => ['e' + index, { _label: eventWords(event, events) }])) };
    // Keyed by how many events it lists, so a list that changed is a field drawn anew
    return { ['evMore' + moreEvents.length]: { component: 'selectField', size: 'sm', _label: T['inspect.evAdd'], options, value: UNSET, '@id': 'evAdd' } };
}

/**
 * Writes the actions of an event of the selected part as one node write, with the write that takes it back as the
 * Undo step, and reads the part again. what is what Undo says it takes back; name is the name of a part the action
 * names that has none yet, written in the same write; quiet reads the part again without drawing the fields anew, for
 * a value being typed
 */
async function saveActions(event, next, what, name, quiet) {
    if (!selected || savingActions) return;
    const node = selected;
    const writes = withName(actionWrites(node.path, node.info.settings.on, event, next), name);
    if (writes.operations.length === 0) return;
    savingActions = true;
    try {
        if (await writeNodes(writes.operations, { what, operations: writes.back })) {
            if (draft && draft.path === node.path && draft.event === event) draft = null;
            if (selected === node) await reread(!quiet);
            settle();
        } else if (selected === node) {
            // Refused: the choices show again what the part holds, not what was chosen
            writeFields(fieldsOf(node.info));
        }
    } finally {
        savingActions = false;
        // What was changed meanwhile, from the part as read again; a change that writes nothing lets the next run
        while (!savingActions && actionQueue.length > 0) actionQueue.shift()();
    }
}

/** A change of the selected part's actions: now, or once the change being written ends, so none is lost */
function changeActions(run) {
    if (!savingActions) { run(); return; }
    actionQueue.push(run);
    says(T['inspect.saving']);
}

/**
 * The event and the place in its actions a control's id names (actA0_1): { event, actions, n }, or null. Each action
 * is spelled as the sentences spell it, as its fields show it
 */
function actionAt(e, n) {
    const event = eventNames[Number(e)];
    if (!selected || event === undefined) return null;
    const choices = eventChoices[Number(e)];
    const actions = actionsOf(selected.info.settings.on, event);
    return { event, actions: choices ? actions.map((action) => spelled(action, choices)) : actions, n: Number(n) };
}

/**
 * A choice under Add…: an action with no field is written at once; one that needs a screen, a place, a part or what a
 * part is told waits for it (Show or hide a part toggles until another way is chosen)
 */
function addAction(e, kind) {
    const at = actionAt(e, 0);
    if (!at) return;
    if (kind === 'undo' || kind === 'redo') { void saveActions(at.event, [...at.actions, { command: kind }], T[kind === 'undo' ? 'inspect.actUndo' : 'inspect.actRedo']); return; }
    if (kind === 'save') {
        if (at.event !== 'press' || !pressable(selected.info)) return;
        saving = newSave(selected.info, selected.scope);
        writeFields(fieldsOf(selected.info));
        return;
    }
    if (!['navigate', 'set', 'toggle', 'show', 'tell'].includes(kind)) return;
    draft = { path: selected.path, event: at.event, kind, ...(kind === 'show' && { how: 'toggle' }) };
    writeFields(fieldsOf(selected.info));
}

/**
 * A change of an action's field, heard by its id (actA0_1): a Go to a screen's screen, or chooseField's; a text or a
 * number typed as a Set a value's value is written once typing pauses, like a property's
 */
function chooseActionField(letter, e, n, raw) {
    const at = actionAt(e, n);
    const scope = selected && selected.scope;
    if (!at || !scope) return;
    const names = (scope.screens || []).map((each) => each.name);
    const making = at.n === at.actions.length && draft && draft.path === selected.path && draft.event === at.event ? draft : null;
    const held = making ? null : at.actions[at.n];
    const kind = making ? making.kind : held === undefined ? null : actionKind(held, names, eventChoices[Number(e)]);
    if (kind === 'navigate') { if (letter === 'A') changeActions(() => chooseScreen(e, n, String(raw))); return; }
    const place = kind === 'set' && letter === 'B' ? (eventChoices[Number(e)] || { where: [] }).where.find((each) => each.path === held.target) : undefined;
    if (place && !place.values && place.type !== 'boolean') {
        const key = selected.path + '.on.' + at.event + '.' + held.target;
        const node = selected;
        clearTimeout(saveTimers.get(key));
        saveTimers.set(key, setTimeout(() => {
            saveTimers.delete(key);
            changeActions(() => { if (selected === node) typedValue(letter, e, held.target, raw); });
        }, TEXT_SAVE_MS));
        return;
    }
    changeActions(() => chooseField(letter, e, n, raw, false));
}

/**
 * A value typed for a Set a value, once typing paused: written to the one Set a value of the event that still sets the
 * place it was typed for, wherever that action is now. Nothing is written when the action was removed, another place
 * was chosen for it or two actions set that place, so a value never lands on an action it was not typed into
 */
function typedValue(letter, e, target, raw) {
    const at = actionAt(e, 0);
    if (!at) return;
    const found = at.actions.flatMap((action, index) => (action && action.command === 'set' && action.target === target ? [index] : []));
    if (found.length === 1) chooseField(letter, e, String(found[0]), raw, true);
}

/** The command a Show or hide a part writes, by how it shows its part */
function showCommand(target, how) {
    return how === 'toggle' ? { command: 'toggle', target } : { command: 'set', target, value: how === 'hide' };
}

/**
 * A choice or value of an action's row (actA, actB or actC with the event and the action): Where, the value set, the
 * part, how it is shown, what it is told and the value it is told. An action being made is written once what it needs
 * is chosen; a written one is written again with the change, keeping what still fits (a value of the new place's kind,
 * a command the new part has). typed is true for a text or a number being typed, which is written without drawing anew
 */
function chooseField(letter, e, n, raw, typed) {
    const at = actionAt(e, n);
    const choices = eventChoices[Number(e)];
    const scope = selected && selected.scope;
    if (!at || !choices || !scope) return;
    const names = (scope.screens || []).map((each) => each.name);
    const making = at.n === at.actions.length && draft && draft.path === selected.path && draft.event === at.event ? draft : null;
    const held = making ? null : at.actions[at.n];
    if (!making && held === undefined) return;
    const kind = making ? making.kind : actionKind(held, names, choices);
    const write = (action, name, quiet) => {
        const next = making ? [...at.actions, action] : at.actions.map((each, index) => (index === at.n ? action : each));
        void saveActions(at.event, next, T[SENTENCES[kind]], name, quiet);
    };
    if (kind === 'set' || kind === 'toggle') {
        if (letter === 'A') {
            const place = pick(choices.where, raw, 'w');
            if (!place || (kind === 'toggle' && place.type !== 'boolean') || (held && held.target === place.path)) return;
            write(kind === 'toggle' ? { command: 'toggle', target: place.path } : { command: 'set', target: place.path, value: placeValue(place, held ? held.value : undefined) }, place.name);
            return;
        }
        if (letter !== 'B' || kind !== 'set' || !held) return;
        const place = choices.where.find((each) => each.path === held.target);
        if (!place) return;
        let value = raw;
        if (place.values) value = pick(place.values, raw, 'v');
        else if (place.type === 'boolean') value = raw === true;
        else if (place.type === 'number') value = typeof raw === 'number' ? raw : raw === '' || raw === null ? NaN : Number(raw);
        else value = raw === null || raw === undefined ? '' : String(raw);
        if (value === undefined || (typeof value === 'number' && !Number.isFinite(value)) || value === held.value) return;
        write({ command: 'set', target: held.target, value }, undefined, typed);
        return;
    }
    if (kind === 'show') {
        if (letter === 'A') {
            const part = pick(choices.parts, raw, 'p');
            if (!part || (held && held.target === part.path)) return;
            write(showCommand(part.path, making ? making.how : showHow(held)), part.name);
            return;
        }
        if (letter !== 'B' || !['show', 'hide', 'toggle'].includes(raw)) return;
        if (making) { making.how = raw; return; }
        if (raw !== showHow(held)) write(showCommand(held.target, raw));
        return;
    }
    if (kind === 'tell') {
        const target = held ? (held.target === undefined ? null : held.target) : making.told;
        const entry = target === undefined ? undefined : choices.tell.find((each) => each.target === target);
        const tellAction = (told, command, value) => ({ command, ...(told.target !== null && { target: told.target }), ...(value !== undefined && { value }) });
        if (letter === 'A') {
            const told = pick(choices.tell, raw, 't');
            if (!told || told === entry) return;
            if (making) { making.told = told.target; writeFields(fieldsOf(selected.info)); return; }
            const command = told.commands.includes(held.command) ? held.command : told.commands[0];
            write(tellAction(told, command, keyFor(told.values[command], held.value)), told.name);
            return;
        }
        if (!entry) return;
        if (letter === 'B') {
            const command = pick(entry.commands, raw, 'c');
            if (!command || (held && held.command === command)) return;
            write(tellAction(entry, command, keyFor(entry.values[command], held ? held.value : undefined)), entry.name);
            return;
        }
        if (letter !== 'C' || !held) return;
        const value = pick(entry.values[held.command] || [], raw, 'k');
        if (value !== undefined && value !== held.value) write(tellAction(entry, held.command, value));
    }
}

/** The value a command told takes: none for a command with no keys, else the one it held while that still fits, else the first key */
function keyFor(keys, held) {
    if (!keys) return undefined;
    return keys.includes(held) ? held : keys[0];
}

/** The screen chosen for a Go to a screen: of the action waiting for it, which is written now, or of one there already */
function chooseScreen(e, n, screen) {
    const at = actionAt(e, n);
    const scope = selected && selected.scope;
    if (!at || !scope || !(scope.screens || []).some((each) => each.name === screen && screenFits(each, []))) return;
    const action = { command: 'navigate', target: screen };
    if (at.n === at.actions.length) {
        if (draft && draft.path === selected.path && draft.event === at.event) void saveActions(at.event, [...at.actions, action], T['inspect.actNavigate']);
        return;
    }
    const names = scope.screens.map((each) => each.name);
    if (at.n > at.actions.length || actionKind(at.actions[at.n], names) !== 'navigate' || at.actions[at.n].target === screen) return;
    void saveActions(at.event, at.actions.map((each, index) => (index === at.n ? action : each)), T['inspect.actNavigate']);
}

function moveActionUp(e, n) {
    const at = actionAt(e, n);
    if (!at || at.n < 1 || at.n >= at.actions.length) return;
    const next = at.actions.slice();
    next.splice(at.n - 1, 2, at.actions[at.n], at.actions[at.n - 1]);
    void saveActions(at.event, next, T['inspect.actUp']);
}

function removeAction(e, n) {
    const at = actionAt(e, n);
    if (!at) return;
    if (at.n === at.actions.length && draft && draft.path === selected.path && draft.event === at.event) {
        draft = null;
        writeFields(fieldsOf(selected.info));
        return;
    }
    if (at.n >= at.actions.length) return;
    // The section stays open when its last action goes, so another can be added where the person is
    if (at.event !== 'press') openEvent(at.event);
    void saveActions(at.event, at.actions.filter((each, index) => index !== at.n), T['inspect.actRemove']);
}

function openEvent(event) {
    if (!selected) return;
    if (openedEvents.path !== selected.path) openedEvents = { path: selected.path, events: [] };
    if (!openedEvents.events.includes(event)) openedEvents.events.push(event);
}

/** The dataset of the app a node's items link to; undefined when they link to none of them */
function shownDataset(settings, scope) {
    const path = itemsPath(settings);
    return ((scope && scope.datasets) || []).find((each) => each.kind === 'dataset' && each.path === path);
}

/**
 * What a list's row shows, under Shows: "Each row shows" for a row that is one linked text (or a list with no row
 * yet), else "A row made of parts" with Edit the row; and, when the row names fields the dataset lacks, a line that
 * says so with Edit the row. The row itself is never replaced
 */
function rowLines(slot, shown) {
    const children = {};
    rowChoices = [];
    if (slot && slot.text === null) children.rowParts = { component: 'text', _text: T['inspect.rowParts'] };
    else if (shown && rowFields(shown.fields).length > 0) {
        rowChoices = rowFields(shown.fields);
        const options = { [UNSET]: { _label: '…' }, ...Object.fromEntries(rowChoices.map((field, index) => ['r' + index, { _label: field.name }])) };
        let value = UNSET;
        if (slot) {
            const at = rowChoices.findIndex((field) => field.name === slot.text);
            if (at >= 0) value = 'r' + at;
            else { options.held = { _label: slot.text }; value = 'held'; }
        }
        children.rowShows = { component: 'selectField', size: 'sm', _label: T['inspect.rowShows'], options, value, '@id': 'dataRow' };
    }
    const misfits = shown ? rowMisfits(slot, knownFields(shown)) : [];
    if (misfits.length > 0) children.rowMisfit = { component: 'text', muted: true, _text: fill(T['inspect.rowMisfit'], { dataset: shown.name }) };
    if (slot && (slot.text === null || misfits.length > 0)) children.rowEdit = { component: 'button', variant: 'soft', size: 'sm', _title: T['inspect.rowEdit'], '@id': 'dataRowEdit' };
    return { component: 'panel', padding: 'none', hidden: Object.keys(children).length === 0, children };
}

/**
 * A table's columns, under Shows: a switch for each field of the dataset's model, with the column's title under it
 * while it is on, then every other column with its switch to turn it off, said when its field is one the model lacks.
 * A title still being typed is drawn as typed. Past twelve the rest are folded away
 */
function columnLines(path, settings, shown) {
    columnChoices = shown ? columnsOf(settings, knownFields(shown)) : [];
    const lines = columnChoices.map((column, index) => {
        const children = {};
        const name = column.field || column.key;
        if (column.misfit) children.misfit = { component: 'text', muted: true, _text: fill(T['inspect.columnMisfit'], { dataset: shown.name, field: column.field }) };
        children.on = { component: 'switchField', size: 'sm', _label: name, checked: column.key !== null, '@id': 'col' + index };
        if (column.key !== null && !column.misfit) {
            const typed = typedTitles.get(path + '.columns.' + column.key + '._title');
            children.title = { component: 'textField', size: 'sm', _label: fill(T['inspect.columnTitle'], { field: name }), value: typed === undefined ? column.title : typed, '@id': 'colTitle' + index };
        }
        return ['col' + index, { component: 'panel', padding: 'none', children }];
    });
    const children = Object.fromEntries(lines.slice(0, COLUMNS_SHOWN));
    const rest = lines.slice(COLUMNS_SHOWN);
    if (rest.length > 0) children.more = { component: 'panel', padding: 'none', collapsible: true, collapsed: columnsOpen !== path, _title: fill(T['inspect.moreColumns'], { count: rest.length }), children: Object.fromEntries(rest) };
    return { component: 'panel', padding: 'none', hidden: lines.length === 0, children };
}

/**
 * The Data section of a list or a table (dataKind): Shows, "Nothing" or one of the app's datasets (a link the editor
 * did not make is kept as a choice of its own, in words), then what each row shows or the columns. With no dataset in
 * the app it says so, with Open Statenet
 */
function dataSection(info, scope) {
    dataSets = [];
    rowChoices = [];
    columnChoices = [];
    const kind = dataKind((info.component && info.component.properties) || {});
    if (!kind || !scope) return {};
    const settings = info.settings || {};
    dataSets = (scope.datasets || []).filter((each) => each.kind === 'dataset');
    const shown = shownDataset(settings, scope);
    const held = settings['<-items'];
    const none = {};
    // The Link chooser draws its own Open Statenet while it is open
    if (dataSets.length === 0 && !linking) {
        none.noData = { component: 'text', _text: T['inspect.noData'] };
        none.dataOpen = { component: 'button', size: 'sm', _title: T['inspect.openStatenet'], '@id': 'dataOpen' };
    }
    const options = { [UNSET]: { _label: T['inspect.showsNothing'] }, ...Object.fromEntries(dataSets.map((each, index) => ['d' + index, { _label: each.name }])) };
    let value = UNSET;
    if (shown) value = 'd' + dataSets.indexOf(shown);
    else if (typeof held === 'string') { options.held = { _label: linkWords(held, scope) }; value = 'held'; }
    const children = {
        dataTitle: { component: 'text', textRole: 'label', _text: T['inspect.data'] },
        dataNone: { component: 'panel', padding: 'none', hidden: Object.keys(none).length === 0, children: none },
        dataShows: { component: 'selectField', size: 'sm', _label: T['inspect.shows'], options, value, '@id': 'dataItems' },
        ...(kind === 'list' ? { dataRows: rowLines((info.slots && info.slots.row) || null, shown) } : { dataCols: columnLines(info.path, settings, shown) })
    };
    return { data: { component: 'panel', padding: 'none', children } };
}

/**
 * Writes a choice of the Data section as one node write, with the write that takes it back as the Undo step, and
 * reads the part again so what it shows follows. Like a change of actions, it waits for one being written
 */
async function saveData(writes, what) {
    if (!selected || !writes || writes.operations.length === 0) return;
    const node = selected;
    savingActions = true;
    try {
        if (await writeNodes(writes.operations, { what, operations: writes.back })) {
            if (selected === node) await reread(true);
            settle();
        } else if (selected === node) {
            // Refused: the choices show again what the part holds
            writeFields(fieldsOf(node.info));
        }
    } finally {
        savingActions = false;
        while (!savingActions && actionQueue.length > 0) actionQueue.shift()();
    }
}

/** Shows chosen: a dataset, or Nothing; the choice of a link the editor did not make writes nothing */
function chooseShows(choice) {
    if (!selected || choice === 'held') return;
    const info = selected.info;
    const kind = dataKind((info.component && info.component.properties) || {});
    const dataset = choice === UNSET ? null : dataSets[Number(String(choice).replace(/^d/, ''))];
    if (!kind || (choice !== UNSET && !dataset)) return;
    void saveData(showsWrites(selected.path, kind, info.settings || {}, info.slots || {}, dataset || null), T['inspect.shows']);
}

/** "Each row shows" chosen: the field of the row's one text */
function chooseRow(choice) {
    const field = rowChoices[Number(String(choice).replace(/^r/, ''))];
    if (!selected || !field) return;
    const slots = selected.info.slots || {};
    void saveData(rowWrites(selected.path, slots.row || null, field.name), T['inspect.rowShows']);
}

/** A column switched on or off */
function switchColumn(index, on) {
    const column = columnChoices[index];
    if (!selected || !column) return;
    if (index >= COLUMNS_SHOWN) columnsOpen = selected.path;
    void saveData(columnWrites(selected.path, selected.info.settings || {}, { name: column.field, type: column.type }, on === true, column.key), fill(T['inspect.column'], { field: column.field || column.key }));
}

/**
 * A column's title typed: written once typing stops, without drawing the fields again, also when another part has
 * been selected meanwhile. Until it is written the fields draw it as typed (typedTitles), so a choice of the Data
 * section that draws them again in that time keeps it
 */
function titleColumn(index, title) {
    const column = columnChoices[index];
    if (!selected || !column || column.key === null || typeof title !== 'string') return;
    const node = selected;
    const at = node.path + '.columns.' + column.key + '._title';
    clearTimeout(saveTimers.get(at));
    typedTitles.set(at, title);
    saveTimers.set(at, setTimeout(async () => {
        saveTimers.delete(at);
        const writes = columnTitleWrites(node.path, node.info.settings || {}, column.key, title);
        try {
            if (writes.operations.length === 0) return;
            if (await writeNodes(writes.operations, { what: fill(T['inspect.columnTitle'], { field: column.field || column.key }), operations: writes.back })) {
                const columns = node.info.settings.columns;
                if (columns && columns[column.key]) columns[column.key]._title = title;
                if (selected === node) settle();
            }
        } finally {
            if (typedTitles.get(at) === title) typedTitles.delete(at);
        }
    }, TEXT_SAVE_MS));
}

function fieldsOf(info) {
    const properties = (info.component && info.component.properties) || {};
    const settings = info.settings || {};
    const scope = selected && selected.info === info ? selected.scope : null;
    // A list's or a table's items are chosen in its Data section
    const data = dataKind(properties) !== null;
    // What the component keeps while it runs (a field's Touched, Dirty, Score) is not a setting: it is not drawn
    const entries = Object.entries(properties).filter(([name, shape]) => shape && linkDrawn(shape) !== null && !(data && name === 'items'));
    fieldNames = [];
    screenChoices = [];
    const translating = languagesOf(info);
    translationLanguages = translating.languages;
    const groups = (info.component && info.component.groups) || {};
    const grouped = {};
    fieldGroups = [];
    for (const [name, shape] of entries) {
        const index = fieldNames.length;
        fieldNames.push(name);
        const group = groupOfProperty(name, shape, groups);
        fieldGroups.push(group);
        const children = (grouped[group] ??= {});
        const key = 'f' + index;
        const label = labelFor(name);
        const linked = settings['<-' + name];
        const value = name in settings ? settings[name] : shape.default;
        const on = { '@id': 'prop' + index };
        const computed = computedAt(scope, name);
        if (linking && linking.path === info.path && linking.name === name) children[key] = linkChooser(label, chooserGroups(scope, info, name, shape), scope, info.path);
        else if (computed && typeof linked !== 'string') children[key] = computedLine(index, name, label, computed, scope);
        else if (typeof linked === 'string') children[key] = linkedLine(index, name, label, linked, scope, unlinkWrites(info.path, name, settings, properties, keptLiterals.get(info.path + '.' + name)) !== null);
        // The line keys its text field, as withLink does: a part drawn again keeps its children in their order only when the keys are the same
        else if (linkDrawn(shape) === 'line') children[key] = { component: 'panel', padding: 'none', layout: { type: 'row', gap: 'sm', align: 'center' }, children: { field: { component: 'text', placement: { grow: 1 }, _text: fill(T['inspect.notLinked'], { label }) }, link: linkButton(index, label) } };
        else if (name === 'screen' && settings.component === 'link' && scope) {
            // A link's screen is one of the app's: a choice, with a screen that is no longer there kept as it is named
            screenChoices.push(name);
            const options = screenOptions(scope, T['inspector.notSet'], linkParams(settings));
            const held = typeof value === 'string' && value !== '' ? value : UNSET;
            if (!(held in options)) options[held] = { _label: held };
            children[key] = withLink({ component: 'selectField', size: 'sm', _label: label, options, value: held, ...on }, index, label);
        }
        else if (shape.type === 'boolean') children[key] = withLink({ component: 'switchField', size: 'sm', _label: label, checked: value === true, ...on }, index, label);
        else if (Array.isArray(shape.values) && shape.values.every((option) => typeof option === 'string' && option !== '')) children[key] = withLink({ component: 'selectField', size: 'sm', _label: label, options: Object.fromEntries(shape.values.map((option) => [option, { _label: option }])), value: typeof value === 'string' ? value : '', ...on }, index, label);
        else if (shape.type === 'number' || shape.type === 'integer') children[key] = withLink({ component: 'numberField', size: 'sm', _label: label, value: typeof value === 'number' ? value : '', ...on }, index, label);
        else if (textOrNumber(shape)) children[key] = withLink({ component: 'textField', size: 'sm', _label: label, value: typeof value === 'number' || typeof value === 'string' ? String(value) : '', ...on }, index, label);
        // A text of plural forms has no editor here: its forms show read only, edited in the Locale view
        else if (pluralFormsShown(value) !== undefined) children[key] = { component: 'panel', padding: 'none', layout: { type: 'column', gap: 'xs' }, children: { field: { component: 'textField', size: 'sm', _label: label, value: pluralFormsShown(value), disabled: true }, note: { component: 'text', muted: true, _text: T['inspect.pluralForms'] } } };
        else if (translatable(info, name) && translating.languages.length > 0) {
            // The text, said to be in the default language while the board shows another, then its Translations
            const own = translating.shown ? fill(T['inspect.inDefault'], { label, language: languageName(translating.base) }) : label;
            children[key] = withLink({ component: 'textField', size: 'sm', _label: own, value: typeof value === 'string' ? value : '', ...on }, index, label);
            children['t' + index] = translationFields(index, name, label, info);
        }
        else children[key] = withLink({ component: 'textField', size: 'sm', _label: label, value: typeof value === 'string' ? value : '', ...on }, index, label);
    }
    // Undo first; then the part's texts, what it shows (Data) and what its events do, a button's press before
    // anything else; then its own settings and options, its look, motion, layout and place, each a group that opens
    // and closes; under them the events that have no section yet; the name line last
    const layout = layoutSections(info);
    const pick = (test) => Object.fromEntries(Object.entries(layout).filter(([key]) => test(key)));
    return {
        component: 'panel',
        padding: 'none',
        children: {
            history: historyRow(),
            ...groupOf('text', grouped.text),
            ...dataSection(info, scope),
            ...eventSections(info, scope),
            ...groupOf('settings', grouped.settings),
            ...groupOf('options', grouped.options),
            ...groupOf('look', grouped.look),
            ...groupOf('motion', grouped.motion),
            ...groupOf('layout', pick((key) => key === 'layoutType' || key.startsWith('lay'))),
            ...groupOf('place', pick((key) => key.startsWith('place'))),
            ...moreEventsField(info),
            ...nameSection(info, scope)
        }
    };
}

/**
 * The inspector's group of a property: its texts; then, of the rest, those merged from a shared set (look, motion,
 * from the library's groups); the component's own switches (options); and its own settings
 */
function groupOfProperty(name, shape, groups) {
    if (name.startsWith('_') || shape.kind === 'content') return 'text';
    if (groups[name] === 'look' || groups[name] === 'motion') return groups[name];
    return shape.type === 'boolean' ? 'options' : 'settings';
}

const GROUP_TITLES = { text: 'inspector.groupText', settings: 'inspector.groupSettings', options: 'inspector.groupOptions', look: 'inspector.groupLook', motion: 'inspector.groupMotion', layout: 'inspector.layout', place: 'inspector.placement' };
/** The groups open while nothing says otherwise: what is set most often */
const GROUPS_OPEN = ['text', 'settings'];
const GROUPS_KEY = 'magnetic.inspectorGroups';
/** Which groups the person opened or closed, by group, kept in the browser for every part and visit */
const groupsOpen = (() => {
    try {
        const held = JSON.parse(localStorage.getItem(GROUPS_KEY) || '{}');
        return held && typeof held === 'object' && !Array.isArray(held) ? held : {};
    } catch { return {}; }
})();
function groupOpen(key) {
    return typeof groupsOpen[key] === 'boolean' ? groupsOpen[key] : GROUPS_OPEN.includes(key);
}
/** A toggle of a group's disclosure: kept, so the next part selected shows the same groups open */
function groupToggled(key, open) {
    if (!(key in GROUP_TITLES) || groupOpen(key) === open) return;
    groupsOpen[key] = open;
    try { localStorage.setItem(GROUPS_KEY, JSON.stringify(groupsOpen)); } catch { /* kept for this visit only */ }
    if (drawnFields && drawnFields.children && drawnFields.children['g_' + key]) drawnFields.children['g_' + key].open = open;
}

/** A group of the inspector: a section that opens and closes, keyed g_<group>; none when it would be empty */
function groupOf(key, children) {
    if (!children || Object.keys(children).length === 0) return {};
    return { ['g_' + key]: { component: 'disclosure', '@id': 'grp_' + key, open: groupOpen(key), _title: T[GROUP_TITLES[key]], layout: { type: 'column', gap: 'sm' }, children } };
}

/** Whether a property of the part is a text it holds that a translation may set (/node lists it in translations) */
function translatable(info, name) {
    return name.startsWith('_') && info.translations !== null && typeof info.translations === 'object' && Object.prototype.hasOwnProperty.call(info.translations, name);
}

/**
 * The languages the part's Translations are drawn in: the app's (from /node, its default first), those the Locale view
 * holds unsaved, and the one the board shows, never the default. The one the board shows comes first, and shown names
 * it while it is not the default
 */
function languagesOf(info) {
    const languages = Array.isArray(info.languages) ? info.languages : [];
    const base = typeof languages[0] === 'string' ? languages[0] : 'en';
    const held = shell.languagesHeld ? shell.languagesHeld() : [];
    const board = shell.previewLocale ? shell.previewLocale() : null;
    const shown = typeof board === 'string' && board !== base ? board : null;
    const all = [...languages.slice(1), ...held, ...(shown ? [shown] : [])].filter((code, index, list) => typeof code === 'string' && code !== base && list.indexOf(code) === index);
    return { base, shown, languages: shown ? [shown, ...all.filter((code) => code !== shown)] : all };
}

/** The key a translation typed is held by until it is written */
function translationKey(path, name, code) { return path + '.' + name + '|' + code; }

/**
 * A text's Translations: a heading, then a field per language (translationLanguages), labelled with the text's label
 * and the language ("Title in German"), holding the app's translation (or what was typed and not yet written), with
 * the component's own as placeholder
 */
function translationFields(index, name, label, info) {
    const own = (info.translations && info.translations[name]) || {};
    const words = (info.library && info.library[name]) || {};
    const children = { title: { component: 'text', textRole: 'label', _text: T['inspect.translations'] } };
    translationLanguages.forEach((code, n) => {
        const typed = typedTranslations.get(translationKey(info.path, name, code));
        const value = typed !== undefined ? typed : typeof own[code] === 'string' ? own[code] : '';
        children['l' + n] = { component: 'textField', size: 'sm', _label: fill(T['inspect.translationOf'], { label, language: languageName(code) }), value, ...(typeof words[code] === 'string' && { _placeholder: words[code] }), '@id': 'tr' + index + '_' + n };
    });
    return { component: 'panel', padding: 'none', children };
}

/**
 * A translation typed in the Translations of the selected part: written once typing pauses (wait), set, or removed
 * when the field is cleared; nothing when it is what the app holds, or what a write of the same field already sending
 * will hold. Until it is written the fields draw it as typed
 */
function saveTranslation(name, code, value, wait) {
    if (!selected || !translatable(selected.info, name) || typeof code !== 'string') return;
    const node = selected;
    const key = translationKey(node.path, name, code);
    clearTimeout(saveTimers.get(key));
    saveTimers.delete(key);
    const text = typeof value === 'string' && value.trim() !== '' ? value : '';
    if (sendingTranslations.has(key)) {
        // A text typed back to what is being sent waits for that write, which ends what is drawn as typed
        if (text === sendingTranslations.get(key)) { typedTranslations.set(key, text); return; }
    } else {
        const held = node.info.translations[name][code];
        if (text === (typeof held === 'string' ? held : '')) { typedTranslations.delete(key); return; }
    }
    typedTranslations.set(key, text);
    saveTimers.set(key, setTimeout(async () => {
        saveTimers.delete(key);
        const path = overlayPath(node.path, node.info.tree) + '.' + name;
        const write = text === '' ? { tree: node.info.tree, op: 'remove', path } : { tree: node.info.tree, op: 'set', path, value: text };
        // What is drawn as typed ends with the write, or before the part is read again after a conflict or a refusal
        const drop = () => { if (typedTranslations.get(key) === text) typedTranslations.delete(key); };
        sendingTranslations.set(key, text);
        try {
            const saved = await shell.write(async (revision) => {
                // What the app holds when the write leaves is what Undo writes back; the part knows the write once it is made
                const held = node.info.translations[name] ? node.info.translations[name][code] : undefined;
                const step = translationStep(fill(T['inspect.translationOf'], { label: labelFor(name), language: languageName(code) }), code, write, held);
                if (!(await sendLocale(code, [write], revision, drop, step))) return false;
                const translations = { ...node.info.translations[name] };
                if (text === '') delete translations[code];
                else translations[code] = text;
                node.info.translations = { ...node.info.translations, [name]: translations };
                if (text !== '' && Array.isArray(node.info.languages) && !node.info.languages.includes(code)) node.info.languages = [...node.info.languages, code];
                return true;
            });
            if (saved) drop();
        } finally {
            if (sendingTranslations.get(key) === text) sendingTranslations.delete(key);
        }
    }, wait));
}

/**
 * Translations of one language written through the Locale view's route at the page's revision: true when they were.
 * A conflict reads the part again; a refusal says why, in words for a text that is gone or a linked one, and draws the
 * fields again; both call drop first, when given, so the fields show what the app holds. When the server is not
 * reached, the text stays as typed and the status says it was not saved. step is what the write does to Undo
 * (keepStep)
 */
async function sendLocale(code, writes, revision, drop, step) {
    says(T['inspect.saving']);
    let response;
    let body;
    try {
        response = await fetch(base + '/views/locale', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, language: code, writes }) });
        body = await response.json().catch(() => ({}));
    } catch {
        says(T['inspect.translationNotSaved'], true);
        return false;
    }
    if (response.status === 409) {
        // The person's own write was not made: the fields show what the app holds, not the text typed (typedFields)
        forgetUndo();
        if (drop) drop();
        typedFields = { path: null, values: {} };
        await reread(true, true);
        says(T['views.changedElsewhere']);
        return false;
    }
    if (!response.ok) {
        const errors = Array.isArray(body.errors) ? body.errors : [];
        const refused = localeRefusal(errors);
        const first = errors.find((error) => error && error.severity !== 'warning');
        says(refused ? fill(T[refused.key], { path: refused.path || writes[0].path, name: languageName(code) }) : (first && first.message) || body.message || T['inspect.changeRefused'], true);
        if (drop) drop();
        typedFields = { path: null, values: {} };
        await reread(true, true);
        return false;
    }
    keepStep(step, body.appRevision);
    shell.revised(body.appRevision);
    showUndo();
    redrawWhenSaved();
    says(T['inspect.saved']);
    shell.editorChanged();
    shell.appChanged();
    setTimeout(() => { if (editor.state.inspectorStatus === T['inspect.saved']) says(''); }, 1500);
    return true;
}

/** A field for a setting of a layout or a placement (a FieldSpec of stateui-app), heard by its id (onRaised) */
function specField(label, spec, value, id) {
    const on = { '@id': id };
    if (spec.type === 'enum' && Array.isArray(spec.values)) {
        const options = { [UNSET]: { _label: T['inspector.notSet'] }, ...Object.fromEntries(spec.values.map((option) => [option, { _label: option }])) };
        return { component: 'selectField', size: 'sm', _label: label, options, value: typeof value === 'string' && spec.values.includes(value) ? value : UNSET, ...on };
    }
    if (spec.type === 'boolean') return { component: 'switchField', size: 'sm', _label: label, checked: value === true, ...on };
    if (spec.type === 'integer' || spec.type === 'number') return { component: 'numberField', size: 'sm', _label: label, value: typeof value === 'number' ? value : '', ...(typeof spec.min === 'number' && { min: spec.min }), ...(typeof spec.max === 'number' && { max: spec.max }), ...on };
    return { component: 'textField', size: 'sm', _label: label, value: typeof value === 'string' ? value : '', ...on };
}

/** The type a node lays its parts out with, or null when it lays none out */
function layoutTypeOf(info) {
    const layout = info.settings && info.settings.layout;
    if (layout && typeof layout === 'object' && typeof layout.type === 'string') return layout.type;
    return info.component && info.component.layout ? 'column' : null;
}

function layoutSections(info) {
    const children = {};
    layoutFieldNames = [];
    placeFieldNames = [];
    const type = layoutTypeOf(info);
    if (type && layouts[type]) {
        const current = info.settings.layout && typeof info.settings.layout === 'object' ? info.settings.layout : {};
        children.layoutType = {
            component: 'selectField',
            size: 'sm',
            _label: T['inspector.layoutType'],
            options: Object.fromEntries(Object.keys(layouts).map((name) => [name, { _label: name }])),
            value: type,
            '@id': 'layoutType'
        };
        for (const [name, spec] of Object.entries(layouts[type].settings || {})) {
            const index = layoutFieldNames.length;
            layoutFieldNames.push(name);
            children['lay' + index] = specField(labelFor(name), spec, current[name], 'lay' + index);
        }
    }
    const parent = info.parentLayout;
    if (parent && layouts[parent] && Object.keys(layouts[parent].placement || {}).length > 0) {
        const placement = info.settings.placement && typeof info.settings.placement === 'object' ? info.settings.placement : {};
        for (const [name, spec] of Object.entries(layouts[parent].placement)) {
            const index = placeFieldNames.length;
            placeFieldNames.push(name);
            children['place' + index] = specField(labelFor(name), spec, placement[name], 'place' + index);
        }
    }
    return children;
}

/** An object with one key set, or taken out when the value is empty */
function withValue(object, name, value) {
    const next = { ...object };
    if (value === undefined || value === null || value === '' || value === UNSET || (typeof value === 'number' && !Number.isFinite(value))) delete next[name];
    else next[name] = value;
    return next;
}

/** Writes the selected node's layout (and the children's placements it clears), then shows its fields again */
async function saveLayout(next, operations, redraw) {
    if (!selected) return;
    const node = selected;
    if (await writeNodes([{ op: 'set', path: node.path + '.layout', value: next }, ...operations])) {
        node.info.settings.layout = next;
        if (redraw && selected === node) writeFields(fieldsOf(node.info));
        settle();
    }
}

function changeLayoutType(type) {
    if (!selected || !layouts[type]) return;
    const info = selected.info;
    const current = info.settings.layout && typeof info.settings.layout === 'object' ? info.settings.layout : {};
    if (layoutTypeOf(info) === type) return;
    const next = { type };
    for (const [name, value] of Object.entries(current)) if (name !== 'type' && name in (layouts[type].settings || {})) next[name] = value;
    // A child keeps only the placement fields the new layout gives a child
    const operations = [];
    const fields = layouts[type].placement || {};
    for (const [key, placement] of Object.entries(info.childPlacements || {})) {
        const kept = Object.fromEntries(Object.entries(placement).filter(([name]) => name in fields));
        if (Object.keys(kept).length === Object.keys(placement).length) continue;
        operations.push({ op: 'set', path: selected.path + '.children.' + key + '.placement', value: kept });
        info.childPlacements[key] = kept;
    }
    void saveLayout(next, operations, true);
}

function changeLayoutSetting(name, value, wait) {
    if (!selected) return;
    const node = selected;
    const current = node.info.settings.layout && typeof node.info.settings.layout === 'object' ? node.info.settings.layout : {};
    const next = withValue({ type: layoutTypeOf(node.info), ...current }, name, value);
    if (JSON.stringify(next) === JSON.stringify({ type: layoutTypeOf(node.info), ...current })) return;
    const key = node.path + '.layout';
    clearTimeout(saveTimers.get(key));
    saveTimers.set(key, setTimeout(() => {
        saveTimers.delete(key);
        if (selected === node) void saveLayout(next, [], false);
    }, wait));
}

function changePlacement(name, value, wait) {
    if (!selected) return;
    const node = selected;
    const current = node.info.settings.placement && typeof node.info.settings.placement === 'object' ? node.info.settings.placement : {};
    const next = withValue(current, name, value);
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    const key = node.path + '.placement';
    clearTimeout(saveTimers.get(key));
    saveTimers.set(key, setTimeout(async () => {
        saveTimers.delete(key);
        if (await writeNodes([{ op: 'set', path: key, value: next }])) {
            node.info.settings.placement = next;
            settle();
        }
    }, wait));
}

/**
 * Whether writing next over before keeps next's order everywhere: the editor's store keeps each key that stays in its
 * place and adds new keys last, so a key that is new before one that stays would be drawn in the wrong place
 */
function orderKept(before, next) {
    const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!plain(before) || !plain(next)) return true;
    const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    const nextKeys = Object.keys(next);
    const merged = [...Object.keys(before).filter((key) => has(next, key)), ...nextKeys.filter((key) => !has(before, key))];
    if (merged.some((key, index) => key !== nextKeys[index])) return false;
    return nextKeys.every((key) => !has(before, key) || orderKept(before[key], next[key]));
}

/**
 * Whether a choice of the fields panel reports the value it was last drawn with: a choice reports its value when it
 * is drawn, which is no choice. A typed field is not one: what is typed may go back to the value drawn
 */
function drawnChoice(id, value) {
    const find = (node) => {
        if (!node || typeof node !== 'object') return undefined;
        if (node['@id'] === id) return node;
        for (const child of Object.values(node.children || {})) {
            const found = find(child);
            if (found) return found;
        }
        return undefined;
    };
    const found = find(drawnFields);
    return found !== undefined && found.component === 'selectField' && found.value === value;
}

/**
 * Fills the editor's propertyFields panel, wherever the editor keeps it. When the store would keep keys out of the
 * order drawn (a written action in place of the one being made, a part with other sections selected), its children are
 * emptied first, so everything is drawn in the order given
 */
function writeFields(given) {
    let node = given;
    if (selected && typedFields.path === selected.path) {
        const drawn = keepTyped(given, typedFields.values);
        node = drawn.node;
        if (drawn.kept) redrawLeft = true;
    }
    const before = drawnFields;
    drawnFields = node;
    const at = editor.pathOf('propertyFields');
    if (!at) return;
    editor.write(before && !orderKept(before, node) ? [{ path: at + '.children', value: null }, { path: at, value: node }] : [{ path: at, value: node }]);
}

function showProperties(info) {
    const crumbs = crumbsOf(info.path, CRUMB_WORDS, labelFor);
    crumbPaths = crumbs.map((crumb) => crumb.path);
    const items = Object.fromEntries(crumbs.map((crumb, index) => ['c' + index, { _label: crumb.label }]));
    const summary = info.component && info.component.summary ? '. ' + info.component.summary : '';
    editor.set({ crumbs: items, crumb: 'c' + (crumbs.length - 1), noSelection: false, heading: info.settings.component + summary, cannotRemove: parentOf(info.path) === null });
    writeFields(fieldsOf(info));
}

function clearProperties() {
    crumbPaths = [];
    fieldNames = [];
    placePaths = [];
    eventNames = [];
    eventChoices = [];
    moreEvents = [];
    screenChoices = [];
    dataSets = [];
    rowChoices = [];
    columnChoices = [];
    columnsOpen = null;
    actionQueue.length = 0;
    openedEvents = { path: null, events: [] };
    draft = null;
    saving = null;
    unitLines = [];
    naming = null;
    linking = null;
    editor.set({ crumbs: {}, crumb: '', noSelection: true, heading: T['inspect.pressS'], cannotRemove: true });
    writeFields({ component: 'panel', padding: 'none', children: {} });
}

async function refreshRect() {
    if (!selected) return;
    const answer = await host.inspect({ paths: [selected.path] });
    const node = answer && answer.nodes.find((candidate) => candidate.path === selected.path);
    if (!selected) return;
    selected.rect = node ? node.rect : null;
    draw();
}

// The app re-renders through its sync a moment after a write: measure the selection again as it settles
function settle() {
    for (const wait of [300, 1000, 2500]) setTimeout(refreshRect, wait);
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
async function reread(redraw, inWrite) {
    const node = selected;
    let read;
    try {
        if (!node) throw new Error('nothing selected');
        read = await readNode(node.path, inWrite);
    } catch {
        if (node && selected === node) unselect();
        await shell.readRevision();
        return;
    }
    if (selected !== node) return;
    node.info = read.info;
    node.scope = read.scope;
    if (redraw) showProperties(node.info);
}

/**
 * Selects a part. Given the paths a click went through, innermost first, it selects the first the document holds: a
 * part a component draws itself, such as a list's record view, is not one, so a click on it selects the list. It reads
 * after the page's writes on their way, unless drawn says the part is in the document the live app draws already (a
 * dropped node, selected before the server answers)
 */
async function select(pathOrPaths, drawn) {
    hover = null;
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
    if (naming && naming.path !== path) naming = null;
    if (draft && draft.path !== path) draft = null;
    if (saving && saving.path !== path) saving = null;
    if (linking && linking.path !== path) linking = null;
    if (openedEvents.path !== path) openedEvents = { path: null, events: [] };
    if (typedFields.path !== path) { typedFields = { path: null, values: {} }; redrawLeft = false; }
    selected = { path, info, scope: read.scope, rect: null, label: info.settings.component + ' · ' + lastKey(path) };
    showProperties(info);
    shell.showInspector(true);
    showTab('properties');
    await refreshRect();
    if (selected && !selected.rect) settle();
}

function unselect() {
    selected = null;
    typedFields = { path: null, values: {} };
    redrawLeft = false;
    clearProperties();
    draw();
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
    if (await writeNodes([{ op: 'move', path: selected.path, ...(step < 0 ? { before: keys[to] } : { after: keys[to] }) }])) settle();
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
            settle();
        } else if (screenChoices.includes(name) && selected === node) {
            // Refused: the choice shows again the screen the part holds, not the one chosen
            writeFields(fieldsOf(node.info));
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
    startPlacing({ block, layer: blockLayer, label: block.title });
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
        const { ok, status, body } = await shell.write(async (revision) => {
            const response = await fetch(base + '/views/blocks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layer: shown, name, revision, ...(at.part && at.part.bare ? { component: at.part.component } : {}) }) });
            const answer = await response.json().catch(() => ({}));
            if (response.ok) shell.revised(answer.appRevision);
            return { ok: response.ok, status: response.status, body: answer };
        });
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

function showPaths() {
    if (!stateInfo) return;
    const records = {};
    const keyOf = new Map();
    pathKeys = [];
    const visit = (value, path, parent, depth) => {
        if (pathKeys.length >= MAX_PATHS) return;
        const key = 'p' + pathKeys.length;
        pathKeys.push(path);
        keyOf.set(path, key);
        const branch = value !== null && typeof value === 'object';
        const size = branch ? Object.keys(value).length : 0;
        const label = (flashing.has(path) ? '● ' : '') + (parent === null ? 'data' : lastKey(path)) + (branch ? ' (' + size + ')' : ': ' + preview(value));
        records[key] = { id: key, label, hasChildren: branch && size > 0, ...(parent !== null && { parentId: keyOf.get(parent) }) };
        if (branch && depth < 6) for (const [name, inner] of Object.entries(value).slice(0, 100)) visit(inner, path + '.' + name, path, depth + 1);
    };
    visit(stateInfo.data, '$.data', null, 0);
    editor.write([{ path: '$.data.paths', value: records }]);
}

function showDetail(path) {
    if (!stateInfo) return;
    chosenPath = path;
    const names = (list) => (list.length === 0 ? T['inspect.nothing'] : (list.length > 8 ? fill(T['inspect.andMore'], { list: list.slice(0, 8).join(', '), count: list.length - 8 }) : list.join(', ')));
    const shownBy = stateInfo.bindings.filter((binding) => related(binding.path, path)).map((binding) => lastKey(binding.node) + '.' + binding.property);
    const readBy = stateInfo.logic.filter((unit) => unit.reads.some((read) => related(read, path))).map((unit) => unit.kind + ' ' + unit.name);
    // A link is two way: a part whose component writes the linked property (a field's value) writes the path too
    const writtenBy = [
        ...stateInfo.bindings.filter((binding) => binding.writes && related(binding.path, path)).map((binding) => lastKey(binding.node) + '.' + binding.property),
        ...stateInfo.logic.filter((unit) => unit.writes.some((write) => related(write, path))).map((unit) => unit.kind + ' ' + unit.name)
    ];
    editor.set({
        noDetail: false,
        detailPath: path,
        detailValue: fill(T['inspect.value'], { value: clip(JSON.stringify(valueAt(path)) || T['inspect.nothing'], 300) }),
        detailShown: fill(T['inspect.shownBy'], { names: names(shownBy) }),
        detailRead: fill(T['inspect.readBy'], { names: names(readBy) }),
        detailWritten: fill(T['inspect.writtenBy'], { names: names(writtenBy) })
    });
}

async function loadState() {
    try {
        stateInfo = await readHeld('state');
    } catch (error) {
        says(error.message, true);
        return;
    }
    showPaths();
    if (chosenPath) showDetail(chosenPath);
}

function showFeed() {
    editor.write([{ path: '$.data.feed', value: Object.fromEntries(feed.map((entry) => [entry.id, entry])) }]);
}

function addFeed(line) {
    feedCount += 1;
    feed.unshift({ id: 'e' + feedCount, line: new Date().toLocaleTimeString() + '  ' + line });
    feed.length = Math.min(feed.length, MAX_FEED);
    showFeed();
}

let treeTimer = null;
let traceTimer = null;
const seenRuns = new Set();
async function readTrace() {
    let trace;
    try { trace = await getJson('/trace'); } catch { return; }
    for (const run of (trace.runs || []).slice().reverse()) {
        const id = JSON.stringify(run);
        if (seenRuns.has(id)) continue;
        seenRuns.add(id);
        const name = run.unit || run.name || run.rule || run.machine || 'logic';
        addFeed('Logic ran: ' + (typeof name === 'string' ? name : JSON.stringify(name)) + (run.trigger ? ' on ' + run.trigger : ''));
    }
}

addEventListener('stateui:change', (event) => {
    const change = event.detail;
    if (!change || typeof change.path !== 'string' || !change.path.startsWith('$.data')) return;
    addFeed(fill(change.origin === 'user' ? T['inspect.youSet'] : T['inspect.appSet'], { path: change.path, value: preview(change.value) }));
    if (!stateInfo) return;
    setValueAt(change.path, change.value);
    flashing.set(change.path, Date.now());
    setTimeout(() => {
        if (Date.now() - (flashing.get(change.path) || 0) >= FLASH_MS) { flashing.delete(change.path); showPaths(); }
    }, FLASH_MS);
    clearTimeout(treeTimer);
    treeTimer = setTimeout(() => { showPaths(); if (chosenPath) showDetail(chosenPath); }, 150);
    clearTimeout(traceTimer);
    traceTimer = setTimeout(readTrace, 800);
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

/** A press of a button this script draws into the editor, by its id */
function onPressed(name) {
    if (name === 'undoLast') { stepHistory(false); return; }
    if (name === 'redoLast') { stepHistory(true); return; }
    if (name === 'nameEdit') {
        if (!selected) return;
        naming = { path: selected.path, typed: typeof selected.info.id === 'string' ? selected.info.id : '' };
        writeFields(fieldsOf(selected.info));
        return;
    }
    if (name === 'nameCancel') { naming = null; if (selected) writeFields(fieldsOf(selected.info)); return; }
    if (name === 'nameApply') { void applyName(); return; }
    const link = /^link(\d+)$/.exec(name);
    if (link) { openLink(fieldNames[Number(link[1])]); return; }
    const unlink = /^unlink(\d+)$/.exec(name);
    if (unlink) { void unlinkProperty(fieldNames[Number(unlink[1])]); return; }
    if (name === 'linkCancel') { closeLink(); return; }
    if (name === 'computedApply') { if (linking) void applyComputed({ kind: 'expression' }, linking.expression); return; }
    const logic = /^logic(\d+)$/.exec(name);
    if (logic) {
        const computed = selected && computedAt(selected.scope, fieldNames[Number(logic[1])]);
        if (computed && shell.openUnit) shell.openUnit(computed.unit);
        return;
    }
    if (name === 'dataRowEdit') { if (selected) void select(selected.path + '.row'); return; }
    if (name === 'dataOpen') { linking = null; if (shell.showView) shell.showView('statenet'); return; }
    const place = /^namePlace(\d+)$/.exec(name);
    if (place && placePaths[Number(place[1])]) { void select(placePaths[Number(place[1])]); return; }
    const up = /^actUp(\d+)_(\d+)$/.exec(name);
    if (up) { changeActions(() => moveActionUp(up[1], up[2])); return; }
    const gone = /^actRemove(\d+)_(\d+)$/.exec(name);
    if (gone) { changeActions(() => removeAction(gone[1], gone[2])); return; }
    if (name === 'saveApply') { void applySave(); return; }
    if (name === 'saveCancel') { saving = null; redrawFields(); return; }
    const edit = /^saveEdit(\d+)$/.exec(name);
    if (edit) {
        const unit = unitLines[Number(edit[1])];
        if (!selected || !unit || !unit.save) return;
        saving = editSave(selected.info, selected.scope, unit);
        redrawFields();
        return;
    }
    const opened = /^unitOpen(\d+)$/.exec(name);
    if (opened) { const unit = unitLines[Number(opened[1])]; if (unit && shell.openUnit) shell.openUnit(unit.unit); return; }
    const dropped = /^unitRemove(\d+)$/.exec(name);
    if (dropped) changeActions(() => removeUnits(Number(dropped[1])));
}

/**
 * The controls this script draws into the editor, heard by their ids: a change of a field (a property's, a layout's
 * or a placement's, the layout type, an action's, the choices that add an action or an event's section), a press of a
 * button (Undo, the name line's, an action's Move up and Remove), and what is typed in the name field. A choice also
 * reports its value when it is drawn, so one that changes nothing is dropped
 */
function onRaised(report) {
    if (!report || typeof report.id !== 'string') return;
    const group = /^grp_(\w+)$/.exec(report.id);
    if (group) {
        if (report.event === 'toggle') groupToggled(group[1], Boolean(report.value && report.value.open));
        return;
    }
    if ((report.event === 'change' || report.event === 'input') && typedBy(focusedControl(), valueOf(report.value))) noteTyped(report.id, valueOf(report.value));
    if (report.event === 'press') { onPressed(report.id); return; }
    if (report.id === 'nameField' && (report.event === 'change' || report.event === 'input')) {
        if (naming) naming.typed = valueOf(report.value);
        return;
    }
    if (report.id === 'computedExpr' && (report.event === 'change' || report.event === 'input')) {
        if (linking && linking.expression !== undefined) {
            const typed = String(valueOf(report.value) ?? '');
            if (typed !== linking.expression) delete linking.problem;
            linking.expression = typed;
        }
        return;
    }
    const typedName = /^saveName(\d+)$/.exec(report.id);
    if (typedName) {
        const path = saveLists.named[Number(typedName[1])];
        if (saving && path && (report.event === 'change' || report.event === 'input')) saving.names[path] = String(valueOf(report.value) ?? '');
        return;
    }
    if (report.event !== 'change') return;
    if (/^save(Into|Form|Clear|Then|From\d+)$/.test(report.id)) { chooseSave(report.id, valueOf(report.value)); return; }
    const name = report.id;
    const payload = report.value;
    const prop = /^prop(\d+)$/.exec(name);
    if (prop) {
        const field = fieldNames[Number(prop[1])];
        if (field === undefined) return;
        const shape = selected && selected.info.component && selected.info.component.properties[field];
        const chosen = screenChoices.includes(field);
        const either = Boolean(shape && textOrNumber(shape));
        const typed = !chosen && shape && (shape.type === 'string' || shape.type === 'icon' || either) && !Array.isArray(shape.values);
        const value = either ? textOrNumberValue(valueOf(payload)) : valueOf(payload);
        void saveProperty(field, chosen && value === UNSET ? '' : value, typed ? TEXT_SAVE_MS : 0);
        return;
    }
    const translation = /^tr(\d+)_(\d+)$/.exec(name);
    if (translation) {
        const field = fieldNames[Number(translation[1])];
        const code = translationLanguages[Number(translation[2])];
        if (field !== undefined && code !== undefined) saveTranslation(field, code, valueOf(payload), TEXT_SAVE_MS);
        return;
    }
    if (name === 'linkFrom') {
        const key = linkGroupKeys[Number(String(valueOf(payload)).replace(/^g/, ''))];
        if (!selected || !linking || key === undefined || key === linking.group) return;
        linking.group = key;
        writeFields(fieldsOf(selected.info));
        focusIn(linking.name, ['linkField']);
        return;
    }
    if (name === 'linkField') {
        const target = linkTargets[Number(String(valueOf(payload)).replace(/^t/, ''))];
        if (target && target.computed && target.computed.kind === 'expression') {
            // A choice reports its value when drawn: the expression already open is not opened again
            if (!selected || !linking || linking.expression !== undefined) return;
            linking.expression = '';
            writeFields(fieldsOf(selected.info));
            focusIn(linking.name, ['computedExpr']);
        } else if (target && target.computed) {
            if (linking) delete linking.expression;
            void applyComputed(target.computed);
        } else if (target) void applyLink(target);
        return;
    }
    if (name === 'evAdd') {
        const event = moreEvents[Number(String(valueOf(payload)).replace(/^e/, ''))];
        if (!selected || event === undefined) return;
        openEvent(event);
        writeFields(fieldsOf(selected.info));
        return;
    }
    const added = /^actAdd(\d+)$/.exec(name);
    if (added) { const kind = String(valueOf(payload)); changeActions(() => addAction(added[1], kind)); return; }
    const field = /^act([ABC])(\d+)_(\d+)$/.exec(name);
    if (field) {
        // Not the value drawn, even once a write queued behind the one being written has changed what the action holds
        if (!drawnChoice(name, valueOf(payload))) chooseActionField(field[1], field[2], field[3], valueOf(payload));
        return;
    }
    const lay = /^lay(\d+)$/.exec(name);
    if (lay) {
        const field = layoutFieldNames[Number(lay[1])];
        const type = selected && layoutTypeOf(selected.info);
        const spec = field && type && layouts[type] ? layouts[type].settings[field] : undefined;
        if (spec) changeLayoutSetting(field, valueOf(payload), spec.type === 'size' ? TEXT_SAVE_MS : 0);
        return;
    }
    const place = /^place(\d+)$/.exec(name);
    if (place) {
        const field = placeFieldNames[Number(place[1])];
        const parent = selected && selected.info.parentLayout;
        const spec = field && parent && layouts[parent] ? layouts[parent].placement[field] : undefined;
        if (spec) changePlacement(field, valueOf(payload), spec.type === 'size' ? TEXT_SAVE_MS : 0);
        return;
    }
    if (name === 'dataItems') { const chosen = String(valueOf(payload)); changeActions(() => chooseShows(chosen)); return; }
    if (name === 'dataRow') { const chosen = String(valueOf(payload)); changeActions(() => chooseRow(chosen)); return; }
    const columnTitled = /^colTitle(\d+)$/.exec(name);
    if (columnTitled) { titleColumn(Number(columnTitled[1]), valueOf(payload)); return; }
    const column = /^col(\d+)$/.exec(name);
    if (column) { const on = valueOf(payload) === true; changeActions(() => switchColumn(Number(column[1]), on)); return; }
    if (name === 'layoutType') changeLayoutType(String(valueOf(payload)));
}

/** What the script hears of the editor's own nodes (EDITOR_HEARING) */
function onHeard(name, payload) {
    switch (name) {
        case 'crumb': {
            const index = Number(String(valueOf(payload)).replace(/^c/, ''));
            if (crumbPaths[index]) void select(crumbPaths[index]);
            return;
        }
        case 'remove': void removeSelected(); return;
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
        case 'dragMove': dragMoved(payload); return;
        case 'dragEnd': void dragEnded(payload); return;
        case 'path': {
            const chosen = valueOf(payload);
            const key = Array.isArray(chosen) ? chosen[0] : chosen;
            const path = pathKeys[Number(String(key).replace(/^p/, ''))];
            if (path) showDetail(path);
            return;
        }
        case 'ask': if (chosenPath) shell.ask(chosenPath); return;
        case 'addToChat': addSelectedToChat(); return;
        case 'tab': if (String(valueOf(payload)) === 'state') void loadState(); return;
        case 'inspectorClose': closeInspector(); if (shell.tool() !== 'use') shell.setTool('use'); return;
    }
}

/** Gives the selected node to the agent with the next request: it shows on the chat bar by its label, such as "button · save" */
function addSelectedToChat() {
    if (!selected) return;
    shell.ask(selected.path, selected.label, false);
    says(T['inspect.addedToChat']);
}

/** The person is typing: the key's own target, inside any app's shadow DOM, is a field */
function typing(event) { const target = event.composedPath()[0]; return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)); }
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
        stepHistory(event.shiftKey);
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
    editor.onHeard(onHeard);
    // Any other write of the page (a property, the Screens panel, a view) moves the revision on and empties Undo and Redo.
    // A revision the page read (a view's load, a list read again) instead of getting as its own write's answer means
    // the app may have changed elsewhere: the selected part is read again, so a setting built from what it shows
    // (a layout, a rename) is not built from what the part was
    // The board shown in another language: the selected part's Translations put that one first
    if (shell.onShownIn) shell.onShownIn(() => redrawFields());
    shell.onRevision((next, read) => {
        if (next !== stackRevision) forgetUndo();
        if (read && selected && selected.info.revision !== next) void reread(true);
    });
    // A logic unit saved from the Logic view's forms is the next step of Undo, kept before the revision moves on
    shell.keepLogicStep = (step, revision) => { keepStep(step, revision); showUndo(); };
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
    editor.onReady(() => { showLibrary(); showFeed(); if (selected) showProperties(selected.info); else clearProperties(); });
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
