import { ARCHETYPES } from '@punyts/stateui-app/core';
import type { Archetype } from '@punyts/stateui-app/core';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import type { MissingPart, TreeChoice } from '../../application/partAppCheck.js';
import type { MatchedArrangements } from './matchedArrangements.js';
import type { CreatePartApp, CreatePartAppResult, ScreenPlaceholder } from '../../application/use-cases/CreateApp.js';
import type { ScreenEntry } from '../../application/use-cases/ConfigureApp.js';
import type { CreateScreenResult } from '../../application/use-cases/CreateScreen.js';
import { PART_KIND_WORDS } from '../../domain/partReferences.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import { WRITES, defineInput, fail, succeed, withGuides } from './toolKit.js';
import type { ToolOutcome, UiToolDefinition } from './toolKit.js';

/** What the descriptions of the app and screen tools teach about `uses` */
export const USES_TEXT =
    'uses: { themes: ["theme-name", ...] (the first is the default; a person can switch between them), data: { name: { dataset: "dataset-name" } or { model: "model-name", scope: "person" } } (each $.data.name the app reads, bound to an owner dataset, or a dataset of that model each person gets their own copy of), logic: { "module-name": { params: { ... } } } (owner logic modules, each with values for the params it declares; every data name a module needs must be bound under data), external: another app or a shared dataset the logic reads (topic parts) }';

/** What the descriptions teach about a node tree or a pattern */
const TREE_TEXT =
    'a node tree ({ component, ...properties, children }) or { pattern, params?, arrangement? }: a library or owner screen pattern from ui_patterns_search, copied once with the params you give (each one left out takes its default) as ordinary nodes, laid out as the arrangement you name (ui_patterns_search lists them; left out, the one the latest search matched to its need, else the first)';

/** The app node's properties `ui_app_create` takes */
export const APP_ARGUMENT = {
    type: 'object',
    description:
        "The app node's own properties, all optional: layout (how the app places its screens; one shows at a time, so the default needs none), toasts (the toastRegion node; $.app.toasts is the target of show commands from every screen) and on (app events such as sync.rejected and sync.requested). Its component is app and its _title the title"
} as const;

export const HOME_ARGUMENT = {
    type: 'object',
    description: `The root of the first screen, home: ${TREE_TEXT}. With frame, it is home's content inside the frame, so a content pattern, not a shell. A bare panel (or the bare frame) when left out`
} as const;

export const FRAME_ARGUMENT = {
    type: 'object',
    description:
        'A shell that frames every screen: { pattern, params?, arrangement? }, a shell pattern whose ui_patterns_search hit has frame (a header, menu or tabs around a content slot). It is copied once into the component <app>-frame, its menu listing home and each screen of screens, and home and every placeholder are placed in it, so each screen fills only its content. Change the frame (its title, actions, footer) with ui_composed_write; leave it out for an app whose screens differ in their whole layout'
} as const;

/** The `ui_app_create` arguments of an app of parts, beside `name` */
export const PART_APP_FIELDS = {
    title: { type: 'string', description: 'The title' },
    archetype: { type: 'string', enum: [...ARCHETYPES], description: 'What the app is built as: app (screens over data, the default), deck (slides), document (pages to print or export), workbook (a spreadsheet), diagram (a drawing of shapes), game2d (a drawing with play), model3d (a 3D model in a scene) or game3d (a scene with play). It picks the guide (ui_guide <archetype>) and what searches show first' },
    themes: { type: 'json', schema: { type: 'array', items: { type: 'string' } }, description: 'uses.themes, owner theme names; the first is the default, and a person can switch between them' },
    data: {
        type: 'object',
        description: 'uses.data: each $.data.name the app reads, bound to an owner dataset { dataset: "dataset-name" }, or { model: "model-name", scope: "person" }, a dataset of that model each person gets their own copy of'
    },
    logic: { type: 'object', description: 'uses.logic: each owner logic module by name with { params: { ... } }, values for the params it declares; every data name a module needs must be bound under data' },
    app: APP_ARGUMENT,
    frame: FRAME_ARGUMENT,
    home: HOME_ARGUMENT,
    screens: {
        type: 'json',
        schema: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, title: { type: 'string' }, params: { type: 'object' }, menu: { type: 'boolean' } }, required: ['name'] }, maxItems: 50 },
        description: 'The other screens of the plan as placeholders, each { name, title?, params?, menu? } with a bare panel root (in a framed app, the bare frame), so a menu or link can navigate to them now; ui_screen_create fills each one (pattern or root). With frame, each is an item of the frame\'s menu, unless menu: false (a checkout or a confirmation reached by a button)'
    }
} as const;

