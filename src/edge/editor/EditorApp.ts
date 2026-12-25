import type { StampStore } from '../stores/index.js';
import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import type { StateUiServices } from '../../stateui/index.js';
import type { UiToolDefinition } from '../../stateui/index.js';
import { PersonPages } from '../pages/PersonPages.js';
import type { PageSource } from '../pages/PersonPages.js';
import { alone, type Exclusive } from '../stores/storage.js';

/** The name of each person's editor, an app of their own in their workspace */
export const EDITOR_APP = 'magnetic-editor';

/**
 * The editor as a StateUI app (docs/design/editor-all-stateui.md): panels floating over the canvas, mounted in its page
 * as every page of Magnetic's is (`appPage`), with the app it edits running beside it (`live`). Its logic does all it
 * does; the page writes what the server knows into its data once (`EDITOR_INPUTS`), and the person's settings reach it
 * as `message.settings`. Two parts are found by their key wherever they are: `stage`, the full-window area whose
 * children float, and `propertyFields`, the inspector's properties
 */
export const EDITOR_KEYS = { stage: 'stage', propertyFields: 'propertyFields' } as const;

/** The namespaces of the editor's data, a record each at `$.data.<namespace>` with a model of its own (magnetic's `RECORDS`) */
const NAMESPACES = [
    'app', 'chat', 'inspector', 'sharing', 'appearance', 'mounting', 'feedback', 'sheets', 'talk', 'choices', 'place', 'canvas', 'code', 'rail', 'screensPanel',
    'connectionsPanel', 'blocks', 'writes', 'inspect', 'sharedPanel', 'themesPanel'
] as const;

/** The model of a namespace of the editor's data */
const modelOf = (namespace: string): string => `magnetic-editor-${namespace.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

/** Where the page writes what the server knows of the app and the person into the editor's data, by name */
export const EDITOR_INPUTS = {
    appId: '$.data.app.appId',
    appName: '$.data.app.appName',
    workspaceName: '$.data.app.workspaceName',
    boardUrl: '$.data.app.boardUrl',
    pageLanguage: '$.data.app.pageLanguage',
    editorId: '$.data.app.editorId',
    notice: '$.data.app.notice',
    noNotice: '$.data.app.noNotice',
    blank: '$.data.app.blank',
    notBlank: '$.data.app.notBlank',
    themesApp: '$.data.themesPanel.themesApp',
    teamDefaults: '$.data.sharing.teamDefaults',
    models: '$.data.chat.models',
    personas: '$.data.appearance.personas',
    noPersonas: '$.data.appearance.noPersonas'
} as const;

/** The zoom chords the page takes from the live app (`data-host-keys`), which the editor's logic hears as its keys */
export const ZOOM_KEYS = { in: 'mod+shift+=', out: 'mod+shift+-' } as const;

/** The names of the models of the editor's data, a model per namespace and one per list: the inspector leaves them out */
export const EDITOR_MODELS: readonly string[] = [
    ...NAMESPACES.map(modelOf),
    ...['magnetic-message', 'magnetic-call', 'magnetic-link', 'magnetic-mount', 'magnetic-connection', 'magnetic-screen', 'inspector-component', 'inspector-link']
];

/** The most screens the canvas lays side by side in a row: the board's settings take 1 to this */
export const SCREEN_COLUMNS_MOST = 10;

/** The editor's contract: the ids and keys a published copy keeps */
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
