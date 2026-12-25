import type { StampStore } from '../stores/index.js';
import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import type { StateUiServices } from '../../stateui/index.js';
import type { UiToolDefinition } from '../../stateui/index.js';
import type { Hearing } from '../http/raised.js';
import { PersonPages } from '../pages/PersonPages.js';
import type { PageSource } from '../pages/PersonPages.js';
import { alone, type Exclusive } from '../stores/storage.js';

/** The name of each person's editor, an app of their own in their workspace */
export const EDITOR_APP = 'magnetic-editor';

/**
 * The editor as a StateUI app: panels floating over the canvas, as Magnetic's editor has always looked. The page lays
 * the editor over the whole window, above the canvas, in the page itself; its screen and stage let presses through
 * (`passThrough`), it and its app draw no surface (`seeThrough`), and its panels take the presses, so the canvas shows
 * and a click anywhere else reaches it and the app on it.
 *
 * The page drives the editor through its data and the ids of its nodes only, never through the paths of its nodes, so a person (or
 * the agent) can move, restyle, add or drop any panel and the rest keeps working:
 *
 * - The page writes the editor's data, a record per namespace (`$.data.app`, `chat`, `inspector`, `sharing`,
 *   `appearance`, `mounting`, `feedback`, `canvas`, `rail`, `screensPanel`, `connectionsPanel`, `sharedPanel`: `RECORDS`), and the
 *   lists `messages`, `calls`, `links`, `components`, `screens`, `connections`, `shared` and `partData`.
 * - The page hears what the person does through the ids of the editor's nodes (`EDITOR_HEARING`) and acts on it.
 * - Two parts are found by their key wherever they are: `stage`, the full-window area whose children float (each is
 *   let through), and `propertyFields`, the panel the page fills with a field per property of the selected node. The
 *   inspector's tabs follow `$.data.inspector.tab`.
 */
export const EDITOR_KEYS = { stage: 'stage', propertyFields: 'propertyFields' } as const;

/**
 * What the page's script hears of the editor (src/http/raised.ts): `<id>.<event>` to the name its code acts on. A
 * node's id is mostly that name; the narrow rail's copies of the wide rail's buttons end in `Top`
 */
export const EDITOR_HEARING: Hearing = {
    'views.change': { name: 'view' },
    'viewMenu.change': { name: 'view' },
    'inspectorClose.press': { name: 'inspectorClose' }
};

/** The fields of the editor's data that are true until the page says otherwise: what starts hidden */
const HIDDEN_AT_FIRST = [
    'noSelection', 'noCrumbs', 'noFocus', 'noDataLine', 'noNotice', 'notWorking', 'notBlank', 'noStatus', 'noModels', 'noMessages', 'noContinue',
    'isHome', 'notHome', 'noScreensStatus', 'notInOrg', 'noConnectionsStatus', 'cannotManage', 'noSharedStatus', 'cannotManageData', 'noBudget', 'noShownIn',
    'noPersonas', 'noPersonaNote', 'noBranchPeople', 'hasBranchPeople', 'noCodeStatus', 'notPlacing', 'notShort'
];

type Operation = Record<string, unknown>;

const texts = (...fields: string[]): Operation[] => fields.map((field) => ({ op: 'set', field, type: 'string', default: '' }));

const flags = (...fields: string[]): Operation[] => fields.map((field) => ({ op: 'set', field, type: 'boolean', default: HIDDEN_AT_FIRST.includes(field) }));

/**
 * The editor's data by namespace: each is one record at `$.data.<namespace>` with a model of its own
 * (`magnetic-editor-<namespace>`, `magnetic-editor-screens-panel`), named for the part of the editor its fields are about. A field's name is unique
 * across the namespaces, so the page script names a field alone and `EDITOR_FIELDS` says where it is
 */