const CONFIGURE = defineInput({
    name: { type: 'string', required: true, description: 'The app name from ui_list (kind "apps")' },
    expectedRevision: { type: 'integer', minimum: 1, required: true, description: 'The app revision you last read; when it has changed since, nothing changes' },
    title: { type: 'string', description: 'The new title' },
    archetype: { type: 'string', enum: [...ARCHETYPES], description: 'What the app is built as (see ui_app_create)' },
    uses: { type: 'object', description: `The new ${USES_TEXT}, whole: it replaces the old one and is checked with every binding and module together` },
    start: { type: 'string', description: 'The screen the app opens on; it must be one of the app\'s screens' },
    locale: { type: 'string', description: 'The language the app\'s texts are written in, such as "de" or "pt-BR"; an app with none is in "en". One that has translations is refused' },
    ephemeral: {
        type: 'json',
        schema: { type: 'array', items: { type: 'string' }, maxItems: 50 },
        description: 'The state paths, whole list, whose changes reach everyone using the app but are never stored and never hold up a save, such as a pointer or presence ("$.data.presence.*", * for any one segment); [] for none'
    },
    screens: {
        type: 'json',
        schema: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, title: { type: 'string' } }, required: ['name'] }, maxItems: 200 },
        description: 'Every screen once, in the new order, as { name, title? }; a title retitles that screen ("" removes it)'
    }
});

const SCREEN = defineInput({
    app: { type: 'string', required: true, description: 'The app name from ui_list (kind "apps")' },
    name: { type: 'string', required: true, description: 'The screen name: lower-case letters, digits and dashes, starting with a letter; unique in the app' },
    expectedRevision: { type: 'integer', minimum: 1, required: true, description: 'The app revision you last read: adding a screen writes the app and raises its revision' },
    title: { type: 'string', description: 'The screen title' },
    params: {
        type: 'object',
        description: 'Typed params by name, such as { "id": { "type": "string", "required": true } }; a navigate command to the screen passes them as its value'
    },
    pattern: { type: 'string', description: 'A library screen pattern to start from. Give pattern or root' },
    patternParams: { type: 'object', description: 'With pattern: the values of the pattern\'s params' },
    arrangement: { type: 'string', description: 'With pattern: the arrangement to lay it out as, one ui_patterns_search lists under it; left out, the one the latest search matched to its need, else the first' },
    root: { type: 'object', description: 'The screen\'s root node tree ({ component, ...properties, children }). Give pattern or root' },
    frame: {
        type: 'json',
        schema: { type: ['string', 'boolean'] },
        description: 'In a framed app the screen goes in the frame of the start screen, and pattern or root is its content. false makes a screen without the frame (a sign-in, a full-screen checkout); a name picks another frame component'
    }
});

function invalidArgument(parsed: { argument: string; message: string }): ToolOutcome {
    return fail('invalid-argument', parsed.message, { argument: parsed.argument });
}

/** A screen root argument (`home`) as the use case takes it, or the error for one that is neither a pattern nor a node */
export function treeChoice(value: JsonObject, argument: string): TreeChoice | ToolOutcome {
    if (Object.hasOwn(value, 'pattern')) {
        const { pattern, params, arrangement } = value;
        if (typeof pattern !== 'string') return fail('invalid-argument', `${argument}.pattern must be a pattern name`, { argument: `${argument}.pattern` });
        if (params !== undefined && !isJsonObject(params)) return fail('invalid-argument', `${argument}.params must be an object`, { argument: `${argument}.params` });
        if (arrangement !== undefined && typeof arrangement !== 'string') return fail('invalid-argument', `${argument}.arrangement must be an arrangement name`, { argument: `${argument}.arrangement` });
        return { pattern, ...(params !== undefined && { params }), ...(arrangement !== undefined && { arrangement }) };
    }
    if (typeof value['component'] !== 'string') {
        return fail('invalid-argument', `${argument} must be a node tree with a "component" or { pattern, params? }`, { argument });
    }
    return { node: value };
}

