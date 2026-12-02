import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiEvent } from './PreviewHub.js';

/** Chromium could not be started: not installed, or the sandbox refused. The message says what to run */
export class BrowserUnavailableError extends Error {
    constructor(reason: string) {
        super(
            `The headless browser could not be started (${reason}). Install Chromium once with "npx playwright install chromium" and try again.`
        );
        this.name = 'BrowserUnavailableError';
    }
}

export const INTERACT_ACTIONS = ['click', 'fill', 'press', 'hover', 'select', 'choose', 'focus', 'key', 'drag'] as const;

/** The actions that need no path: `key` presses on whatever has focus */
export const PATHLESS_ACTIONS: readonly InteractAction[] = ['key'];
export type InteractAction = (typeof INTERACT_ACTIONS)[number];

/** The longest a `key` or `press` may hold its key down, in milliseconds */
export const MAX_HOLD_MS = 5000;

/** The tallest viewport a full-page capture grows to */
export const MAX_FULL_PAGE_HEIGHT = 16_000;

export interface InteractStep {
    readonly action: InteractAction;
    /** The state path of a node, such as `$.app.children.form.children.email` (the leading `$.` is optional); `key` takes none */
    readonly path?: string;
    /**
     * The text for `fill`, the key for `press` and `key` (`Enter`, `Space`), the option value or label for `select`
     * and `choose`, the state path of the drop target for `drag` or an offset `+dx,+dy` in page pixels
     */
    readonly value?: string;
    /** For `key` and `press`: hold the key down this many milliseconds before letting go, as a player steering a game does */
    readonly hold?: number;
}

export interface InteractStepResult {
    readonly index: number;
    readonly action: InteractAction;
    readonly path?: string;
    readonly ok: boolean;
    readonly error?: string;
}

export interface InteractResult {
    readonly results: readonly InteractStepResult[];
    readonly errors: readonly UiBuildError[];
    readonly events: readonly UiEvent[];
    readonly cursor: number;
    /** The drawings and scenes (by state path) still marked `data-render="pending"` when the wait for them ran out */
    readonly pending?: readonly string[];
    /** The scenes (by state path) whose game still moved when the wait for it to rest ran out */
    readonly moving?: readonly string[];
}

export interface ScreenshotOptions {
    readonly path?: string;
    readonly width?: number;
    readonly height?: number;
    /** A `mode` overlay name from `ui_tokens_list`, such as `dark` */
    readonly mode?: string;
    /** Grow the viewport to the height of the content, up to `MAX_FULL_PAGE_HEIGHT`; page captures only */
    readonly fullPage?: boolean;
}

export interface ScreenshotResult {
    readonly png: Buffer;
    readonly width: number;
    readonly height: number;
    readonly target: string;
    /** The drawings and scenes (by state path) still marked `data-render="pending"` when the wait for them ran out; the capture was taken anyway */
    readonly pending?: readonly string[];
}

export interface PreviewOpenResult {
    readonly rendered: boolean;
}

/** A screen of an app with screens, and its params, that `open` shows instead of the one the instance is on */
export interface PreviewScreen {
    readonly screen: string;
    readonly params?: Readonly<Record<string, unknown>>;
}

/** The query of a view URL that opens a screen: `?screen=<name>&params=<json>` */
export function screenQuery(at: PreviewScreen | undefined): string {
    if (at === undefined) return '';
    const query = new URLSearchParams({ screen: at.screen });
    if (at.params !== undefined) query.set('params', JSON.stringify(at.params));
    return `?${query.toString()}`;
}

/** A node the headless page draws: one per state path, in page order */
export interface RenderedNode {
    /** The state path of the node, such as `$.app.children.board.cols.k_open.body.main.slots.0` */
    readonly path: string;
    /** The component, from the element name: `ui-record-list` is `recordList` */
    readonly component: string;
    /** False when the node is drawn but has no box on screen (an inactive tab, a closed drawer) */
    readonly visible: boolean;
}

/**
 * What the tools and the live views need of the headless browser: one page per app that loads the same view page a
 * person opens. stateui-mcp's `BrowserPreview` is the Playwright implementation
 */
export interface PreviewBrowser {
    /** Opens the app's page, or reloads it, and waits until it rendered the revision */
    open(appId: string, revision: number, at?: PreviewScreen): Promise<PreviewOpenResult>;
    screenshot(appId: string, revision: number, options: ScreenshotOptions): Promise<ScreenshotResult>;
    /** The nodes the page draws at or below the state path `under` */
    rendered(appId: string, revision: number, under: string): Promise<RenderedNode[]>;
    interact(appId: string, revision: number, steps: readonly InteractStep[]): Promise<InteractResult>;
    closePage(appId: string): Promise<void>;
    close(): Promise<void>;
}
