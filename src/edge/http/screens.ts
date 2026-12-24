import { SCREENS_APP, SCREENS_KEYS } from '../screens/ScreensPage.js';

/**
 * `/assets/screens.js`: what the screens board still needs of the window, after `/assets/shell.js` and
 * `/assets/inspect.js`, until the shell goes (docs/design/editor-all-stateui.md, 6i).
 *
 * The board is Magnetic's page `magnetic-screens`, which draws and changes the screens through its own logic (its
 * `BOARD_LOGIC`, bound by the editor's `BOARD_BOUND`): the cards, the names, the menu, the Screens panel's asks, the
 * screens writes, the view kept on the server, the address it asks for. This script only carries what the page cannot
 * read or do itself yet, through the editor's fields:
 *
 * - **In:** the screens listed from the document the live view holds (`boardList`, read again with every new document),
 *   the frame's size (`boardFrame`), what the editor's panels leave free and where a card fits (`boardArea`,
 *   `boardInset`), the address at the start and on Back and Forward (`boardAddress`), whether the editor shows
 *   (`boardEditing`), and what the inspector asks of the live card (`boardMark`, `boardDropping`, `boardPan`).
 * - **Out:** the address the board asks for (`boardGo`), its zoom on the editor's zoom control (`boardZoom`), the live
 *   app sent to the screen worked on (`screenName`), the inspector's presses on the live card (`boardRelay`), the hand
 *   letting presses through the inspector's shield (`boardHand`, `data-hand`), and the editor's zoom running the canvas.
 * - **Without the editor** the live app fills the window, attached in `#alone`.
 * - `window.magneticScreens` answers the inspector and the tests: the live app's element, the cards' elements (by the
 *   places the board reckons, `boardPlaces`), and the screen worked on.
 */