function missingParts(missing: readonly MissingPart[], what: string): ToolOutcome {
    const lines = missing.map((part) => {
        const near = part.nearest.length > 0 ? ` (nearest: ${part.nearest.join(', ')})` : '';
        return `no ${PART_KIND_WORDS[part.kind]} "${part.name}"${near}`;
    });
    return fail('not-found', `The app names parts the owner does not have: ${lines.join('; ')}. Create them first, or use a name ui_list lists; nothing was ${what}`, {
        missing
    });
}

/** Said when a link points under `$.data` at nothing: what to bind or create first */
const DATA_LINK_HINT =
    ' A link to $.data.<name>... needs <name> bound in uses.data (ui_app_create data, or ui_app_configure) to a dataset that holds the record the path names: create or bind it first, or give the pattern another path param.';

function invalidApp(errors: readonly UiBuildError[], what: string): ToolOutcome {
    const dataLink = errors.some((error) => error.code === 'SUI-LINK-MISSING' && error.message.includes('$.data.'));
    return fail('invalid-app', `The app would have blocking errors; nothing was ${what}. Each error names its part and path.${dataLink ? DATA_LINK_HINT : ''}`, { errors });
}

/** The outcomes `ui_app_create` and `ui_screen_create` share */
function sharedOutcome(result: Exclude<CreatePartAppResult | CreateScreenResult, { kind: 'created' }>, argument: string, what: string): ToolOutcome {
    switch (result.kind) {
        case 'missing-parts':
            return missingParts(result.missing, what);
        case 'invalid':
            return invalidApp(result.errors, what);
        case 'invalid-name':
            return fail('invalid-name', `${result.reason}; nothing was ${what}`, { argument: 'name' });
        case 'duplicate-name':
            return fail('duplicate-name', `The name is taken; nothing was ${what}`, { argument: 'name' });
        case 'unknown-pattern': {
            const near = result.nearest.length > 0 ? `; nearest: ${result.nearest.join(', ')}` : '; ui_patterns_search finds one';
            return fail('invalid-argument', `No such pattern: "${result.pattern}"${near}. Or give a node tree; nothing was ${what}`, {
                argument,
                nearest: result.nearest
            });
        }
        case 'pattern-params': {
            const arranged = result.problems.some((problem) => problem.param === 'arrangement');
            const params = argument === 'home' ? (arranged ? 'home.arrangement' : 'home.params') : arranged ? 'arrangement' : 'patternParams';
            return fail('invalid-argument', `${result.problems.map((problem) => problem.message).join('; ')}; nothing was ${what}`, {
                argument: params,
                params: result.problems.map((problem) => problem.param)
            });
        }
        case 'not-a-frame': {
            const named = 'pattern' in result ? result.pattern : result.frame;
            const frames = result.frames.length > 0 ? `; those that do: ${result.frames.join(', ')}` : '';
            return fail('invalid-argument', `"${named}" does not frame screens${frames}; nothing was ${what}`, { argument: 'frame', frames: result.frames });
        }
        case 'not-found':
            return fail('not-found', `No app with this name${result.nearest.length > 0 ? `; nearest: ${result.nearest.join(', ')}` : '; ui_list lists the apps'}`, {
                argument: 'app',
                nearest: result.nearest
            });
        case 'conflict':
            return fail('conflict', `The app is at revision ${result.currentRevision}, not the revision expected. Read it again with ui_get; nothing was ${what}`, {
                currentRevision: result.currentRevision
            });
    }
}

export interface PartAppCreateArguments {
    readonly name: string;
    readonly title?: string;
    readonly archetype?: string;
    readonly themes?: unknown;
    readonly data?: JsonObject;
    readonly logic?: JsonObject;
    readonly app?: JsonObject;
    readonly home?: JsonObject;
    readonly frame?: JsonObject;
    readonly screens?: unknown;
}