/** What the editor keeps in this browser (its WINDOW_LOGIC): the frame per app, the layers, the agent's model, the screens' mode per app */
const KEPT = ['frame', 'layers', 'model', 'mode', 'board', 'view'];
/** What the editor asks of the live app, each a `live` browser effect's holder */
const LIVE_ASKS = ['liveNavigate', 'liveLocale', 'liveTheme', 'liveMode', 'liveDraw', 'liveUndraw', 'liveFollow', 'liveSet'];
const RECORDS: Readonly<Record<string, readonly Operation[]>> = {
    // The app worked on and the window it is edited in: its name and workspace, a notice over everything, and whether
    // the window is narrow (below 760px) and the app blank
    app: [...texts('appId', 'appName', 'workspaceName', 'notice', 'boardUrl', 'pageLanguage'), ...flags('noNotice', 'isNarrow', 'isShort', 'notShort', 'blank', 'notBlank')],
    // The chat bar and the chat: the status and data lines, what the next request is about, the model, the agent's
    // activity and the person's agent use
    chat: [
        ...texts('status', 'dataLine', 'note', 'budgetLine'),
        // What the next request is about: a chip per thing, keyed by an id the page gives it
        { op: 'set', field: 'focusItems', type: 'object', default: {} },
        // What the view shown sends the agent: a fixed chip per part (the view, and in Screens each layer that is on)
        { op: 'set', field: 'contextItems', type: 'object', default: {} },
        { op: 'set', field: 'model', type: 'string', default: '' },
        { op: 'set', field: 'models', type: 'object', default: {} },
        // The person's agent use, in cents of their whole budget, and the ring's tone (accent, then warning, then danger)
        { op: 'set', field: 'budgetUsed', type: 'number', default: 0 },
        { op: 'set', field: 'budgetTotal', type: 'number', default: 1 },
        { op: 'set', field: 'budgetTone', type: 'string', default: 'accent' },
        ...flags('working', 'hasMessages', 'keepOpen', 'chatOff', 'notWorking', 'noStatus', 'noDataLine', 'noFocus', 'noModels', 'noMessages', 'noBudget', 'noContinue')
    ],
    // The inspector: what it is doing, the selection's breadcrumb and heading, the open tab, and the state path chosen
    inspector: [
        ...texts('inspectorStatus', 'heading'),
        { op: 'set', field: 'crumbs', type: 'object', default: {} },
        { op: 'set', field: 'crumbPressed', type: 'any' },
        { op: 'set', field: 'crumbAsk', type: 'any' },
        { op: 'set', field: 'tab', type: 'string', default: 'properties' },
        ...flags('noSelection', 'noCrumbs', 'hasSelection')
    ],
    // The Share sheet: what a new link allows, whether the org may open the app, whether the editor runs the org's team
    // defaults of it (docs/design/instance-layers-and-history.md), and what the last change said
    sharing: [
        ...texts('shareStatus', 'branchPerson'),
        { op: 'set', field: 'shareRight', type: 'string', default: 'use' },
        ...flags('orgOpen', 'teamDefaults', 'notInOrg'),
        // A branch of the person's own state shared with a person of the app's org: who, the path and the right, and
        // the people to choose from (docs/design/instance-layers-and-history.md, "Mounts")
        { op: 'set', field: 'branchPeople', type: 'object', default: {} },
        { op: 'set', field: 'branchPath', type: 'string', default: '$.screens.home' },
        { op: 'set', field: 'branchRight', type: 'string', default: 'read' },
        ...flags('noBranchPeople', 'hasBranchPeople')
    ],
    // The Appearance and language sheet: what the last choice said, the look in use that its menus show (the person's
    // settings, docs/design/person-settings.md; the shell writes it, since the editor's own `$.theme.active` and
    // `$.locale` are not set while a setting is the system's), and the persona this device uses ('-' for the base
    // settings) among the person's personas, with the note shown while one is
    appearance: [
        ...texts('prefsStatus'),
        { op: 'set', field: 'lookMode', type: 'string', default: 'system' },
        { op: 'set', field: 'lookMotion', type: 'string', default: 'system' },
        { op: 'set', field: 'lookLanguage', type: 'string', default: 'en' },
        { op: 'set', field: 'persona', type: 'string', default: '-' },
        { op: 'set', field: 'personas', type: 'object', default: {} },
        ...flags('noPersonas', 'noPersonaNote')
    ],
    // The Mounts sheet: what the last change said (docs/design/instance-layers-and-history.md, "Mounts")
    mounting: [...texts('mountsStatus')],
    // The feedback sheet: what is being written, and what sending it said
    feedback: [...texts('feedbackText', 'feedbackStatus'), { op: 'set', field: 'feedbackKind', type: 'string', default: 'bug' }],
    // The sheets' logic (magnetic's SHEETS_LOGIC): whether each sheet shows, its words, what a press asked and the question
    // a revoke asks first, each route's read and write (request, status, value, error), the lists shown and where the editor goes
    sheets: [
        ...['shareHidden', 'prefsHidden', 'mountsHidden', 'feedbackHidden'].map((field) => ({ op: 'set', field, type: 'boolean', default: true })),
        ...texts('sheetsPress', 'sheetsRow', 'sheetsQuestion', 'branchFirst', 'connectionsManageUrl', 'sharedManageUrl'),
        { op: 'set', field: 'sheetsWords', type: 'object', default: {} },
        { op: 'set', field: 'sheetsAct', type: 'any' },
        { op: 'set', field: 'sheetsConfirmed', type: 'number', default: 0 },
        { op: 'set', field: 'sheetsAsked', type: 'object', default: {} },
        { op: 'set', field: 'sheetsAnswered', type: 'any' },
        { op: 'set', field: 'mountOrder', type: 'array', default: [] },
        ...['branchesShown', 'mountsShown'].map((field) => ({ op: 'set', field, type: 'any' })),
        ...['shareRead', 'branchesRead', 'mountsRead', 'connectionsRead', 'sharedRead', 'shareMakeWrite', 'orgOpenWrite', 'linkRevokeWrite', 'branchShareWrite', 'branchRevokeWrite',
            'mountAddWrite', 'mountRemoveWrite', 'mountOrderWrite', 'feedbackWrite'].map((field) => ({ op: 'set', field, type: 'object', default: {} })),
        // What only the page can do, which the shell carries out: copy a link, open a page in a new tab, leave for another, ask the agent
        { op: 'set', field: 'shellGo', type: 'object', default: { go: '', value: '', at: 0 } }
    ],
    // The chat's logic (magnetic's CHAT_LOGIC): the agent's events the page heard, the conversation they fold into, a
    // request sent and what the editor held then, a press, the last line said of a request, what the next request is
    // about and the chip removed from it, the chat's words, and the agent's routes (a turn, stop, the agent use)
    talk: [
        ...['chatHeld', 'chatNext', 'chatAsk'].map((field) => ({ op: 'set', field, type: 'any' })),
        ...texts('chatSent', 'chatPress', 'chatSaid', 'chatFocusOut'),
        ...['chatFocus', 'chatFocusNext'].map((field) => ({ op: 'set', field, type: 'array', default: [] })),
        { op: 'set', field: 'chatFocusAdd', type: 'any' },
        { op: 'set', field: 'chatWords', type: 'object', default: {} },
        ...['agentEvents', 'turnsWrite', 'stopWrite', 'budgetRead'].map((field) => ({ op: 'set', field, type: 'object', default: {} }))
    ],
    // The frame's logic (FRAME_LOGIC): the frame turned and the size it takes, a press of the zoom and the zoom it asks of
    // the board, the tool in use (placing too), a layer's press, the chat, the agent's activity and the blank app's hint
    // shown or closed, what the page tells (whether the app has screens, a view other than Screens), the look in use, the
    // write of the person's settings and its answer the page applies, and the frame's words
    choices: [
        { op: 'set', field: 'turned', type: 'boolean', default: false },
        ...texts('frameNext', 'framePress', 'layerPress'),
        { op: 'set', field: 'toolNow', type: 'string', default: 'use' },
        { op: 'set', field: 'zoomGo', type: 'object', default: { kind: '', view: '', at: 0 } },
        ...['hintClosed', 'noScreens', 'appView'].map((field) => ({ op: 'set', field, type: 'boolean', default: false })),
        ...['chatHidden', 'drawerHidden', 'hintHidden'].map((field) => ({ op: 'set', field, type: 'boolean', default: true })),
        { op: 'set', field: 'lookApplied', type: 'object', default: {} },
        { op: 'set', field: 'personaApplied', type: 'string', default: '-' },
        { op: 'set', field: 'lookGo', type: 'object', default: { change: {}, look: {}, at: 0 } },
        ...['settingsWrite', 'frameWords'].map((field) => ({ op: 'set', field, type: 'object', default: {} }))
    ],
    // The address's and the keys' logic (PLACE_LOGIC): a key the page heard, a sheet's button pressed, what is open as the
    // address names it, what the address asked to open (Back, Forward, a link), and Escape passed on to the page. What
    // only a window does (WINDOW_LOGIC): the screen the address shows, the running app asked for, the link copied, and
    // what is kept in this browser (each read and each write a browser effect's holder)
    place: [
        { op: 'set', field: 'keyHeard', type: 'object', default: { key: '', at: 0 } },
        { op: 'set', field: 'keyEscape', type: 'object', default: { key: '', typing: false } },
        ...texts('keyPress', 'sheetAsk', 'openNow', 'screenAt', 'modelKeptShown', 'appQuery'),
        { op: 'set', field: 'openAsked', type: 'object', default: { side: '', at: 0 } },
        { op: 'set', field: 'escapeAt', type: 'number', default: 0 },
        { op: 'set', field: 'appOpen', type: 'boolean', default: false },
        ...['copyLink', 'addressRead', 'addressBack', ...KEPT.flatMap((name) => [`${name}Kept`, `${name}Keep`])].map((field) => ({ op: 'set' as const, field, type: 'object' as const, default: {} })),
        ...['addressHeld', 'addressNext', 'addressMoved'].map((field) => ({ op: 'set' as const, field, type: 'any' as const }))
    ],
    // The canvas: the view it shows (Screens, Statenet, Theme, Logic, Locale), the frame's device and size, the zoom, and
    // the language the board shows the app in while it is not the default (the line over the board and its way back)
    canvas: [
        ...texts('zoom', 'shownIn', 'backToDefault'),
        { op: 'set', field: 'view', type: 'string', default: 'screens' },
        { op: 'set', field: 'size', type: 'string', default: 'desktop' },
        // The frame's size among the common sizes of the device chosen (`1280x800`), and those sizes as options
        { op: 'set', field: 'frame', type: 'string', default: '1280x800' },
        { op: 'set', field: 'frames', type: 'object', default: {} },
        ...flags('notScreensView', 'noBoard', 'noShownIn'),
        // What the canvas's pages are handed (their embeddedApps' inputs) and keep here (their outputs)
        { op: 'set', field: 'noBack', type: 'boolean', default: true },
        ...texts('themeOpen', 'themeChosen', 'boardLocale', 'translating'),
        { op: 'set', field: 'languagesHeld', type: 'array', default: [] },
        { op: 'set', field: 'localeAsk', type: 'object', default: { go: '', locale: '', at: 0 } },
        // The Logic view's unit open at the side, and what the view asks (open a unit or a new one)
        ...texts('logicChosen'),
        { op: 'set', field: 'logicAsk', type: 'object', default: { go: '', unit: '', group: '', name: '', at: 0 } },
        // Statenet's page: the card the side shows, the parts made this visit, a stamp to read the tree again and what
        // the panels cover; back from it, where its view is and what it asks
        ...texts('statenetSide'),
        { op: 'set', field: 'statenetMade', type: 'array', default: [] },
        { op: 'set', field: 'statenetAgain', type: 'number', default: 0 },
        { op: 'set', field: 'statenetInset', type: 'object', default: { top: 0, right: 0, bottom: 0, left: 0 } },
        // The side page (magnetic-side): whether it shows, the unit the Logic view asks it to open, and where it asks the editor to go
        { op: 'set', field: 'sideHidden', type: 'boolean', default: true },
        { op: 'set', field: 'sideUnitAsk', type: 'object', default: { go: '', unit: '', group: '', name: '', scope: {}, at: 0 } },
        { op: 'set', field: 'sideGo', type: 'object', default: { to: '', at: 0 } },
        ...texts('viewLed'),
        { op: 'set', field: 'viewBack', type: 'number', default: 0 },
        { op: 'set', field: 'componentsLook', type: 'object', default: { x: 0, y: 0, zoom: 1 } },
        { op: 'set', field: 'componentsWritten', type: 'any' },
        { op: 'set', field: 'statenetLook', type: 'object', default: { x: 0, y: 0, zoom: 1 } },
        { op: 'set', field: 'statenetAsk', type: 'object', default: { go: '', id: '', at: 0 } },
        // The live app (magnetic's LIVE_LOGIC, 6p): what the editor reads of it and asks of it, and the stamp that has the
        // editor drawn again when it edits itself (`editorWritten`)
        ...['liveNode', 'liveData', 'liveRevision', 'liveFollowAsk', 'liveSetAsk', 'liveUnitAsking', 'liveUnitAsked'].map((field) => ({ op: 'set', field, type: 'any' })),
        ...['liveLetGo', 'previewBackPressed'].map((field) => ({ op: 'set', field, type: 'boolean', default: false })),
        ...LIVE_ASKS.map((name) => ({ op: 'set', field: name, type: 'object', default: {} })),
        { op: 'set', field: 'editorWritten', type: 'number', default: 0 },
        { op: 'set', field: 'turnsSeen', type: 'number', default: -1 }
    ],
    // Code mode (docs/design/magnetic-code-mode.md): Preview or Code, the part shown ("<kind>:<name>") among the app's
    // parts, Stored or Expanded, the text, the path at the cursor, the problems of the last refused write, and what the
    // pane says
    code: [
        ...texts('codeText', 'codePath', 'codeStatus'),
        { op: 'set', field: 'codeMode', type: 'string', default: 'preview' },
        { op: 'set', field: 'codePart', type: 'string', default: '' },
        { op: 'set', field: 'codeParts', type: 'object', default: {} },
        { op: 'set', field: 'codeShown', type: 'string', default: 'stored' },
        { op: 'set', field: 'codeProblems', type: 'object', default: {} },
        ...flags('codeReadonly', 'noCodeStatus'),
        // What Code mode holds (codeStep: the drafts, the part read or written), the event folded into it, a press of
        // its head, its words, the revision a write answered, the part the cursor names on leaving, and the view route's
        // list, read and write
        ...['codeHeld', 'codeNext', 'codeEvent', 'codeWords', 'codeInspect'].map((field) => ({ op: 'set', field, type: 'any' })),
        { op: 'set', field: 'codePress', type: 'string', default: '' },
        { op: 'set', field: 'codeRevision', type: 'number', default: 0 },
        ...['codeList', 'codeRead', 'codeWrite'].map((field) => ({ op: 'set', field, type: 'object', default: {} }))
    ],
    // The rail: the pointer tool, the layers on the screen tiles, and how its buttons look: solid while on, ghost while
    // off, the accent while on, the ink while off (the page writes the looks with the tool, the layers and the panels)
    rail: [
        { op: 'set', field: 'tool', type: 'string', default: 'use' },
        { op: 'set', field: 'layers', type: 'object', default: { layout: false, data: false, logic: false, boxes: false } },
        { op: 'set', field: 'sidePanel', type: 'string', default: '' },
        { op: 'set', field: 'sidePanelAsk', type: 'string', default: '' }
    ],
    // The Screens panel: the screen worked on, the names typed, what the last change said, and how many screens the
    // canvas lays side by side before it starts a new row
    screensPanel: [
        ...texts('screenName', 'screenRename', 'screenNew', 'screensStatus', 'screenPress', 'screenGoTo', 'boardPick'),
        { op: 'set', field: 'screenColumns', type: 'number', default: 5 },
        { op: 'set', field: 'screenNamesBelow', type: 'number', default: 0.4 },
        ...flags('isHome', 'notHome', 'noScreensStatus', 'screenNamesChosen', 'boardHand'),
        { op: 'set', field: 'boardEditing', type: 'boolean', default: true },
        ...['boardList', 'boardFrame', 'boardArea', 'boardInset', 'boardAddress', 'boardAsk', 'boardPan', 'boardPlaces'].map((field) => ({ op: 'set' as const, field, type: 'object' as const, default: {} })),
        ...['boardMark', 'boardDropping', 'boardGo', 'boardRelay', 'boardCodeAsk'].map((field) => ({ op: 'set' as const, field, type: 'any' as const })),
        // Where a library block placed on the board goes (BLOCKS_LOGIC): 'board', 'gaps' or none
        { op: 'set', field: 'boardBlockZones', type: 'string', default: '' },
        { op: 'set', field: 'boardZoom', type: 'number', default: 1 },
        { op: 'set', field: 'boardClearNew', type: 'number', default: 0 }
    ],
    // The Connections panel: what it says of the workspace's connections, and whether the person may manage them
    connectionsPanel: [...texts('connectionsStatus'), ...flags('noConnectionsStatus', 'cannotManage')],
    // The Blocks modal (docs/design/magnetic-editor-blocks.md): whether it is open, the layer shown (components,
    // screens, themes, data or logic), and the group chosen among the layer's groups
    blocks: [
        { op: 'set', field: 'libraryOpen', type: 'boolean', default: false },
        { op: 'set', field: 'blockLayer', type: 'string', default: 'components' },
        { op: 'set', field: 'blockGroup', type: 'string', default: 'all' },
        { op: 'set', field: 'blockGroups', type: 'object', default: {} },
        { op: 'set', field: 'blockHint', type: 'string', default: '' },
        // The library opened by a + of the Layout layer: its components only, its tabs hidden
        { op: 'set', field: 'blockAimed', type: 'boolean', default: false },
        // The line over the board while a component is being placed: what to do, and whether it is hidden
        { op: 'set', field: 'placingHint', type: 'string', default: '' },
        ...flags('notPlacing'),
        // The Blocks as the editor's logic (BLOCKS_LOGIC, 6k): the words typed, a card pressed or grabbed, a drag let go and
        // Cancel (each made an ask), what the Blocks hold between runs, the reads of the catalog and of a layer, and what
        // the shown compute asks of the rest of the editor
        ...texts('blocksSearch', 'blocksPress', 'blocksGrab'),
        { op: 'set', field: 'blocksLetGo', type: 'boolean', default: false },
        { op: 'set', field: 'blocksCancel', type: 'boolean', default: false },
        { op: 'set', field: 'placingBusy', type: 'boolean', default: false },
        ...texts('blocksLayerShown', 'blocksGroupShown'),
        ...['blocksAsk', 'blocksHeld', 'blocksNext', 'blocksRows', 'blocksIcons', 'blocksTool', 'blocksOpen', 'blocksSaid', 'blocksSelect', 'blocksChat', 'blocksWords'].map((field) => ({ op: 'set' as const, field, type: 'any' as const })),
        { op: 'set', field: 'blocksCatalog', type: 'object', default: {} },
        { op: 'set', field: 'blocksLayerRead', type: 'object', default: {} }
    ],
    // The app's document writes (docs/design/editor-all-stateui.md, stage 3): the revision the editor holds, each
    // write effect's holder (request, status, value, error), and their Undo history (4d: { undo, redo, replayed, run })
    writes: [
        { op: 'set', field: 'heldRevision', type: 'number', default: 0 },
        { op: 'set', field: 'history', type: 'object', default: { undo: [], redo: [], replayed: 0 } },
        { op: 'set', field: 'nodesWrite', type: 'object', default: {} },
        { op: 'set', field: 'screensWrite', type: 'object', default: {} },
        { op: 'set', field: 'viewsWrite', type: 'object', default: {} },
        { op: 'set', field: 'logicWrite', type: 'object', default: {} },
        // The inspector's writes (INSPECT_WRITES_LOGIC, 6j): a part's nodes, and its logic units and translations
        { op: 'set', field: 'inspectWrite', type: 'object', default: {} },
        { op: 'set', field: 'inspectViewsWrite', type: 'object', default: {} },
        // The Blocks' writes (BLOCKS_LOGIC, 6k): a part placed or a dataset linked, and a library block put to use
        { op: 'set', field: 'placeWrite', type: 'object', default: {} },
        { op: 'set', field: 'blocksWrite', type: 'object', default: {} }
    ],
    // The inspector's sections (stage 4c): the node read and its scope, a part to select, and per section the intent
    // the person gave and the write made of it; what a section shows is its nodes' own state
    inspect: [
        { op: 'set', field: 'nodeInfo', type: 'any' },
        { op: 'set', field: 'nodeScope', type: 'any' },
        ...texts('inspectPath', 'inspectSelected'),
        { op: 'set', field: 'inspectLive', type: 'any' },
        { op: 'set', field: 'inspectSource', type: 'object', default: {} },
        { op: 'set', field: 'inspectLibrary', type: 'object', default: {} },
        { op: 'set', field: 'inspectAgain', type: 'number', default: 0 },
        // The inspector's writes (INSPECT_WRITES_LOGIC, 6j): a person's ask, what the writes hold between runs and the
        // next of it, and what they ask of the editor: what is said, a part read again, a part, view, unit or tab to
        // show, what a section holds; and the property inspectors' events heard
        ...['inspectAsk', 'writesHeld', 'writesNext', 'writesSaid', 'writesAgain', 'writesSelect', 'writesView', 'writesUnit', 'writesTab', 'writesKeep', 'propsChange', 'propsLink', 'styleChange'].map((field) => ({ op: 'set', field, type: 'any' })),
        { op: 'set', field: 'goTo', type: 'string', default: '' },
        { op: 'set', field: 'nameIntent', type: 'any' },
        { op: 'set', field: 'nameWrite', type: 'any' },
        { op: 'set', field: 'dataIntent', type: 'any' },
        { op: 'set', field: 'dataWrite', type: 'any' },
        { op: 'set', field: 'layoutIntent', type: 'any' },
        { op: 'set', field: 'layoutWrite', type: 'any' },
        { op: 'set', field: 'eventsIntent', type: 'any' },
        { op: 'set', field: 'eventsWrite', type: 'any' },
        { op: 'set', field: 'eventsHeld', type: 'any' },
        { op: 'set', field: 'propertiesIntent', type: 'any' },
        { op: 'set', field: 'propertiesWrite', type: 'any' },
        { op: 'set', field: 'propertiesHeld', type: 'any' },
        { op: 'set', field: 'propertiesLanguages', type: 'any' },
        { op: 'set', field: 'propertiesTyped', type: 'object', default: {} },
        { op: 'set', field: 'liveState', type: 'object', default: {} },
        { op: 'set', field: 'styleTokens', type: 'array', default: [] },
        { op: 'set', field: 'styleTheme', type: 'object', default: {} },
        { op: 'set', field: 'styleNoteHidden', type: 'boolean', default: true },
        // What the properties section's compute gives the inspectors, and the name section's values
        { op: 'set', field: 'propertiesView', type: 'object', default: { hidden: true, shapes: {}, groups: {}, values: {}, hide: [], choices: {}, replace: {} } },
        { op: 'set', field: 'nameValues', type: 'object', default: { name: '' } },
        // Make component (docs/design/make-component.md): its form open, the name it was asked with, its request effect's holder
        { op: 'set', field: 'makeOpen', type: 'boolean', default: false },
        { op: 'set', field: 'makeGo', type: 'string', default: '' },
        { op: 'set', field: 'makeWrite', type: 'object', default: { error: { reason: '' } } }
    ],
    // The Shared data panel: the same for the datasets shared with the workspace
    sharedPanel: [...texts('sharedStatus'), ...flags('noSharedStatus', 'cannotManageData')],
    // The Themes panel: its reads and writes are the editor page's own logic; the page script writes its app
    themesPanel: [
        ...texts('themesApp', 'themesShown', 'themesShownName', 'themesShownKey', 'themesToggle', 'themesDefault'),
        { op: 'set', field: 'themesStale', type: 'number', default: 0 },
        { op: 'set', field: 'themesRead', type: 'object', default: {} },
        { op: 'set', field: 'themesRows', type: 'any', default: [] },
        { op: 'set', field: 'themesShownOptions', type: 'object', default: {} },
        // the mode the screens show, the edited app's own and apart from the editor's: system follows the editor's setting
        { op: 'set', field: 'themesShownMode', type: 'string', default: 'system' },
        { op: 'set', field: 'themesWrite', type: 'object', default: { error: { reason: '' } } }
    ]
};

