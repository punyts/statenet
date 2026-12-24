import { SCREEN_COLUMNS_MOST } from '../editor/EditorApp.js';
import { SCREENS, SCREENS_APP, SCREENS_HEARING, SCREENS_KEYS } from '../screens/ScreensPage.js';
import { HEARING_JS, hearingJs } from './raised.js';
import { SCRIPT_TEXTS } from './text.js';

/**
 * `/assets/screens.js`: the app's screens in the editor, after `/assets/shell.js` and `/assets/inspect.js`.
 *
 * - **The Screens panel** (the editor app's `screens`, beside the rail in the library's place) lists the screens from
 *   the page's reads (/assets/reads.js), marks the one worked on, and adds, renames, copies, deletes one and chooses the one the
 *   app opens on with `POST /edit/<id>/screens`, through the same tools as the agent's.
 * - **The board** is Magnetic's page `magnetic-screens` (`src/screens/ScreensPage.ts`, `/assets/screens.json`), which
 *   the editor places first on its stage, under its panels, and the shell hands over (`magneticShell.page`). This
 *   script writes its nodes' own state (named by the fields of `$.data.screens`, `SCREENS.own`) and acts on what it hears from it (`SCREENS_HEARING`). Its canvas pans and zooms itself, and the editor's zoom runs the canvas's commands. Every screen
 *   is a card in rows of five (Screens in a row on the panel changes it, kept in this browser), 160px apart. The card
 *   of the screen worked on holds the live app (an `embeddedApp` with `live`, attached through `stateuiHost.apps`);
 *   every other card shows its screen's name. Pressing a card makes its screen the one worked on.
 * - **The view** is kept per person and app on the server (`GET` and `POST /edit/<id>/views/kept` with `view`
 *   `screens`), written as the canvas reports it. With none kept the board fits the live card into the area the
 *   editor's panels leave free, and fits it again while the view is still that fit and the panels move.
 * - **Weight:** one card at a time holds an app, the live one: every other card shows its name and mounts none. When a
 *   pan or zoom ends out of names, or the board opens on a kept view, the screen with the most of its card in view
 *   (`mostInView`; the screen worked on keeps a tie) becomes the one worked on, as a press on it would make it.
 * - **Names:** zoomed out (below the zoom chosen in the board's settings; before a choice, below both `NAMES_BELOW_ZOOM` and `NAMES_BELOW_FIT` of the zoom that fits a card), however
 *   many cards are in view, every card shows only its name (`names`), without its head's title,
 *   and no app is mounted; the cards can then be dragged. Pressing a card selects its screen: the
 *   live app goes there and shows; Escape, its × or a press on the empty canvas deselects it. Zooming back in ends the
 *   names and the selection.
 * - **Order:** a card dragged to another place in names moves its screen there (the board's `move`). The board moves at
 *   once and `POST /edit/<id>/screens` with `order` follows; a refusal puts it back.
 * - **Menu:** a card's ⋯ button, a right click or the menu key opens its screen's menu, the board's dialog
 *   `screenMenu`: work on it, its title and name, move it earlier or later, open the app on it, copy or delete it.
 *   Delete asks first, in the dialog (a browser may not show `confirm`). Any screen may be deleted: the app then opens
 *   on the next one. The script writes the dialog's fields (`menu`, each a node's own state, `OWN`) and does what
 *   its buttons ask.
 * - **No screens:** with the last one deleted the board holds one card, Add a screen, which adds `home` (the app opens
 *   on it) and works on it.
 * - **Without the editor** the live app fills the window, attached in `#alone`; the editor showing attaches it on its
 *   card again.
 * - **Zooming in** (Ctrl+Shift+=, the shell's `onZoomIn`) goes to the running app on the selected screen, or else the
 *   one with the most in view, which becomes the one worked on, in the same entry of the address.
 * - The live app moving to another screen itself (`navigated`) makes that screen the one worked on.
 * - **Space held** on the canvas pans it: the canvas's own `key.space` and `keyup.space` bindings set its `hand`, and
 *   every press then drags the canvas, the live app and the cards included. The script only lets presses through the
 *   inspector's shield meanwhile (`data-hand` on the board's element), and lets the hand go when the window loses the
 *   focus.
 * - **The address** (the shell's `address`): the screen worked on is `/screens/<name>` after the app's path, and the
 *   board's view `#x,y,zoom` while it is not the fit. A screen chosen, or the live app moving after the person pressed
 *   or typed, pushes an entry; the board following the view replaces it. Back and Forward choose the screen and set
 *   the view of their entry; an entry with no screen is the one the page opened on, with no view the fit. The page
 *   opens on the screen and view the address names, before the one the app is on and the view kept on the server.
 * - A new document (the body's `data-revision`) reloads the list, and the page takes the app's revision it was read at.
 * - `window.magneticScreens.choose(name)` makes a screen the one worked on, for the views (`/assets/views.js`).
 *
 */