/** `ui_app_create`: an app of parts */
export async function runPartAppCreate(createPartApp: CreatePartApp, args: PartAppCreateArguments, matched: MatchedArrangements): Promise<ToolOutcome> {
    const { themes } = args;
    if (themes !== undefined && (!Array.isArray(themes) || !themes.every((theme) => typeof theme === 'string'))) {
        return fail('invalid-argument', 'themes must be a list of theme names', { argument: 'themes' });
    }
    if (args.app !== undefined && Object.hasOwn(args.app, 'component') && args.app['component'] !== 'app') {
        return fail('invalid-argument', "app holds the app node's properties; its component is always 'app'", { argument: 'app.component' });
    }
    const screens = args.screens;
    if (screens !== undefined && !(Array.isArray(screens) && screens.every(isPlaceholderEntry))) {
        return fail('invalid-argument', 'screens must be a list of { name, title?, params? }', { argument: 'screens' });
    }
    const given = args.home === undefined ? undefined : treeChoice(args.home, 'home');
    if (given !== undefined && 'isError' in given) return given;
    const followed = given === undefined ? undefined : matched.follow(given);
    const home = followed?.choice;
    let frame: { pattern: string; params?: JsonObject; arrangement?: string } | undefined;
    if (args.frame !== undefined) {
        const choice = treeChoice(args.frame, 'frame');
        if ('isError' in choice) return choice;
        if (!('pattern' in choice)) return fail('invalid-argument', 'frame must be { pattern, params?, arrangement? }, a shell pattern', { argument: 'frame' });
        frame = choice;
    }
    const result = await createPartApp.execute({
        ...(frame !== undefined && { frame }),
        name: args.name,
        ...(home !== undefined && { home }),
        ...(args.app !== undefined && { app: args.app }),
        ...(args.title !== undefined && { title: args.title }),
        ...(args.archetype !== undefined && { archetype: args.archetype as Archetype }),
        ...(themes !== undefined && { themes: themes as string[] }),
        ...(args.data !== undefined && { data: args.data }),
        ...(args.logic !== undefined && { logic: args.logic }),
        ...(screens !== undefined && { screens: screens as ScreenPlaceholder[] })
    });
    if (result.kind === 'created') {
        return succeed({ name: result.name, id: result.id, revision: result.revision, start: 'home', slots: result.slots, warnings: withGuides(result.warnings), ...(followed?.matched !== undefined && { arrangement: followed.matched }), ...(result.frame !== undefined && { frame: result.frame }) });
    }
    return sharedOutcome(result, 'home', 'created');
}

function isPlaceholderEntry(value: unknown): boolean {
    if (!isScreenEntry(value)) return false;
    const params = (value as unknown as Record<string, unknown>)['params'];
    const menu = (value as unknown as Record<string, unknown>)['menu'];
    return (params === undefined || (typeof params === 'object' && params !== null && !Array.isArray(params))) && (menu === undefined || typeof menu === 'boolean');
}

function isScreenEntry(value: unknown): value is ScreenEntry {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const entry = value as Record<string, unknown>;
    return typeof entry['name'] === 'string' && (entry['title'] === undefined || typeof entry['title'] === 'string');
}