/** The model of a namespace of the editor's data */
const modelOf = (namespace: string): string => `magnetic-editor-${namespace.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

/**
 * Where each field the page script names is: a field of the editor's data to its data path (`status` to
 * `$.data.chat.status`), made from the models. The script (src/http/shell.ts, `ed`) keeps the field names and writes each at
 * its path here
 */
export const EDITOR_FIELDS: Readonly<Record<string, string>> = (() => {
    const paths: Record<string, string> = {};
    const add = (field: string, path: string): void => {
        if (paths[field] !== undefined) throw new Error(`The editor's field ${field} is in two namespaces`);
        paths[field] = path;
    };
    for (const [namespace, operations] of Object.entries(RECORDS)) for (const operation of operations) add(String(operation['field']), `$.data.${namespace}.${String(operation['field'])}`);
    return paths;
})();

/** The names of the models of the editor's data, a model per namespace and one per list: the inspector leaves them out */
export const EDITOR_MODELS: readonly string[] = [
    ...Object.keys(RECORDS).map(modelOf),
    ...['magnetic-message', 'magnetic-call', 'magnetic-link', 'magnetic-mount', 'magnetic-connection', 'magnetic-screen', 'inspector-component', 'inspector-link']
];

/** The most screens the canvas lays side by side in a row: the board's settings take 1 to this */
export const SCREEN_COLUMNS_MOST = 10;

/** The editor's contract with `shell.ts` */
export const EDITOR: PageContract = contractOf(EDITOR_APP, 'The editor', ['request', 'home'], [EDITOR_KEYS.stage, EDITOR_KEYS.propertyFields]);

/**
 * Each person's editor: an app in their own workspace (`magnetic-editor`), copied from Magnetic's version (the system
 * seed's, or an admin's published edit of it) the first time they edit, and again when Magnetic's changes, unless they
 * changed theirs (`PersonPages`). They open it in the editor like any app, and reset it to Magnetic's
 */
export class EditorApps extends PersonPages {
    constructor(
        toolsOf: (services: StateUiServices) => readonly UiToolDefinition[],
        /** Where the version of each person's editor, and the revision Magnetic left it at, is kept */
        stamps: StampStore,
        /** Magnetic's version of the editor */
        source: () => PageSource,
        /** Keeps two servers from making the same person's editor at once */
        exclusive: Exclusive = alone
    ) {
        super(EDITOR_APP, 'editor', toolsOf, stamps, source, exclusive);
    }
}
