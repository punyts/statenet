import { SCRIPT_TEXTS } from './text.js';
import { LIBRARY_RANK_JS } from './libraryRank.js';
import { MAX_NODE_OPERATIONS } from '../inspector/constants.js';
import { CRUMBS_JS } from './crumbs.js';
import { HISTORY_JS } from './history.js';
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
 * time with the page's other writes of the app (`magneticShell.send`, the editor's write effects), and the app follows through its sync, as it does for the agent. A write refused because the app is at another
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
export const INSPECT_JS = String.raw`${SCRIPT_TEXTS}${LIBRARY_RANK_JS}${HISTORY_JS}${CRUMBS_JS}${localeRefusal.toString()}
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
/** A name logic, links and on targets find a part by */
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
/**
 * Undo and Redo: the last setting writes of the inspector (history.ts), each with its way back and forward. A write
 * the stacks cannot take back, a conflict and a reload empty them
 */
let history = { undo: [], redo: [] };
/** The app's revision the stacks fit: the one the page's last write they know of left; any other empties them */
let stackRevision = null;
/** The page's own writes being sent: the revision one leaves can come over sync before its answer, and is not another's */
let pageWrites = 0;
/** Undo and Redo pressed run one after the other, each on the stacks as the one before left them */
let historyRun = Promise.resolve();
/** What sendNodes and sendLocale are given for a write of Undo or Redo: the stacks follow its revision, nothing is added */
const REPLAY = 'replay';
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
let stateInfo = null;
let pathKeys = [];
let chosenPath = null;
const flashing = new Map();
const feed = [];
let feedCount = 0;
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
 * Undo; a write without one empties Undo and Redo. drawn hears the node paths the write's adds made once it is drawn in
 * the live app, before the server answers (a drop selects its node then)
 */
function writeNodes(operations, way, drawn) {
    const step = way ? { what: way.what, forward: [{ operations }], back: way.back || [{ operations: way.operations }] } : undefined;
    return sendNodes(operations, step, drawn);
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
async function sendNodes(...given) {
    pageWrites++;
    try { return await sendNodesNow(...given); } finally { pageWrites--; }
}
async function sendNodesNow(operations, step, heard) {
    says(T['inspect.saving']);
    let drawn = false;
    let response;
    try {
        const added = reads ? reads.draw(operations) : undefined;
        drawn = Boolean(added);
        if (added && heard) heard(added);
        response = await shell.send('nodes', { operations });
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

/** Drawn again when a layer over the app turns on or off */
shell.overlayChanged = () => draw();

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
    // An x-ray layer covers the app: the boxes of its hidden nodes would show over the x-ray
    if (shell.appCovered && shell.appCovered()) return;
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
    showShield();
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
    showShield();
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




// The Select tool works on the shield over the live app, and the Move tool pans the board from it
function selecting() { const tool = shell.tool(); return tool === 'select' || tool === 'place'; }
let press = null;
/** The shield is placing's: selecting, hovering and the Move tool's pan are the board's own (its inspect drawing, its canvas's hand) */
function showShield() {
    shield.hidden = !placing;
    layer.classList.toggle('selecting', Boolean(placing));
}
shield.addEventListener('pointerdown', (event) => {
    if (!selecting() || event.button !== 0) return;
    event.preventDefault();
    // The press is kept from the browser, so it would leave the focus in a field of the inspector: Delete and Alt+Arrow
    // would then go to that field, not to the part pressed. The field is left, which also saves what was typed in it
    leaveField();
    shield.setPointerCapture(event.pointerId);
    press = { x: event.clientX, y: event.clientY, point: framePoint(event), dragging: false };
});
shield.addEventListener('pointermove', (event) => {
    if (!selecting()) return;
    const point = framePoint(event);
    void inspectAt(point);
});
shield.addEventListener('pointerup', async (event) => {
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


























/** Undo and Redo, in a row at the top: each says what it takes back or makes again, and shows while it has a step */
/** Shows Undo and Redo as the stacks are: what the next of each takes back or makes again */
function showUndo() {
    const back = history.undo[history.undo.length - 1];
    const again = history.redo[history.redo.length - 1];
    editor.set({
        undoTitle: back ? fill(T['inspect.undo'], { what: back.what }) : '',
        redoTitle: again ? fill(T['inspect.redo'], { what: again.what }) : '',
        noUndo: !back,
        noRedo: !again
    });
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
        const done = await (write.operations ? sendNodes(write.operations, REPLAY) : write.units ? sendUnits(write.units, REPLAY) : sendLocale(write.language, write.writes, null, REPLAY));
        if (!done) { forgetUndo(); return; }
    }
    // A write of the page between them empties the stacks, and the step is gone with them
    const now = again ? history.redo : history.undo;
    if (now[now.length - 1] === step) history = again ? redone(history) : undone(history);
    showUndo();
    await reread(true);
}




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

/** Logic units written, with what the write does to Undo and Redo (keepStep): an Undo or Redo of a unit is REPLAY */
async function sendUnits(...given) {
    pageWrites++;
    try { return await sendUnitsNow(...given); } finally { pageWrites--; }
}
async function sendUnitsNow(units, step) {
    says(T['inspect.saving']);
    unitsRefused = null;
    const response = await shell.send('views', { what: 'logic', units });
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










/**
 * Translations of one language written through the Locale view's route at the page's revision: true when they were.
 * A conflict reads the part again; a refusal says why, in words for a text that is gone or a linked one, and draws the
 * fields again; both call drop first, when given, so the fields show what the app holds. When the server is not
 * reached, the text stays as typed and the status says it was not saved. step is what the write does to Undo
 * (keepStep)
 */
async function sendLocale(...given) {
    pageWrites++;
    try { return await sendLocaleNow(...given); } finally { pageWrites--; }
}
async function sendLocaleNow(code, writes, drop, step) {
    says(T['inspect.saving']);
    let response;
    let body;
    try {
        response = await shell.send('views', { what: 'locale', language: code, writes });
        body = await response.json().catch(() => ({}));
    } catch {
        says(T['inspect.translationNotSaved'], true);
        return false;
    }
    if (response.status === 409) {
        // The person's own write was not made: the fields show what the app holds, not the text typed (typedFields)
        forgetUndo();
        if (drop) drop();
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
        await reread(true, true);
        return false;
    }
    keepStep(step, body.appRevision);
    shell.revised(body.appRevision);
    showUndo();
    says(T['inspect.saved']);
    shell.editorChanged();
    shell.appChanged();
    setTimeout(() => { if (editor.state.inspectorStatus === T['inspect.saved']) says(''); }, 1500);
    return true;
}

/** A field for a setting of a layout or a placement (a FieldSpec of stateui-app), heard by its id (onRaised) */


function showProperties(info) {
    const crumbs = crumbsOf(info.path, CRUMB_WORDS, labelFor);
    crumbPaths = crumbs.map((crumb) => crumb.path);
    const items = Object.fromEntries(crumbs.map((crumb, index) => ['c' + index, { _label: crumb.label }]));
    const summary = info.component && info.component.summary ? '. ' + info.component.summary : '';
    editor.set({ crumbs: items, crumb: 'c' + (crumbs.length - 1), noSelection: false, heading: info.settings.component + summary, cannotRemove: parentOf(info.path) === null, propertiesLanguages: languagesShown(), nodeInfo: info, nodeScope: selected && selected.path === info.path ? selected.scope : null });
}

/** The languages the properties section draws translations in besides the app's: those the Locale view holds unsaved and the one the board shows */
function languagesShown() {
    return { held: shell.languagesHeld ? shell.languagesHeld() : [], shown: shell.previewLocale ? shell.previewLocale() : null };
}

function clearProperties() {
    crumbPaths = [];
    actionQueue.length = 0;
    editor.set({ crumbs: {}, crumb: '', noSelection: true, heading: T['inspect.pressS'], cannotRemove: true, nodeInfo: null, nodeScope: null });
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

/**
 * The inspector's sections (compositions of the editor, docs/design/editor-all-stateui.md 4c) write what a person did
 * as data: a section's write (<section>Write: what, operations, back) is sent as the page's own node writes are, with
 * its Undo step, and the part read again; a problem (problem, values) is said. goTo selects a part. Each is emptied
 * once taken, with the section's intent. Until 4d moves Undo into state
 */
const SECTION_WRITE = /^\$\.data\.inspect\.(\w+)Write$/;
async function onSection(change) {
    const at = SECTION_WRITE.exec(change.path);
    if (at && change.value && typeof change.value === 'object') {
        const section = at[1];
        const written = change.value;
        editor.set({ [section + 'Intent']: null, [section + 'Write']: null });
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
        if (operations.length === 0 && units.length === 0 && !locale) { keep(); return; }
        if (!selected) return;
        const node = selected;
        const what = fill(T['inspect.' + written.what] || written.what, written.values || {});
        // A translation: one write of the Locale view's route, which Undo takes back to what the text held
        if (locale) {
            if (!(await sendLocale(locale.language, locale.writes, null, translationStep(what, locale.language, locale.writes[0], locale.held)))) return;
            keep();
            if (selected === node) await reread(true);
            return;
        }
        const back = Array.isArray(written.back) ? written.back : [];
        const way = Array.isArray(written.undo) ? { what, back: written.undo } : back.length > 0 ? { what, operations: back } : undefined;
        if (operations.length > 0 && !(await writeNodes(operations, way))) return;
        if (units.length > 0 && !(await sendUnits(units))) { if (selected === node) await reread(true); return; }
        keep();
        if (selected === node) await reread(true);
        return;
    }
    if (change.path === '$.data.inspect.goTo' && typeof change.value === 'string' && change.value !== '') {
        editor.set({ goTo: '' });
        void select(change.value);
    }
}

/**
 * The property inspector's events: a property's value changed (typed text once typing paused), its link button
 * pressed, a group opened or closed
 */
function onInspector(event, value) {
    if (!value || typeof value !== 'object') return;
    if (event === 'change' && typeof value.name === 'string') { void saveProperty(value.name, value.value, 0); return; }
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
    if (report.id === 'props') { onInspector(report.event, report.value); return; }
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
        case 'undoLast': stepHistory(false); return;
        case 'redoLast': stepHistory(true); return;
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
    editor.onChange((change) => { if (change.path.startsWith('$.data.inspect.')) void onSection(change); });
    editor.onHeard(onHeard);
    // Any other write of the page (a property, the Screens panel, a view) moves the revision on and empties Undo and Redo.
    // A revision the page read (a view's load, a list read again) instead of getting as its own write's answer means
    // the app may have changed elsewhere: the selected part is read again, so a setting built from what it shows
    // (a layout, a rename) is not built from what the part was
    // The board shown in another language: the selected part's Translations put that one first
    if (shell.onShownIn) shell.onShownIn(() => editor.set({ propertiesLanguages: languagesShown() }));
    shell.onRevision((next, read) => {
        if (pageWrites === 0 && next !== stackRevision) forgetUndo();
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
