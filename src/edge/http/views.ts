import { LANGUAGE_CODE } from '@punyts/stateui-app/core';
import { LOCALE, LOCALE_APP, LOCALE_HEARING, LOCALE_LANGUAGES, LOCALE_PAGE_ROWS } from '../locale/LocalePage.js';
import { LOCALE_FIELDS_JS } from '../locale/localeFields.js';
import { LOGIC, LOGIC_APP, LOGIC_HEARING } from '../logic/LogicPage.js';
import { SCREENS_APP } from '../screens/ScreensPage.js';
import { METHODS } from '../stores/connections.js';
import { FIELD_TYPES, SIDE, SIDE_APP, SIDE_BLANK, SIDE_FIELDS, SIDE_HEARING } from '../side/SidePage.js';
import { STATENET, STATENET_APP, STATENET_HEARING } from '../statenet/StatenetPage.js';
import { THEME, THEME_APP, THEME_DEFAULT_PRESET, THEME_HEARING, themePresetChoices } from '../theme/ThemePage.js';
import { SCRIPT_TEXTS } from './text.js';
import { HEARING_JS, hearingJs } from './raised.js';
import { COMMANDS_TEXT_JS } from './pressActions.js';
import { RECORD_LABEL_JS } from '../side/recordLabel.js';
import { LOGIC_FORMS_JS } from './logicForms.js';
import { COMPUTED_VALUE_JS } from './computedValue.js';
import { unitStep } from './history.js';
import { LOGIC_FUNCTION_NAMES } from '@punyts/stateui-app/core';

/**
 * `/assets/views.js`: the editor's views (docs/design/magnetic-show-views.md), after `/assets/shell.js`,
 * `/assets/inspect.js` and `/assets/screens.js`.
 *
 * The view selector at the top right (heard as `view` from the editor app) picks what the canvas shows, kept per app in this
 * browser:
 *
 * - **Screens**: the board of screens, with the rail's tools. The rail's layers draw on every screen card, each in a
 *   layer that follows its card (`magneticScreens.cards`) and scales with the canvas: Layout is an x-ray of the
 *   screen's structure over the app dimmed, one container at a time, its children a list with a + that opens the
 *   library aimed at it (docs/design/editor-layout-xray.md); Data lists the state paths the screen reads and writes down its right edge, `$.external` ones as from
 *   outside; Logic marks the nodes with handlers, lists the app's units that touch the screen down its left edge,
 *   each marked Server or Browser, and draws an arrow to each screen it leads to.
 * - **Statenet**: the owner's tree by state path from `GET /edit/<id>/views/graph`, shown by Magnetic's page
 *   `magnetic-statenet` (`src/statenet/StatenetPage.ts`), which the editor places on its stage: a canvas that pans and zooms, with its
 *   branches on its right and left sides, every part with what the app does not use lying flat, and one level below a
 *   part. The editor's zoom runs the canvas's commands while it shows. Pressing a node opens its editor at the side:
 *   a dataset's records, a model's fields, a path of the state, a module's unit, a connection and its endpoints (for
 *   those who manage connections). A + on a branch or a part opens a form that makes what it holds and puts it to use
 *   in the app.
 * - **Theme**: the app's themes, and the chosen one as a specimen per mode above its tokens, each token's value for
 *   all modes and in each mode, edited in place. A theme other apps use asks first: edit it for all of them, or clone
 *   it for this app.
 * - **Logic**: the app's units in two lanes, Server and Browser, in the order they run: a machine as its states and
 *   transitions, a rule as when and do, a table and a compute by their inputs and outputs. Each is edited as JSON at
 *   the side, moved to the other lane or deleted; New makes one. The screens' handlers, which run in the browser, are
 *   listed below.
 * - **Locale**: the app's languages, each with how many of its texts are translated (the default marked Default), with
 *   Add a language (held by the page until its first translation) and Remove (after a confirm), the default language
 *   (the language the app's texts are written in, chosen among those with no translations), and the texts, each
 *   with its translation in the language picked to translate into, typed in place and saved when left or after a pause, filtered by
 *   where it is and to the missing ones, a hundred at a time; a line says how many translations name texts that are
 *   gone, with Remove them, and how many linked texts follow their data. Show the app in picks a language (the default,
 *   the app's and the library's) that Show on the board shows the board's live app in (`magneticShell.showIn`) and Open
 *   the run page opens the app's own page in (`/apps/<id>?locale=<code>`).
 *
 * Every change goes through the person's own tools on the server (`POST /edit/<id>/views/<what>`), as the agent's do;
 * a refusal shows the tool's message, and a change elsewhere meanwhile a sentence of the page's. The views' text is `T` (the page's texts), and the agent's next request is told
 * about the view shown (`magneticShell.contextOf`).
 */
/**
 * The views' layers on the screen cards, each in its app's own pixels, following the card and scaled as the canvas
 * scales it: part of `/assets/layers.css`, which the shell links into the board page's shadow root, where they are drawn
 */
