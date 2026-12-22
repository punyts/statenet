import { partWriteError } from '../../domain/partLink.js';
import { screenNameProblem } from '../../domain/UiPart.js';
import { nearestNames } from '../../domain/nearestNames.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPartBodies } from '../../domain/UiPart.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import { APP_TREE } from '../../domain/nodeOperations.js';
import { hasScreen } from '../../domain/renameReferences.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import { PLACEHOLDER_ROOT } from './CreateApp.js';
import { checkPartApp, patternModels, treeOf } from '../partAppCheck.js';
import type { MissingPart, PatternSlot, TreeChoice, TreeOutcome } from '../partAppCheck.js';
import type { PartPatterns } from '../partPatterns.js';
import type { PatternCatalog } from '../ports/PatternCatalog.js';
import type { UiAppValidator } from '../ports/UiAppValidator.js';

export interface CreateScreenInput {
    readonly app: string;
    readonly name: string;
    /** The app's revision: adding a screen is a write of its app */
    readonly expectedRevision: number;
    readonly title?: string;
    /** Typed params by name (`{ type, required? }`), which a `navigate` to the screen passes */
    readonly params?: JsonObject;
    readonly root: TreeChoice;
}

export type CreateScreenResult =
    /** `slots`: the slots of the screen pattern, empty for a node tree */
    /** `patterns`: for a bare root, the screen patterns whose purpose matched the screen's name or title, to start from instead */
    | { readonly kind: 'created'; readonly revision: number; readonly warnings: readonly UiBuildError[]; readonly slots: readonly PatternSlot[]; readonly patterns: readonly PatternHint[] }
    /** The app does not exist; `nearest` are app names */
    | { readonly kind: 'not-found'; readonly nearest: readonly string[] }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'duplicate-name' }
    | { readonly kind: 'invalid-name'; readonly reason: string }
    | { readonly kind: 'missing-parts'; readonly missing: readonly MissingPart[] }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] }
    | Exclude<TreeOutcome, { readonly kind: 'tree' }>;

/** A screen pattern that may fit a screen built from a bare root */
export interface PatternHint {
    readonly name: string;
    readonly summary: string;
}

const MAX_HINTS = 3;

/** True for a root with at most one child: a screen about to be built node by node, which a pattern may build at once */
function isBare(root: JsonObject): boolean {
    const children = root['children'];
    return !isJsonObject(children) || Object.keys(children).length <= 1;
}

/** A screen made as a placeholder (`ui_app_create` screens): its root is still a bare panel and it has no locales */
function isPlaceholder(screen: unknown): boolean {
    if (!isJsonObject(screen) || screen['locales'] !== undefined) return false;
    const root = screen['root'];
    return isJsonObject(root) && Object.keys(root).length === 1 && root['component'] === PLACEHOLDER_ROOT.component;
}

/** The screen patterns whose purpose phrases matched the need; none for a weak search */
function hints(catalog: PatternCatalog, need: string): PatternHint[] {
    const found = catalog.search({ need: need.replace(/[-_]/g, ' '), kind: 'screen', limit: MAX_HINTS });
    if (found.weak) return [];
    return found.results.filter((hit) => !hit.byMeaning && hit.matched.length > 0).map((hit) => ({ name: hit.name, summary: hit.summary }));
}

/**
 * Adds a screen to an app, or fills a placeholder screen: title, params and a root (a node tree, or a library or owner pattern). It is a write of the app, so the
 * app's revision is checked and raised, and the app is checked as a whole first (`checkPartApp`). Added to an app with no
 * screens (its last was deleted), the screen becomes the app's start
 */
export class CreateScreen {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly validator: UiAppValidator,
        private readonly patterns: Pick<PartPatterns, 'catalog'>,
        private readonly report: UseCaseReport
    ) {}

    async execute(input: CreateScreenInput): Promise<CreateScreenResult> {
        const result = await this.create(input);
        this.report.info('Screen create', { outcome: result.kind, ...(result.kind === 'created' && { revision: result.revision }) });
        return result;
    }

    private async create(input: CreateScreenInput): Promise<CreateScreenResult> {
        const problem = screenNameProblem(input.name);
        if (problem !== undefined) return { kind: 'invalid-name', reason: problem };
        if (input.name === APP_TREE) return { kind: 'invalid-name', reason: `"${APP_TREE}" names the app node in the node tools, so no screen takes it` };
        const app = await this.parts.findByName('apps', input.app);
        if (app === undefined) return { kind: 'not-found', nearest: nearestNames(input.app, (await this.parts.list('apps')).map((summary) => summary.name)) };
        if (app.revision !== input.expectedRevision) return { kind: 'conflict', currentRevision: app.revision };
        const existing = hasScreen(app.body, input.name) ? (app.body.screens as unknown as JsonObject)[input.name] : undefined;
        if (existing !== undefined && !isPlaceholder(existing)) return { kind: 'duplicate-name' };
        const kept = isJsonObject(existing) ? existing : {};
        const models = 'pattern' in input.root ? await patternModels(this.parts, (app.body as { uses?: { data?: JsonObject } }).uses?.data) : undefined;
        const catalog = await this.patterns.catalog();
        const root = treeOf(input.root, catalog, `$.screens.${input.name}`, models);
        if (root.kind !== 'tree') return root;
        // A placeholder keeps what it holds (title, params, keep) unless the call gives it
        const title = input.title ?? kept['title'];
        const params = input.params ?? kept['params'];
        const screen = {
            ...kept,
            ...(title !== undefined && { title }),
            ...(params !== undefined && { params }),
            root: root.tree
        };
        // The first screen of an app with none is its start
        const body = { ...app.body, screens: { ...app.body.screens, [input.name]: screen }, start: app.body.start ?? input.name } as unknown as UiPartBodies['apps'];
        const check = await checkPartApp(this.parts, this.validator, input.app, body);
        if (check.kind !== 'checked') return check;
        const written = await this.parts.write('apps', input.app, body, input.expectedRevision);
        switch (written.kind) {
            case 'written':
                return { kind: 'created', revision: written.revision, warnings: check.warnings, slots: root.slots, patterns: 'node' in input.root && isBare(root.tree) ? hints(catalog, input.title ?? input.name) : [] };
            case 'conflict':
                return written;
            case 'not-found':
                return { kind: 'not-found', nearest: [] };
            case 'invalid':
                return { kind: 'invalid', errors: [partWriteError(written.reason)] };
        }
    }
}