/** `ui_app_configure` and `ui_screen_create`, when the server has parts */
export function createPartAppTools(useCases: Pick<UiBuilderUseCases, 'configureApp' | 'createScreen'>, matched: MatchedArrangements): readonly UiToolDefinition[] {
    const { configureApp, createScreen } = useCases;
    if (configureApp === undefined || createScreen === undefined) return [];
    return [
        {
            name: 'ui_app_configure',
            description: `Build time: change an app's title, archetype, uses, start screen, default language, ephemeral paths, or the order and titles of its screens (state shared but never stored, such as a pointer); every other field stays as it is. A part that does not exist comes back with the nearest names, an error (such as a module need left unbound) with its part. Returns { name, revision, warnings }.`,
            inputSchema: CONFIGURE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = CONFIGURE.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { name, expectedRevision, title, archetype, uses, start, locale, ephemeral, screens } = parsed.value;
                if (ephemeral !== undefined && (!Array.isArray(ephemeral) || !ephemeral.every((item) => typeof item === 'string'))) {
                    return fail('invalid-argument', 'ephemeral is a list of state paths', { argument: 'ephemeral' });
                }
                if (screens !== undefined && (!Array.isArray(screens) || !screens.every(isScreenEntry))) {
                    return fail('invalid-argument', 'screens is a list of { name, title? }', { argument: 'screens' });
                }
                const result = await configureApp.execute({
                    ...(ephemeral !== undefined && { ephemeral: ephemeral as string[] }),
                    ...(screens !== undefined && { screens: screens as ScreenEntry[] }),
                    name,
                    expectedRevision,
                    ...(title !== undefined && { title }),
                    ...(archetype !== undefined && { archetype: archetype as Archetype }),
                    ...(uses !== undefined && { uses }),
                    ...(start !== undefined && { start }),
                    ...(locale !== undefined && { locale })
                });
                switch (result.kind) {
                    case 'configured':
                        return succeed({ name, revision: result.revision, warnings: withGuides(result.warnings) });
                    case 'nothing-to-change':
                        return fail('invalid-argument', 'Give title, archetype, uses, start, locale, ephemeral or screens', { argument: 'title' });
                    case 'not-found':
                        return sharedOutcome(result, 'name', 'changed');
                    case 'conflict':
                    case 'missing-parts':
                    case 'invalid':
                        return sharedOutcome(result, 'uses', 'changed');
                }
            }
        },
        {
            name: 'ui_screen_create',
            description:
                'Build time: add a screen to an app (the first becomes its start), or fill a placeholder ui_app_create made (keeping its title and params unless given): a title, typed params and a root, a node tree (root) or a screen pattern from ui_patterns_search (pattern, patternParams and arrangement; a field, fields or codes param left out takes those of the model its dataset param binds in uses.data, any other its default), copied once as ordinary nodes. In an app whose start screen is framed (ui_app_create frame), the screen goes in that frame and pattern or root is its content, so it is framed with no header or menu of its own; frame: false leaves it out. Otherwise the screen is the whole view while shown and places its own header and menu; a navigate command targets it by name with the params as value. It writes the app: expectedRevision and the returned revision are the app\'s, and the app is checked as a whole first. Returns { app, name, revision, slots, warnings, arrangement?, patterns?, frame?, menu? }: frame names the frame the screen went in, and menu says whether its menu lists the screen ({ listed, component, path }: add an item { component: "menuItem", _label, screen } at path of that component with ui_composed_write to list it); arrangement names the one a pattern without one took from the latest ui_patterns_search, which matched it to the need; slots are the places of the pattern to fill, each { name, path, description } with the node path for ui_nodes_write (none for a root); patterns, for a root with at most one child, names screen patterns that match the screen and could build it at once.',
            inputSchema: SCREEN.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = SCREEN.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { app, name, expectedRevision, title, params, pattern, patternParams, arrangement, root, frame } = parsed.value;
                if (frame !== undefined && frame !== false && typeof frame !== 'string') return fail('invalid-argument', 'frame is false or the name of a frame component', { argument: 'frame' });
                if ((pattern === undefined) === (root === undefined)) {
                    return fail('invalid-argument', 'Give pattern or root, not both', { argument: pattern === undefined ? 'root' : 'pattern' });
                }
                if (patternParams !== undefined && pattern === undefined) return fail('invalid-argument', 'patternParams go with pattern', { argument: 'patternParams' });
                if (arrangement !== undefined && pattern === undefined) return fail('invalid-argument', 'arrangement goes with pattern', { argument: 'arrangement' });
                if (root !== undefined && typeof root['component'] !== 'string') {
                    return fail('invalid-argument', 'root must be a node tree with a "component"', { argument: 'root' });
                }
                const { choice, matched: followed } = matched.follow(
                    root !== undefined ? { node: root } : { pattern: pattern as string, ...(patternParams !== undefined && { params: patternParams }), ...(arrangement !== undefined && { arrangement }) }
                );
                const result = await createScreen.execute({
                    app,
                    name,
                    expectedRevision,
                    root: choice,
                    ...(frame !== undefined && { frame: frame as string | false }),
                    ...(title !== undefined && { title }),
                    ...(params !== undefined && { params })
                });
                if (result.kind === 'created') {
                    return succeed({
                        app,
                        name,
                        revision: result.revision,
                        slots: result.slots,
                        warnings: withGuides(result.warnings),
                        ...(followed !== undefined && { arrangement: followed }),
                        ...(result.patterns.length > 0 && { patterns: result.patterns }),
                        ...(result.frame !== undefined && { frame: result.frame }),
                        ...(result.menu !== undefined && { menu: result.menu })
                    });
                }
                return sharedOutcome(result, pattern !== undefined ? 'pattern' : 'root', 'created');
            }
        }
    ];
}