export const VIEWS_LAYERS_CSS = [
    '.views-layer { position: absolute; inset: 0; z-index: 2; pointer-events: none; overflow: hidden; }',
    '.views-layer[hidden] { display: none; }',
    '.tile-layer { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: none; font: calc(12px / var(--zoom, 1)) system-ui, sans-serif; }',
    '.tile-layer .xdim { position: absolute; inset: 0; background: rgba(12, 12, 20, .55); } .tile-layer .xdim.layout { background: var(--paper, #14141b); }',
    '.tile-layer .xbox { position: absolute; box-sizing: border-box; overflow: hidden; border: calc(1px / var(--zoom, 1)) solid rgba(124, 77, 255, .45); pointer-events: auto; cursor: pointer; }',
    '.tile-layer .xbox.holds { border: calc(1.5px / var(--zoom, 1)) dashed #7c4dff; }',
    '.tile-layer .xbox.hot { border: calc(2px / var(--zoom, 1)) solid #9b7bff; background: rgba(124, 77, 255, .08); }',
    '.tile-layer .xtag { position: absolute; left: 0; top: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0 calc(4px / var(--zoom, 1)); background: #7c4dff; color: #fff; font-size: calc(10px / var(--zoom, 1)); line-height: 1.5; border-bottom-right-radius: calc(4px / var(--zoom, 1)); display: none; z-index: 1; }',
    '.tile-layer .xbox.holds > .xtag, .tile-layer .xbox.hot > .xtag { display: block; } .tile-layer .xbox.hot > .xtag { background: #9b7bff; z-index: 2; }',
    '.tile-layer .xpad, .tile-layer .xgap { position: absolute; pointer-events: none; display: none; }',
    '.tile-layer .xpad { box-shadow: 0 0 0 100vmax rgba(110, 200, 120, .28); }',
    '.tile-layer .xgap { background: repeating-linear-gradient(45deg, rgba(124, 77, 255, .35) 0 calc(3px / var(--zoom, 1)), transparent 0 calc(6px / var(--zoom, 1))); }',
    '.tile-layer .xbox.hot > .xpad, .tile-layer .xbox.around > .xpad, .tile-layer .xbox.hot > .xgap, .tile-layer .xbox.around > .xgap { display: block; }',
    '.tile-layer .xreal { position: absolute; border: calc(1.5px / var(--zoom, 1)) dashed #7c4dff; border-radius: calc(4px / var(--zoom, 1)); }',
    '.tile-layer .xray { position: absolute; box-sizing: border-box; display: flex; flex-direction: column; gap: calc(6px / var(--zoom, 1)); padding: calc(8px / var(--zoom, 1)); border: calc(1.5px / var(--zoom, 1)) solid #7c4dff; border-radius: calc(8px / var(--zoom, 1)); background: color-mix(in srgb, var(--paper, #1b1b22) 92%, transparent); color: var(--ink, #eee); overflow: auto; pointer-events: auto; }',
    '.tile-layer .xcrumbs { display: flex; flex-wrap: wrap; align-items: center; gap: calc(2px / var(--zoom, 1)); flex: none; }',
    '.tile-layer .xcrumb { border: 0; background: none; color: #9b7bff; font: inherit; padding: 0 calc(4px / var(--zoom, 1)); cursor: pointer; } .tile-layer .xcrumb.now { color: inherit; font-weight: 600; cursor: default; } .tile-layer .xcrumb:not(.now)::after { content: " ›"; opacity: .6; }',
    '.tile-layer .xflow { flex: 1 1 auto; display: flex; gap: calc(6px / var(--zoom, 1)); min-height: 0; } .tile-layer .xflow.down { flex-direction: column; } .tile-layer .xflow.across { flex-direction: row; } .tile-layer .xflow.grid { flex-flow: row wrap; }',
    '.tile-layer .xflow > * { flex: 1 1 0; min-width: 0; } .tile-layer .xflow > .xrow { flex: none; }',
    '.tile-layer .xcard { display: flex; flex-direction: column; gap: calc(3px / var(--zoom, 1)); padding: calc(6px / var(--zoom, 1)); border: calc(1.5px / var(--zoom, 1)) dashed #7c4dff; border-radius: calc(6px / var(--zoom, 1)); min-height: 0; overflow: auto; }',
    '.tile-layer .xlist { display: flex; flex-direction: column; gap: calc(2px / var(--zoom, 1)); }',
    '.tile-layer .xcard > .xline:first-child, .tile-layer .xtop { padding-bottom: calc(3px / var(--zoom, 1)); border-bottom: calc(1px / var(--zoom, 1)) solid color-mix(in srgb, #7c4dff 45%, transparent); }',
    '.tile-layer .xbody { display: flex; flex-direction: column; align-items: flex-start; gap: calc(3px / var(--zoom, 1)); margin-left: calc(6px / var(--zoom, 1)); padding-left: calc(8px / var(--zoom, 1)); border-left: calc(2px / var(--zoom, 1)) solid color-mix(in srgb, #7c4dff 35%, transparent); } .tile-layer .xbody > .xlist, .tile-layer .xbody > .xlines { align-self: stretch; }',
    '.tile-layer .xhead, .tile-layer .xrow { display: flex; align-items: center; gap: calc(6px / var(--zoom, 1)); width: 100%; box-sizing: border-box; padding: calc(3px / var(--zoom, 1)) calc(6px / var(--zoom, 1)); border: 0; border-radius: calc(4px / var(--zoom, 1)); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }',
    '.tile-layer .xhead { color: #9b7bff; font-weight: 600; } .tile-layer .xrow { background: color-mix(in srgb, currentColor 6%, transparent); }',
    '.tile-layer .xhead:hover, .tile-layer .xrow:hover { background: color-mix(in srgb, #7c4dff 22%, transparent); }',
    '.tile-layer .xhead span, .tile-layer .xrow span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .tile-layer .xhead em, .tile-layer .xrow em { font-style: normal; opacity: .6; font-weight: 400; } .tile-layer .xhead b, .tile-layer .xrow b { margin-left: auto; }',
    '.tile-layer .xadd { align-self: flex-start; flex: none; display: inline-flex; align-items: center; justify-content: center; width: calc(22px / var(--zoom, 1)); height: calc(22px / var(--zoom, 1)); padding: 0; border: calc(1px / var(--zoom, 1)) dashed #7c4dff; border-radius: 999px; background: none; color: #9b7bff; font: inherit; font-weight: 600; cursor: pointer; }',
    '.tile-layer .xpart { display: flex; flex-direction: column; flex: none; border-radius: calc(4px / var(--zoom, 1)); background: color-mix(in srgb, currentColor 6%, transparent); } .tile-layer .xpart > .xrow { background: none; } .tile-layer .xpart.dim { opacity: .5; }',
    '.tile-layer .xlines { display: flex; flex-direction: column; gap: calc(1px / var(--zoom, 1)); padding: 0 calc(6px / var(--zoom, 1)) calc(4px / var(--zoom, 1)) calc(14px / var(--zoom, 1)); font-size: .9em; opacity: .85; } .tile-layer .xlines span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    '.tile-layer .xray.logic .xlines { color: #ffb74d; } .tile-layer .xray.data .xlines { color: #4fc3f7; } .tile-layer .xpart.dim .xlines { color: inherit; font-style: italic; }',
    '.tile-layer .xunit { align-self: flex-start; border: 0; padding: 0; background: none; color: inherit; font: inherit; text-decoration: underline; cursor: pointer; }',
    '.tile-layer .xempty { opacity: .6; font-style: italic; padding: calc(6px / var(--zoom, 1)); }',
    '.tile-layer .xline { display: flex; align-items: center; gap: calc(2px / var(--zoom, 1)); min-width: 0; } .tile-layer .xline > .xrow, .tile-layer .xline > .xhead, .tile-layer .xline > .xcrumbs { flex: 1 1 auto; min-width: 0; } .tile-layer .xflow > .xline { flex: none; }',
    '.tile-layer .xtools { display: inline-flex; flex: none; gap: calc(2px / var(--zoom, 1)); opacity: 0; } .tile-layer .xline:hover > .xtools, .tile-layer .xline:focus-within > .xtools, .tile-layer .xtop > .xtools { opacity: 1; }',
    '.tile-layer .xtool { display: inline-flex; align-items: center; justify-content: center; width: calc(20px / var(--zoom, 1)); height: calc(20px / var(--zoom, 1)); padding: 0; border: 0; border-radius: calc(4px / var(--zoom, 1)); background: none; color: inherit; font: inherit; cursor: pointer; } .tile-layer .xtool:hover { background: color-mix(in srgb, #7c4dff 30%, transparent); } .tile-layer .xtool.remove:hover { background: #c62828; color: #fff; }',
    '.tile-layer .xadd:hover { background: #7c4dff; color: #fff; border-style: solid; } .tile-layer .xadd svg { display: block; width: 50%; height: 50%; fill: none; }',
    '.tile-layer .side { position: absolute; top: 0; display: flex; flex-direction: column; gap: calc(6px / var(--zoom, 1)); width: calc(220px / var(--zoom, 1)); pointer-events: auto; }',
    '.tile-layer .side.right { left: calc(100% + 12px / var(--zoom, 1)); } .tile-layer .side.left { right: calc(100% + 12px / var(--zoom, 1)); align-items: flex-end; }',
    '.tile-layer .chip { display: block; max-width: 100%; box-sizing: border-box; padding: calc(3px / var(--zoom, 1)) calc(8px / var(--zoom, 1)); border-radius: calc(999px / var(--zoom, 1)); background: var(--paper, #fff); border: calc(1px / var(--zoom, 1)) solid var(--line, #ccc); color: var(--ink, #111); font: inherit; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }',
    '.tile-layer .chip.outside { border-style: dashed; } .tile-layer .chip.data { border-color: #00897b; } .tile-layer .chip.unit { border-color: #f57c00; }',
    '.tile-layer .chip em { font-style: normal; opacity: .7; margin-left: .4em; }',
    '.leads { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }',
    '.leads path { fill: none; stroke: #f57c00; stroke-width: 3px; }'
].join('\n');

export const VIEWS_JS = String.raw`${SCRIPT_TEXTS}(function views() {
${HEARING_JS}${COMMANDS_TEXT_JS}${LOCALE_FIELDS_JS}${RECORD_LABEL_JS}${LOGIC_FORMS_JS}${COMPUTED_VALUE_JS}${unitStep.toString()}
/** The functions a logic expression may call by name: the fixed library and the logic engine's lookup */
const EXPRESSION_FUNCTIONS = ${JSON.stringify(LOGIC_FUNCTION_NAMES)};
const NET_OWN = ${JSON.stringify(STATENET.own)};
const SIDE_OWN = ${JSON.stringify(SIDE.own)};
const THEME_OWN = ${JSON.stringify(THEME.own)};
const LOGIC_OWN = ${JSON.stringify(LOGIC.own)};
const LOCALE_OWN = ${JSON.stringify(LOCALE.own)};
${hearingJs('netHearing', STATENET_HEARING)}${hearingJs('sideHearing', SIDE_HEARING)}${hearingJs('themeHearing', THEME_HEARING)}${hearingJs('logicHearing', LOGIC_HEARING)}${hearingJs('localeHearing', LOCALE_HEARING)}const shell = window.magneticShell;
const host = window.stateuiHost;
if (!shell) return;
const editor = shell.editor;
const appId = document.body.dataset.appId;
const base = '/edit/' + encodeURIComponent(appId) + '/views';
const VIEWS = ['screens', 'statenet', 'theme', 'logic', 'locale'];
/** The views shown by a page of Magnetic's in the area the panels leave, each with its own state and its table of what it hears */
const PAGE_VIEWS = ['theme', 'logic', 'locale'];
const PAGE_OWN = { theme: THEME_OWN, logic: LOGIC_OWN, locale: LOCALE_OWN };
const PAGE_HEARING = { theme: themeHearing, logic: logicHearing, locale: localeHearing };
const LAYERS = ['layout', 'data', 'logic', 'boxes'];
const VIEW_KEY = 'magnetic.editorView.' + appId;
const LAYERS_KEY = 'magnetic.layers';
const UNIT_KINDS = { machines: 'machine', rules: 'rule', tables: 'table', computes: 'compute', effects: 'effect' };
/** The side panel's fields with every section hidden, and the choices its forms offer (src/side/SidePage.ts) */
const SIDE_BLANK = ${JSON.stringify(SIDE_BLANK)};
/** The data path of each field of the side panel, in the namespace it belongs to (SIDE_FIELDS: title is $.data.part.title) */
const SIDE_FIELDS = ${JSON.stringify(SIDE_FIELDS)};
const SIDE_APP = ${JSON.stringify(SIDE_APP)};
/** The editor's canvas pages, by view: each a live embeddedApp first on its stage, shown by its hidden flag */
const PAGE_APPS = { screens: ${JSON.stringify(SCREENS_APP)}, statenet: ${JSON.stringify(STATENET_APP)}, theme: ${JSON.stringify(THEME_APP)}, logic: ${JSON.stringify(LOGIC_APP)}, locale: ${JSON.stringify(LOCALE_APP)} };
const PAGE_HIDDEN = { screens: 'boardHidden', statenet: 'statenetHidden', theme: 'themeHidden', logic: 'logicHidden', locale: 'localeHidden' };
const FIELD_TYPES = ${JSON.stringify(FIELD_TYPES)};
const METHODS = ${JSON.stringify(METHODS)};

function stored(key, fallback) { try { const value = localStorage.getItem(key); return value === null ? fallback : JSON.parse(value); } catch { return fallback; } }
function store(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be blocked */ } }

let view = VIEWS.includes(stored(VIEW_KEY, 'screens')) ? stored(VIEW_KEY, 'screens') : 'screens';
const layers = Object.assign({ layout: false, data: false, logic: false, boxes: false }, stored(LAYERS_KEY, {}));
// One layer at a time: of several stored on, the first stays
for (const name of LAYERS.filter((each) => layers[each]).slice(1)) layers[name] = false;

// ---- Elements ------------------------------------------------------------------------------------------------------


function element(tag, attributes, children) {
    const made = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes || {})) {
        if (value === undefined || value === null || value === false) continue;
        if (name === 'text') made.textContent = String(value);
        else if (name === 'onclick') made.addEventListener('click', value);
        else if (name === 'className') made.className = value;
        else made.setAttribute(name, value === true ? '' : String(value));
    }
    for (const child of children || []) if (child) made.append(child);
    return made;
}
/**
 * What the view says last: a change saved, or why it was refused. The page of the view shown shows it. A refusal stays
 * until the person closes it (dismiss), the next change is made, or the view changes; one closed is open again for the next
 */
let said = '';
/** The clearing of a Saved line still to come, which a newer line cancels: an earlier save's would clear a later one's */
let saidClear = 0;
function says(text, refused) {
    clearTimeout(saidClear);
    said = text || '';
    const fields = { status: refused ? '' : said, refusal: refused ? said : '', noRefusal: !refused || !said, refusalOpen: true };
    if (page) { pageWrite(fields); return; }
    netWrite({ ...fields, noStatus: refused || !said });
}
function unchoose() { if (chosenUnit !== null) { chosenUnit = null; drawLogic(); } }
function closeSide() {
    sideOpen = false;
    editor.set({ sideHidden: true });
    sideActs = {};
    unitOpen = null;
    unchoose();
    chosenBox = null;
    if (view === 'statenet') netWrite({ selected: '', inset: insetOf() });
}

async function getJson(path) {
    const response = await fetch(base + path);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || T['views.loadFailed']);
    return body;
}
/**
 * Whether a change writes the app itself, and so goes at the app's revision the page holds: a unit of the app's own
 * logic, a + of the tree that puts a part to use in the app (all but a new model), a theme taken into or out of use.
 * A theme's tokens, a module's unit, a dataset's records and a model's fields are parts with revisions of their own
 */
function writesApp(what, body) {
    if (what === 'locale') return true;
    if (what === 'logic') return body.module === undefined;
    if (what === 'add') return body.what !== 'model';
    if (what === 'theme') return body.action !== 'write' && body.action !== 'facet';
    return false;
}

/**
 * A change through the person's tools; the answer, or undefined after saying why it was refused. A change of the app
 * itself (writesApp) is made after the page's writes before it and carries the app's revision the page holds then
 * (magneticShell.write). A change refused because what it changes is at another revision now (the agent or another
 * window wrote it: 409) is not the person's mistake: what they see is read again (reread, or else the view's own
 * load), with the app's revision, and they are told so in their words, not the tool's, which are written for the agent
 */
function change(what, body, reread, step) {
    if (!writesApp(what, body)) return sendChange(what, body, reread, false, step);
    // A write whose answer was lost goes on to the shell (magneticShell.write), which asks the server once it is back
    return shell.write((revision) => sendChange(what, { ...body, revision }, reread, true, step)).catch(() => undefined);
}

/**
 * Said when the connection dropped while a change was sent: of the app, the shell then says Saved or Not saved once
 * the server can be read (onLostWrite), and this line says it too; else the server could not be reached. A write of the
 * app lets the fetch's TypeError reach the shell
 */
let lostSaid = false;
function connectionLost(error, ofApp) {
    if (!(error instanceof TypeError)) { says(T['views.refused'], true); return; }
    if (!ofApp) { says(T['views.unreachable'], true); return; }
    lostSaid = true;
    says(T['views.lost'], true);
    throw error;
}
shell.onLostWrite((saved) => {
    if (!lostSaid) return;
    lostSaid = false;
    says(T[saved ? 'views.saved' : 'views.notSaved'], !saved);
});

/** The errors of the last change refused, which a view may say in its own words */
let lastRefusal = [];
async function sendChange(what, body, reread, ofApp, step) {
    lastRefusal = [];
    says(T['views.saving']);
    try {
        const response = await fetch(base + '/' + what, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const answer = await response.json().catch(() => ({}));
        if (response.status === 409) {
            try { await (reread ? reread() : load()); } catch { /* what shows stays; the sentence says to try again */ }
            // The next try goes at the revision the app is at now; what the inspector shows of it is read again too
            if (ofApp) await shell.readRevision();
            says(T['views.changedElsewhere'], true);
            return undefined;
        }
        if (!response.ok) {
            lastRefusal = Array.isArray(answer.errors) ? answer.errors : [];
            const first = Array.isArray(answer.errors) ? answer.errors.find((error) => error && error.severity !== 'warning') || answer.errors[0] : undefined;
            // A refusal the server gives a reason for is said in the person's words
            if (answer.reason === 'themeTaken') { says(fill(T['views.themeTaken'], { name: answer.name }), true); return undefined; }
            says((first && first.message) || answer.message || T['views.refused'], true);
            return undefined;
        }
        // A logic save is the next step of the inspector's Undo, kept before the revision moves so the steps stay
        if (step && shell.keepLogicStep) shell.keepLogicStep(step, answer.appRevision);
        // The page's one revision of the app: the answer of a change that wrote the app has the one it left
        shell.revised(answer.appRevision);
        says(T['views.saved']);
        saidClear = setTimeout(() => says(''), 1500);
        return answer;
    } catch (error) { connectionLost(error, ofApp); return undefined; }
}
/** A typed value as JSON when it reads as JSON (a number, true, an object), else as the text typed */
function typed(text) { try { return JSON.parse(text); } catch { return text; } }
function shown(value) { return value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value); }

// ---- The view selector ---------------------------------------------------------------------------------------------

function contextOf() {
    if (view === 'theme') return ['theme'];
    if (view === 'statenet') return ['data'];
    if (view === 'logic') return ['logic'];
    if (view === 'locale') return ['locale'];
    // Boxes shows the layout as laid out: the agent is told the Layout context for it
    return ['screens', ...new Set(LAYERS.filter((name) => layers[name]).map((name) => (name === 'boxes' ? 'layout' : name)))];
}
shell.contextOf = contextOf;
shell.showView = (name) => setView(name);
/** The unit the Logic view opens at the side once it has read the logic (shell.openUnit) */
let unitToOpen = null;
shell.openUnit = (id) => {
    unitToOpen = id;
    if (view === 'logic' && logic) { openPendingUnit(); return; }
    setView('logic');
};
/** A logic unit set back or again by the inspector's Undo or Redo: the Logic view reads the logic again */
shell.logicReplayed = () => { if (view === 'logic') void loadLogic(); };

function showSelector() {
    editor.set({
        view,
        notScreensView: view !== 'screens',
        noBoard: PAGE_VIEWS.includes(view),
        layers: { ...layers },
        layerLook: Object.fromEntries(LAYERS.map((name) => [name, layers[name] ? 'solid' : 'ghost'])),
        layerTone: Object.fromEntries(LAYERS.map((name) => [name, layers[name] ? 'accent' : 'neutral']))
    });
    // The chat bar shows what the view sends the agent: the view, and in Screens each layer that is on
    const chips = [{ key: 'view', text: T['shell.view.' + view] }];
    if (view === 'screens') for (const name of LAYERS) if (layers[name]) chips.push({ key: name, text: T['shell.layer.' + name] });
    shell.showContext(chips);
}

/** Shows a view; led when a card of Statenet led there, so the page offers the way back */
function setView(name, led) {
    if (!VIEWS.includes(name)) return;
    // Leaving the Locale view saves what waits for its pause
    if (view === 'locale' && name !== 'locale') flushTranslations();
    fromGraph = Boolean(led && view === 'statenet' && PAGE_VIEWS.includes(name));
    if (name !== 'statenet') leaveGraph();
    if (!PAGE_VIEWS.includes(name)) leavePage();
    view = name;
    store(VIEW_KEY, view);
    document.body.dataset.view = view;
    editor.set(Object.fromEntries(VIEWS.map((each) => [PAGE_HIDDEN[each], each !== view])));
    showSelector();
    shell.appView(view !== 'screens');
    if (view === 'screens') {
        closeSide();
        void drawLayers();
        return;
    }
    shell.setTool('use');
    shell.showInspector(false);
    closeSide();
    says('');
    pageWrite({ noBack: !fromGraph });
    void load();
}

function load() {
    if (view === 'statenet') return loadGraph();
    if (view === 'theme') return loadTheme(chosenTheme);
    if (view === 'logic') return loadLogic();
    if (view === 'locale') return loadLocale();
    return Promise.resolve();
}

editor.onHeard((name, payload) => {
    const value = payload && typeof payload === 'object' && 'value' in payload ? payload.value : payload;
    // The selector echoes a view set from here: only a different view is a change
    if (name === 'view' && typeof value === 'string') { if (value !== view) setView(value); return; }
    const layer = /^layer(Layout|Data|Logic|Boxes)$/.exec(name);
    if (layer) {
        // One layer at a time: the one on turns off, another switches to it
        const key = layer[1].toLowerCase();
        const on = !layers[key];
        for (const name of LAYERS) layers[name] = false;
        layers[key] = on;
        store(LAYERS_KEY, layers);
        showSelector();
        void drawLayers();
    }
});
shell.onEscape(() => { if (view !== 'screens' && sideOpen) { closeSide(); return true; } return false; });

// ---- Statenet ------------------------------------------------------------------------------------------------------

/*
 * Statenet is Magnetic's page magnetic-statenet (src/statenet/StatenetPage.ts), which the editor places on its stage
 * and shows while the view does: a canvas that pans and zooms around the owner's tree. This script writes its $.data.statenet (the cards, the
 * links, the chosen card, the view and what the panels cover), acts on what it hears from it (STATENET_HEARING), and runs the commands of its canvas
 * (the node keyed canvas) for the editor's zoom
 */
const NET = '$.data.statenet';
/** Keeping where the person left the view waits this long after a pan or a zoom ends, so a run of them keeps one */
const NET_KEEP_MS = 500;
let netKeeping = 0;
let graph = null;
/** The mounted page: its panel, its element and the path of its canvas; null until the editor has it mounted */
let net = null;
/** Resolves once the editor has Statenet's page mounted */
let netArrived = () => undefined;
let netReady = new Promise((resolve) => { netArrived = resolve; });
/** Where the view is, written again to a page mounted again; null until the kept one is read */
let netLook = null;
/** The mount under way, so a second load waits for it */
let netMounting = null;
/** The view is fitted to the tree once its cards are placed, when the person kept no view of the app's Statenet */
let netFitted = false;
/** The nodes and links last written, so a reload that left the tree as it was writes nothing */
let netDrawn = '';
/** The card a press chose, with its box in the tree, to bring into view beside the panel it opens */
let chosenBox = null;

/** The state path of the node a key names in a document, as shell.js finds the editor's stage */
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
function netWrite(fields) {
    if (net) net.panel.write(ownWrites(NET_OWN, Object.entries(fields).map(([name, value]) => ({ path: NET + '.' + name, value }))));
}
function netCommand(command, value) {
    if (net && net.canvas) net.panel.command(net.canvas, command, value);
}
/** What covers the canvas, in pixels from each edge: the editor's panels, and the side panel when it is open */
function insetOf() {
    const free = shell.canvas.freeArea();
    const inset = { top: free.top, left: free.left, right: Math.max(0, innerWidth - free.left - free.width), bottom: Math.max(0, innerHeight - free.top - free.height) };
    const over = sideOpen && sideElement ? sideElement.getBoundingClientRect() : undefined;
    if (over && over.width > 0) {
        // Where the editor places it: across the window (a sheet along the bottom), or at one side. A person's copy of
        // the editor may place it at the left
        if (over.width >= innerWidth * 0.9) inset.bottom = Math.max(inset.bottom, innerHeight - over.top);
        else if (over.left + over.width / 2 > innerWidth / 2) inset.right = Math.max(inset.right, innerWidth - over.left);
        else inset.left = Math.max(inset.left, over.right);
    }
    return inset;
}
addEventListener('resize', () => { if (net) netWrite({ inset: insetOf() }); });

// The editor places Statenet's page; the shell hands it over once it is mounted, and each time it is mounted again
// (taken at the end of this script, once everything its script uses is there)
const takeNetPage = () => shell.page(PAGE_APPS.statenet, {
    mounted: (panel, element, doc) => {
        net = { panel, element, canvas: doc ? keyPath(doc, 'canvas') : null };
        element.addEventListener('stateui:raised', netHeard);
        element.addEventListener('focusout', reloadLeft);
        netDrawn = '';
        if (netLook) netWrite({ view: netLook, inset: insetOf(), selected: '' });
        netArrived();
        if (netLook && view === 'statenet') void loadGraph();
    },
    disposed: () => {
        if (net) { net.element.removeEventListener('stateui:raised', netHeard); net.element.removeEventListener('focusout', reloadLeft); }
        net = null;
        netReady = new Promise((resolve) => { netArrived = resolve; });
    }
});
/** True once a page is mounted; false, after saying so, when the editor has not mounted it in time */
function arrived(ready) {
    return Promise.race([ready.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 10000))]).then((done) => {
        if (!done) says(T['views.refused'], true);
        return done;
    });
}

/** Statenet's page, mounted, with the editor's zoom: the first time on the view the person left */
function enterGraph() {
    shell.canvas.drive({ zoomIn: () => netCommand('zoomIn'), zoomOut: () => netCommand('zoomOut'), zoomReset: () => netCommand('zoomReset'), fit: () => netCommand('fit') });
    if (netLook) {
        shell.canvas.showZoom(netLook.zoom);
        return net ? Promise.resolve(true) : arrived(netReady);
    }
    if (netMounting) return netMounting;
    netMounting = (async () => {
        try {
            // Where the person left the view is theirs on the server (GET kept), so it follows them to any browser
            const [ready, kept] = await Promise.all([
                net ? Promise.resolve(true) : arrived(netReady),
                getJson('/kept?view=statenet').then((answer) => answer.place, () => null)
            ]);
            if (!ready || view !== 'statenet') return false;
            const look = kept && typeof kept.x === 'number' && typeof kept.y === 'number' && typeof kept.zoom === 'number' ? { x: kept.x, y: kept.y, zoom: kept.zoom } : null;
            netFitted = look !== null;
            netLook = look || { x: 0, y: 0, zoom: 1 };
            netWrite({ view: netLook, inset: insetOf(), selected: '' });
            shell.canvas.showZoom(netLook.zoom);
            return true;
        } finally {
            netMounting = null;
        }
    })();
    return netMounting;
}
function leaveGraph() {
    chosenBox = null;
    shell.canvas.drive(null);
}

function netHeard(event) {
    const heard = netHearing.heard(event.detail);
    if (!heard) return;
    const { name, payload } = heard;
    const id = payload && typeof payload === 'object' && typeof payload.id === 'string' ? payload.id : typeof payload === 'string' ? payload : '';
    const box = payload && typeof payload === 'object' ? payload.box : undefined;
    switch (name) {
        // A press on the chosen card lets it go, as the panel's x, a press on the empty canvas and Escape do
        case 'select': if (id) choose(id, box); else closeSide(); return;
        case 'open': if (id) choose(id, box); return;
        case 'press': closeSide(); return;
        case 'dismiss': says(''); return;
        case 'add': {
            const node = graph && graph.nodes.find((each) => each.id === id);
            if (node && node.add) { chosenBox = null; void addUnder(node); }
            return;
        }
        case 'view':
            if (payload && typeof payload.zoom === 'number') {
                netLook = { x: payload.x, y: payload.y, zoom: payload.zoom };
                keepNetView({ ...netLook });
                shell.canvas.showZoom(payload.zoom);
            }
            return;
        case 'layout': if (!netFitted) { netFitted = true; netCommand('fit'); } return;
        default:
    }
}

/** Keeps where the person left the view, once a run of pans and zooms ends; a refusal only loses the place */
function keepNetView(place) {
    clearTimeout(netKeeping);
    netKeeping = setTimeout(() => {
        void fetch(base + '/kept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ view: 'statenet', place }) }).catch(() => undefined);
    }, NET_KEEP_MS);
}

/** A card was pressed: a part's editor opens beside it; the pill at the end of a branch shows all of its parts, or fewer */
function choose(id, box) {
    if (!graph) return;
    if (id.endsWith('#more')) {
        const branch = id.slice(0, -'#more'.length);
        if (graphOpened.has(branch)) graphOpened.delete(branch); else graphOpened.add(branch);
        netWrite({ selected: '' });
        drawGraph();
        return;
    }
    const node = graph.nodes.find((each) => each.id === id);
    if (!node) return;
    chosenBox = box && typeof box === 'object' ? { id, box } : null;
    if (node.kind === 'branch' || node.kind === 'owner') void sideShow(node.id, { title: node.label, ...notes('', '', node.id) });
    else void openNode(node);
}

function kindText(node) { return T['views.kind.' + node.kind] || node.kind; }
/** Where a namespace stands now: its revision, the node that orders it (and the epoch), and a write token holding it */
function whereText(node) {
    return [
        node.revision !== undefined ? fill(T['views.note.revision'], { revision: node.revision }) : '',
        node.authority ? fill(T['views.note.orderedBy'], { node: node.authority.node, epoch: node.authority.epoch }) : '',
        node.held ? T['views.note.held'] : '',
        node.overlaid ? T['views.note.overlaid'] : ''
    ].filter(Boolean).join(' · ');
}
function noteText(node) { return [kindNote(node), whereText(node)].filter(Boolean).join(' · '); }
function kindNote(node) {
    const unused = node.used ? '' : T['views.note.unused'];
    const joined = (text) => [text, unused].filter(Boolean).join(' · ');
    switch (node.kind) {
        case 'app': return node.current ? T['views.note.authority'] + (node.count ? ' · ' + fill(T['views.note.shared'], { count: node.count }) : '') : T['views.note.anotherApp'];
        case 'theme': return joined(node.isDefault ? T['views.note.defaultTheme'] : '');
        case 'binding': return '$.data.' + node.note;
        case 'personal': return fill(T['views.note.personal'], { model: node.note });
        case 'dataset': return joined(node.note ? fill(T['views.note.ofModel'], { model: node.note }) : '');
        case 'record': return '';
        case 'unit': return T['views.unit.' + (UNIT_KINDS[node.note] || '')] || node.note;
        case 'shared': return fill(T['views.note.sharedBy'], { name: node.note || T['views.note.anotherOwner'] });
        case 'otherApp': return fill(T['views.note.otherApp'], { path: node.note });
        case 'person': return T['views.note.person'];
        case 'instance': return fill(T['views.note.lastUsed'], { date: new Date(node.updatedAt).toLocaleDateString(document.documentElement.lang || undefined) });
        case 'endpoint': return node.missing ? fill(T['views.note.missing'], { connection: node.note }) : node.note;
        case 'function': return joined(fill(T['views.note.function'], { kind: T['views.fn.' + node.note] || node.note, runs: node.fn.runs.map((side) => T['views.fn.' + side] || side).join(', ') }));
        case 'library': return joined('');
        case 'model': case 'module': case 'component': case 'connection': case 'pattern': return joined(node.note);
        case 'index': return fill(T['views.note.entries'], { count: node.note });
        case 'token': return [fill(T['views.note.token'], { subject: node.note, date: new Date(node.token.until).toLocaleString(document.documentElement.lang || undefined) }), node.token.status === 'fenced' ? T['views.note.fenced'] : '', node.token.connected ? '' : T['views.note.away']].filter(Boolean).join(' · ');
        case 'overlay': return '';
        default: return node.note;
    }
}
/** The leaves below a part: the diagram wraps them in one block beside it */
const LEAVES = ['screen', 'binding', 'personal', 'state', 'record', 'field', 'unit', 'endpoint', 'shared', 'otherApp', 'instance'];

/** How many parts a branch shows that the app does not use, before a pill for the rest */
const UNUSED_SHOWN = 6;
/** The branches whose every part shows, this visit */
const graphOpened = new Set();
/** The parts made from a + of the tree this visit, drawn whether or not the app uses them */
const graphMade = new Set();

/**
 * The nodes drawn: every branch, each part the app uses, and the first UNUSED_SHOWN others of a branch (all of them
 * once the branch is opened). A part the app does not use is drawn without what it holds; its editor shows that. The
 * server's tree lists a parent before its children, so one pass decides
 */
function shownNodes() {
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const shown = new Set();
    const unused = new Map();
    const hidden = new Map();
    for (const node of graph.nodes) {
        const parent = node.parent === null ? null : nodes.get(node.parent);
        if (parent && !shown.has(parent.id)) continue;
        const isPart = parent && parent.kind === 'branch' && parent.parent === '$';
        if (isPart && !node.used && !graphOpened.has(parent.id) && !graphMade.has(node.id)) {
            const count = (unused.get(parent.id) || 0) + 1;
            unused.set(parent.id, count);
            if (count > UNUSED_SHOWN) { hidden.set(parent.id, (hidden.get(parent.id) || 0) + 1); continue; }
        }
        if (parent && parent.kind !== 'branch' && parent.kind !== 'owner' && !parent.used) continue;
        shown.add(node.id);
    }
    return { shown, hidden };
}

/** The load under way, whether another was asked for meanwhile, and the revision the last one read */
let graphLoading = null;
let graphAgain = false;
let graphRevision = null;

/**
 * Reads the tree and draws it, one load at a time: a load asked for while one runs runs once after it. The tree is
 * fetched while the page mounts
 */
async function loadGraph() {
    if (graphLoading) { graphAgain = true; return graphLoading; }
    graphLoading = (async () => {
        graphRevision = document.body.dataset.revision || null;
        const fetched = getJson('/graph');
        fetched.catch(() => undefined);
        if (!(await enterGraph())) return;
        try { graph = await fetched; } catch (error) { says(error.message, true); return; }
        drawGraph();
    })();
    try { await graphLoading; } finally { graphLoading = null; }
    if (graphAgain) { graphAgain = false; return loadGraph(); }
}

/** One card of the page: the record its template draws */
function cardOf(node, note) {
    const pill = node.kind === 'branch' || node.kind === 'owner';
    return {
        id: node.id,
        parent: node.parent || '',
        wrap: LEAVES.includes(node.kind),
        label: node.label,
        kind: pill ? '' : kindText(node),
        note,
        noKind: pill,
        noNote: !note,
        noAdd: !node.add,
        addLabel: node.add ? fill(T['views.addTo'], { path: node.id }) : '',
        // A part has room around its texts; a pill and a leaf of a block less
        padding: pill || LEAVES.includes(node.kind) ? 'sm' : 'md',
        corners: pill ? 'pill' : 'rounded',
        // A part the app does not use, or one outside the owner's, lies flat; the app being edited is selected
        elevation: pill || !node.used || node.outside ? 'flat' : 'raised',
        current: Boolean(node.current),
        muted: !pill && !node.used
    };
}

/** Writes the tree to Statenet's page: the cards shown, a pill at the end of each branch with parts left out, the links */
function drawGraph() {
    if (view !== 'statenet' || !graph || !net) return;
    const { shown, hidden } = shownNodes();
    const nodes = [];
    const pills = [];
    for (const node of graph.nodes) {
        if (!shown.has(node.id)) continue;
        const pill = node.kind === 'branch' || node.kind === 'owner';
        const note = pill ? '' : [noteText(node), node.more ? fill(T['views.note.more'], { count: node.more }) : ''].filter(Boolean).join(' · ');
        nodes.push(cardOf(node, note));
        // A branch with parts left out ends in a pill that shows them all; an opened one in a pill that shows fewer
        if (!pill || node.parent !== '$') continue;
        const left = hidden.get(node.id) || 0;
        if (left === 0 && !graphOpened.has(node.id)) continue;
        pills.push({ ...cardOf({ id: node.id + '#more', parent: node.id, kind: 'branch', label: left > 0 ? fill(T['views.note.more'], { count: left }) : T['views.showFewer'], used: true }, ''), wrap: false, noAdd: true });
    }
    const links = graph.edges.filter((edge) => shown.has(edge.from) && shown.has(edge.to)).map((edge) => ({ from: edge.from, to: edge.to, kind: edge.kind, label: edge.label || '' }));
    const drawn = JSON.stringify({ nodes: [...nodes, ...pills], links });
    // A new revision that left the tree as it was (a screen's layout, a token) writes nothing
    if (drawn === netDrawn) return;
    netDrawn = drawn;
    netWrite({ nodes: [...nodes, ...pills], links, selected: sideOpen ? sideNode : '' });
}

// ---- The side panel: a page of Magnetic's --------------------------------------------------------------------------

/*
 * The side panel is Magnetic's page magnetic-side (src/side/SidePage.ts). The editor places it, in an embeddedApp of
 * its stage that stays mounted while hidden (sideHidden); the page's app host opens it by name (shell.js) and the
 * shell hands this script its panel.
 * Opening a part writes the blank (every section hidden) and then the part's own fields to its data, each field by its
 * name alone at its path in SIDE_FIELDS (a record for each part of the panel: $.data.part, $.data.form), and keeps
 * what each of its buttons does for that part (sideActs, by the names of SIDE_HEARING). What it writes and what is typed
 * there is kept (sideHearing), so a button reads the field it sends; its code as well, so a form's Create reads it
 */
let sidePanel = null;
/** The element the side panel is mounted in, for what it covers of the canvas */
let sideElement = null;
/** Whether it is open, and the node it shows */
let sideOpen = false;
let sideNode = '';
/** Resolves once the editor's embeddedApp has the side panel mounted */
let sideArrived = () => undefined;
let sideReady = new Promise((resolve) => { sideArrived = resolve; });
/** What the panel's buttons and fields do for the part it shows, by the names of SIDE_HEARING */
let sideActs = {};
/** The code the panel shows, as last typed */
let sideCode = '';

/** The data path of a field of the side panel, or of a part of one (form.record) */
function sidePath(field) {
    const dot = field.indexOf('.');
    const path = SIDE_FIELDS[dot < 0 ? field : field.slice(0, dot)];
    if (!path) throw new Error('The side panel has no field ' + field);
    return dot < 0 ? path : path + field.slice(dot);
}
function sideWrite(fields) {
    const writes = Object.entries(fields).map(([name, value]) => ({ path: sidePath(name), value }));
    for (const write of writes) sideHearing.keep(write.path, write.value);
    if (sidePanel) sidePanel.write(ownWrites(SIDE_OWN, writes));
}
/**
 * What the side panel's nodes raise: close, the code as it changes, a value typed into a new record's row, and what the
 * part shown does with the rest
 */
function sideHeard(event) {
    const heard = sideHearing.heard(event.detail);
    if (!heard) return;
    const { name, payload } = heard;
    if (name === 'close') { closeSide(); return; }
    if (name === 'code') { sideCode = typeof payload === 'string' ? payload : sideCode; return; }
    if (name === 'recordValue') {
        const rows = sideHearing.known(sidePath('form.record'));
        if (Array.isArray(rows) && payload && typeof payload.id === 'string') {
            sideHearing.keep(sidePath('form.record'), rows.map((row) => (row && row.id === payload.id ? { ...row, value: payload.value } : row)));
        }
        return;
    }
    const run = sideActs[name];
    if (run) void Promise.resolve(run(payload)).catch((error) => says(error.message, true));
}
// The editor places the side panel; the shell hands it over once it is mounted
shell.page(SIDE_APP, {
    mounted: (panel, element) => {
        sidePanel = panel;
        sideElement = element;
        element.addEventListener('stateui:raised', sideHeard);
        sideArrived();
    },
    disposed: () => {
        sidePanel = null;
        sideElement = null;
        sideReady = new Promise((resolve) => { sideArrived = resolve; });
    }
});
/** True once the side panel is mounted; false, after saying so, when the editor has not mounted it in time */
function mountSide() {
    if (sidePanel) return Promise.resolve(true);
    return Promise.race([sideReady.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 10000))]).then((ready) => {
        if (!ready) says(T['views.refused'], true);
        return ready;
    });
}

/**
 * Shows a part at the side: its fields over the blank, and what its buttons do. The chosen card is lit, and brought into
 * view beside the panel, which now covers part of the canvas
 */
async function sideShow(id, fields, acts) {
    unchoose();
    sideNode = id || '';
    sideOpen = true;
    editor.set({ sideHidden: false });
    if (!(await mountSide())) return;
    sideActs = acts || {};
    sideCode = typeof fields.code === 'string' ? fields.code : '';
    const all = { ...SIDE_BLANK, ...fields };
    all.noNotes = all.noNote && all.noDetail && all.noPath;
    all.noActions = ['noOpenApp', 'noOpenLogic', 'noEditTheme', 'noMakeDefault', 'noRemoveTheme', 'noUse', 'noOpenConnections'].every((flag) => all[flag]);
    sideWrite(all);
    if (view !== 'statenet' || !net) return;
    netWrite({ selected: id || '', inset: insetOf() });
    if (chosenBox && chosenBox.id === id) netCommand('lookAt', chosenBox.box);
}

/** The panel's fields for a note, a line of text and a path */
function notes(note, detail, path) {
    return { note: note || '', noNote: !note, detail: detail || '', noDetail: !detail, path: path || '', noPath: !path };
}
/** A list of links under a title, and what pressing one does */
function linked(title, items, run) {
    const fields = { linksTitle: title, links: items.map((item, index) => ({ id: 'l' + index, label: item.label })), noLinks: items.length === 0 };
    return { fields, act: (id) => { const item = items[Number(String(id).slice(1))]; if (item) return run(item); return undefined; } };
}
/** A screen shown in the Screens view */
function showScreen(name) {
    setView('screens');
    if (window.magneticScreens) window.magneticScreens.choose(name);
}
/** The code of the panel as JSON, or undefined after saying it is not */
function codeValue(text) {
    try { return JSON.parse(typeof text === 'string' ? text : sideCode); } catch { says(T['views.notJson'], true); return undefined; }
}

/** The last segment of a node's path: the part's or record's own name */
function nameOf(node) { return node.id.slice(node.id.lastIndexOf('.') + 1); }
/** The node a node hangs from, so many levels up */
function above(node, levels) {
    let at = node;
    for (let index = 0; index < levels && at; index++) at = graph.nodes.find((each) => each.id === at.parent);
    return at;
}
/** A + made something: the tree again, and the app's views, as its document may have changed */
/** A part made from a + of the tree: it stays drawn this visit, though the app does not use it yet, so the person sees what they made */
async function added(answer) { if (answer && typeof answer.path === 'string') graphMade.add(answer.path); closeSide(); shell.editorChanged(); await loadGraph(); }
/**
 * A screen added from the tree's +, through the Screens panel's route: a write of the app, after the page's writes
 * before it and at the revision the page holds then (magneticShell.write). The answer, or undefined after saying why not
 */
function addScreen(name) {
    const sent = shell.write(async (revision) => {
        says(T['views.saving']);
        try {
            const response = await fetch('/edit/' + encodeURIComponent(appId) + '/screens', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ action: 'add', name, revision }) });
            const answer = await response.json().catch(() => ({}));
            if (response.status === 409) { await shell.readRevision(); says(T['views.changedElsewhere'], true); return undefined; }
            if (!response.ok) { says(answer.message || T['views.refused'], true); return undefined; }
            shell.revised(answer.revision);
            says(T['views.saved']);
            return answer;
        } catch (error) { connectionLost(error, true); return undefined; }
    });
    return sent.catch(() => undefined);
}
function namesOf(kind) { return graph.nodes.filter((node) => node.kind === kind && node.parent && node.parent.split('.').length === 2).map(nameOf); }

/**
 * A form's fields: a name, a choice among values (with their texts), a second line and the fields of a record, each
 * shown when the form has it, sent with the form's button
 */
function formOf(spec) {
    const choice = spec.choice;
    return {
        noForm: false,
        formNote: spec.note || '',
        submitText: spec.submit || T['views.create'],
        form: { name: '', choice: choice ? (choice.value !== undefined ? choice.value : choice.values[0]) : '', second: '', record: spec.record || [] },
        nameLabel: spec.name || '',
        noName: !spec.name,
        choiceLabel: choice ? choice.label : '',
        noChoice: !choice,
        choices: choice ? Object.fromEntries(choice.values.map((value, index) => [value, { _label: choice.texts ? choice.texts[index] : value }])) : {},
        secondLabel: spec.second || '',
        noSecond: !spec.second,
        noRecord: !spec.record
    };
}
/** A + form at the side: what it adds to, its fields, and what its button does with the form sent */
function addForm(node, title, spec, run, more) {
    return sideShow(node.id, { title, ...notes('', spec.detail, fill(T['views.addTo'], { path: node.id })), ...formOf(spec), ...(more && more.fields) }, { submit: (form) => run(form || {}), ...(more && more.acts) });
}
/** The fields of a model as a record's fields to fill in */
function recordOf(model) {
    return graph.nodes.filter((each) => each.kind === 'field' && each.parent === '$.models.' + model).map((each) => ({ id: 'f-' + each.label, label: each.label, value: '', type: each.note }));
}
/** A record's values as typed: a string field keeps its text, any other reads as JSON when it can */
function recordValue(rows) {
    const value = {};
    for (const row of rows || []) if (row && typeof row.value === 'string' && row.value.trim() !== '') value[row.label] = row.type === 'string' ? row.value : typed(row.value);
    return value;
}

/** What the + of a node does: a form for a new part, or the editor of the part with its add form */
async function addUnder(node) {
    try {
        switch (node.add) {
            case 'app':
                return addForm(node, T['views.new.app'], { name: T['views.name'] }, async (form) => {
                    const response = await fetch('/new', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ name: form.name || '' }) });
                    const answer = await response.json().catch(() => ({}));
                    if (!response.ok || !answer.id) { says(answer.message || T['views.refused'], true); return; }
                    location.href = '/edit/' + encodeURIComponent(answer.id);
                });
            case 'screen':
                return addForm(node, T['views.new.screen'], { name: T['views.name'] }, async (form) => {
                    if (await addScreen((form.name || '').trim())) await added();
                });
            case 'binding': {
                const bound = new Set(graph.nodes.filter((each) => each.kind === 'binding').map((each) => each.note));
                const free = namesOf('dataset').filter((name) => !bound.has(name));
                if (free.length === 0) return sideShow(node.id, { title: T['views.new.binding'], ...notes(T['views.noFreeDataset']) });
                return addForm(node, T['views.new.binding'], { choice: { label: T['views.dataset'], values: free }, second: T['views.bindingName'], detail: T['views.bindingAuto'] }, async (form) => {
                    const answer = await change('add', { what: 'binding', dataset: form.choice, binding: (form.second || '').trim() }); if (answer) await added(answer);
                });
            }
            case 'theme': {
                const presets = ${JSON.stringify(themePresetChoices())};
                return addForm(node, T['views.newTheme'], { name: T['views.themeName'], choice: { label: T['views.preset'], values: presets.map((each) => each.name), texts: presets.map((each) => each.title) } }, async (form) => {
                    if (await change('theme', { action: 'create', theme: (form.name || '').trim(), preset: form.choice })) await added();
                });
            }
            case 'dataset': {
                const models = namesOf('model');
                if (models.length === 0) return sideShow(node.id, { title: T['views.new.dataset'], ...notes(T['views.needModel']) });
                // The first record's fields follow the model chosen
                return addForm(node, T['views.new.dataset'], { name: T['views.name'], choice: { label: T['views.model'], values: models }, record: recordOf(models[0]), note: T['views.firstRecord'] }, async (form) => {
                    const answer = await change('add', { what: 'dataset', name: (form.name || '').trim(), model: form.choice, record: recordValue(form.record) }); if (answer) await added(answer);
                }, { acts: { choose: (model) => { if (typeof model === 'string') sideWrite({ 'form.record': recordOf(model) }); } } });
            }
            case 'record': return datasetEditor(await getJson('/part?kind=data&name=' + encodeURIComponent(nameOf(node))), node.id);
            case 'model':
                return addForm(node, T['views.new.model'], { name: T['views.name'], second: T['views.fieldName'], choice: { label: T['views.fieldType'], values: FIELD_TYPES } }, async (form) => {
                    if (!(form.second || '').trim()) { says(T['views.fieldNameNeeded'], true); return; }
                    const answer = await change('add', { what: 'model', name: (form.name || '').trim(), field: form.second.trim(), type: form.choice }); if (answer) await added(answer);
                });
            case 'field': return modelEditor(await getJson('/part?kind=models&name=' + encodeURIComponent(nameOf(node))), node.id);
            case 'module': {
                // A module works on data it needs: one of the app's dataset bindings
                const bindings = graph.nodes.filter((each) => each.kind === 'binding').map((each) => each.label);
                if (bindings.length === 0) return sideShow(node.id, { title: T['views.new.module'], ...notes(T['views.needBinding']) });
                return addForm(node, T['views.new.module'], { name: T['views.name'], choice: { label: T['views.worksOn'], values: bindings } }, async (form) => {
                    const answer = await change('add', { what: 'module', name: (form.name || '').trim(), need: form.choice }); if (answer) await added(answer);
                });
            }
            case 'unit': {
                // A module's unit works on what the module needs: the form starts from one on its first need's fields
                let module = await getJson('/part?kind=logic&name=' + encodeURIComponent(nameOf(node)));
                const reread = async () => { module = await getJson('/part?kind=logic&name=' + encodeURIComponent(nameOf(node))); };
                const groups = ['rules', 'machines', 'tables'];
                const template = (group) => JSON.stringify(moduleTemplate(module.body, group), null, 2);
                return addForm(node, T['views.new.unit'], { choice: { label: T['views.unitKind'], values: groups, texts: groups.map((each) => T['views.unit.' + UNIT_KINDS[each]]) }, second: T['views.unitName'] }, async (form) => {
                    const value = codeValue();
                    if (value === undefined) return;
                    const unit = form.choice + '.' + (form.second || '').trim();
                    if (await change('logic', { module: nameOf(node), unit, revision: module.revision, value }, reread)) {
                        await loadGraph();
                        const made = graph.nodes.find((each) => each.id === node.id + '.' + unit);
                        if (made) await moduleUnitEditor(made);
                    }
                }, {
                    fields: { code: template(groups[0]), codeLabel: T['views.unitBody'], noCode: false },
                    acts: { choose: (group) => { if (typeof group === 'string') { sideCode = template(group); sideWrite({ code: sideCode }); } } }
                });
            }
            case 'connection':
                return sideShow(node.id, { title: T['views.kind.connection'], ...notes(T['views.connectionsPage']), noOpenConnections: false }, { openConnections: () => { location.href = '/settings/connections'; } });
            default:
                return undefined;
        }
    } catch (error) { says(error.message, true); }
}

/** A unit to start from in a module, on its first need: a rule, a machine or a table over that need's fields */
function moduleTemplate(body, group) {
    const needs = body && body.needs ? body.needs : {};
    const need = Object.keys(needs)[0] || 'items';
    const model = needs[need] && needs[need].model;
    const fields = graph.nodes.filter((each) => each.kind === 'field' && each.parent === '$.models.' + model).map((each) => each.label);
    const first = fields[0] || 'name';
    const second = fields[1] || first + 'Copy';
    const at = (name) => '$.data.' + need + '.{id}.' + name;
    if (group === 'machines') return { state: '$.data.' + need + '.status', initial: 'idle', transitions: [{ from: 'idle', when: { path: at(first), is: 'example' }, to: 'done' }] };
    if (group === 'tables') return { inputs: { value: at(first) }, outputs: { copy: at(second) }, rows: [{ copy: '{{ $value }}' }] };
    return { when: { path: at(first), is: 'example' }, do: [{ command: 'set', target: at(first), value: '' }] };
}

/** A part the app does not use: Use in this app puts it to use */
function useAct(run) { return { fields: { noUse: false }, acts: { use: async () => { if (await run()) await added(); } } }; }

function appEditor(node) {
    if (!node.current) return sideShow(node.id, { title: node.label, ...notes(T['views.note.anotherApp']), noOpenApp: false }, { openApp: () => { location.href = '/edit/' + encodeURIComponent(node.appId); } });
    const screens = node.screens || [];
    const counts = new Map();
    for (const each of graph.nodes) if (each.used && ['theme', 'dataset', 'model', 'module', 'component', 'connection'].includes(each.kind)) counts.set(each.kind, (counts.get(each.kind) || 0) + 1);
    const uses = [...counts].map(([kind, count]) => (T['views.kind.' + kind] || kind) + ': ' + count).join(' · ');
    const links = linked(T['views.screens'], screens.map((name) => ({ label: name })), (item) => showScreen(item.label));
    return sideShow(node.id, { title: node.label, ...notes(noteText(node), uses ? T['views.uses'] + ': ' + uses : '', screens.length === 0 ? T['views.noScreens'] : ''), ...links.fields }, { link: links.act });
}

function themeEditor(node) {
    const name = nameOf(node);
    const act = async (action) => { if (await change('theme', { action, theme: name })) await added(); };
    if (!node.used) {
        const use = useAct(() => change('theme', { action: 'add', theme: name }));
        return sideShow(node.id, { title: name, ...notes(T['views.note.unused']), ...use.fields }, use.acts);
    }
    return sideShow(node.id, { title: name, ...notes(node.isDefault ? T['views.note.defaultTheme'] : T['views.kind.theme']), noEditTheme: false, noMakeDefault: Boolean(node.isDefault), noRemoveTheme: false }, {
        editTheme: () => { chosenTheme = name; setView('theme', true); },
        makeDefault: () => act('default'),
        removeTheme: () => { if (confirm(fill(T['views.removeThemeConfirm'], { name }))) return act('remove'); return undefined; }
    });
}

function componentEditor(node) {
    const screens = node.screens || [];
    const links = linked(T['views.placedOn'], screens.map((name) => ({ label: name })), (item) => showScreen(item.label));
    return sideShow(node.id, { title: node.label, ...notes(T['views.componentNote'], '', screens.length === 0 ? T['views.notPlaced'] : ''), ...links.fields }, { link: links.act });
}

function moduleEditor(node) {
    if (!node.used) {
        const use = useAct(() => change('add', { what: 'useModule', name: node.label }));
        return sideShow(node.id, { title: node.label, ...notes(T['views.moduleNote']), ...use.fields }, use.acts);
    }
    return sideShow(node.id, { title: node.label, ...notes(T['views.moduleNote']), noOpenLogic: false }, { openLogic: () => setView('logic', true) });
}

/** A unit of a logic module as JSON, saved or deleted through the module's own writes */
async function moduleUnitEditor(node) {
    const moduleName = nameOf(above(node, 1));
    let module = await getJson('/part?kind=logic&name=' + encodeURIComponent(moduleName));
    // After a change elsewhere the code typed stays as it is, and the module's revision is read again
    const reread = async () => { module = await getJson('/part?kind=logic&name=' + encodeURIComponent(moduleName)); };
    const unit = node.note + '.' + node.label;
    const records = module.body[node.note] || {};
    return sideShow(node.id, { title: unit, ...notes(fill(T['views.fromModule'], { module: moduleName })), code: JSON.stringify(records[node.label] || {}, null, 2), codeLabel: unit, noCode: false, noSave: false, noDelete: false }, {
        save: async (text) => {
            const value = codeValue(text);
            if (value !== undefined && await change('logic', { module: moduleName, unit, revision: module.revision, value }, reread)) await loadGraph();
        },
        delete: async () => {
            if (!confirm(fill(T['views.removeUnitAsk'], { unit }))) return;
            if (await change('logic', { module: moduleName, unit, revision: module.revision, remove: true }, reread)) { closeSide(); await loadGraph(); }
        }
    });
}

async function openNode(node) {
    const part = (kind, name) => getJson('/part?kind=' + kind + '&name=' + encodeURIComponent(name));
    try {
        switch (node.kind) {
            case 'app': return appEditor(node);
            case 'screen': showScreen(node.label); return undefined;
            case 'binding': return datasetEditor(await part('data', node.note), node.id);
            case 'personal': return stateEditor('$.data.' + node.label, node.id);
            case 'state': return stateEditor(node.note, node.id);
            case 'dataset': {
                if (node.used) return datasetEditor(await part('data', nameOf(node)), node.id);
                return datasetEditor(await part('data', nameOf(node)), node.id, useAct(() => change('add', { what: 'binding', dataset: nameOf(node) })));
            }
            case 'record': return datasetEditor(await part('data', nameOf(above(node, 1))), node.id);
            case 'model': return modelEditor(await part('models', nameOf(node)), node.id);
            case 'field': return modelEditor(await part('models', nameOf(above(node, 1))), node.id);
            case 'theme': return themeEditor(node);
            case 'module': return moduleEditor(node);
            case 'unit': return moduleUnitEditor(node);
            case 'component': return componentEditor(node);
            case 'connection': return connectionEditor(await part('connections', nameOf(node)), undefined, node.id);
            case 'person': return sideShow(node.id, { title: node.label, ...notes(T['views.personNote']) });
            case 'instance': {
                const open = node.current ? {} : { noOpenApp: false };
                return sideShow(node.id, { title: node.label, ...notes(T['views.instanceNote'], noteText(node), node.address), ...open }, { openApp: () => { location.href = '/edit/' + encodeURIComponent(node.appId); } });
            }
            case 'function': return functionPanel(node);
            case 'library': {
                // What it holds, which the board leaves out when the app does not place it
                const functions = graph.nodes.filter((each) => each.parent === node.id && each.kind === 'function');
                const links = linked(T['views.kind.function'], functions.map((each) => ({ label: each.label, node: each })), (item) => functionPanel(item.node));
                return sideShow(node.id, { title: node.label, ...notes(T['views.libraryNote'], (node.screens || []).join(', ')), ...links.fields }, { link: links.act });
            }
            case 'endpoint': {
                const connection = node.missing ? node.note : nameOf(above(node, 1));
                return connectionEditor(await part('connections', connection), node.label, node.id);
            }
            default: return sideShow(node.id, { title: node.label, ...notes(kindText(node) + (noteText(node) ? ' · ' + noteText(node) : ''), node.address || '') });
        }
    } catch (error) { says(error.message, true); }
}

/** A function's panel: what it is and does, where it runs, and its schemas; nothing to edit */
function functionPanel(node) {
    const owner = node.fn.fixed ? node.parent.split('.')[2] : '';
    const schema = (value) => value === undefined ? '' : JSON.stringify(value, null, 2);
    return sideShow(node.id, {
        title: node.label,
        ...notes(kindText(node) + ' · ' + noteText(node), node.fn.summary, node.id),
        inputs: schema(node.fn.inputs),
        noInputs: node.fn.inputs === undefined,
        outputs: schema(node.fn.outputs),
        noOutputs: node.fn.outputs === undefined,
        more: node.fn.fixed ? fill(T['views.fn.fixed'], { component: owner }) : T['views.functionNote'],
        noMore: false
    });
}

/**
 * A dataset's records at the side, a row per field of each record: a value changed is set, Remove takes the record
 * away (asked first), and a new record is filled in below. A dataset the app does not use has Use in this app
 */
function datasetEditor(part, id, use) {
    const fields = Object.keys(part.fields || {});
    const keys = Object.keys(part.records || {});
    const columns = fields.length > 0 ? fields : [...new Set(keys.flatMap((key) => Object.keys(part.records[key] || {})))];
    let revision = part.revision;
    const reopen = async () => datasetEditor(await getJson('/part?kind=data&name=' + encodeURIComponent(part.name)), id, use);
    // A record is called by its first text field, not the key the store made for it
    const records = keys.flatMap((key) => {
        const called = recordLabel(key, part.records[key], part.fields);
        return columns.map((field, index) => ({
            id: key + '/' + field,
            key,
            keyShown: index === 0 ? called : '',
            field,
            value: shown((part.records[key] || {})[field]),
            label: called + ' ' + field,
            noRemove: index !== 0,
            removeText: T['views.removeRecord'] + ' ' + called
        }));
    });
    const types = part.fields || {};
    const record = columns.map((field) => ({ id: 'f-' + field, label: field, value: '', type: types[field] && types[field].type }));
    return sideShow(id, {
        title: part.name,
        ...notes(part.model ? fill(T['views.ofModel'], { model: part.model }) : '', columns.length === 0 ? T['views.noFields'] : ''),
        records,
        noRecords: records.length === 0,
        more: part.count > keys.length ? fill(T['views.moreRecords'], { shown: keys.length, count: part.count }) : '',
        noMore: !(part.count > keys.length),
        ...(columns.length > 0 ? formOf({ record, note: T['views.newRecord'], submit: T['views.add'] }) : {}),
        ...(use && use.fields)
    }, {
        cell: async (row) => {
            if (!row || typeof row.key !== 'string' || typeof row.field !== 'string') return;
            const answer = await change('data', { dataset: part.name, revision, operations: [{ op: 'set', path: row.key + '.' + row.field, value: typed(String(row.value)) }] }, reopen);
            if (answer) revision = answer.revision;
        },
        removeRecord: async (key) => {
            if (typeof key !== 'string' || !confirm(fill(T['views.removeRecordAsk'], { key: recordLabel(key, (part.records || {})[key], part.fields) }))) return;
            if (await change('data', { dataset: part.name, revision, operations: [{ op: 'remove', path: key }] }, reopen)) await reopen();
        },
        submit: async (form) => {
            const value = recordValue(form && form.record);
            if (Object.keys(value).length === 0) { says(T['views.recordEmpty'], true); return; }
            if (await change('data', { dataset: part.name, revision, operations: [{ op: 'add', value }] }, reopen)) await reopen();
        },
        ...(use && use.acts)
    });
}

/**
 * A model's fields at the side: a type changed is set, Remove takes a field away (asked first), and a field is added
 * below. The editor holds one revision of the model and writes one change at a time, each at the revision the one
 * before it left. A row's select raises a change when the list is drawn (again, after a field is added), with the type
 * the field already has: that is no change and writes nothing
 */
function modelEditor(part, id) {
    let revision = part.revision;
    const reopen = async () => modelEditor(await getJson('/part?kind=models&name=' + encodeURIComponent(part.name)), id);
    const fields = Object.entries(part.fields || {}).map(([field, declaration]) => ({ id: 'f-' + field, name: field, type: (declaration && declaration.type) || 'any', required: Boolean(declaration && declaration.required), removeText: T['views.removeField'] + ' ' + field }));
    /**
     * The type each field has, and whether it is required, as read or as last asked for. A set writes the whole
     * declaration, so it carries the rest as read: all of it while the type is the one read, only what holds for any
     * type (label, description, sensitive) once the type changed, since a default or validators of the old type no
     * longer fit
     */
    const types = Object.fromEntries(fields.map((field) => [field.name, field.type]));
    const required = Object.fromEntries(fields.map((field) => [field.name, field.required]));
    const read = Object.fromEntries(Object.entries(part.fields || {}).map(([field, declaration]) => [field, declaration && typeof declaration === 'object' ? declaration : {}]));
    const ANY_TYPE = ['label', 'description', 'sensitive'];
    const declared = (name) => {
        const was = read[name] || {};
        const kept = was.type === types[name] ? { ...was } : Object.fromEntries(ANY_TYPE.filter((key) => Object.hasOwn(was, key)).map((key) => [key, was[key]]));
        delete kept.required;
        return { op: 'set', field: name, ...kept, type: types[name], ...(required[name] && { required: true }) };
    };
    let last = Promise.resolve();
    /** Writes operations once the write before is answered; the answer, or undefined when it was refused */
    const write = (operations) => {
        const run = last.then(async () => {
            const answer = await change('data', { model: part.name, revision, operations }, reopen);
            // The tree is read again: a new dataset's first record, and a module's unit, start from the model's fields
            if (answer) { revision = answer.revision; void loadGraph(); }
            return answer;
        });
        last = run.catch(() => undefined);
        return run;
    };
    return sideShow(id, {
        title: part.name,
        fields,
        noFields: fields.length === 0,
        ...formOf({ second: T['views.fieldName'], choice: { label: T['views.fieldType'], values: FIELD_TYPES }, submit: T['views.addField'] })
    }, {
        fieldType: async (row) => {
            if (!row || typeof row.name !== 'string' || typeof row.type !== 'string') return;
            if (!Object.hasOwn(types, row.name) || types[row.name] === row.type) return;
            const before = types[row.name];
            types[row.name] = row.type;
            if (!(await write([declared(row.name)])) && types[row.name] === row.type) types[row.name] = before;
        },
        fieldRequired: async (row) => {
            if (!row || typeof row.name !== 'string' || typeof row.required !== 'boolean') return;
            if (!Object.hasOwn(required, row.name) || required[row.name] === row.required) return;
            required[row.name] = row.required;
            if (!(await write([declared(row.name)])) && required[row.name] === row.required) { required[row.name] = !row.required; await reopen(); }
        },
        removeField: async (field) => {
            if (typeof field !== 'string' || !confirm(fill(T['views.removeFieldAsk'], { field, model: part.name }))) return;
            if (await write([{ op: 'remove', field }])) await reopen();
        },
        submit: async (form) => {
            const field = ((form && form.second) || '').trim();
            if (!field) { says(T['views.fieldNameNeeded'], true); return; }
            if (await write([{ op: 'set', field, type: form.choice }])) await reopen();
        }
    });
}

/** A path of the state as JSON: saving sets it for everyone */
async function stateEditor(path, id) {
    const read = await getJson('/state?path=' + encodeURIComponent(path));
    return sideShow(id, { title: path, ...notes(T['views.stateNote']), code: JSON.stringify(read.value, null, 2), codeLabel: path, noCode: false, noSave: false }, {
        save: async (text) => { const value = codeValue(text); if (value !== undefined) await change('state', { path, value }); }
    });
}

/** A connection and its endpoints: those who manage connections change its base URL, its secret and its endpoints, and try them */
function connectionEditor(info, endpointName, id) {
    const reopen = async () => connectionEditor(await getJson('/part?kind=connections&name=' + encodeURIComponent(info.name)), endpointName, id);
    const form = async (fields) => {
        const answer = await change('connections', { id: info.id, ...fields });
        if (answer && answer.continueTo) { window.open(answer.continueTo.url, '_blank', 'noopener'); return answer; }
        if (answer && !answer.tried) await reopen();
        return answer;
    };
    const secretKept = info.keySet || info.clientSecretSet ? T['views.secretSet'] : T['views.secretNotSet'];
    const endpoints = info.endpoints.map((endpoint) => ({ id: 'e-' + endpoint.name, noManage: !info.manages, name: endpoint.name === endpointName ? '▸ ' + endpoint.name : endpoint.name, endpoint: endpoint.name, does: endpoint.method + ' ' + endpoint.path, removeText: T['views.removeEndpoint'] + ' ' + endpoint.name }));
    return sideShow(id, {
        title: info.name,
        ...notes(info.baseUrl + ' · ' + T['views.auth.' + info.auth.kind] + (info.auth.kind === 'none' ? '' : ' · ' + secretKept), info.manages ? '' : T['views.noManage']),
        noManage: !info.manages,
        baseUrl: info.baseUrl,
        noSecret: !info.manages || info.auth.kind === 'none',
        noConnect: !info.manages || info.auth.kind !== 'oauth-code',
        endpoints,
        noEndpoints: false,
        ...(info.manages ? formOf({ note: T['views.addEndpoint'], name: T['views.endpointName'], choice: { label: T['views.method'], values: METHODS }, second: T['views.endpointPath'], submit: T['views.addEndpoint'] }) : {})
    }, {
        baseUrl: (value) => form({ do: 'update', baseUrl: String(value || ''), kind: info.auth.kind, ...authFields(info.auth) }),
        secret: async (value) => { await form({ do: 'secret', field: info.auth.kind === 'key' ? 'key' : 'clientSecret', value: String(value || '') }); sideWrite({ secret: '' }); },
        connect: () => form({ do: 'connect' }),
        try: async (name) => {
            if (typeof name !== 'string') return;
            const answer = await form({ do: 'try', endpoint: name, params: '' });
            if (answer && answer.tried) sideWrite({ tried: answer.tried.status + '\n' + answer.tried.body, noTried: false });
        },
        removeEndpoint: (name) => { if (confirm(fill(T['views.removeEndpointAsk'], { name }))) return form({ do: 'removeEndpoint', endpoint: name }); return undefined; },
        submit: (sent) => form({ do: 'endpoint', name: ((sent && sent.name) || '').trim(), method: sent && sent.choice, path: ((sent && sent.second) || '').trim() })
    });
}
function authFields(auth) {
    const fields = {};
    for (const key of ['tokenUrl', 'clientId', 'scope', 'authorizeUrl']) if (typeof auth[key] === 'string') fields[key] = auth[key];
    if (auth.kind === 'key') Object.assign(fields, { keyIn: auth.in, keyName: auth.name, keyPrefix: auth.prefix || '' });
    return fields;
}

// ---- Theme, Logic and Locale: pages of Magnetic's on the editor's stage ---------------------------------------------

/*
 * Theme, Logic and Locale are Magnetic's pages magnetic-theme (src/theme/ThemePage.ts), magnetic-logic
 * (src/logic/LogicPage.ts) and magnetic-locale (src/locale/LocalePage.ts), which the editor places on its stage, in the
 * area its panels leave, and shows while their view does (PAGE_VIEWS). This script writes their $.data.<view> and acts
 * on what it hears from them (PAGE_HEARING); the side panel opens beside them
 */
/** The pages mounted, by view: { panel, element } */
const viewPages = {};
/** Resolves once the editor has a view's page mounted, by view */
const viewArrived = {};
const viewReady = {};
/** The page of the view shown: its view, its panel and its element; null while none of PAGE_VIEWS shows */
let page = null;
/** Whether a card of Statenet led to the view shown, so the page offers the way back */
let fromGraph = false;

/** The page's data, below $.data.<view> */
function pageWrite(fields) {
    if (!page) return;
    for (const [name, value] of Object.entries(fields)) PAGE_HEARING[page.view].keep('$.data.' + page.view + '.' + name, value);
    page.panel.write(ownWrites(PAGE_OWN[page.view], Object.entries(fields).map(([name, value]) => ({ path: '$.data.' + page.view + '.' + name, value }))));
}
function viewHeard(event) {
    if (!page) return;
    const heard = PAGE_HEARING[page.view].heard(event.detail);
    if (!heard) return;
    const { name, payload } = heard;
    if (name === 'back') { setView('statenet'); return; }
    if (name === 'dismiss') { says(''); return; }
    if (page.view === 'theme') void themeHeard(name, payload);
    else if (page.view === 'logic') void logicHeard(name, payload);
    else if (page.view === 'locale') localeHeard(name, payload);
}
// The editor places every page; the shell hands each over once it is mounted, and each time it is mounted again. A page
// mounted again while its view shows has nothing in it: the view is read and drawn again
for (const name of PAGE_VIEWS) viewReady[name] = new Promise((resolve) => { viewArrived[name] = resolve; });
const takeViewPages = () => PAGE_VIEWS.forEach((name) => {
    shell.page(PAGE_APPS[name], {
        mounted: (panel, element) => {
            viewPages[name] = { panel, element };
            element.addEventListener('stateui:raised', viewHeard);
            element.addEventListener('focusout', reloadLeft);
            viewArrived[name]();
            if (view !== name) return;
            page = { view: name, panel, element };
            if (name === 'theme') themeRows = new Map();
            pageWrite({ noBack: !fromGraph });
            void load();
        },
        disposed: () => {
            const gone = viewPages[name];
            if (gone) { gone.element.removeEventListener('stateui:raised', viewHeard); gone.element.removeEventListener('focusout', reloadLeft); }
            if (name === 'locale') flushTranslations();
            delete viewPages[name];
            if (page && page.view === name) page = null;
            viewReady[name] = new Promise((resolve) => { viewArrived[name] = resolve; });
        }
    });
});

/** The view's page, mounted: the page script writes to it from now on; true once it is there */
async function enterPage(name) {
    if (!viewPages[name] && !(await arrived(viewReady[name]))) return false;
    if (view !== name || !viewPages[name]) return false;
    if (!page || page.view !== name) {
        page = { view: name, ...viewPages[name] };
        pageWrite({ noBack: !fromGraph });
    }
    return true;
}
function leavePage() {
    page = null;
}

// ---- Theme ---------------------------------------------------------------------------------------------------------

/** The modes the page has a column and a specimen for (THEME_MODES) */
const THEME_MODES = ['light', 'dark', 'contrast'];
let chosenTheme = null;
let theme = null;
/** The token records last written to the page, by path: what a changed record is compared with */
let themeRows = new Map();
/** The shared themes this person chose to edit for every app that uses them, this visit */
const editShared = new Set();

/** A facet's option key in its select: its name with __ for each dot, as a key is one segment of a state path */
function facetKey(name) { return String(name).split('.').join('__'); }
function valueIn(mode, path) { const token = theme.tokens.find((each) => each.path === path); return token ? token.values[mode] : undefined; }

/** The reads of the Theme, Logic and Locale views in flight: only the last one started draws, so a read that began before a write cannot undo what the write showed */
let readTurn = 0;
async function loadTheme(name) {
    // The theme asked for is the one chosen from here on: a new revision (a theme just made changes the app) reads the
    // view again while this read is under way, and must read this theme, not the one shown before
    chosenTheme = name;
    const turn = ++readTurn;
    let answer;
    try { answer = await getJson('/theme' + (name ? '?theme=' + encodeURIComponent(name) : '')); } catch (error) { if (turn === readTurn) says(error.message, true); return; }
    if (turn !== readTurn) return;
    theme = answer;
    if (view !== 'theme' || !(await enterPage('theme')) || view !== 'theme') return;
    chosenTheme = theme.theme;
    const current = theme.themes.find((each) => each.name === theme.theme);
    const others = theme.workspaceThemes.filter((each) => !theme.themes.some((used) => used.name === each));
    const fields = {
        themes: Object.fromEntries(theme.themes.map((each) => [each.name, { _label: (each.isDefault ? '★ ' : '') + each.name }])),
        chosen: theme.theme || '',
        others: Object.fromEntries(others.map((each) => [each, { _label: each }])),
        adding: '',
        noTheme: !theme.theme,
        hasTheme: Boolean(theme.theme),
        noDefault: !current || current.isDefault,
        noClone: !current || theme.usedBy.length === 0,
        noRemove: !current,
        noOthers: others.length === 0
    };
    for (const kind of Object.keys(theme.facetChoices || {})) {
        // A facet the theme names that no choice lists (a part since removed) still shows, so the field is not blank.
        // The options are keyed with __ for each dot of a facet's name: a key is a segment of the path the select reads its label at
        const named = theme.facets && theme.facets[kind] || '';
        const choices = theme.facetChoices[kind].map((each) => [facetKey(each.name), { _label: each.title }]);
        if (named && !choices.some(([each]) => each === facetKey(named))) choices.unshift([facetKey(named), { _label: named }]);
        fields[kind + 'Facets'] = Object.fromEntries([['-', { _label: T['views.facetNone'] }], ...choices]);
        fields[kind + 'Facet'] = named ? facetKey(named) : '-';
    }
    if (!theme.theme) { themeRows = new Map(); pageWrite({ ...fields, tokens: [], notShared: true }); return; }
    const locked = theme.usedBy.length > 0 && !editShared.has(theme.theme);
    const specimens = Object.fromEntries(THEME_MODES.map((mode) => [mode, {
        surface: shown(valueIn(mode, 'color.surface.base')),
        border: shown(valueIn(mode, 'color.border.base')),
        text: shown(valueIn(mode, 'color.text.base')),
        accent: shown(valueIn(mode, 'color.accent.base')),
        accentOn: shown(valueIn(mode, 'color.accent.on'))
    }]));
    let group = '';
    const tokens = theme.tokens.map((token) => {
        const first = token.group !== group;
        group = token.group;
        const row = { id: token.path, group: first ? group : '', name: token.path.slice(group.length + 1) || token.path, locked, modesLocked: locked || !token.moded };
        const own = 'own' in token;
        row.all = own ? shown(token.own) : '';
        row.allShown = '';
        row.allLabel = token.path + ' ' + T['views.allModes'];
        for (const mode of THEME_MODES) {
            // A mode's own value wins over the value for all modes, so it shows whether or not the base sets one
            const set = Object.hasOwn(token.modes, mode);
            row[mode] = set ? shown(token.modes[mode]) : '';
            row[mode + 'Shown'] = theme.modes.includes(mode) ? shown(token.values[mode]) : '';
            row[mode + 'Label'] = token.path + ' ' + (T['views.mode.' + mode] || mode);
        }
        return row;
    });
    // Copies: the page writes a field typed into the record it was given, which would leave nothing to compare with
    themeRows = new Map(tokens.map((row) => [row.id, { ...row }]));
    pageWrite({ ...fields, specimens, tokens, facetsLocked: locked, notShared: !locked, sharedText: locked ? fill(T['views.sharedTheme'], { apps: theme.usedBy.join(', ') }) : '' });
}

async function themeHeard(name, payload) {
    // Create sends the preset kept; a field's change sends { value }
    const value = typeof payload === 'string' ? payload : payload && typeof payload.value === 'string' ? payload.value : '';
    const act = async (action, extra) => {
        const answer = await change('theme', { action, theme: theme && theme.theme, ...extra });
        if (answer) await loadTheme(answer.theme || null);
    };
    switch (name) {
        case 'choose': if (value && (!theme || value !== theme.theme)) await loadTheme(value); return;
        case 'token': if (payload && typeof payload === 'object') await tokenChanged(payload); return;
        case 'paletteFacet': case 'typographyFacet': case 'spacingFacet': case 'shapeFacet': case 'elevationFacet': case 'motionFacet': {
            // A facet chosen for its kind; the empty choice takes the kind's facet away
            const kind = name.slice(0, -'Facet'.length);
            const chosen = value === '-' ? '' : String(value).split('__').join('.');
            if (!theme || !theme.theme || chosen === ((theme.facets || {})[kind] || '')) return;
            const answer = await change('theme', { action: 'facet', theme: theme.theme, facet: kind, name: chosen, revision: theme.revision });
            await loadTheme(theme.theme);
            if (answer) shell.editorChanged();
            return;
        }
        case 'editAll': if (theme && theme.theme) { editShared.add(theme.theme); await loadTheme(theme.theme); } return;
        case 'clone': if (theme && theme.theme) await cloneTheme(); return;
        case 'default': if (theme && theme.theme) await act('default'); return;
        case 'remove': if (theme && theme.theme && confirm(fill(T['views.removeThemeConfirm'], { name: theme.theme }))) await act('remove'); return;
        case 'add': if (value) { const answer = await change('theme', { action: 'add', theme: value }); if (answer) await loadTheme(answer.theme); else pageWrite({ adding: '' }); } return;
        case 'create': {
            // The name is the one typed in the page, beside the preset
            const preset = theme && theme.presets.includes(value) ? value : ${JSON.stringify(THEME_DEFAULT_PRESET)};
            const chosen = newThemeName();
            if (!chosen) { says(T['views.themeNameNeeded'], true); return; }
            const answer = await change('theme', { action: 'create', theme: chosen, preset });
            if (answer) { pageWrite({ newName: '' }); await loadTheme(answer.theme); }
            return;
        }
        default:
    }
}

/**
 * A token's record came back with a value changed in one column: all modes, or one mode. A value cleared for all modes
 * takes the theme's own value away; one cleared in a mode, or a record that changed nothing, is shown as it was
 */
async function tokenChanged(record) {
    const before = themeRows.get(record.id);
    const token = theme && theme.tokens.find((each) => each.path === record.id);
    if (!before || !token) return;
    const column = ['all', ...THEME_MODES].find((each) => typeof record[each] === 'string' && record[each] !== before[each]);
    if (column === undefined) return;
    const text = record[column].trim();
    if (text !== '') await writeToken(token, column === 'all' ? null : column, typed(text));
    else if (column === 'all' && 'own' in token) await writeTheme([{ op: 'remove', path: token.path }]);
    else await loadTheme(theme.theme);
}

/**
 * Writes a token for all modes or in one. The runtime lays the base over light and over each mode the theme writes
 * itself, a mode's own value over the base, and leaves a shipped mode the theme does not write (dark without its own,
 * high contrast) as shipped. So a value for one mode of a token the base sets moves the base's value into light and
 * each mode the theme writes that has no value of its own: the others keep what they showed. A value for all modes
 * takes the token out of each mode the theme writes, whose own value would hide it there; a shipped mode the theme
 * leaves alone keeps its shipped value
 */
async function writeToken(token, mode, value) {
    if (mode === null) return writeTheme([{ op: 'set', path: token.path, value }, ...Object.keys(token.modes).map((other) => ({ op: 'remove', path: token.path, overlay: other }))]);
    const operations = [];
    const overlay = (name) => { if (!theme.overlays[name] && !operations.some((each) => each.op === 'add-overlay' && each.overlay === name)) operations.push({ op: 'add-overlay', overlay: name, kind: 'mode' }); };
    if ('own' in token) {
        operations.push({ op: 'remove', path: token.path });
        for (const other of theme.modes) {
            // A mode with its own value showed that one, and a shipped mode the theme leaves alone its shipped value
            if (other === mode || Object.hasOwn(token.modes, other) || (other !== THEME_MODES[0] && !theme.overlays[other])) continue;
            overlay(other);
            operations.push({ op: 'set', path: token.path, value: token.own, overlay: other });
        }
    }
    overlay(mode);
    operations.push({ op: 'set', path: token.path, value, overlay: mode });
    return writeTheme(operations);
}

async function writeTheme(operations) {
    const answer = await change('theme', { action: 'write', theme: theme.theme, revision: theme.revision, operations });
    if (!answer) { await loadTheme(theme.theme); return; }
    const failing = (answer.contrast || []).filter((pair) => pair.passesAA === false);
    await loadTheme(theme.theme);
    if (failing.length > 0) says(fill(T['views.contrast'], { count: failing.length, pairs: failing.slice(0, 3).map((pair) => pair.mode + ': ' + pair.text + ' / ' + pair.surface + ' ' + pair.ratio.toFixed(1)).join(', ') }), true);
}

function freeThemeName(stem) {
    const names = new Set([...theme.workspaceThemes, ...(theme.workspaceFacets || []), ...theme.themes.map((each) => each.name)]);
    let name = stem;
    for (let count = 2; names.has(name); count++) name = stem + '-' + count;
    return name;
}
/** The name typed in the Theme page for a new theme, trimmed; empty when none is */
function newThemeName() {
    const typed = themeHearing.known('$.data.theme.newName');
    return typeof typed === 'string' ? typed.trim() : '';
}
/** A copy of the theme for this app, under the name typed in the page, or else a free one made from the theme's and the app's */
async function cloneTheme() {
    const name = newThemeName() || freeThemeName(theme.theme + '-' + (document.body.dataset.appName || 'app').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
    const answer = await change('theme', { action: 'clone', theme: theme.theme, to: name });
    if (answer) { pageWrite({ newName: '' }); shell.editorChanged(); await loadTheme(answer.theme); }
}

// ---- Locale --------------------------------------------------------------------------------------------------------

/*
 * The Locale view reads the app's texts and translations (GET locale) and draws them with localeFields
 * (src/locale/localeFields.ts) from what the person chose: the language to translate into, where, Only missing and how
 * many rows show, and the languages they added. A choice changes what shows and reads nothing. A translation typed is
 * saved when its field is left or after a pause in typing (POST locale, at the page's one revision; a conflict reads
 * the revision again and sends it once more), and a field cleared removes it. Before the rows are drawn again every
 * translation waiting for its pause is saved and shown; the view is not read again while a save waits or runs, nor
 * while a field is being typed in (the revision's reload waits until it is left). A language added is held here until
 * its first translation is saved; Remove takes a held one away and removes a saved one from the app, after a confirm,
 * once the saves under way are done and with what waits in that language dropped
 */
/** How many more texts each Show more shows */
const LOCALE_PAGE_ROWS = ${LOCALE_PAGE_ROWS};
/** The pause in typing after which a translation is saved, as the inspector's texts */
const TRANSLATION_SAVE_MS = 600;
/** The languages Add a language offers, and the one pattern a typed code must match */
const LOCALE_LANGUAGES = ${JSON.stringify(LOCALE_LANGUAGES)};
const LANGUAGE_PATTERN = ${JSON.stringify(LANGUAGE_CODE.source)};
let locale = null;
const localeChoice = { language: '', where: 'all', onlyMissing: false, shown: LOCALE_PAGE_ROWS, added: [], newLanguage: '', chosenDefault: '', offered: LOCALE_LANGUAGES, preview: '' };
/** The translations waiting for a pause in typing, by row id: { timer, save, language } */
const translationsWaiting = new Map();
/** Every translation waiting for its pause saved now: its field was left, or the rows are about to be drawn again */
function flushTranslations() {
    for (const waiting of [...translationsWaiting.values()]) { clearTimeout(waiting.timer); waiting.save(); }
}
/** The translation saves under way */
let translationsSaving = 0;
const languageNames = (() => { try { return new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'language' }); } catch { return null; } })();
/** A language's name in the editor's language, or its code where the browser has none */
function languageName(code) { try { return (languageNames && languageNames.of(code)) || code; } catch { return code; } }
/** The language the person translates into, which the agent is told with the Locale view's context */
shell.translatingOf = () => (view === 'locale' && localeChoice.language) || '';
/** The languages added here and not saved yet, which the inspector's Translations offer a field in too */
shell.languagesHeld = () => localeChoice.added.slice();

/** The view read and drawn; not while a translation waits for its pause or is being saved, unless forced (its own conflict) */
async function loadLocale(force) {
    if (force !== true && (translationsWaiting.size > 0 || translationsSaving > 0)) return;
    const turn = ++readTurn;
    let answer;
    try { answer = await getJson('/locale'); } catch (error) { if (turn === readTurn) says(error.message, true); return; }
    if (turn !== readTurn) return;
    locale = answer;
    shell.revised(answer.revision, true);
    if (view !== 'locale' || !(await enterPage('locale')) || view !== 'locale') return;
    drawLocale();
}

function drawLocale() {
    if (!locale || !page || page.view !== 'locale') return;
    // A translation typed and not yet saved goes now, and is shown, so the rows drawn again keep it
    flushTranslations();
    // A language added here is the app's once its first translation is saved
    localeChoice.added = localeChoice.added.filter((code) => !locale.languages.includes(code) && code !== locale.locale);
    // Show the app in starts at the language the board shows
    if (localeChoice.preview === '') localeChoice.preview = shell.previewLocale() || '';
    const fields = localeFields(locale, localeChoice, T, languageName);
    localeChoice.newLanguage = fields.newLanguage;
    localeChoice.language = fields.language;
    localeChoice.where = fields.where;
    localeChoice.preview = fields.preview;
    pageWrite(fields);
}

/** A choice of the texts list: drawn again from the first rows, unless it is the choice already made (a field's echo) */
function localeHeard(name, payload) {
    const value = payload && typeof payload === 'object' && 'value' in payload ? payload.value : payload;
    const choose = (key, chosen) => {
        if (localeChoice[key] === chosen) return;
        localeChoice[key] = chosen;
        localeChoice.shown = LOCALE_PAGE_ROWS;
        drawLocale();
    };
    switch (name) {
        case 'translate': case 'pickLanguage': if (typeof value === 'string' && value) choose('language', value); return;
        case 'pickWhere': if (typeof value === 'string' && value) choose('where', value); return;
        case 'pickMissing': choose('onlyMissing', value === true); return;
        case 'more': localeChoice.shown += LOCALE_PAGE_ROWS; drawLocale(); return;
        case 'chooseNew': if (typeof value === 'string' && value !== localeChoice.newLanguage) { localeChoice.newLanguage = value; pageWrite({ noOther: value !== 'other' }); } return;
        case 'addLanguage': addLanguage(); return;
        case 'removeLanguage': if (typeof value === 'string' && value) void removeLanguage(value); return;
        case 'removeStale': void removeStale(); return;
        case 'chooseDefault': if (typeof value === 'string' && value) localeChoice.chosenDefault = value; return;
        case 'setDefault': void setDefault(); return;
        case 'translation': if (payload && typeof payload === 'object') translationTyped(payload); return;
        case 'choosePreview': if (typeof value === 'string' && value) localeChoice.preview = value; return;
        case 'previewBoard': void previewBoard(); return;
        case 'previewRun': void previewRun(); return;
        default:
    }
}

/** Add a language: the one chosen, or the code typed; held by the page and picked to translate into, saved with its first translation */
function addLanguage() {
    if (!locale) return;
    const typed = localeHearing.known('$.data.locale.otherLanguage');
    const adding = languageToAdd(localeChoice.newLanguage, typeof typed === 'string' ? typed : '', locale.locale, LANGUAGE_PATTERN);
    if (!adding) return;
    if (adding.refused) { says(fill(T[adding.refused], { name: languageName(locale.locale) }), true); return; }
    says('');
    if (!locale.languages.includes(adding.code) && !localeChoice.added.includes(adding.code)) localeChoice.added = [...localeChoice.added, adding.code];
    localeChoice.language = adding.code;
    localeChoice.newLanguage = '';
    localeChoice.shown = LOCALE_PAGE_ROWS;
    localeHearing.keep('$.data.locale.otherLanguage', '');
    pageWrite({ otherLanguage: '' });
    drawLocale();
}

/** How many translations a language holds in the app: its texts, and those whose text is gone */
function translationsIn(code) {
    return locale.rows.filter((row) => typeof row.values[code] === 'string').length + locale.stale.filter((path) => path.language === code).reduce((sum, path) => sum + path.count, 0);
}

/** Remove: a language held by the page goes; one the app holds is removed from every tree, after a confirm with its name and count */
async function removeLanguage(code) {
    if (!locale || code === locale.locale) return;
    // What waits to be saved in the language goes with it, and the saves under way finish first, so none adds it back
    // after it is removed (and a held language whose first save was under way is the app's by then)
    for (const [id, waiting] of [...translationsWaiting]) if (waiting.language === code) { clearTimeout(waiting.timer); translationsWaiting.delete(id); }
    do await shell.written(); while (translationsSaving > 0);
    if (!locale) return;
    if (!locale.languages.includes(code)) {
        localeChoice.added = localeChoice.added.filter((each) => each !== code);
        drawLocale();
        return;
    }
    if (!confirm(fill(T['views.locale.removeConfirm'], { name: languageName(code), count: translationsIn(code) }))) return;
    const answer = await change('locale', { language: code, remove: true }, loadLocale);
    localeChoice.added = localeChoice.added.filter((each) => each !== code);
    if (answer) await loadLocale();
}

/** Whether Make it the default language is being saved: a second press waits for none and does nothing */
let defaultSaving = false;
/**
 * Make it the default language: the language chosen in "The app's texts are written in" becomes the language the app's texts
 * are written in, which moves no text. Choosing one only shows it; nothing is saved until the press. The default the
 * app does not name yet (its "not set" entry) is named by pressing with it chosen. The translations waiting are saved
 * first, so one in that language refuses it. A language the page held is the default from now on, and the old default,
 * which holds no translation, leaves the list. A refusal is said in the person's words (translations in that language,
 * or translations whose texts are gone, with the path) and the choice shows the default again
 */
async function setDefault() {
    if (!locale || defaultSaving) return;
    const code = localeChoice.chosenDefault || locale.locale;
    const named = () => code === locale.locale && locale.localeSet;
    if (named()) return;
    defaultSaving = true;
    try {
        flushTranslations();
        do await shell.written(); while (translationsSaving > 0);
        if (!locale || named()) return;
        const answer = await change('locale', { default: code }, loadLocale);
        localeChoice.chosenDefault = '';
        if (!answer) {
            const refused = localeRefusal(lastRefusal);
            if (refused) says(fill(T[refused.key], { name: languageName(code), path: refused.path }), true);
            pageWrite({ defaultLanguage: locale.locale });
            return;
        }
        localeChoice.added = localeChoice.added.filter((each) => each !== code);
        await loadLocale();
    } finally {
        defaultSaving = false;
    }
}

/** Remove them: every translation whose text is gone */
async function removeStale() {
    if (!locale || locale.stale.length === 0) return;
    const answer = await change('locale', { removeStale: true }, loadLocale);
    if (answer) await loadLocale();
}

/**
 * A translation typed in a text's row: saved once typing pauses, in the language picked when it was typed. Each new
 * keystroke of the same row puts the save off again, and leaving the field saves it at once (flushTranslations). The
 * value the app holds needs no save: a redraw writes every row's field again and each field echoes what it was given
 */
function translationTyped(record) {
    if (typeof record.id !== 'string' || typeof record.value !== 'string' || !locale) return;
    const language = localeChoice.language;
    const waiting = translationsWaiting.get(record.id);
    if (waiting) { clearTimeout(waiting.timer); translationsWaiting.delete(record.id); }
    const row = locale.rows.find((each) => each.tree + ':' + each.path === record.id);
    const held = row && typeof row.values[language] === 'string' ? row.values[language] : '';
    if ((record.value.trim() === '' ? '' : record.value) === held) return;
    const save = () => { translationsWaiting.delete(record.id); void saveTranslation(record.id, language, record.value); };
    translationsWaiting.set(record.id, { timer: setTimeout(save, TRANSLATION_SAVE_MS), save, language });
    // The field typed in, heard by its own blur: focusout from it to another control of the page never reaches the page's
    // element (both retarget to the same host there, so the browser does not dispatch it above that host)
    const field = typedField();
    if (field) field.addEventListener('blur', flushTranslations, { once: true });
}
/** The input of the page shown that has the focus, through the shadow roots that hold it; null when none has */
function typedField() {
    if (!page) return null;
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
    return active && /^(INPUT|TEXTAREA)$/.test(active.tagName) && editing() ? active : null;
}

/**
 * Saves a translation: set, or removed when the field is cleared; nothing when it is what the app holds. The read the
 * view draws from takes the saved text, so the next draw shows it; the view is read again once no save waits and no
 * field is typed in. A refusal says why in the person's words for a path that is gone or a linked text
 */
async function saveTranslation(id, language, value) {
    const row = locale && locale.rows.find((each) => each.tree + ':' + each.path === id);
    if (!row || !language || language === locale.locale) return;
    const text = value.trim() === '' ? '' : value;
    const before = typeof row.values[language] === 'string' ? row.values[language] : '';
    if (text === before) return;
    const write = text === '' ? { tree: row.tree, op: 'remove', path: row.path } : { tree: row.tree, op: 'set', path: row.path, value: text };
    const hold = (held) => { if (held === '') delete row.values[language]; else row.values[language] = held; };
    // The read the view draws from holds what was typed from now on, so rows drawn before the answer keep it
    hold(text);
    translationsSaving++;
    let answer;
    try {
        // A conflict is a write of the agent's or another window's that came first; the revision read again (sendChange
        // does), the same write of one path goes once more. Refused again, the view is read again
        let conflicted = false;
        answer = await change('locale', { language, writes: [write] }, async () => { conflicted = true; });
        if (!answer && conflicted) answer = await change('locale', { language, writes: [write] }, () => loadLocale(true));
    } finally {
        translationsSaving--;
    }
    if (!answer) { hold(before); refusedInWords(row); return; }
    if (!locale.languages.includes(language) && text !== '') locale.languages = [...locale.languages, language].sort();
    if (translationsWaiting.size === 0 && translationsSaving === 0) {
        if (editing()) {
            // The person is in another field: the counts and the languages Show the app in offers change now, the rows
            // once they leave it
            localeChoice.added = localeChoice.added.filter((code) => !locale.languages.includes(code));
            const fields = localeFields(locale, localeChoice, T, languageName);
            localeChoice.preview = fields.preview;
            pageWrite({ languages: fields.languages, previewOptions: fields.previewOptions, preview: fields.preview });
            reloadWaiting = true;
        } else await loadLocale();
    }
}

/** The language chosen in Show the app in, the default when none is; the translations waiting are saved first, so it shows them */
async function previewChosen() {
    flushTranslations();
    do await shell.written(); while (translationsSaving > 0);
    return locale ? localeChoice.preview || locale.locale : '';
}

/**
 * Show on the board: the board's live app in the language chosen (held by the shell, not saved), and the Screens view,
 * whose top line says it while it is not the default
 */
async function previewBoard() {
    const code = await previewChosen();
    if (!code || !locale) return;
    shell.showIn({ locale: code });
    setView('screens');
}

/**
 * Open the run page: the app on its own page in a new tab, in the language chosen (?locale=, which the host reads first).
 * The tab opens within the press, while the browser still allows a new tab, and goes to the run page once the
 * translations waiting are saved; a browser that blocks it is said so in the status line
 */
async function previewRun() {
    const tab = window.open('', '_blank');
    if (!tab) { says(T['views.locale.runBlocked'], true); return; }
    tab.opener = null;
    const code = await previewChosen();
    if (!code) { tab.close(); return; }
    tab.location.href = new URL('/apps/' + encodeURIComponent(appId) + '?locale=' + encodeURIComponent(code), location.href).href;
}

/** A translation refused for a path that is gone or a linked text, said in the person's words with the path */
function refusedInWords(row) {
    const refused = localeRefusal(lastRefusal);
    if (refused && refused.key !== 'views.locale.refused.default') says(fill(T[refused.key], { path: refused.path || row.path }), true);
}

// ---- Logic ---------------------------------------------------------------------------------------------------------

let logic = null;
/** The unit open in the side panel, lit in its lane */
let chosenUnit = null;
function triggerText(trigger) {
    if (!trigger || typeof trigger !== 'object') return shown(trigger);
    const at = trigger.path || (trigger.result ? '→ ' + trigger.result : '');
    const parts = [at];
    if ('is' in trigger) parts.push('= ' + shown(trigger.is));
    if ('was' in trigger) parts.push(T['views.was'] + ' ' + shown(trigger.was));
    if (trigger.after) parts.push(T['views.after'] + ' ' + shown(trigger.after));
    return parts.filter(Boolean).join(' ');
}
/** The part a rule runs on a press of: its trigger is only a button's #name.pressed; null for any other trigger */
function pressedPart(trigger) {
    if (!trigger || typeof trigger !== 'object' || Object.keys(trigger).length !== 1 || typeof trigger.path !== 'string') return null;
    const found = /^#([A-Za-z_][\w-]*)\.pressed$/.exec(trigger.path);
    return found ? found[1] : null;
}
/** What a unit does, in a line: a machine's transitions, a rule's when and do, an effect's request, a table's or compute's inputs and outputs */
function doesText(unit) {
    const value = unit.value || {};
    if (unit.group === 'machines') return (value.transitions || []).map((transition) => [].concat(transition.from || '*').join('|') + ' → ' + (transition.to || '·')).join(', ') || shown(value.initial);
    if (unit.group === 'rules') {
        const pressed = pressedPart(value.when);
        return (pressed === null ? T['views.when'] + ' ' + triggerText(value.when) : fill(T['views.runsWhenPressed'], { part: pressed })) + ' → ' + commandsText(value.do);
    }
    if (unit.group === 'effects') return triggerText({ path: value.request }) + ' → ' + commandsText(value.run);
    // A table's and a compute's inputs and outputs by name, a compute after the function it runs
    const names = (map) => (map && typeof map === 'object' && !Array.isArray(map) ? Object.keys(map).join(', ') : shown(map));
    const run = unit.group === 'computes' && typeof value.run === 'string' ? value.run.slice(value.run.lastIndexOf('.') + 1) + ': ' : '';
    return run + names(value.inputs) + ' → ' + names(value.outputs);
}

/** The server keeps what a browser cannot be trusted with: a guard, an effect, a call, a $.server path */
function serverOnly(unit) {
    const text = JSON.stringify(unit.value || {});
    return unit.kind === 'guard' || unit.group === 'effects' || text.includes('"call"') || text.includes('$.server');
}

function unitId(unit) { return unit.group + '.' + unit.name; }

async function loadLogic() {
    const turn = ++readTurn;
    let answer;
    try { answer = await getJson('/logic'); } catch (error) { if (turn === readTurn) says(error.message, true); return; }
    if (turn !== readTurn) return;
    logic = answer;
    // What the Logic view draws from is the app at this revision, and its writes go at the one the page holds. The
    // page read it here, so what the inspector shows of a part is read again when this moves the revision on
    shell.revised(answer.revision, true);
    if (view !== 'logic' || !(await enterPage('logic')) || view !== 'logic') return;
    drawLogic();
    unitReread();
    openPendingUnit();
}

/**
 * After a read of the logic: when the unit open at the side changed elsewhere (the agent, another window, an Undo),
 * its lines stay as typed and the note says so; its Undo step now goes back to what the read holds
 */
function unitReread() {
    const open = unitOpen;
    if (!open || !logic) return;
    const now = logic.units.find((each) => unitId(each) === open.id);
    const value = now ? now.value : undefined;
    if (JSON.stringify(value) === JSON.stringify(open.held)) return;
    open.held = value;
    // The JSON as typed stays too
    if (open.mode === 'json') open.code = sideCode;
    drawUnit(T['views.logic.unitChanged']);
}

/** Opens the unit shell.openUnit asked for, once, when the logic read holds it */
function openPendingUnit() {
    if (unitToOpen === null || !logic) return;
    const unit = logic.units.find((each) => unitId(each) === unitToOpen);
    unitToOpen = null;
    if (unit) void unitEditor(unit);
}

function drawLogic() {
    if (!logic || !page || page.view !== 'logic') return;
    const units = logic.units.map((unit, index) => ({
        id: unitId(unit),
        runs: unit.runs === 'browser' ? 'browser' : 'server',
        order: index + 1,
        kind: T['views.unit.' + unit.kind] || unit.kind,
        title: unit.name + (unit.position !== undefined ? ' #' + (unit.position + 1) : ''),
        does: doesText(unit),
        paths: (unit.reads.length ? T['views.reads'] + ' ' + unit.reads.join(', ') : '') + (unit.writes.length ? '  ' + T['views.writes'] + ' ' + unit.writes.join(', ') : ''),
        chosen: unitId(unit) === chosenUnit,
        fixed: !unit.own,
        noServer: !unit.own || unit.runs !== 'browser',
        noBrowser: !unit.own || unit.runs === 'browser' || serverOnly(unit),
        // Its last run in the test run failed: said on the card, with the engine's reason
        failure: typeof unit.failed === 'string' ? fill(T['views.unitFailed'], { reason: unit.failed }) : '',
        noFailure: typeof unit.failed !== 'string'
    }));
    const handlers = logic.handlers.map((handler, index) => ({ id: 'h' + index, screen: handler.screen, does: handler.node.replace(/^\$\.screens\.[^.]+\.root/, '') + ' · ' + handler.event + ' → ' + commandsText(handler.commands) }));
    pageWrite({ units, handlers, hasUnits: units.length > 0, noHandlers: handlers.length === 0 });
}

async function logicHeard(name, payload) {
    const id = typeof payload === 'string' ? payload : payload && typeof payload === 'object' && typeof payload.key === 'string' ? payload.key : '';
    const unit = logic && logic.units.find((each) => unitId(each) === id);
    switch (name) {
        case 'open': if (unit) void unitEditor(unit); return;
        case 'move': {
            if (!unit) return;
            // The button moves a unit to the other lane; a drag says which lane it was dropped in
            const to = typeof payload === 'string' ? (unit.runs === 'browser' ? 'server' : 'browser') : payload.to;
            if (to === (unit.runs === 'browser' ? 'browser' : 'server')) { drawLogic(); return; }
            if (!unit.own) { says(fill(T['views.fromModule'], { module: unit.module || '' }), true); drawLogic(); return; }
            if (to === 'browser' && serverOnly(unit)) { says(T['views.mustServer'], true); drawLogic(); return; }
            const value = JSON.parse(JSON.stringify(unit.value || {}));
            if (to === 'browser') value.runs = 'browser'; else delete value.runs;
            if (!(await writeUnit(id, value, unit.value))) drawLogic();
            return;
        }
        case 'delete': if (unit && unit.own && confirm(fill(T['views.deleteUnitConfirm'], { name: unit.name }))) await writeUnit(id, null, unit.value); return;
        case 'create': {
            // The name is the one typed in the page, beside the kind
            const group = Object.hasOwn(UNIT_KINDS, payload) ? payload : 'rules';
            const typed = logicHearing.known('$.data.logic.unitName');
            const unitName = typeof typed === 'string' ? typed.trim() : '';
            if (!unitName) { says(T['views.unitNameNeeded'], true); return; }
            says('');
            pageWrite({ unitName: '' });
            // A new unit opens as an empty form and is written on its first Save
            if (logic && logic.units.some((each) => unitId(each) === group + '.' + unitName)) { says(fill(T['views.unitTaken'], { name: unitName }), true); return; }
            void unitEditor({ group, kind: UNIT_KINDS[group], name: unitName, own: true, isNew: true });
            return;
        }
        default:
    }
}

/**
 * Sets a unit, or removes it (value null), through the person's tools; true when it was written. The write is the next
 * step of the inspector's Undo, which sets the unit back to held (removes it when held is undefined)
 */
async function writeUnit(id, value, held) {
    const step = unitStep(id, id, value, held);
    const answer = await change('logic', { unit: id, ...(value === null ? { remove: true } : { value }) }, undefined, step);
    if (!answer) return false;
    shell.editorChanged();
    closeSide();
    await loadLogic();
    return true;
}

/**
 * The logic forms (docs/design/magnetic-editor-logic-forms.md, logicForms.ts): a unit of the app's own opens at the side
 * as a form of lines when the form holds it exactly, else as JSON with a note naming what the form does not show. The
 * form is kept here (unitOpen), each line's value as typed or chosen; a choice, Add, Move up and Remove draw the lines
 * again, typing does not. Save sends the whole unit once, at the page's revision
 */
let unitOpen = null;
/** The app scope the forms choose places from (the page's own read, /assets/reads.js), with the logic read's functions */
let logicScope = null;
async function scopeForForms() {
    let answer = {};
    try {
        answer = (await window.magneticReads.scope()) || {};
    } catch { /* the forms still offer a typed path */ }
    logicScope = { ...answer, functions: (logic && logic.functions) || [] };
    return logicScope;
}

/** A label's words: {word} filled with a line's words (a number, a name); a label without the mark stays as it is */
function wordsIn(key, words) {
    const text = T[key] || key;
    const joined = (words || []).join(', ');
    if (text.includes('{word}')) return joined ? text.replace('{word}', joined) : text.replace(/\s*\{word\}/, '');
    return text;
}
/** A choice in words: its text key with its name, or the name alone */
function optionText(option) {
    if (!option.label) return option.title !== undefined ? String(option.title) : String(option.value);
    const text = T[option.label] || option.label;
    if (text.includes('{word}')) return text.replace('{word}', option.title || '');
    return option.title ? text + ' · ' + option.title : text;
}
/** An expression without the {{ }} around it, as it is typed */
function bareExpression(text) {
    const found = /^\{\{([\s\S]*)\}\}$/.exec(String(text).trim());
    return found ? found[1].trim() : String(text);
}
function lineLabel(line) { return wordsIn(line.label, line.words); }
/** A line as a row of the side panel's list: one control shown, its value, its options by generated keys */
function lineRow(line) {
    const choice = line.kind === 'choice';
    const typed = line.kind === 'text' || line.kind === 'number';
    const options = choice ? [{ value: '', label: T['views.logic.choose'] }, ...(line.options || []).map((option, index) => ({ value: 'o' + (index + 1), label: optionText(option) }))] : [];
    const chosen = choice ? (line.options || []).findIndex((option) => option.value === line.value) : -1;
    let value = '';
    if (choice) value = chosen >= 0 ? 'o' + (chosen + 1) : '';
    else if (typed && line.value !== null && line.value !== undefined) value = line.role === 'expression' ? bareExpression(line.value) : String(line.value);
    const noted = line.kind === 'note' ? (line.key === 'states' ? (line.words || []).join(', ') : shown(line.value)) : '';
    return {
        id: line.id,
        label: lineLabel(line),
        text: line.kind === 'note' ? lineLabel(line) + ': ' + noted : '',
        value,
        checked: line.value === true,
        options,
        noHeading: line.kind !== 'heading',
        noNote: line.kind !== 'note',
        noChoice: !choice,
        noLine: !typed,
        noToggle: line.kind !== 'toggle',
        addText: line.kind === 'heading' && line.add ? T['views.logic.add.' + line.add] || '' : '',
        noAdd: !(line.kind === 'heading' && line.add),
        upText: T['views.logic.moveUp'],
        noUp: !line.up,
        removeText: T['views.logic.remove'],
        noRemove: !line.remove
    };
}
/** What a unit holds that the form does not, in words */
function fitsNotText(fitsNot) { return fill(T['views.logic.fitsNot'], { part: T['views.logic.miss.' + fitsNot] || fitsNot }); }

/** A rule the inspector made: Save a record's press rule, or a computed value; null for any other unit */
function madeByOf(group, value) {
    if (group !== 'rules' || !value || typeof value !== 'object') return null;
    const when = value.when && typeof value.when === 'object' ? value.when : {};
    const list = Array.isArray(value.do) ? value.do : [];
    const pressed = typeof when.path === 'string' ? /^#([A-Za-z_][\w-]*)\.pressed$/.exec(when.path) : null;
    if (pressed && list.some((command) => command && command.command === 'save-data')) return { kind: 'save', part: pressed[1] };
    const first = list[0];
    const shows = list.length === 1 && first && first.command === 'set' && typeof first.target === 'string' ? /^#([A-Za-z_][\w-]*)\._text$/.exec(first.target) : null;
    if (shows && computedOf(value, shows[1]) !== undefined) return { kind: 'computed', part: shows[1] };
    return null;
}

/** Draws the unit open at the side: its lines, or its JSON, with a note */
function drawUnit(note) {
    const open = unitOpen;
    if (!open) return;
    const form = open.mode === 'form';
    if (!form) sideCode = open.code;
    sideWrite({
        unitLines: form ? open.form.lines.map(lineRow) : [],
        noUnit: !form,
        noUnitPart: false,
        unitNote: note || '',
        noUnitNote: !note,
        madeBy: open.madeBy ? fill(T[open.madeBy.kind === 'save' ? 'views.logic.madeBySave' : 'views.logic.madeByComputed'], { part: open.madeBy.part }) : '',
        openPartText: open.madeBy ? fill(T['views.logic.openPart'], { part: open.madeBy.part }) : '',
        noMadeBy: !open.madeBy,
        noJsonSwitch: !form,
        noFormSwitch: form,
        code: form ? '' : open.code,
        noCode: form,
        noSave: form
    });
}

/** The form after a change of its lines, drawn again */
function redrawForm(next) {
    if (!unitOpen || !next) return;
    unitOpen.form = next;
    drawUnit('');
}
function unitLine(id) { return unitOpen && unitOpen.mode === 'form' ? unitOpen.form.lines.find((line) => line.id === id) : undefined; }
/** A line's value set without drawing the form again: what is typed keeps its focus */
function keepLine(id, value) {
    unitOpen.form = { ...unitOpen.form, lines: unitOpen.form.lines.map((line) => (line.id === id ? { ...line, value } : line)) };
}
/** A choice made: the option behind its key; a choice that reports the value it holds changes nothing */
function unitChose(row) {
    const line = row && unitLine(row.id);
    if (!line || line.kind !== 'choice') return;
    const at = /^o(\d+)$/.exec(String(row.value || ''));
    const option = at ? (line.options || [])[Number(at[1]) - 1] : undefined;
    const value = option ? option.value : null;
    if (value === line.value) return;
    redrawForm(unitChosen(unitOpen.form, line.id, value, logicScope));
}
/** A text or number typed: a number reads as one, an expression is kept inside {{ }} */
function unitTyped(row) {
    const line = row && unitLine(row.id);
    if (!line || (line.kind !== 'text' && line.kind !== 'number')) return;
    const text = row.value === null || row.value === undefined ? '' : String(row.value);
    let value = text;
    if (line.kind === 'number') value = text.trim() === '' ? null : Number.isFinite(Number(text)) ? Number(text) : text;
    else if (line.role === 'expression') value = text.trim() === '' ? null : /^\{\{/.test(text.trim()) ? text.trim() : '{{ ' + text.trim() + ' }}';
    keepLine(line.id, value);
}
/** A switch flipped: a value's true or false, else on (Any other value, wait for the write) or left out */
function unitToggled(row) {
    const line = row && unitLine(row.id);
    if (!line || line.kind !== 'toggle') return;
    const on = row.value === true;
    keepLine(line.id, line.other || line.key.endsWith('.await') ? (on ? true : null) : on);
}

/** The first refusal of the last save, on the line it names (its path under the unit), in the person's words where they exist */
function refusalAtLine(form, id) {
    const first = lastRefusal.find((error) => error && error.severity !== 'warning') || lastRefusal[0];
    if (!first) return '';
    const message = first.code === 'SUI-LOGIC-EXPRESSION' ? T['inspect.expressionInvalid'] : first.message || T['views.refused'];
    const base = '$.logic.' + id;
    const path = typeof first.statePath === 'string' ? first.statePath : '';
    const at = path === base ? '' : path.startsWith(base + '.') ? path.slice(base.length + 1) : null;
    if (at === null) return message;
    let found = null;
    let length = -1;
    for (const line of form.lines) {
        if (!line.path) continue;
        const steps = formSteps(form.lines, line.path);
        if (!steps) continue;
        const own = steps.join('.');
        if ((at === own || at.startsWith(own + '.')) && own.length > length) { found = line; length = own.length; }
    }
    return found ? fill(T['views.logic.refusedAt'], { label: lineLabel(found), message }) : message;
}

/** An expression typed is checked as the inspector checks one: its braces, its brackets, the functions it calls */
function expressionRefusal(form) {
    for (const line of form.lines) {
        if (line.role !== 'expression' || typeof line.value !== 'string') continue;
        const bare = bareExpression(line.value);
        if (bare.trim() === '') continue;
        const problem = expressionProblem(bare, { functions: EXPRESSION_FUNCTIONS });
        let words = null;
        if (problem === 'braces') words = T['inspect.expressionBraces'];
        else if (problem === 'brackets') words = T['inspect.expressionBrackets'];
        else if (problem === 'function') words = fill(T['inspect.expressionFunction'], { name: expressionCalls(bare).find((name) => !EXPRESSION_FUNCTIONS.includes(name)) || '' });
        if (words) return fill(T['views.logic.refusedAt'], { label: lineLabel(line), message: words });
    }
    return null;
}

/** Save of the form: the whole unit once; a refusal shows on its line and the lines stay as typed */
async function saveUnit() {
    const open = unitOpen;
    if (!open || open.mode !== 'form') return;
    const refused = expressionRefusal(open.form);
    if (refused) { drawUnit(refused); return; }
    if (!(await writeUnit(open.id, unitValue(open.form), heldNow(open))) && unitOpen === open) drawUnit(refusalAtLine(open.form, open.id));
}
/** The open unit's value as the page's last logic read holds it (undefined when the app has no such unit), the Undo step's way back */
function heldNow(open) {
    const unit = logic && logic.units.find((each) => unitId(each) === open.id);
    return logic ? (unit ? unit.value : undefined) : open.held;
}
/** Save of the JSON: the unit as typed */
async function saveUnitJson(text) {
    const open = unitOpen;
    if (!open) return;
    const value = codeValue(text);
    if (value === undefined) return;
    open.code = typeof text === 'string' ? text : sideCode;
    if (!(await writeUnit(open.id, value, heldNow(open))) && unitOpen === open) drawUnit(refusalAtLine(open.form, open.id));
}
/** Edit as JSON: the JSON the form would write now */
function unitToJson() {
    if (!unitOpen || unitOpen.mode !== 'form') return;
    unitOpen.code = JSON.stringify(unitValue(unitOpen.form), null, 2);
    unitOpen.mode = 'json';
    drawUnit('');
}
/** Back to the form: drawn from the JSON typed when the form holds it, else the note says why and the text stays */
function unitToForm(text) {
    const open = unitOpen;
    if (!open) return;
    const typedText = typeof text === 'string' ? text : sideCode;
    let value;
    try { value = JSON.parse(typedText); } catch { open.code = typedText; drawUnit(T['views.notJson']); return; }
    const made = unitForm(open.group, value, logicScope);
    open.code = typedText;
    if (made.fitsNot !== null) { drawUnit(fitsNotText(made.fitsNot)); return; }
    open.form = made.form;
    open.mode = 'form';
    drawUnit('');
}
/** The part an inspector-made rule is about, opened in the inspector on its screen */
function openMadeBy() {
    const made = unitOpen && unitOpen.madeBy;
    if (!made) return;
    const part = ((logicScope && logicScope.parts) || []).find((each) => each.name === made.part && each.named !== false);
    if (!part || typeof part.path !== 'string') return;
    closeSide();
    const screen = part.path.startsWith('$.screens.') ? part.path.split('.')[2] : null;
    if (screen) showScreen(screen); else setView('screens');
    if (shell.inspectPart) shell.inspectPart(part.path);
}

/** What the side panel's unit part does, by the names of SIDE_HEARING */
const unitActs = {
    unitChoice: (row) => unitChose(row),
    unitLine: (row) => unitTyped(row),
    unitToggle: (row) => unitToggled(row),
    unitAdd: (id) => { if (unitLine(id)) redrawForm(unitAdded(unitOpen.form, id, logicScope)); },
    unitUp: (id) => { if (unitLine(id)) redrawForm(unitMoved(unitOpen.form, id, logicScope)); },
    unitRemove: (id) => { if (unitLine(id)) redrawForm(unitRemoved(unitOpen.form, id, logicScope)); },
    unitJson: () => unitToJson(),
    unitForm: (text) => unitToForm(text),
    unitSave: () => saveUnit(),
    save: (text) => saveUnitJson(text),
    unitOpenPart: () => openMadeBy()
};

/**
 * A unit at the side: one of the app's own as a form, or as JSON when the form does not hold it; one of a logic module
 * as JSON, shown and not saved here. A new unit opens as an empty form
 */
async function unitEditor(unit) {
    const id = unitId(unit);
    const kind = (T['views.unit.' + unit.kind] || unit.kind) + ' · ' + T['views.runs.' + (unit.runs || 'server')];
    if (!unit.own) {
        unitOpen = null;
        await sideShow(id, {
            title: unit.name,
            ...notes(kind, '', fill(T['views.fromModule'], { module: unit.module || '' })),
            code: JSON.stringify(unit.value, null, 2),
            codeLabel: id,
            noCode: false,
            noSave: true
        }, {});
        chosenUnit = id;
        drawLogic();
        return;
    }
    const scope = await scopeForForms();
    const made = unit.isNew ? unitLines(unit.group, undefined, scope) : unitForm(unit.group, unit.value, scope);
    const fits = made.fitsNot === null;
    await sideShow(id, { title: unit.name, ...notes(kind, '', ''), codeLabel: id }, unitActs);
    unitOpen = {
        id,
        group: unit.group,
        name: unit.name,
        held: unit.isNew ? undefined : unit.value,
        form: made.form,
        mode: fits ? 'form' : 'json',
        code: JSON.stringify(unit.isNew ? unitValue(made.form) : unit.value, null, 2),
        madeBy: unit.isNew ? null : madeByOf(unit.group, unit.value)
    };
    drawUnit(fits ? '' : fitsNotText(made.fitsNot));
    chosenUnit = unit.isNew ? null : id;
    drawLogic();
}

// ---- The layers on the screen tiles --------------------------------------------------------------------------------

const infos = new Map();
let infoRevision = null;
let drawing = 0;
// The layers sit in one layer on the board page, under the editor's panels; each follows its card (see follow below)
const holder = document.createElement('div');
holder.className = 'views-layer';
holder.hidden = true;
const leads = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
leads.setAttribute('class', 'leads');
holder.append(leads);
shell.boardLayer(holder);
/** The layers drawn, each on the element of its card */
let drawn = [];
/** The leads between screens, by the names of the screens they join */
let leadPairs = [];

/** The screens' cards in the page (magneticScreens.cards): the live app is asked about its nodes, a preview is not */
function tiles() {
    const cards = window.magneticScreens && window.magneticScreens.cards ? window.magneticScreens.cards() : [];
    return cards.map((card) => ({ name: card.name, element: card.element, inspect: card.live && host ? (query) => host.inspect(query) : null }));
}

async function infoOf(name) {
    const revision = document.body.dataset.revision || '';
    if (revision !== infoRevision) { infos.clear(); infoRevision = revision; }
    if (!infos.has(name)) infos.set(name, window.magneticReads.screen(name).then((info) => info || null, () => null));
    return infos.get(name);
}

/**
 * The focused container of each screen's tile, by the screen's name: its path; the screen's root when none. The three
 * layers share it, so switching layers stays in the same container
 */
const focus = new Map();

/** The box at a path of a layout tree, or null */
function boxAt(layout, path) {
    if (layout.path === path) return layout;
    for (const child of layout.children) if (path === child.path || path.startsWith(child.path + '.')) return boxAt(child, path);
    return null;
}
/** The container a tile shows: the one focused, while it is still a container of the screen; else the root */
function focusOf(name, layout) {
    const path = focus.get(name);
    const found = path ? boxAt(layout, path) : null;
    return found && found.container ? found : layout;
}
/** The containers from the root down to a box */
function trailTo(layout, path, out = []) {
    out.push(layout);
    for (const child of layout.children) if (path === child.path || path.startsWith(child.path + '.')) return trailTo(child, path, out);
    return out;
}
function focusOn(name, path) {
    focus.set(name, path);
    void drawLayers();
}
function xrayButton(className, children, title, onclick) {
    const made = element('button', { type: 'button', className, title }, children);
    made.addEventListener('click', (event) => { event.stopPropagation(); onclick(); });
    return made;
}

/**
 * What the x-ray of a layer shows of a box: its lines (what its handlers run, or what it links), and whether it has
 * any; a part that could have some and has none is dimmed. Layout shows every box and no lines
 */
function xrayOf(kind, box, info) {
    if (kind === 'logic') {
        const lines = [
            ...info.handlers.filter((each) => each.node === box.path).map((each) => ({ text: each.event + ' → ' + commandsText(each.commands) })),
            ...info.pressed.filter((each) => each.node === box.path).map((each) => ({ text: '⚙ ' + each.unit.slice(each.unit.indexOf('.') + 1), unit: each.unit }))
        ];
        return { lines, has: lines.length > 0, could: box.events.length > 0, none: T['views.noHandler'] };
    }
    if (kind === 'data') {
        const lines = box.links.map((link) => ({ text: link.property + (link.writes ? ' ⇄ ' : ' ← ') + link.path }));
        return { lines, has: lines.length > 0, could: box.takesData, none: T['views.noLink'] };
    }
    return { lines: [], has: true, could: true, none: '' };
}
/** Whether a box is drawn in a layer: one with something of the layer, or that could have it, or a container holding one */
function keepFor(kind, box, info) {
    if (kind === 'layout') return true;
    const seen = xrayOf(kind, box, info);
    if (seen.has || (!box.container && seen.could)) return true;
    return box.container && box.children.some((child) => keepFor(kind, child, info));
}
/** A box's lines under its name: each a line of text, a rule that runs on its press a button that opens the rule */
function xrayLines(seen) {
    if (!seen.has) return seen.none ? element('div', { className: 'xlines' }, [element('span', { text: seen.none })]) : null;
    return element('div', { className: 'xlines' }, seen.lines.map((line) => (line.unit
        ? xrayButton('xunit', [element('span', { text: line.text })], line.text, () => shell.openUnit && shell.openUnit(line.unit))
        : element('span', { text: line.text, title: line.text }))));
}
/**
 * A box's tools beside its name, shown while the pointer is over it: its properties in the inspector, and in Layout its
 * removal from its container. The screen's root has the ⚙ only: it is the screen, which no container holds
 */
function xrayTools(kind, box, root = false) {
    const tool = (className, glyph, title, onclick) => {
        const made = xrayButton('xtool ' + className, [element('span', { text: glyph })], title, onclick);
        made.setAttribute('aria-label', title);
        return made;
    };
    return element('span', { className: 'xtools' }, [
        tool('props', '⚙', fill(T['views.propertiesOf'], { part: box.key }), () => shell.inspectPart(box.path)),
        kind === 'layout' && !root ? tool('remove', '✕', fill(T['views.removePart'], { part: box.key }), () => shell.removePart(box.path)) : null
    ]);
}
/** A name and its tools on one line */
function xrayLine(main, kind, box) {
    return element('div', { className: 'xline' }, [main, xrayTools(kind, box)]);
}
/** A child in a container's list: a part selects it in the inspector, a container becomes the focus */
function xrayRow(kind, box, name, info) {
    const label = [element('span', { text: box.key }), element('em', { text: box.container ? (box.layout || 'column') : box.component })];
    if (box.container) return xrayLine(xrayButton('xrow in', [...label, element('b', { text: '›' })], box.path, () => focusOn(name, box.path)), kind, box);
    const seen = xrayOf(kind, box, info);
    const head = xrayLine(xrayButton('xrow', label, box.path, () => shell.inspectPart(box.path)), kind, box);
    if (kind === 'layout') return head;
    return element('div', { className: 'xpart' + (seen.has ? '' : ' dim') }, [head, xrayLines(seen)]);
}
/** A plus drawn as two strokes, centred in its box: a text "+" sits on the font's baseline, off the circle's centre */
function plusMark() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 12 12');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M6 1.5v9M1.5 6h9');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-linecap', 'round');
    svg.append(path);
    return svg;
}
/** The + of a container: the library opens aimed at it, and the component pressed there is added at its end */
function xrayAdd(box) {
    const title = fill(T['views.addToPart'], { part: box.key });
    const add = xrayButton('xadd', [plusMark()], title, () => shell.placeInto(box.path, box.key, box.layout || 'column', box.accepts));
    add.setAttribute('aria-label', title);
    return add;
}
/** A container inside the focus: its key and layout, which focus it, its own lines, its children a row each, and its + in Layout */
function xrayCard(kind, box, name, info) {
    const head = xrayButton('xhead', [element('span', { text: box.key }), element('em', { text: box.layout || 'column' }), element('b', { text: '›' })], box.path, () => focusOn(name, box.path));
    const seen = xrayOf(kind, box, info);
    const own = kind !== 'layout' && seen.has ? xrayLines(seen) : null;
    const rows = box.children.filter((child) => keepFor(kind, child, info)).map((child) => xrayRow(kind, child, name, info));
    // The head over a rule, then what the container holds set in under it, so its children read as inside it
    const body = element('div', { className: 'xbody' }, [own, element('div', { className: 'xlist' }, rows), kind === 'layout' ? xrayAdd(box) : null]);
    return element('div', { className: 'xcard', 'data-xray-path': box.path }, [xrayLine(head, kind, box), body]);
}
/**
 * The focus of a tile: the containers from the root to it as a breadcrumb, its own lines, then its children as its
 * layout lays them out (each container a card, each part a row), and its + in Layout
 */
function xrayFocus(kind, layout, focused, name, info) {
    const crumbs = trailTo(layout, focused.path).map((box, index, all) => (index === all.length - 1
        ? element('span', { className: 'xcrumb now', text: box.key })
        : xrayButton('xcrumb', [element('span', { text: box.key })], box.path, () => focusOn(name, box.path))));
    const seen = xrayOf(kind, focused, info);
    const own = kind !== 'layout' && seen.has ? xrayLines(seen) : null;
    const shown = focused.children.filter((child) => keepFor(kind, child, info));
    const flow = shown.length > 0
        ? element('div', { className: 'xflow ' + (focused.layout === 'row' ? 'across' : focused.layout === 'grid' ? 'grid' : 'down') }, shown.map((child) => (child.container ? xrayCard(kind, child, name, info) : xrayRow(kind, child, name, info))))
        : kind === 'layout' ? null : element('div', { className: 'xempty', text: fill(T['views.xrayEmpty'], { part: focused.key }) });
    const top = element('div', { className: 'xline xtop' }, [element('nav', { className: 'xcrumbs' }, crumbs), xrayTools(kind, focused, focused === layout)]);
    return element('div', { className: 'xray ' + kind, 'data-xray-focus': focused.path }, [top, own, flow, kind === 'layout' ? xrayAdd(focused) : null]);
}
/**
 * A layer of a tile as an x-ray: the app dimmed under it, and the focused container's structure over it, as the layer
 * sees it. On the live tile the focus lies over the container's real box, grown to a size its lists fit in and kept in
 * the tile, the real box outlined; on a preview and for the root it fills the tile
 */
function drawXray(kind, layer, tile, info, rects) {
    const focused = focusOf(tile.name, info.layout);
    const width = tile.element.offsetWidth || 1;
    const height = tile.element.offsetHeight || 1;
    // Layout covers the app: its structure, not the app laid out (Boxes shows that); Data and Logic dim it
    layer.append(element('div', { className: 'xdim ' + kind }));
    const shown = xrayFocus(kind, info.layout, focused, tile.name, info);
    const rect = focused === info.layout ? null : rects.get(focused.path);
    if (rect) {
        const real = element('div', { className: 'xreal' });
        Object.assign(real.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' });
        layer.append(real);
        const w = Math.min(width, Math.max(rect.width, width * 0.45));
        const h = Math.min(height, Math.max(rect.height, height * 0.4));
        const x = Math.min(Math.max(0, rect.x - (w - rect.width) / 2), width - w);
        const y = Math.min(Math.max(0, rect.y), height - h);
        Object.assign(shown.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
    } else {
        Object.assign(shown.style, { left: '3%', top: '3%', width: '94%', height: '94%' });
    }
    layer.append(shown);
}

/** Every path of a screen's layout tree, the root first */
function pathsOf(box, out = []) {
    out.push(box.path);
    for (const child of box.children) pathsOf(child, out);
    return out;
}
/** Puts an element at a box in the tile's pixels, or at one relative to another box */
function placeAt(made, rect, from) {
    const x = from ? rect.x - from.x : rect.x;
    const y = from ? rect.y - from.y : rect.y;
    Object.assign(made.style, { left: x + 'px', top: y + 'px', width: Math.max(0, rect.width) + 'px', height: Math.max(0, rect.height) + 'px' });
}
/**
 * The space a container leaves, drawn in its box: its padding, as a content box whose shadow fills the rest of the box,
 * and the gaps between its children laid in a row or a column, each where two children that follow each other meet
 */
function shadeSpace(made, node) {
    if (!node.area) return;
    const pad = element('div', { className: 'xpad' });
    placeAt(pad, node.area.rect, node.rect);
    made.append(pad);
    const flow = node.area.flow;
    if (flow !== 'row' && flow !== 'column') return;
    const across = flow === 'row';
    const kids = node.children.map((child) => child.rect).filter((rect) => rect && rect.width > 0 && rect.height > 0)
        .sort((a, b) => (across ? a.x - b.x : a.y - b.y));
    for (let index = 1; index < kids.length; index++) {
        const before = kids[index - 1];
        const after = kids[index];
        const start = across ? before.x + before.width : before.y + before.height;
        const end = across ? after.x : after.y;
        if (end - start < 1) continue;
        const gap = element('div', { className: 'xgap' });
        const content = node.area.rect;
        placeAt(gap, across
            ? { x: start, y: content.y, width: end - start, height: content.height }
            : { x: content.x, y: start, width: content.width, height: end - start }, node.rect);
        made.append(gap);
    }
}
/**
 * The Boxes layer of the live tile: every node outlined at its real box, a container dashed with its tag (key, layout
 * and settings) and a part thin with its tag shown on hover. The pointer over a box lights it and shades the padding and
 * gaps of the container holding it, and its own when it is a container; a press selects it in the inspector
 */
function drawBoxes(layer, info, nodes) {
    const measured = new Map(nodes.filter((node) => node.rect).map((node) => [node.path, node]));
    const drawnBoxes = new Map();
    const walk = (box, parent) => {
        const node = measured.get(box.path);
        if (node && (node.rect.width > 0 || node.rect.height > 0)) {
            const kind = box.container ? (box.layout || 'column') : box.component;
            const tag = box.key + ' · ' + kind + (box.container && box.note ? ' · ' + box.note : '');
            const made = element('div', { className: 'xbox' + (box.container ? ' holds' : ''), 'data-box-path': box.path, title: tag }, [element('span', { className: 'xtag', text: tag })]);
            placeAt(made, node.rect);
            if (box.container) shadeSpace(made, node);
            const holder = parent ? drawnBoxes.get(parent.path) : null;
            made.addEventListener('pointerenter', () => { made.classList.add('hot'); if (holder) holder.classList.add('around'); });
            made.addEventListener('pointerleave', () => { made.classList.remove('hot'); if (holder) holder.classList.remove('around'); });
            made.addEventListener('click', (event) => { event.stopPropagation(); shell.inspectPart(box.path); });
            drawnBoxes.set(box.path, made);
            layer.append(made);
        }
        for (const child of box.children) walk(child, box);
    };
    walk(info.layout, null);
}

async function drawTile(tile, run) {
    const kind = LAYERS.find((name) => layers[name]);
    if (view !== 'screens' || !kind) return;
    const info = await infoOf(tile.name);
    if (!info || run !== drawing) return;
    const layer = element('div', { className: 'tile-layer', 'data-layer-screen': tile.name });
    holder.append(layer);
    drawn.push({ tile, layer, at: '' });
    if (kind === 'boxes') {
        // Only the live tile is measured; a preview shows no boxes
        if (tile.inspect === null) return;
        const answer = await tile.inspect({ paths: pathsOf(info.layout) }).catch(() => undefined);
        if (run !== drawing) return;
        drawBoxes(layer, info, (answer && answer.nodes) || []);
        return;
    }
    let rects = new Map();
    const focused = focusOf(tile.name, info.layout);
    if (tile.inspect !== null && focused !== info.layout) {
        const answer = await tile.inspect({ paths: [focused.path] }).catch(() => undefined);
        if (run !== drawing) return;
        rects = new Map(((answer && answer.nodes) || []).filter((node) => node.rect).map((node) => [node.path, node.rect]));
    }
    drawXray(kind, layer, tile, info, rects);
    if (kind === 'data' && info.paths.length > 0) {
        layer.append(element('div', { className: 'side right' }, info.paths.map((path) => {
            const marks = (path.reads ? T['views.reads'] : '') + (path.reads && path.writes ? ' · ' : '') + (path.writes ? T['views.writes'] : '');
            const chip = element('button', { type: 'button', className: 'chip data' + (path.outside ? ' outside' : ''), title: path.path }, [document.createTextNode(path.path), element('em', { text: marks })]);
            chip.addEventListener('click', () => shell.ask(path.path, path.path));
            return chip;
        })));
    }
    if (kind === 'logic') {
        const chips = info.units.map((unit) => {
            const chip = element('button', { type: 'button', className: 'chip unit', title: unit.reads.concat(unit.writes).join(', ') }, [document.createTextNode((T['views.unit.' + unit.kind] || unit.kind) + ' ' + unit.name), element('em', { text: T['views.runs.' + unit.runs] })]);
            chip.addEventListener('click', () => { setView('logic'); });
            return chip;
        });
        if (info.handlers.length > 0) chips.unshift(element('span', { className: 'chip', text: fill(T['views.handlerCount'], { count: info.handlers.length }) + ' · ' + T['views.runs.browser'] }));
        if (chips.length > 0) layer.append(element('div', { className: 'side left' }, chips));
    }
}

/** Which screens lead to which, for the logic layer: drawn between the cards by placeLeads */
function drawLeads(all, run) {
    leadPairs = [];
    if (view !== 'screens' || !layers.logic) { placeLeads(); return; }
    const names = new Set(all.map((tile) => tile.name));
    void Promise.all(all.map((tile) => infoOf(tile.name))).then((list) => {
        if (run !== drawing) return;
        list.forEach((info) => {
            if (!info) return;
            for (const lead of new Set(info.navigates.filter((each) => each.to !== info.screen).map((each) => each.to))) {
                if (names.has(info.screen) && names.has(lead)) leadPairs.push([info.screen, lead]);
            }
        });
        placeLeads();
    });
}

/** The leads in the page's pixels, from the bottom of a card to the top of the one it leads to */
function placeLeads() {
    leads.replaceChildren();
    const boxes = new Map(drawn.map((each) => [each.tile.name, each.tile.element.getBoundingClientRect()]));
    const origin = shell.boardOrigin();
    for (const [fromName, toName] of leadPairs) {
        const from = boxes.get(fromName);
        const to = boxes.get(toName);
        if (!from || !to) continue;
        const x1 = from.left + from.width / 2 - origin.left;
        const y1 = from.bottom - origin.top;
        const x2 = to.left + to.width / 2 - origin.left;
        const y2 = to.top - origin.top;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const dip = Math.max(40, Math.abs(x2 - x1) / 3);
        path.setAttribute('d', 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + (y1 + dip) + ' ' + x2 + ',' + (y2 - dip) + ' ' + x2 + ',' + y2);
        path.setAttribute('data-lead', fromName + '>' + toName);
        leads.append(path);
    }
}

let layerTimer = null;
function drawLayers() {
    clearTimeout(layerTimer);
    return new Promise((resolve) => {
        layerTimer = setTimeout(() => {
            const run = ++drawing;
            for (const each of drawn) each.layer.remove();
            drawn = [];
            const all = tiles();
            cardsSeen = signature(all);
            holder.hidden = !layersShown();
            void Promise.all(all.map((tile) => drawTile(tile, run))).then(() => { placed(); drawLeads(all, run); resolve(); }, resolve);
        }, 120);
    });
}

// Drawn again when the cards change (one mounts, names start or end, the screens change), the document changes or
// the app navigates; between, each layer follows its card as the canvas pans and zooms
function layersShown() { return view === 'screens' && LAYERS.some((name) => layers[name]); }
/** How many frames pass between two looks at which cards are in the page */
const LOOK_AGAIN_FRAMES = 20;
let cardsSeen = '';
let looked = 0;
function signature(all) { return all.map((tile) => tile.name + (tile.inspect ? '*' : '') + (tile.element.className || '')).join(' '); }
/** Puts each layer on its card: its app's own size, moved and scaled as the card is; true when one moved */
function placed() {
    let moved = false;
    const origin = shell.boardOrigin();
    for (const each of drawn) {
        const element = each.tile.element;
        const box = element.getBoundingClientRect();
        const scale = box.width / (element.offsetWidth || 1) || 1;
        const left = box.left - origin.left;
        const top = box.top - origin.top;
        const at = [left, top, element.offsetWidth, element.offsetHeight, scale].join(' ');
        if (at === each.at) continue;
        each.at = at;
        moved = true;
        Object.assign(each.layer.style, { width: element.offsetWidth + 'px', height: element.offsetHeight + 'px', transform: 'translate(' + left + 'px, ' + top + 'px) scale(' + scale + ')' });
        each.layer.style.setProperty('--zoom', String(scale));
    }
    return moved;
}
function follow() {
    if (layersShown()) {
        if (++looked >= LOOK_AGAIN_FRAMES) {
            looked = 0;
            if (signature(tiles()) !== cardsSeen) void drawLayers();
        }
        if (placed()) placeLeads();
    }
    requestAnimationFrame(follow);
}
requestAnimationFrame(follow);
// A change to the app redraws the view; while a field of the side panel or of the page shown is being edited, once it
// is left
let reloadWaiting = false;
/** Whether the person types in a field of the side panel or of the page shown, through the shadow roots that hold it */
const editing = () => {
    const within = [sideElement, page && page.element, view === 'statenet' && net && net.element].filter(Boolean);
    let active = document.activeElement;
    let inside = false;
    while (active) {
        if (within.some((element) => element.contains(active))) inside = true;
        if (!active.shadowRoot || !active.shadowRoot.activeElement) break;
        active = active.shadowRoot.activeElement;
    }
    return inside && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
};
new MutationObserver(() => {
    if (view === 'screens') { if (layersShown()) void drawLayers(); return; }
    // The revision is written again as it was (a reconnect): Statenet's tree is read only for a new one
    if (view === 'statenet' && graph && (document.body.dataset.revision || null) === graphRevision) return;
    if (editing()) reloadWaiting = true; else void load();
}).observe(document.body, { attributes: true, attributeFilter: ['data-revision'] });
const reloadLeft = () => setTimeout(() => { if (reloadWaiting && !editing()) { reloadWaiting = false; if (view !== 'screens') void load(); } }, 0);
addEventListener('stateui:change', (event) => {
    const path = event.detail && typeof event.detail.path === 'string' ? event.detail.path : '';
    if (path.startsWith('$.route') && view === 'screens') void drawLayers();
});

editor.onReady(() => showSelector());
takeNetPage();
takeViewPages();
setTimeout(() => setView(view), 0);
window.magneticViews = { setView, view: () => view, theme: () => chosenTheme, drawLayers };
})();
`;
