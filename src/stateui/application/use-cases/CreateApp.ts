import type { Archetype } from '@punyts/stateui-app/core';
import { partNameProblem, screenNameProblem } from '../../domain/UiPart.js';
import { APP_TREE } from '../../domain/nodeOperations.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPartBodies } from '../../domain/UiPart.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import { checkPartApp, patternModels, treeOf } from '../partAppCheck.js';
import type { MissingPart, PatternSlot, TreeChoice, TreeOutcome } from '../partAppCheck.js';
import type { PartPatterns } from '../partPatterns.js';
import type { UiAppValidator } from '../ports/UiAppValidator.js';
import { frameName, frameSlots, framedBase, framedRoot, menuItems, withPendingPart, writeAtPath } from '../screenFrames.js';
import type { FrameSlot } from '../screenFrames.js';

/** The screen a new app of parts starts with, so that `start` names a screen; `ui_screen_create` adds the rest */
export const FIRST_SCREEN = 'home';
const FIRST_SCREEN_TITLE = 'Home';
/** The root of a screen made as a placeholder: `ui_screen_create` fills a screen whose root is still this */
export const PLACEHOLDER_ROOT = { component: 'panel' } as const;
/** The component of the app node */
const APP_COMPONENT = 'app';

export interface CreatePartAppInput {
    readonly name: string;
    readonly title?: string;
    /** What the app is built as; `app` when absent */
    readonly archetype?: Archetype;
    /** `uses.themes`: theme names, the first the default */
    readonly themes?: readonly string[];
    /** `uses.data`: each name the app reads under `$.data` bound to `{ dataset }` or `{ model, scope: "person" }` */
    readonly data?: JsonObject;
    /** `uses.logic`: each logic module by name with `{ params }` */
    readonly logic?: JsonObject;
    /** The app node's own properties (`layout`, `toasts`, `on`); its component is `app`, its `_title` the title */
    readonly app?: JsonObject;
    /** The root of the first screen `home`: a node tree or a screen pattern; a bare `panel` when absent */
    readonly home?: TreeChoice;
    /**
     * The app's other screens, made as placeholders: a title, params and a bare panel root, which `ui_screen_create`
     * fills. A navigate to one of them is valid from the start
     */
    readonly screens?: readonly ScreenPlaceholder[];
    /**
     * A shell pattern that frames every screen (docs/design/framed-screens.md): copied once into the owner component
     * `<app>-frame`, its menu listing the screens, home and every placeholder placed in it
     */
    readonly frame?: { readonly pattern: string; readonly params?: JsonObject; readonly arrangement?: string };
}

export interface ScreenPlaceholder {
    readonly name: string;
    readonly title?: string;
    readonly params?: JsonObject;
    /** False leaves the screen out of the frame's menu, for a screen reached by a button */
    readonly menu?: boolean;
}

export type CreatePartAppResult =
    /** `slots`: the slots of the first screen's pattern, empty for a node tree */
    | {
          readonly kind: 'created';
          readonly name: string;
          readonly id: string;
          readonly revision: number;
          readonly warnings: readonly UiBuildError[];
          readonly slots: readonly PatternSlot[];
          /** The frame component made, with the shell's slots other than the content as paths in its tree */
          readonly frame?: { readonly name: string; readonly slots: readonly FrameSlot[] };
      }
    /** The frame pattern is not a shell that frames screens; `frames` names those that do */
    | { readonly kind: 'not-a-frame'; readonly pattern: string; readonly frames: readonly string[] }
    | { readonly kind: 'missing-parts'; readonly missing: readonly MissingPart[] }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] }
    | { readonly kind: 'invalid-name'; readonly reason: string }
    | { readonly kind: 'duplicate-name' }
    | Exclude<TreeOutcome, { readonly kind: 'tree' }>;

/**
 * Creates an app of parts: its title, the `uses` it is given, the app node (`{ component: "app" }` with the title as
 * `_title` and the given `layout`, `toasts` or `on`) and a first screen `home` that is its `start` (a node tree, or a
 * library or owner screen pattern). An app is its screens, with no shell around them at run time; given `frame`, a
 * shell pattern is copied once into the owner component `<app>-frame`, which home and each placeholder place with their
 * content at its content path (docs/design/framed-screens.md). The app is checked as a whole first (`checkPartApp`); nothing
 * is stored on a missing part or a blocking error
 */