export const SCREENS_JS = String.raw`${SCRIPT_TEXTS}${HEARING_JS}${hearingJs('boardHearing', SCREENS_HEARING)}const shell = window.magneticShell;
const host = window.stateuiHost;
const editor = shell ? shell.editor : null;
const appId = document.body.dataset.appId;
const base = '/edit/' + encodeURIComponent(appId);
const SCREENS_APP = ${JSON.stringify(SCREENS_APP)};
/** The board's fields, every one a node's own state: the canvas's view, inset and hand, the board's cards, columns and names, the menu's */
const OWN = ${JSON.stringify(SCREENS.own)};
/** The board page's element while it is mounted: the live embeddedApp's '.app' on the editor's stage */
let holder = null;
const alone = document.getElementById('alone');
const S = '$.data.screens';
const CANVAS_KEY = ${JSON.stringify(SCREENS_KEYS.canvas)};
/** The room between two cards, across and down, in the screens' pixels */
const GAP = 160;
/** The height of a card's head above its screen: its title, size and buttons */
const HEAD = 40;
/** The size of a card's ⋯ and × in names, over its screen, in the screens' pixels */
const CORNER = 96;
/** How far a card's head and its corner in names stand in from the screen's edges, in the screens' pixels */
const EDGE = 24;
/** The width of the border of a screen's frame on the board, in the screens' pixels */
const FRAME = 1;
/** The zoom below which every card shows only its name at first, however few are in view: a screen there is too small to read */
const NAMES_BELOW_ZOOM = 0.4;
/** The lowest and highest zoom the board's settings take for names alone */
const NAMES_BELOW_RANGE = [0.1, 0.8];
/** The share of the zoom that fits a card below which every card shows only its name: on a small window, where the fit is under NAMES_BELOW_ZOOM, a step or two out from it still shows the apps */
const NAMES_BELOW_FIT = 0.6;
/** How long the view rests before it is kept on the server */
const KEEP_MS = 600;
const COLUMNS_KEY = 'magnetic.screenColumns';
const NAMES_KEY = 'magnetic.screenNamesBelow';
const COLUMNS_MOST = ${SCREEN_COLUMNS_MOST};
/** A count of screens in a row the board's settings take */
function columnsFit(count) { return Number.isInteger(count) && count >= 1 && count <= COLUMNS_MOST; }

/** How many screens a row holds: what this browser chose, five at first */
function storedColumns() {
    try {
        const kept = Number(localStorage.getItem(COLUMNS_KEY));
        return columnsFit(kept) ? kept : 5;
    } catch { return 5; }
}
let columns = storedColumns();
/** The zoom below which every card shows only its name that this browser chose in the board's settings, or null before a choice */
function storedNamesBelow() {
    try {
        const kept = Number(localStorage.getItem(NAMES_KEY));
        return localStorage.getItem(NAMES_KEY) !== null && kept >= NAMES_BELOW_RANGE[0] && kept <= NAMES_BELOW_RANGE[1] ? kept : null;
    } catch { return null; }
}
let namesChosen = storedNamesBelow();
const NAME = /^[a-z][a-z0-9-]*$/;

let screens = [];
let start = null;
let current = null;
/** The screen worked on when the page opened: where an entry of the address without a screen goes back to */
let firstScreen;
let typedNew = '';
let typedRename = '';
/** The screen typedRename was typed for: a list reloaded under it (a new revision) keeps what was typed */
let renameFor = null;
let revision = document.body.dataset.revision || '';
/** Whether every card shows only its name */
let names = false;
/** In names, the screen chosen to show: the live app is there; null shows none */
let selected = null;
/** The board's view, as the canvas last reported it: where its content's origin is in the window, and its zoom */
const view = { x: 0, y: 0, zoom: 1 };
/** The board's page: its panel, the paths of its canvas and of the board in it; null until mounted */
let page = null;
/** Resolves once the editor has the board's page mounted */
let pageArrived = () => undefined;
let pageReady = new Promise((resolve) => { pageArrived = resolve; });
/** The view is the board's own fit of the live card, and fits again when the free area changes */
let fitted = false;
/** By screen name: its card's box on the board, in the screens' pixels, as last measured */
const places = new Map();
/** The live app in the window, without the editor */
let aloneApp = null;
addEventListener('pointerdown', () => { touched = true; leftCard = null; }, true);
/** The person has pressed or typed: before that, the live app moving screen is it opening where it was, not a step to go back from */
let touched = false;
/**
 * The screen whose card the live app left by itself since the last press began: the click that made it leave (a button
 * of the app that goes to another screen) reaches that card once the app is no longer on it, and is not a press on the card
 */
let leftCard = null;
/** The container the x-ray of the live card shows, by node path; empty for the screen's root */
let xrayFocus = '';
addEventListener('keydown', () => { touched = true; leftCard = null; }, true);

function says(message) {
    editor.set({ screensStatus: message || '', noScreensStatus: !message });
    if (menuFor !== null) pageWrite({ menu: { status: message || '', noStatus: !message } });
}

function routeScreen() {
    const snapshot = host && host.snapshot ? host.snapshot() : undefined;
    const route = snapshot && snapshot.route;
    return route && typeof route.screen === 'string' ? route.screen : null;
}

function titleOf(name) {
    const screen = screens.find((candidate) => candidate.name === name);
    return screen ? screen.title : name;
}

/**
 * Reads the screens from the document the live view holds (/assets/reads.js), and with them the app's revision, which the page takes as its own: the list is read again with
 * every new document (a turn of the agent, another window), so the page follows the app, and what the inspector shows
 * of a part is read again with it (magneticShell.onRevision). A write is then a conflict only when the app changed
 * and the page has not read it yet
 */
async function load() {
    try {
        const answer = await window.magneticReads.screens();
        if (!answer) return;
        shell.revised(answer.revision, true);
        apply(answer);
    } catch { /* offline: the panel keeps what it had */ }
}

function apply(answer) {
    screens = Array.isArray(answer.screens) ? answer.screens : [];
    start = typeof answer.start === 'string' ? answer.start : null;
    const has = (name) => screens.some((screen) => screen.name === name);
    if (!current || !has(current)) {
        // The screen the address names, else the one the app is on, else the one it opens on
        const asked = shell.address.now().screen;
        const route = routeScreen();
        current = asked && has(asked) ? asked : route && has(route) ? route : start || (screens[0] ? screens[0].name : null);
        if (current === asked && asked !== route && host && host.navigate) host.navigate(asked);
    }
    if (screens.length === 0) current = null;
    if (firstScreen === undefined) firstScreen = current;
    // A screen the address names that is gone (deleted, renamed, never there) gives way to the one worked on
    const named = shell.address.now().screen;
    if (named !== null && named !== current) shell.address.go({ screen: current });
    if (selected !== null && !has(selected)) selected = null;
    shell.noScreens(screens.length === 0);
    show();
    draw();
}

/** The panel: the list, the screen worked on and what can be done to it */
function show() {
    editor.list('screens', screens.map((screen) => ({
        id: screen.name,
        name: screen.name,
        title: screen.title,
        note: screen.name === start ? screen.name + ' · ' + T['screens.isHome'] : screen.name,
        current: screen.name === current
    })));
    if (current !== renameFor) { renameFor = current; typedRename = current || ''; }
    editor.set({ screenName: current || '', screenRename: typedRename, isHome: current === start, notHome: current !== start, screenColumns: columns, screenNamesBelow: namesChosen ?? NAMES_BELOW_ZOOM });
}

/** The screen to zoom into from the editor: the selected one, else the one most in view, else the one worked on */
function zoomPick() {
    const name = selected ?? mostInView() ?? current;
    if (name !== null) choose(name, 'zoom');
    return name;
}

function slotOf(name) { return Math.max(0, screens.findIndex((screen) => screen.name === name)); }

/** The board's column of a place in a row: c0, c1, … (a key of an ordered map is never integer-like) */
function lane(index) { return 'c' + index; }

/** The page's data at a path below $.data.screens */
function pageWrite(fields) {
    if (!page) return;
    page.panel.write(ownWrites(OWN, Object.entries(fields).map(([name, value]) => ({ path: S + '.' + name, value }))));
}
function pageCommand(command, value) {
    if (page && page.canvas) page.panel.command(page.canvas, command, value);
}

/** A card shows the live app: the screen worked on, outside names or selected in them, and only while the editor shows (without it the app is in #alone) */
function isLive(name) { return shell.editing() && name === current && (!names || selected === name); }

/** How much of a card's box is in the area the editor's panels leave free, at the view as it is, in the window's pixels */
function areaInView(box) {
    const free = shell.canvas.freeArea();
    const left = view.x + box.x * view.zoom;
    const top = view.y + box.y * view.zoom;
    const across = Math.min(left + box.width * view.zoom, free.left + free.width) - Math.max(left, free.left);
    const down = Math.min(top + box.height * view.zoom, free.top + free.height) - Math.max(top, free.top);
    return across > 0 && down > 0 ? across * down : 0;
}

/** Out of names, makes the screen with the most in view the one worked on */
function followView() {
    const most = names ? null : mostInView();
    if (most !== null && most !== current) choose(most, 'follow');
}

/** The screen whose card has the most in view, or null when none is in view; the current screen keeps a tie */
function mostInView() {
    const kept = current === null ? undefined : places.get(current);
    let most = kept === undefined ? null : current;
    let largest = kept === undefined ? 0 : areaInView(kept);
    if (largest === 0) most = null;
    for (const [name, box] of places) {
        const area = areaInView(box);
        if (area > largest) { largest = area; most = name; }
    }
    return most;
}

/** The cards, one per screen, or the one Add a screen card of an app with none */
function tiles() {
    const [width, height] = shell.canvas.size();
    if (screens.length === 0) {
        return [{ id: '-add', app: appId, title: T['screens.addFirst'], note: '', live: false, active: false, width, height, measure: [], noBoxes: true, noInspect: true, marks: [], xray: '', focus: '', noXray: true, overlayZoom: 1, drop: {}, dropAt: '', viewBox: { x: 0, y: 0, width, height }, column: lane(0), row: 0, add: true, noAdd: false, noHead: true, noCode: true, mode: 'preview', noMore: true, noClose: true, moreLabel: '', closeLabel: '' }];
    }
    return screens.map((screen, index) => {
        const live = isLive(screen.name);
        // The one app mounted is the live one: out of names the screen worked on, in names the selected one
        const active = live;
        // The Boxes layer is the board's own overlay on the live card: it measures every node of the screen shown
        const boxes = live && layerOn('boxes');
        // The x-ray (Layout, Data or Logic) is the app node's own read of the screen shown, drawn over the live card
        const xray = live ? ['layout', 'data', 'logic'].find(layerOn) || '' : '';
        // The Select and Place tools lay the inspector's drawing over the live card, unless an x-ray covers the app; the
        // Move tool keeps it, so what is selected stays outlined while the board pans
        const inspecting = live && (selectingTool() || shell.tool() === 'move') && xray === '';
        return {
            id: screen.name,
            app: appId,
            title: screen.title,
            note: live ? width + ' × ' + height : '',
            live,
            active,
            width,
            height,
            measure: boxes || inspecting ? 'screen' : [],
            noBoxes: !boxes,
            noInspect: !inspecting,
            marks: inspecting ? marksOf() : [],
            xray,
            focus: xray === '' ? '' : xrayFocus,
            noXray: xray === '',
            // The x-ray is laid out at two thirds of the app's pixels and drawn back up (overlayZoom below 1 draws the overlay
            // larger), so it is half as large again and still scales with the board's zoom as the screen does; written
            // here, since this runs in the page as its own source
            overlayZoom: xray === '' ? 1 : 0.667,
            // While a part is placed, the live app tiles its containers with drop zones; the one under the pointer shows
            drop: inspecting && dropping ? { ...dropping, unit: Number((1 / (view.zoom || 1)).toFixed(4)) } : {},
            dropAt: inspecting && dropping ? dropAt : '',
            viewBox: { x: 0, y: 0, width, height },
            column: lane(index % columns),
            row: Math.floor(index / columns),
            add: false,
            noAdd: true,
            noHead: names,
            // Preview and Code are the live card's: Code shows the part this screen is
            noCode: !live || names,
            mode: live && editor && editor.state.codeMode === 'code' ? 'code' : 'preview',
            noMore: !names,
            noClose: !(names && selected === screen.name),
            moreLabel: fill(T['screens.more'], { name: screen.title }),
            closeLabel: T['screens.namesOnly']
        };
    });
}

/**
 * The board's own sizes: a column as wide as a screen with the gap between columns, a card's row as tall as its head, its
 * screen and the gap, and every row drawn. In names a card's name stays 20px on the screen at any zoom
 */
function boardTheme() {
    const [width, height] = shell.canvas.size();
    const card = height + HEAD + GAP;
    const rows = Math.ceil(Math.max(1, screens.length) / columns);
    return {
        // In names a card has no head, so its row's room under it is the head's and the gap: what a dragged card's place leaves out
        // A column holds a screen's frame: the screen and the frame's border on either side
        board: { column: (width + 2 * FRAME) + 'px', card: card + 'px', gap: (names ? HEAD + GAP : GAP) + 'px', height: (rows * card) + 'px' },
        space: { gap: { md: GAP + 'px' } },
        border: { width: { thin: FRAME + 'px' } },
        // The frame is square, as the app's own edges are: rounded corners would cover the app's corners
        embed: { radius: '0px' },
        // The corner over a card in names: a button of a size of the board's, which shrinks with the card
        size: { control: { lg: CORNER + 'px' }, icon: { lg: Math.round(CORNER / 2) + 'px' } },
        // A head's title and ⋯ stand in from the screen's edges
        // and a card's panels draw no border, so the frame is as wide as the card
        panel: { padding: '0px ' + EDGE + 'px', border: { width: '0px' } },
        ...(names && { text: { title: { size: Math.round(20 / Math.max(0.01, view.zoom)) + 'px' } } })
    };
}

/** Writes the cards, the columns and the board's sizes into the page */
function draw() {
    if (!page) return;
    const used = Math.min(columns, Math.max(1, screens.length));
    page.panel.write(ownWrites(OWN, [
        { path: S + '.lanes', value: Object.fromEntries(Array.from({ length: used }, (_, index) => [lane(index), { _title: '' }])) },
        { path: S + '.tiles', value: tiles() },
        { path: S + '.names', value: names },
        { path: page.board + '.theme', value: boardTheme() }
    ]));
    requestAnimationFrame(() => requestAnimationFrame(measure));
}

/** The board's element in the page, through the shadow roots of the page's nodes */
function deepFind(root, selector) {
    const found = root.querySelector(selector);
    if (found) return found;
    for (const element of root.querySelectorAll('*')) {
        if (!element.shadowRoot) continue;
        const inner = deepFind(element.shadowRoot, selector);
        if (inner) return inner;
    }
    return null;
}

/**
 * Where each card is on the board, in the screens' pixels: from the boxes of the board's columns, its content's origin
 * and the height of a card. The script measures; the page's components never do
 */
function measure() {
    if (!page) return;
    const canvas = deepFind(holder, 'ui-viewport');
    const world = canvas && canvas.shadowRoot ? canvas.shadowRoot.querySelector('.world') : null;
    const boardElement = world ? deepFind(canvas.shadowRoot, 'ui-board') : null;
    if (!world || !boardElement || !boardElement.shadowRoot) return;
    const origin = world.getBoundingClientRect();
    const zoom = origin.width / (world.offsetWidth || 1) || view.zoom;
    const [, height] = shell.canvas.size();
    const card = height + HEAD + GAP;
    places.clear();
    const lanes = new Map();
    for (const section of boardElement.shadowRoot.querySelectorAll('section.column[data-key]')) {
        const body = section.querySelector('.body') || section;
        const box = body.getBoundingClientRect();
        lanes.set(section.dataset.key, { x: (box.left - origin.left) / zoom, y: (box.top - origin.top) / zoom });
    }
    const [width] = shell.canvas.size();
    screens.forEach((screen, index) => {
        const at = lanes.get(lane(index % columns));
        if (at) places.set(screen.name, { x: at.x, y: at.y + Math.floor(index / columns) * card, width, height: HEAD + height });
    });
    if (!placedOnce) { placedOnce = true; place(); following = keptView !== null; }
    else if (refit) { refit = false; fit(); }
    settle();
    // The board opens where it was left: once the cards are placed, the screen with the most in view there is the one worked on
    if (following && places.size > 0) { following = false; followView(); }
}

/** The view the board opens on: where it was left, kept on the server, or the live card fitted */
let placedOnce = false;
/** The frame changed size while the view was the fit: fit again once the cards are measured at the new size */
let refit = false;
let keptView = null;
/** True from opening on a kept view until the cards are placed and the one most in view is worked on */
let following = false;
function place() {
    if (keptView) {
        Object.assign(view, keptView);
        pageWrite({ view: { ...view } });
        fitted = false;
    } else fit();
    if (holder) holder.style.visibility = '';
    shell.canvas.showZoom(view.zoom, 'base');
}

/** The zoom that fits a card into the stage area, never past 100%: a panel opening over the canvas does not shrink it */
function fitZoom(box) {
    const free = shell.canvas.stageArea();
    return Math.max(0.1, Math.min(1, free.width / box.width, free.height / box.height));
}

/** Fits the live card, or the first, into the stage area, never past 100% */
function fit() {
    const box = places.get(current || '') || places.values().next().value;
    if (!box) { pageCommand('fit'); fitted = false; return; }
    const free = shell.canvas.stageArea();
    const zoom = fitZoom(box);
    Object.assign(view, { x: free.left + (free.width - box.width * zoom) / 2 - box.x * zoom, y: free.top + (free.height - box.height * zoom) / 2 - box.y * zoom, zoom });
    pageWrite({ view: { ...view } });
    fitted = true;
    // The board's fit is no place of the person's: the address has no view, and opens on the fit again
    shell.address.go({ view: null });
    shell.canvas.showZoom(view.zoom, 'base');
    settle();
}

/**
 * True when every card should show only its name: zoomed out, however many cards are in view. A zoom chosen in the board's
 * settings holds as it is; before a choice it is NAMES_BELOW_ZOOM, or less on a small window, whose fit keeps the apps
 */
function namesWanted() {
    if (namesChosen !== null) return view.zoom < namesChosen;
    const box = places.values().next().value;
    return view.zoom < (box ? Math.min(NAMES_BELOW_ZOOM, fitZoom(box) * NAMES_BELOW_FIT) : NAMES_BELOW_ZOOM);
}

/** Names on or off, and the cards in view active: written when they change. Names ending ends the selection */
let lastTiles = '';

/** The parts the inspector points out on the live card, each { path, tag }: the selected one and the one under the pointer */
const marks = { selected: null, hovered: null };
function selectingTool() { const tool = shell.tool ? shell.tool() : 'use'; return tool === 'select' || tool === 'place'; }
/**
 * The live card's marks: the selection outlined solid, the part under the pointer dashed with the gaps of its layout.
 * They are drawn in the app's pixels, so their lines and tags are sized by the board's zoom to keep their size on screen
 */
function marksOf() {
    const unit = 1 / (view.zoom || 1);
    const size = (value) => Number((value * unit).toFixed(2));
    // A tag is a square-cornered chip resting on the part's top edge at its left corner: its width is reckoned from the tag's length, since the board reads no layout
    const chip = (tag) => {
        const height = 18;
        return { tagSize: size(11), tagWidth: size(Math.ceil(tag.length * 6.4) + 10), tagHeight: size(height), tagTop: size(-height), tagTextX: size(5), tagTextY: size(-5), tagRadius: 0 };
    };
    const list = [];
    if (marks.selected) list.push({ path: marks.selected.path, tag: marks.selected.tag, strokeWidth: size(2), dash: [], ...chip(marks.selected.tag) });
    if (marks.hovered && !(marks.selected && marks.hovered.path === marks.selected.path)) list.push({ path: marks.hovered.path, tag: marks.hovered.tag, strokeWidth: size(1), dash: [size(4), size(3)], ...chip(marks.hovered.tag), layout: true });
    return list;
}
/** What is placed on the live card ({ kind: part or records, move? }), or null; and the key of the drop zone under the pointer */
let dropping = null;
let dropAt = '';
/** The inspector starts or stops placing: the live card shows the drop zones of what is placed */
function placing(what) {
    dropping = what && (what.kind === 'part' || what.kind === 'records') ? { kind: what.kind, ...(typeof what.move === 'string' ? { move: what.move } : {}) } : null;
    dropAt = '';
    settle();
}
/** The selected part, or null: the inspector says which it shows */
function markSelected(selection) {
    marks.selected = selection && typeof selection.path === 'string' ? { path: selection.path, tag: String(selection.tag || '') } : null;
    settle();
}
function settle() {
    if (!page) return;
    const wanted = namesWanted();
    if (wanted !== names) {
        names = wanted;
        if (!names) selected = null;
    }
    const next = tiles();
    const theme = boardTheme();
    const text = JSON.stringify([next, names, theme]);
    if (text === lastTiles) return;
    lastTiles = text;
    page.panel.write(ownWrites(OWN, [{ path: S + '.tiles', value: next }, { path: S + '.names', value: names }, { path: page.board + '.theme', value: theme }]));
}

/** Whether a layer of the views is shown (shell.layers) */
function layerOn(name) {
    return Boolean(shell.layers && shell.layers()[name]);
}

/** The view kept on the server, read once: the board opens on it, or on the view the address names */
const keptLoaded = fetch(base + '/views/kept?view=screens')
    .then((answer) => (answer.ok ? answer.json() : {}))
    .then((answer) => {
        const kept = answer.place;
        keptView = kept && [kept.x, kept.y, kept.zoom].every(Number.isFinite) ? { x: kept.x, y: kept.y, zoom: kept.zoom } : null;
    }, () => undefined)
    .then(() => { if (shell && shell.address.now().view) keptView = { ...shell.address.now().view }; });

function boardHeard(event) {
    const heard = boardHearing.heard(event.detail);
    if (heard) void onBoard(heard.name, heard.payload);
}

/**
 * The editor places the board's page; the shell hands it over once it is mounted, and each time it is mounted again.
 * The first time it waits out of sight until it has its view, rather than show at the wrong place
 */
function boardMounted(panel, element, doc) {
    holder = element;
    element.addEventListener('stateui:raised', boardHeard);
    const canvas = doc ? keyPath(doc, CANVAS_KEY) : null;
    page = { panel, canvas, board: canvas + '.content' };
    if (!placedOnce) element.style.visibility = 'hidden';
    void keptLoaded.then(() => {
        if (!page || page.panel !== panel) return;
        lastTiles = '';
        pageWrite({ inset: insetOf(), view: { ...(placedOnce || !keptView ? view : keptView) } });
        draw();
    });
    pageArrived();
}
// A Space released in another window is never heard: the hand goes when the window loses the focus
addEventListener('blur', () => {
    if (!holder || !holder.hasAttribute('data-hand')) return;
    holder.removeAttribute('data-hand');
    pageWrite({ hand: false });
});
function boardDisposed() {
    if (holder) holder.removeEventListener('stateui:raised', boardHeard);
    holder = null;
    page = null;
    pageReady = new Promise((resolve) => { pageArrived = resolve; });
}

/** True once the board's page is mounted; false, after saying so, when the editor has not mounted it in time */
function mountPage() {
    if (page) return Promise.resolve(true);
    return Promise.race([pageReady.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 10000))]).then((ready) => {
        if (!ready) says(T['views.refused']);
        return ready;
    });
}

/** The state path of the node a key names in a document */
function keyPath(doc, key) {
    const visit = (node, at) => {
        if (!node || typeof node !== 'object') return null;
        for (const [name, child] of Object.entries(node.children || {})) {
            if (name === key) return at + '.children.' + name;
            const found = visit(child, at + '.children.' + name);
            if (found) return found;
        }
        return null;
    };
    for (const [name, screen] of Object.entries(doc.screens || {})) {
        const found = visit(screen.root, '$.screens.' + name);
        if (found) return found;
    }
    return null;
}

/** What the editor's panels cover of the canvas, in pixels from each edge */
function insetOf() {
    const free = shell.canvas.freeArea();
    return { top: free.top, left: free.left, right: Math.max(0, innerWidth - free.left - free.width), bottom: Math.max(0, innerHeight - free.top - free.height) };
}

/** Keeps the view on the server once it rests */
let keeping = null;
function keepView() {
    clearTimeout(keeping);
    keeping = setTimeout(() => {
        void fetch(base + '/views/kept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ view: 'screens', place: { ...view } }) }).catch(() => undefined);
    }, KEEP_MS);
}

/** The live app in the window without the editor, or on its card with it */
function placeLive(editing) {
    if (editing) {
        if (aloneApp) { aloneApp.dispose(); aloneApp = null; }
        void mountPage().then(() => { lastTiles = ''; settle(); });
        return;
    }
    // The board lets go of the live app first: no card is live while the editor is away
    if (page) { lastTiles = ''; pageWrite({ tiles: tiles().map((tile) => ({ ...tile, live: false, active: false })) }); }
    if (!host || !host.apps) return;
    void host.apps.open({ app: appId, live: true }).then((opened) => {
        if (shell.editing() || aloneApp) return;
        aloneApp = opened.attach({
            element: alone,
            ...(current && { screen: current }),
            onRaised: () => undefined,
            onNavigate: (screen) => followed(screen)
        });
    }, () => undefined);
}

/** The live app moved to another screen itself: that screen becomes the one worked on */
function followed(screen) {
    if (!screen || screen === current || !screens.some((candidate) => candidate.name === screen)) return;
    if (selected !== null) selected = screen;
    leftCard = current;
    current = screen;
    if (touched) shell.address.go({ screen }, { push: true });
    else if (shell.address.now().screen === null) firstScreen = screen;
    else shell.address.go({ screen });
    show();
    settle();
}

/** Back or Forward: the screen, and in the editor the view, the address names */
function addressMoved(address) {
    const screen = address.screen || firstScreen;
    if (screen && screen !== current && screens.some((candidate) => candidate.name === screen)) choose(screen, 'history');
    if (!shell.editing() || !page) return;
    if (address.view) {
        if (address.view.x === Math.round(view.x) && address.view.y === Math.round(view.y) && address.view.zoom === Number(view.zoom.toFixed(3))) return;
        Object.assign(view, address.view);
        pageWrite({ view: { ...view } });
        fitted = false;
        shell.canvas.showZoom(view.zoom, 'base');
        settle();
    } else if (!fitted) fit();
}

/** The view rested where the person left it: the address keeps it */
function viewInAddress() { shell.address.go({ view: { ...view } }); }

/** Pressing a card: in names it selects the screen, so it shows; otherwise the screen becomes the one worked on */
function press(name) {
    // The press that took the live app off this card is the app's own, not a choice of the card
    if (name === leftCard) { leftCard = null; return; }
    if (names) {
        selected = name;
        choose(name);
        return;
    }
    choose(name);
}

/** Back to names only: the selected screen goes back to its card */
function deselect() {
    if (selected === null) return false;
    selected = null;
    settle();
    return true;
}

/** The screens' names with one moved to an index */
function movedTo(name, index) {
    const order = screens.map((screen) => screen.name).filter((other) => other !== name);
    order.splice(Math.max(0, Math.min(index, order.length)), 0, name);
    return order;
}

/** Moves the screens on the board at once; the server's answer follows, and a refusal puts them back */
async function reorder(order) {
    if (order.join() === screens.map((screen) => screen.name).join()) return;
    const before = screens;
    screens = order.map((name) => before.find((screen) => screen.name === name)).filter(Boolean);
    show();
    draw();
    if (!(await change({ action: 'order', order }))) {
        screens = before;
        show();
        draw();
    }
}

/** The screen whose menu is open, or null; what was typed in its title and name fields since it opened */
let menuFor = null;
let menuTitle = '';
let menuName = '';

function closeMenu() {
    if (menuFor === null) return;
    menuFor = null;
    pageWrite({ menu: { open: false } });
}

/** Opens a screen's menu, the board's dialog, at its actions or, when confirming, at the question whether to delete it */
function openMenu(name, confirming = false) {
    const screen = screens.find((candidate) => candidate.name === name);
    if (!screen || !page) return;
    const index = slotOf(name);
    menuFor = name;
    menuTitle = screen.title;
    menuName = name;
    pageWrite({
        menu: {
            open: true,
            label: fill(T['screens.menu'], { name: screen.title }),
            workOn: fill(T['screens.workOn'], { name: screen.title }),
            title: screen.title,
            name,
            question: fill(T['screens.deleteConfirm'], { name: screen.title }),
            status: '',
            noStatus: true,
            confirming,
            notConfirming: !confirming,
            noEarlier: index <= 0,
            noLater: index >= screens.length - 1,
            noHome: name === start
        }
    });
}

/** Deletes a screen; the one worked on goes to the screen the app opens on now, or to none with the last one gone */
async function remove(name) {
    const wasCurrent = name === current;
    if (!(await change({ action: 'delete', name }))) return false;
    if (wasCurrent) choose(start || (screens[0] ? screens[0].name : ''));
    return true;
}

/** What a press in the open menu asks for, of the screen it is open for */
async function onMenu(heard, payload) {
    const name = menuFor;
    const screen = screens.find((candidate) => candidate.name === name);
    if (heard === 'menuClosed') { menuFor = null; return; }
    if (heard === 'menuTitleText') { menuTitle = String(valueOf(payload) ?? ''); return; }
    if (heard === 'menuNameText') { menuName = String(valueOf(payload) ?? ''); return; }
    if (!screen) { closeMenu(); return; }
    switch (heard) {
        case 'menuWorkOn': closeMenu(); press(name); return;
        case 'menuTitle': {
            const title = menuTitle.trim();
            if (!title) { says(T['screens.titleRule']); return; }
            if (title !== screen.title && await change({ action: 'title', name, title })) closeMenu();
            return;
        }
        case 'menuName': {
            const to = menuName.trim();
            if (to === name) return;
            if (!NAME.test(to)) { says(T['screens.nameRule']); return; }
            const wasCurrent = current === name;
            const wasSelected = selected === name;
            if (await change({ action: 'rename', name, to })) {
                if (wasSelected) selected = to;
                if (wasCurrent) choose(to);
                closeMenu();
            }
            return;
        }
        case 'menuEarlier': closeMenu(); await reorder(movedTo(name, slotOf(name) - 1)); return;
        case 'menuLater': closeMenu(); await reorder(movedTo(name, slotOf(name) + 1)); return;
        case 'menuHome': if (await change({ action: 'home', name })) closeMenu(); return;
        case 'menuCopy': if (await change({ action: 'copy', name, to: freeName(name + '-copy') })) closeMenu(); return;
        case 'menuDelete': openMenu(name, true); return;
        case 'menuConfirm': if (await remove(name)) closeMenu(); return;
        case 'menuCancel': closeMenu(); return;
    }
}

/**
 * Makes a screen the one the editor works on: the live app goes there. A screen chosen pushes an entry of the address;
 * how 'follow' (the board following the view) replaces it, and 'history' (Back or Forward) and 'zoom' (the shell
 * pushes the entry with the zoom) leave it as it is
 */
function choose(name, how) {
    if (!screens.some((screen) => screen.name === name)) return;
    says('');
    if (host && host.navigate) host.navigate(name);
    const moved = name !== current;
    current = name;
    if (moved && how !== 'history' && how !== 'zoom') shell.address.go({ screen: name }, { push: how !== 'follow' });
    show();
    settle();
}

/**
 * One change to the screens, the editor's screens write effect (magneticShell.send), after the page's writes before it and at the revision the page
 * holds then; the answer is the new list and the revision it left. A change refused because the app is at another
 * revision now (the agent or another window wrote it) reads the list again and says so in the person's words
 */
async function change(body) {
    says('');
    try {
        const response = await shell.send('screens', body);
        const answer = await response.json().catch(() => ({}));
        if (response.status === 409) { await load(); says(T['views.changedElsewhere']); return false; }
        if (!response.ok) { says(answer.message || T['inspect.changeRefused']); return false; }
        shell.revised(answer.revision);
        apply(answer);
        return true;
    } catch {
        says(T['inspect.requestFailed']);
        return false;
    }
}

function freeName(stem) {
    let name = stem;
    for (let n = 2; screens.some((screen) => screen.name === name); n += 1) name = stem + '-' + n;
    return name;
}

function valueOf(payload) { return payload && typeof payload === 'object' && 'value' in payload ? payload.value : payload; }

/** The screen an event of a card is about: its ⋯ and × send the card's id, its app { app, screen } */
function screenOf(payload) {
    if (typeof payload === 'string') return payload;
    return payload && typeof payload.screen === 'string' ? payload.screen : null;
}

/** What the script hears from the board's page */
async function onBoard(name, payload) {
    switch (name) {
        case 'press': { const screen = screenOf(payload); if (screen) press(screen); return; }
        case 'menu': { const screen = screenOf(payload); if (screen) openMenu(screen); return; }
        // the live card's Preview and Code: the editor's Code mode (its CODE_LOGIC) opens the part this screen is
        case 'codeMode': {
            const value = valueOf(payload);
            if (editor && (value === 'code' || value === 'preview')) editor.set({ codeMode: value });
            draw();
            return;
        }
        case 'deselect': deselect(); return;
        case 'canvas': deselect(); return;
        // Space pressed and released on the canvas, whose own bindings set its hand: the inspector's shield lets presses through meanwhile
        case 'hand':
            if (holder) holder.toggleAttribute('data-hand', payload === 'on');
            // The Move tool keeps the hand when Space is let go
            if (payload !== 'on' && shell.tool && shell.tool() === 'move') pageWrite({ hand: true });
            return;
        // The pointer over a part of the live card, with the Select or Place tool
        case 'pickHover':
            if (payload && typeof payload.path === 'string' && selectingTool()) {
                const tag = String(payload.component || '') + ' · ' + payload.path.slice(payload.path.lastIndexOf('.') + 1);
                if (!marks.hovered || marks.hovered.path !== payload.path) { marks.hovered = { path: payload.path, tag }; settle(); }
            }
            return;
        // The pointer over a drop zone of the live card, and a press or a drag let go there: the inspector places it
        case 'dropHover': if (dropping && typeof payload === 'string' && payload !== dropAt) { dropAt = payload; settle(); } return;
        case 'dropZone': if (dropping && payload && typeof payload.target === 'string' && shell.dropInto) shell.dropInto(payload); return;
        case 'navigated': followed(screenOf(payload)); return;
        // A press on a box of the Boxes layer selects its node
        case 'box': if (typeof payload === 'string' && shell.inspectPart) shell.inspectPart(payload); return;
        // The x-ray's presses: a container to show, a part to delete, a + to add into, a unit to open, a path to ask about
        case 'xrayFocus': xrayFocus = typeof payload === 'string' ? payload : ''; lastTiles = ''; settle(); return;
        case 'xrayRemove': if (typeof payload === 'string' && shell.removePart) shell.removePart(payload); return;
        case 'xrayAdd': if (payload && typeof payload.path === 'string' && shell.placeInto) shell.placeInto(payload.path, payload.key, payload.layout || 'column', payload.accepts); return;
        case 'xrayUnit': if (typeof payload === 'string' && payload !== '' && shell.openUnit) shell.openUnit(payload); return;
        case 'xrayAsk': if (typeof payload === 'string' && shell.ask) shell.ask(payload, payload); return;
        case 'add': {
            const added = freeName('home');
            if (await change({ action: 'add', name: added })) choose(added);
            return;
        }
        case 'move': {
            if (!payload || typeof payload.key !== 'string' || typeof payload.to !== 'string') return;
            const column = Number(payload.to.slice(1));
            const index = Number(payload.index);
            if (!Number.isInteger(column) || !Number.isInteger(index)) return;
            await reorder(movedTo(payload.key, index * columns + column));
            return;
        }
        case 'view': {
            if (!payload || ![payload.x, payload.y, payload.zoom].every(Number.isFinite)) return;
            Object.assign(view, { x: payload.x, y: payload.y, zoom: payload.zoom });
            fitted = false;
            keepView();
            viewInAddress();
            shell.canvas.showZoom(view.zoom, 'base');
            settle();
            followView();
            return;
        }
        default: if (name.startsWith('menu')) await onMenu(name, payload);
    }
}

/** What the script hears from the editor's Screens panel */
async function onHeard(name, payload) {
    switch (name) {
        case 'screenGo': if (typeof payload === 'string') press(payload); return;
        case 'screenNew': typedNew = String(valueOf(payload) || '').trim(); return;
        case 'screenRenameText': typedRename = String(valueOf(payload) || '').trim(); return;
        case 'screenAdd': {
            const name = typedNew;
            if (!NAME.test(name)) { says(T['screens.nameRule']); return; }
            if (await change({ action: 'add', name })) { typedNew = ''; editor.set({ screenNew: '' }); press(name); }
            return;
        }
        case 'screenRename': {
            const to = typedRename;
            if (!current || to === current) return;
            if (!NAME.test(to)) { says(T['screens.nameRule']); return; }
            const from = current;
            current = to;
            if (selected === from) selected = to;
            if (await change({ action: 'rename', name: from, to })) choose(to);
            else { current = from; if (selected === to) selected = from; show(); }
            return;
        }
        case 'screenCopy': {
            if (!current) return;
            const to = freeName(current + '-copy');
            if (await change({ action: 'copy', name: current, to })) press(to);
            return;
        }
        case 'screenHome': if (current) await change({ action: 'home', name: current }); return;
        case 'screenColumns': {
            const chosen = Number(valueOf(payload));
            if (!columnsFit(chosen) || chosen === columns) return;
            columns = chosen;
            try { localStorage.setItem(COLUMNS_KEY, String(chosen)); } catch { /* not kept: this page still uses it */ }
            show();
            draw();
            return;
        }
        case 'screenNamesBelow': {
            const chosen = Number(valueOf(payload));
            if (!(chosen >= NAMES_BELOW_RANGE[0] && chosen <= NAMES_BELOW_RANGE[1]) || chosen === namesChosen) return;
            namesChosen = chosen;
            try { localStorage.setItem(NAMES_KEY, String(chosen)); } catch { /* not kept: this page still uses it */ }
            show();
            settle();
            return;
        }
        case 'screenDelete': {
            // The question is the board's dialog: a browser may not show confirm
            if (current && await mountPage()) openMenu(current, true);
            return;
        }
    }
}

/** Every element matching a selector below a root, through the shadow roots */
function deepAll(root, selector, out = []) {
    for (const element of root.querySelectorAll(selector)) out.push(element);
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot) deepAll(element.shadowRoot, selector, out);
    return out;
}

/**
 * The live app on its card: the element the app host attached it to (the live embeddedApp's '.app') and its screen;
 * null while the editor is away or no card is live
 */
function liveApp() {
    if (!holder || !current || !shell.editing()) return null;
    for (const embedded of deepAll(holder, 'ui-embedded-app')) {
        const element = embedded.shadowRoot && embedded.shadowRoot.querySelector('.frame[data-own-gestures="all"] > .app');
        if (element && element.offsetWidth > 0) return { element, screen: current };
    }
    return null;
}

/**
 * The cards in the page, for the views' layers: each screen's name, the element its app shows in (the embeddedApp's
 * '.app' while an app is mounted there, else its frame), and whether it is the live app. A card is known by its place
 * on the board: the script reads no state of the page's components
 */
function cards() {
    const canvas = holder && shell.editing() ? deepFind(holder, 'ui-viewport') : null;
    const world = canvas && canvas.shadowRoot ? canvas.shadowRoot.querySelector('.world') : null;
    if (!world) return [];
    const origin = world.getBoundingClientRect();
    const zoom = origin.width / (world.offsetWidth || 1) || view.zoom;
    const found = [];
    for (const embedded of deepAll(holder, 'ui-embedded-app')) {
        const frame = embedded.shadowRoot && embedded.shadowRoot.querySelector('.frame');
        if (!frame || frame.offsetWidth === 0) continue;
        const box = frame.getBoundingClientRect();
        const x = (box.left + box.width / 2 - origin.left) / zoom;
        const y = (box.top + box.height / 2 - origin.top) / zoom;
        let name = null;
        for (const [candidate, place] of places) if (x >= place.x && x <= place.x + place.width && y >= place.y && y <= place.y + place.height) name = candidate;
        if (name === null || found.some((card) => card.name === name)) continue;
        const app = frame.querySelector('.app');
        found.push({ name, element: app && app.offsetWidth > 0 ? app : frame, live: frame.dataset.ownGestures === 'all' });
    }
    return found;
}

/** Moves the board by a drag of the hand over the live app, which the canvas leaves to the app */
function panBy(dx, dy) {
    if (!page || !(Number.isFinite(dx) && Number.isFinite(dy))) return;
    Object.assign(view, { x: view.x + dx, y: view.y + dy });
    fitted = false;
    pageWrite({ view: { ...view } });
    keepView();
    viewInAddress();
    settle();
}

/** What /assets/views.js and /assets/inspect.js ask of the screens */
window.magneticScreens = { choose: (name) => choose(name), current: () => current, redraw: () => draw(), liveApp, cards, panBy, settle: () => settle(), markSelected, placing };

if (shell && editor && host) {
    editor.onHeard((name, payload) => void onHeard(name, payload));
    editor.onReady(() => show());
    shell.page(SCREENS_APP, { mounted: boardMounted, disposed: boardDisposed });
    shell.canvas.base({ zoomIn: () => pageCommand('zoomIn'), zoomOut: () => pageCommand('zoomOut'), zoomReset: () => pageCommand('zoomReset'), fit: () => fit() });
    // A new frame size (Desktop follows the stage area) draws the board again; a view that is still the fit fits again once the cards are measured
    shell.canvas.onSize(() => { refit = refit || fitted; draw(); });
    // The editor's panels moved: what they cover goes to the canvas, and a view that is still the board's fit fits again
    shell.canvas.onArea(() => {
        pageWrite({ inset: insetOf() });
        if (fitted) fit();
    });
    addEventListener('resize', () => { pageWrite({ inset: insetOf() }); settle(); });
    shell.onEscape(() => deselect());
    // The Move tool pans with every press (the canvas's hand); leaving Select or Place lets the hovered part go
    if (shell.onTool) shell.onTool((tool) => {
        if (page) pageWrite({ hand: tool === 'move' });
        if (tool !== 'select' && tool !== 'place') marks.hovered = null;
        lastTiles = '';
        settle();
    });
    shell.onZoomIn(zoomPick);
    shell.address.onChange((address) => addressMoved(address));
    // Code mode entered or left in the editor (its Preview button too): the live card's switch shows it
    if (editor) editor.onChange((change) => { if (change.path === '$.data.code.codeMode') draw(); });
    // A new document: the list again. A screen just added or renamed was chosen before the live app had the document
    // that holds it, so the app could not go there and stayed where it was: it is sent there now
    new MutationObserver(() => {
        const next = document.body.dataset.revision || '';
        if (next === revision) return;
        revision = next;
        void load().then(() => { if (shell.editing() && current && routeScreen() !== current && host && host.navigate) host.navigate(current); });
    }).observe(document.body, { attributes: true, attributeFilter: ['data-revision'] });
    void load().then(() => placeLive(shell.editing()));
}
`;