export const SCREENS_JS = String.raw`const shell = window.magneticShell;
const host = window.stateuiHost;
const editor = shell ? shell.editor : null;
const appId = document.body.dataset.appId;
const SCREENS_APP = ${JSON.stringify(SCREENS_APP)};
const CANVAS_KEY = ${JSON.stringify(SCREENS_KEYS.canvas)};
const alone = document.getElementById('alone');
/** The board page's element and panel while it is mounted, and the state path of its canvas */
let holder = null;
let page = null;
let revision = document.body.dataset.revision || '';
/** The live app in the window, without the editor */
let aloneApp = null;

function state() { return editor ? editor.state : {}; }
function current() { return state().screenName || null; }
function stamp(value) { return { ...value, at: Date.now() }; }

function routeScreen() {
    const snapshot = host && host.snapshot ? host.snapshot() : undefined;
    const route = snapshot && snapshot.route;
    return route && typeof route.screen === 'string' ? route.screen : null;
}

/** The screens from the document the live view holds (/assets/reads.js), and the app's revision it was read at */
async function load() {
    try {
        const answer = await window.magneticReads.screens();
        if (!answer) return;
        shell.revised(answer.revision, true);
        editor.set({ boardList: { screens: Array.isArray(answer.screens) ? answer.screens : [], start: typeof answer.start === 'string' ? answer.start : null, revision: answer.revision } });
    } catch { /* offline: the board keeps what it had */ }
}

/** What the editor's panels cover of the canvas, and where a card fits */
function areas() {
    const free = shell.canvas.freeArea();
    editor.set({
        boardArea: { free, stage: shell.canvas.stageArea() },
        boardInset: { top: free.top, left: free.left, right: Math.max(0, innerWidth - free.left - free.width), bottom: Math.max(0, innerHeight - free.top - free.height) }
    });
}
function frame() {
    const [width, height] = shell.canvas.size();
    editor.set({ boardFrame: { frame: width + 'x' + height, turned: false } });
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
function pageCommand(command) {
    if (page && page.canvas) page.panel.command(page.canvas, command);
}

/** The live app in the window without the editor, or on its card with it */
function placeLive(editing) {
    editor.set({ boardEditing: editing });
    if (editing) {
        if (aloneApp) { aloneApp.dispose(); aloneApp = null; }
        return;
    }
    if (!host || !host.apps) return;
    void host.apps.open({ app: appId, live: true }).then((opened) => {
        if (shell.editing() || aloneApp) return;
        aloneApp = opened.attach({
            element: alone,
            ...(current() && { screen: current() }),
            onRaised: () => undefined,
            onNavigate: (screen) => editor.set({ boardAsk: stamp({ ask: 'go', value: screen }) })
        });
    }, () => undefined);
}

/** A press of the inspector's on the live card, which the inspector does until it is the editor's logic (6i) */
function relayed(relay) {
    if (!relay || typeof relay !== 'object') return;
    const value = relay.value;
    switch (relay.kind) {
        case 'box': if (typeof value === 'string' && shell.inspectPart) shell.inspectPart(value); return;
        case 'xrayRemove': if (typeof value === 'string' && shell.removePart) shell.removePart(value); return;
        case 'xrayAdd': if (value && typeof value.path === 'string' && shell.placeInto) shell.placeInto(value.path, value.key, value.layout || 'column', value.accepts); return;
        case 'xrayUnit': if (typeof value === 'string' && value !== '' && shell.openUnit) shell.openUnit(value); return;
        case 'xrayAsk': if (typeof value === 'string' && shell.ask) shell.ask(value, value); return;
        case 'dropZone': if (value && typeof value.target === 'string' && shell.dropInto) shell.dropInto({ ...value, at: relay.point }); return;
    }
}

/** Every element matching a selector below a root, through the shadow roots */
function deepAll(root, selector, out = []) {
    for (const element of root.querySelectorAll(selector)) out.push(element);
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot) deepAll(element.shadowRoot, selector, out);
    return out;
}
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

/** The live app on its card: the element the app host attached it to and its screen; null while none is live */
function liveApp() {
    if (!holder || !current() || !shell.editing()) return null;
    for (const embedded of deepAll(holder, 'ui-embedded-app')) {
        const element = embedded.shadowRoot && embedded.shadowRoot.querySelector('.frame[data-own-gestures="all"] > .app');
        if (element && element.offsetWidth > 0) return { element, screen: current() };
    }
    return null;
}

/**
 * The cards in the page, for the views' layers: each screen's name, the element its app shows in (its '.app' while an
 * app is mounted there, else its frame), and whether it is the live app. A card is known by its place on the board,
 * which the board reckons (boardPlaces)
 */
function cards() {
    const canvas = holder && shell.editing() ? deepFind(holder, 'ui-viewport') : null;
    const world = canvas && canvas.shadowRoot ? canvas.shadowRoot.querySelector('.world') : null;
    if (!world) return [];
    const origin = world.getBoundingClientRect();
    const zoom = origin.width / (world.offsetWidth || 1) || 1;
    const places = Object.entries(state().boardPlaces || {});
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

/** What /assets/inspect.js and the views ask of the screens */
window.magneticScreens = {
    choose: (name) => editor.set({ boardAsk: stamp({ ask: 'go', value: name }) }),
    current,
    liveApp,
    cards,
    panBy: (dx, dy) => { if (Number.isFinite(dx) && Number.isFinite(dy)) editor.set({ boardPan: stamp({ dx, dy }) }); },
    settle: () => undefined,
    markSelected: (selection) => editor.set({ boardMark: selection && typeof selection.path === 'string' ? { path: selection.path, tag: String(selection.tag || '') } : null }),
    placing: (what) => editor.set({ boardDropping: what && (what.kind === 'part' || what.kind === 'records') ? { kind: what.kind, ...(typeof what.move === 'string' ? { move: what.move } : {}) } : null })
};

if (shell && editor && host) {
    const address = shell.address.now();
    editor.set({ boardAddress: stamp({ screen: address.screen, view: address.view, move: false }) });
    frame();
    areas();
    shell.page(SCREENS_APP, {
        mounted: (panel, element, doc) => { holder = element; page = { panel, canvas: doc ? keyPath(doc, CANVAS_KEY) : null }; },
        disposed: () => { holder = null; page = null; }
    });
    shell.canvas.base({ zoomIn: () => pageCommand('zoomIn'), zoomOut: () => pageCommand('zoomOut'), zoomReset: () => pageCommand('zoomReset'), fit: () => editor.set({ boardAsk: stamp({ ask: 'fit' }) }) });
    shell.canvas.onSize(frame);
    shell.canvas.onArea(areas);
    addEventListener('resize', areas);
    shell.onZoomIn(() => state().boardPick || current());
    shell.address.onChange((moved) => editor.set({ boardAddress: stamp({ screen: moved.screen, view: moved.view, move: true }) }));
    editor.onChange((change) => {
        const value = change.value;
        switch (change.path) {
            case '$.data.screensPanel.boardGo': {
                if (!value || typeof value !== 'object') return;
                const { push, at, ...moved } = value;
                shell.address.go(moved, { push: push === true });
                return;
            }
            case '$.data.screensPanel.boardZoom': if (typeof value === 'number') shell.canvas.showZoom(value, 'base'); return;
            case '$.data.screensPanel.screenName': if (value && shell.editing() && routeScreen() !== value && host.navigate) host.navigate(value); return;
            case '$.data.choices.noScreens': shell.noScreens(value === true); return;
            case '$.data.screensPanel.boardRelay': relayed(value); return;
            case '$.data.screensPanel.boardHand': if (holder) holder.toggleAttribute('data-hand', value === true); return;
        }
    });
    // A new document: the list again, and the live app sent to the screen worked on once its document holds it
    new MutationObserver(() => {
        const next = document.body.dataset.revision || '';
        if (next === revision) return;
        revision = next;
        void load().then(() => { const name = current(); if (shell.editing() && name && routeScreen() !== name && host.navigate) host.navigate(name); });
    }).observe(document.body, { attributes: true, attributeFilter: ['data-revision'] });
    void load().then(() => placeLive(shell.editing()));
}
`;