export class CreatePartApp {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly validator: UiAppValidator,
        private readonly patterns: Pick<PartPatterns, 'catalog'>,
        private readonly report: UseCaseReport
    ) {}

    async execute(input: CreatePartAppInput): Promise<CreatePartAppResult> {
        const result = await this.create(input);
        this.report.info('Part app create', { outcome: result.kind, ...(result.kind === 'created' && { revision: result.revision }) });
        return result;
    }

    private async create(input: CreatePartAppInput): Promise<CreatePartAppResult> {
        const problem = partNameProblem(input.name);
        if (problem !== undefined) return { kind: 'invalid-name', reason: problem };
        const catalog = await this.patterns.catalog();
        const models = (input.home !== undefined && 'pattern' in input.home) || input.frame !== undefined ? await patternModels(this.parts, input.data) : undefined;
        let frame: { name: string; content: string; menu?: string; tree: JsonObject; slots: FrameSlot[] } | undefined;
        if (input.frame !== undefined) {
            const shell = catalog.get(input.frame.pattern);
            const at = shell?.frame;
            if (shell !== undefined && at === undefined) {
                return { kind: 'not-a-frame', pattern: input.frame.pattern, frames: catalog.names().filter((name) => catalog.get(name)?.frame !== undefined) };
            }
            const copied = treeOf(input.frame, catalog, '$', this.validator, models);
            if (copied.kind !== 'tree') return copied;
            const shellSlots = shell?.slots ?? {};
            const content = shellSlots[at?.content ?? '']?.path ?? '';
            const menu = at?.menu === undefined ? undefined : shellSlots[at.menu]?.path;
            frame = { name: frameName(input.name), content, ...(menu !== undefined && { menu }), tree: copied.tree, slots: frameSlots(copied.slots, '$', at?.content ?? '') };
        }
        const homeBase = frame === undefined ? `$.screens.${FIRST_SCREEN}` : framedBase(FIRST_SCREEN, frame);
        const home = input.home === undefined
            ? ({ kind: 'tree', tree: structuredClone(PLACEHOLDER_ROOT) as JsonObject, slots: [] } as const)
            : treeOf(input.home, catalog, homeBase, this.validator, 'pattern' in input.home ? models : undefined);
        if (home.kind !== 'tree') return home;
        const placeholderRoot = (): JsonObject => (frame === undefined ? structuredClone(PLACEHOLDER_ROOT) as JsonObject : { component: frame.name });
        const placeholders: Record<string, JsonObject> = {};
        for (const screen of input.screens ?? []) {
            const reason = screenNameProblem(screen.name) ?? (screen.name === APP_TREE ? `"${APP_TREE}" names the app node, so no screen takes it` : undefined);
            if (reason !== undefined) return { kind: 'invalid-name', reason };
            if (screen.name === FIRST_SCREEN || Object.hasOwn(placeholders, screen.name)) return { kind: 'invalid-name', reason: `The screen "${screen.name}" is named twice; home is the first screen` };
            placeholders[screen.name] = {
                ...(screen.title !== undefined && { title: screen.title }),
                ...(screen.params !== undefined && { params: screen.params }),
                root: placeholderRoot()
            };
        }
        const app = {
            ...(input.title !== undefined && { _title: input.title }),
            ...input.app,
            component: APP_COMPONENT
        };
        const uses = {
            ...(input.themes !== undefined && { themes: [...input.themes] }),
            ...(input.data !== undefined && { data: input.data }),
            ...(input.logic !== undefined && { logic: input.logic })
        };
        const body = {
            ...(input.title !== undefined && { title: input.title }),
            ...(input.archetype !== undefined && { archetype: input.archetype }),
            ...(Object.keys(uses).length > 0 && { uses }),
            start: FIRST_SCREEN,
            app,
            screens: {
                [FIRST_SCREEN]: { title: FIRST_SCREEN_TITLE, root: frame === undefined ? home.tree : input.home === undefined ? placeholderRoot() : framedRoot(frame.name, frame, home.tree) },
                ...placeholders
            }
        } as unknown as UiPartBodies['apps'];
        if (frame === undefined) {
            const check = await checkPartApp(this.parts, this.validator, input.name, body);
            if (check.kind !== 'checked') return check;
            const created = await this.parts.create({ kind: 'apps', name: input.name, body });
            if (created.kind === 'invalid') return { kind: 'invalid-name', reason: created.reason };
            if (created.kind === 'duplicate-name') return created;
            return { kind: 'created', name: input.name, id: created.part.id, revision: created.part.revision, warnings: check.warnings, slots: home.slots };
        }
        if (frame.menu !== undefined) {
            const listed = [{ name: FIRST_SCREEN, title: FIRST_SCREEN_TITLE }, ...(input.screens ?? []).filter((screen) => screen.menu !== false)];
            writeAtPath(frame.tree, frame.menu, menuItems(listed));
        }
        const frameBody = {
            tree: frame.tree,
            exposes: [],
            frame: { content: frame.content, ...(frame.menu !== undefined && { menu: frame.menu }) },
            app: input.name
        } as unknown as UiPartBodies['components'];
        if ((await this.parts.findByName('components', frame.name)) !== undefined) {
            return { kind: 'invalid-name', reason: `The frame component "${frame.name}" exists already; name the app otherwise` };
        }
        const check = await checkPartApp(withPendingPart(this.parts, 'components', frame.name, frameBody), this.validator, input.name, body);
        if (check.kind !== 'checked') return check;
        const created = await this.parts.createAll([
            { kind: 'components', name: frame.name, body: frameBody },
            { kind: 'apps', name: input.name, body }
        ]);
        if (created.kind === 'invalid') return { kind: 'invalid-name', reason: created.reason };
        if (created.kind === 'duplicate-name') return { kind: 'duplicate-name' };
        const createdApp = created.parts.find((part) => part.kind === 'apps');
        return {
            kind: 'created',
            name: input.name,
            id: createdApp?.id ?? '',
            revision: createdApp?.revision ?? 1,
            warnings: check.warnings,
            slots: home.slots,
            frame: { name: frame.name, slots: frame.slots }
        };
    }
}
