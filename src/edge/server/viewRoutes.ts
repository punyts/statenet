import type { ConnectionStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LIBRARY_ADDRESS_OWNER, PART_KEYS } from '../../stateui/index.js';
import type { StateUiServices } from '../../stateui/index.js';
import type { UiToolDefinition } from '../../stateui/index.js';
import type { User } from '../accounts/identity.js';
import { CallRefused } from '../connections/guard.js';
import { isKeptView, keptPlaceOf } from '../editor/EditorViews.js';
import type { EditorViews } from '../editor/EditorViews.js';
import { LOGIC_GROUPS as GROUPS } from '../logic/LogicPage.js';
import { THEME_DEFAULT_PRESET, themeFacetChoices, themePresetChoices } from '../theme/ThemePage.js';
import { screenInfoOf, unitFailures, unitsOf } from '@punyts/stateui-app/document';
import { ownerTreeOf } from '../inspector/viewInfo.js';
import type { GraphConnection, PartHeaderView, StatenetInput, ThemeBody } from '../inspector/viewInfo.js';
import { heldContent, logicDataProblems, scopePartsFor } from '@punyts/stateui-app/document';
import type { Shapes } from '@punyts/stateui-app/document';
import { DEFAULT_LOCALE, isLanguageCode } from '@punyts/stateui-app/core';
import { APP_TREE, localeInfo, overlayPaths } from '@punyts/stateui-app/document';
import { FACET_KINDS, facetOfPath, isFacetKind, namedFacets, resolveModel, resolveTheme } from '@punyts/stateui-app/core';
import type { FacetedTheme } from '@punyts/stateui-app/core';
import { componentPreviews, componentSettings, previewNames } from './componentPreviews.js';
import type { PreviewSources } from './componentPreviews.js';
import { CodeRefusal, MOST_OPERATIONS, batches, codePath, componentsOf, logicOperations as logicCodeOperations, modelOperations, sameJson, themeOperations, treeOperations } from './codeDiff.js';
import type { LocaleLibrary } from '@punyts/stateui-app/document';
import { assetNode, bindingOfSample, fieldsFill, freeName, isLibraryLayer, LAYER_ICONS, libraryBlocks, themeBlocks } from './blocks.js';
import type { Block } from './blocks.js';
import { themeOrgPresets } from '../../stateui/infrastructure/ThemeOrgPresets.js';
import { themeLayerParts } from '../theme/themeLayers.js';

type JsonRecord = Record<string, unknown>;
type AppPart = NonNullable<Awaited<ReturnType<StateUiServices['instanceViews']['find']>>>;

/** The units one `POST views/logic` may write: a Save a record writes two */
export const MAX_LOGIC_UNITS = 4;

/** The operations one `ui_locale_write` takes, and so the writes of one `POST views/locale` and of each step of a removal */
export const MAX_LOCALE_WRITES = 50;

/** What a translation write warns of that the Locale view counts itself: the texts left untranslated */
const UNTRANSLATED = new Set(['SUI-LOCALE-MISSING', 'SUI-LOCALE-MORE']);

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The pairs of text and surface under AA a theme write reports (`ui_theme_write`'s contrast.failing) */
function failingPairs(contrast: unknown): unknown[] {
    const failing = isRecord(contrast) ? contrast['failing'] : undefined;
    return Array.isArray(failing) ? failing : [];
}

/** What the view routes need of the server */
export interface ViewRouteContext {
    readonly toolsOf: (services: StateUiServices) => readonly UiToolDefinition[];
    readonly readJson: (request: IncomingMessage) => Promise<unknown>;
    /** Reads a Code pane write, which may be a whole part: a larger body than the views' other writes */
    readonly readCode: (request: IncomingMessage) => Promise<unknown>;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly connections: ConnectionStore;
    /** The ConnectionStore page's own change, from a form's fields (`do`, `w`, `id`, …) */
    readonly changeConnection: (user: User, form: URLSearchParams) => Promise<{ readonly tried?: { readonly status: string; readonly body: string }; readonly continueTo?: { readonly url: string; readonly host: string } }>;
    /** The datasets other owners shared with a workspace */
    readonly sharedDatasets: (workspaceId: string) => Promise<readonly { readonly owner: string; readonly ownerName: string; readonly dataset: string; readonly fields: readonly string[] }[]>;
    /** The apps of a workspace a person (an owner id) has state in, the most recently used first */
    readonly personApps: (workspaceId: string, person: string) => Promise<readonly { readonly id: string; readonly updatedAt: string }[]>;
    /**
     * The owner's namespaces as they are now, which the Statenet view is drawn over: their addresses, revisions and the
     * node ordering each, the write tokens held over them, the derived part index's size and the person's instance of
     * the app (`appId`). Each part's `@part` is read with the parts
     */
    readonly statenetOf: (workspaceId: string, person: string, appId: string) => Promise<Omit<StatenetInput, 'headers'>>;
    /**
     * The models of Magnetic's own pages that a person's copies of them (Your apps, the editor) write into their
     * workspace: the person's Statenet leaves them out, unless the app being edited binds one
     */
    readonly pageModels: ReadonlySet<string>;
    /** How many links the app is shared through */
    readonly sharedCount: (workspaceId: string, appId: string) => Promise<number>;
    /** Where each person left a view of the editor */
    readonly kept: Pick<EditorViews, 'of' | 'keep'>;
    /** The shapes of the library's components by name: which linked properties a component writes */
    readonly shapes: Shapes;
    /** The universal org's components (docs/design/components-view.md): each one's name, category and summary */
    readonly universalComponents: () => Promise<readonly JsonRecord[]>;
    /** Where the Components view's previews come from beyond the workspace: the library, its examples and the universal org */
    readonly previews: Omit<PreviewSources, 'own'>;
    /** The component library as the Locale view reads it: the components, the languages they ship and their overlays */
    readonly locale: LocaleLibrary;
    /** The path data of icons by name, those of the runtime's core set left out */
    readonly iconPaths: (names: readonly string[]) => Readonly<Record<string, string>>;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

/** The app being edited and who edits it, as the editor's route found them */
export interface ViewPlace {
    readonly services: StateUiServices;
    readonly app: AppPart;
    readonly workspaceId: string;
    readonly user: User;
    /** Whether the person manages the workspace's connections (their own, or an org's as its admin or owner) */
    readonly manages: boolean;
}

/** The most records of a dataset or a state value a view shows */
const MOST_RECORDS = 200;
const NAME = /^[a-z][a-z0-9-]*$/;
/** What a new component of the Components view starts as: a column panel holding a text */
const NEW_COMPONENT = { component: 'panel', layout: { type: 'column', gap: 'md' }, children: { text: { component: 'text', _text: 'New component' } } };
const REVISION_SAY = 'Send the revision of the component as you read it.';

/** A refusal the view shows: a status and a message (a tool's message, which names paths, never values) */
class Refused extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly errors: unknown = [],
        /** Why, for the page to say in the person's words: `{ reason, name }` */
        readonly why?: JsonRecord
    ) {
        super(message);
    }
}

/**
 * The routes of the editor's views, `/edit/<id>/views/<what>` (docs/design/magnetic-show-views.md), each through the
 * person's own tools as the agent's are, or the ConnectionStore page's code for a connection:
 *
 * - `GET graph`: the owner's tree of state paths (`ownerTreeOf`). `GET part?kind=data|models|logic&name=`: one
 *   dataset, model or logic module. `POST add`: what a + of the tree makes (`addPart`). `GET state?path=` and
 *   `POST state`: a path of the running state. `POST data`: a dataset's records or a model's fields.
 *   `POST connections`: a change to a connection, for those who manage them.
 * - `GET theme`: the workspace's themes and facets and the theme org's facets, each with its values in light at the
 *   paths the Theme view's cards draw (`themeLayerParts`). `POST theme`: a change to the app's themes or a theme's tokens.
 * - `GET components`: the owner's components, each with the apps and components that use it. `POST components`: one
 *   created, its details or tree written, or deleted, at its own revision (docs/design/components-view.md).
 * - `GET logic` and `POST logic`: the app's units with where each runs; one unit set or removed.
 *   A `POST add`, `POST theme` or `POST logic` that writes the app (a part put to use in it, a theme taken into or
 *   out of use, a unit of its own) takes `revision`, the app's revision the change was made at (400 without one, 409
 *   when the app is at another), and answers `appRevision`, the one the change left. A change that leaves the app as
 *   it is (a theme's tokens, a module's unit, a new model) answers none.
 * - `GET locale`: the app's texts, each with its translations by language and the components' own, the count of linked
 *   texts, and the translations whose text is gone (`localeInfo`). `POST locale` (at the app's revision, answering
 *   `appRevision`): translations set or removed, a language removed, the translations whose text is gone
 *   removed, or the app's default language set (`changeLocale`); refused after some trees were saved, it answers the
 *   revision they reached and the trees saved (`appRevision`, `saved`).
 * - `GET kept?view=statenet` and `POST kept`: where the person left the view of this app (`EditorViews`).
 * - `GET code`: the parts the Code pane lists; `GET code?kind=&name=`: one part's JSON, revision and Expanded;
 *   `POST code`: a part written as edited, through the tool that writes it (docs/design/magnetic-code-mode.md).
 */
export function viewRoutes(context: ViewRouteContext) {
    async function call(services: StateUiServices, name: string, args: JsonRecord): Promise<JsonRecord> {
        const tool = context.toolsOf(services).find((candidate) => candidate.name === name);
        if (tool === undefined) throw new Refused(500, `No tool ${name}`);
        const outcome = await tool.run(args as never);
        const body = (outcome.body ?? {}) as JsonRecord;
        if (outcome.isError) throw new Refused(body['error'] === 'conflict' ? 409 : 400, typeof body['message'] === 'string' ? body['message'] : 'The change was refused.', body['errors'] ?? []);
        return body;
    }

    async function documentOf(place: ViewPlace): Promise<JsonRecord> {
        const { document } = await place.services.instanceViews.message(place.app, 'attach');
        return document as JsonRecord;
    }

    /** The app part as it is now: a write may have moved it on since the route found it */
    async function appNow(place: ViewPlace): Promise<AppPart> {
        return ((await place.services.parts.findById('apps', place.app.id)) as AppPart | undefined) ?? place.app;
    }

    function usesOf(app: AppPart): JsonRecord {
        const body = app.body as unknown as JsonRecord;
        return isRecord(body['uses']) ? body['uses'] : {};
    }

    function themesOf(app: AppPart): string[] {
        const themes = usesOf(app)['themes'];
        return Array.isArray(themes) ? themes.filter((name): name is string => typeof name === 'string') : [];
    }

    /** The operations that remove a theme's own tokens of one facet kind, at its base and in each overlay */
    function ownTokenRemovals(theme: FacetedTheme, kind: string): JsonRecord[] {
        const removals: JsonRecord[] = [];
        const walk = (tree: unknown, prefix: string[], overlay: string | undefined): void => {
            if (!isRecord(tree)) return;
            for (const [key, value] of Object.entries(tree)) {
                const path = [...prefix, ...key.split('.')];
                if (isRecord(value)) walk(value, path, overlay);
                else if (facetOfPath(path) === kind) removals.push({ op: 'remove', path: path.join('.'), ...(overlay !== undefined && { overlay }) });
            }
        };
        const body = theme as unknown as JsonRecord;
        walk(body['tokens'], [], undefined);
        for (const [overlay, value] of Object.entries(isRecord(body['overlays']) ? body['overlays'] : {})) walk(isRecord(value) ? value['tokens'] : undefined, [], overlay);
        return removals;
    }

    /** The other apps of the workspace that use each theme, by theme name */
    async function themeReaders(place: ViewPlace): Promise<Map<string, string[]>> {
        const readers = new Map<string, string[]>();
        for (const summary of await place.services.parts.list('apps')) {
            if (summary.id === place.app.id) continue;
            const part = await place.services.parts.findById('apps', summary.id);
            const body = part === undefined ? {} : (part.body as unknown as JsonRecord);
            const uses = isRecord(body['uses']) ? body['uses'] : {};
            const title = typeof body['title'] === 'string' ? body['title'] : summary.name;
            for (const theme of Array.isArray(uses['themes']) ? uses['themes'] : []) {
                if (typeof theme === 'string') readers.set(theme, [...(readers.get(theme) ?? []), title]);
            }
        }
        return readers;
    }

    /** A part's body, or an empty one when it went away while the tree was read */
    async function bodyOf(place: ViewPlace, kind: string, name: string, headers?: Map<string, PartHeaderView>): Promise<JsonRecord> {
        const found = await place.services.parts.findByName(kind as never, name);
        if (found !== undefined) headers?.set(`${PART_KEYS[found.kind]}/${found.name}`, { id: found.id, kind: found.kind, createdAt: found.createdAt.toISOString() });
        return found === undefined ? {} : (found.body as unknown as JsonRecord);
    }

    /** The owner's tree: every part of the workspace by kind, with the app being edited and what it holds. The reads do not depend on each other, so they run together */
    async function graph(place: ViewPlace): Promise<JsonRecord> {
        // Each part's `@part`, by its key and name, read with the parts
        const headers = new Map<string, PartHeaderView>();
        const names = async (kind: string): Promise<string[]> =>
            Promise.all((await place.services.parts.list(kind as never)).map(async (summary) => (await bodyOf(place, kind, summary.name, headers), summary.name)));
        const each = async <T>(kind: string, read: (name: string, id: string) => Promise<T>): Promise<T[]> =>
            Promise.all((await place.services.parts.list(kind as never)).map((summary) => read(summary.name, summary.id)));
        const appNamesOf = async (uses: JsonRecord): Promise<Record<string, string>> => {
            const external = isRecord(uses['external']) ? uses['external'] : {};
            const ids = [...new Set(Object.values(external).flatMap((use) => (isRecord(use) && typeof use['app'] === 'string' ? [use['app']] : [])))];
            const found = await Promise.all(ids.map(async (id) => [id, (await place.services.parts.findById('apps', id).catch(() => undefined))?.name] as const));
            return Object.fromEntries(found.filter((entry): entry is readonly [string, string] => entry[1] !== undefined));
        };
        const appRead = appNow(place);
        const [app, document, apps, datasets, models, modules, themes, components, patterns, assets, shared, listed, sharedWith, personApps, appNames, statenet] = await Promise.all([
            appRead,
            documentOf(place),
            each('apps', async (name, id) => {
                const title = (await bodyOf(place, 'apps', name, headers))['title'];
                return { id, name, title: typeof title === 'string' ? title : name };
            }),
            each('data', async (name) => {
                const body = await bodyOf(place, 'data', name, headers);
                return { name, ...(typeof body['model'] === 'string' && { model: body['model'] }), keys: isRecord(body['records']) ? Object.keys(body['records']) : [] };
            }),
            each('models', async (name) => {
                const fields = (await bodyOf(place, 'models', name, headers))['fields'];
                const types = isRecord(fields) ? Object.entries(fields).map(([field, value]) => [field, isRecord(value) && typeof value['type'] === 'string' ? value['type'] : '']) : [];
                return { name, fields: Object.fromEntries(types) as Record<string, string> };
            }),
            each('logic', async (name) => {
                const body = await bodyOf(place, 'logic', name, headers);
                const units = GROUPS.flatMap((group) => (isRecord(body[group]) ? Object.keys(body[group] as JsonRecord).map((unit) => ({ group, name: unit })) : []));
                return { name, units, needs: isRecord(body['needs']) ? Object.keys(body['needs']) : [] };
            }),
            names('themes'),
            names('components'),
            names('patterns'),
            // An asset by name only: a taken icon pack is thousands, and the tree reads none of their bodies
            place.services.parts.list('assets').then((listed) => listed.map((summary) => summary.name)),
            context.sharedDatasets(place.workspaceId),
            context.connections.list(place.workspaceId),
            appRead.then((found) => context.sharedCount(place.workspaceId, found.id)),
            context.personApps(place.workspaceId, place.user.id),
            appRead.then((found) => appNamesOf(usesOf(found))),
            context.statenetOf(place.workspaceId, place.user.id, place.app.id)
        ]);
        const uses = usesOf(app);
        // Magnetic's page models are not the person's to build with: shown only when this app binds one (their copy of a page)
        const bindings = isRecord(uses['data']) ? Object.values(uses['data']).filter(isRecord) : [];
        const boundModels = new Set(bindings.flatMap((use) => {
            if (typeof use['model'] === 'string') return [use['model']];
            const dataset = datasets.find((each) => each.name === use['dataset']);
            return dataset?.model === undefined ? [] : [dataset.model];
        }));
        const ownModels = models.filter((model) => !context.pageModels.has(model.name) || boundModels.has(model.name));
        const ownerNames: Record<string, string> = {};
        for (const each of shared) ownerNames[each.owner] = each.ownerName;
        // Hosts and endpoint paths only: never a key, a token or a query secret
        const connections: GraphConnection[] = listed.map((connection) => ({
            name: connection.name,
            host: new URL(connection.baseUrl).host,
            endpoints: connection.endpoints.map((endpoint) => ({ name: endpoint.name, method: endpoint.method, path: endpoint.path }))
        }));
        const title = (app.body as unknown as JsonRecord)['title'];
        const built = ownerTreeOf({
            app: { id: app.id, name: app.name, title: typeof title === 'string' ? title : app.name, uses, document, sharedWith },
            apps,
            themes,
            datasets,
            models: ownModels,
            modules,
            components,
            patterns,
            assets,
            connections,
            ownerNames,
            appNames,
            manages: place.manages,
            // Their own state only, never another person's: it is kept under their id
            person: { id: place.user.id, name: place.user.name, apps: personApps },
            // The functions this server runs: the host's and the component library's, shown as hard IP
            functions: place.services.functions,
            statenet: { ...statenet, headers: Object.fromEntries([...headers].map(([at, header]) => [`${statenet.owner}/${at}`, header])) }
        });
        // The presets a new theme starts from, which the side panel offers under the themes' +
        return { revision: app.revision, manages: place.manages, app: app.name, presets: themePresetChoices(), ...built };
    }

    /** A binding name for a dataset: its name in camel case, made free among the app's bindings */
    function bindingFor(dataset: string, taken: JsonRecord): string {
        const stem = dataset.replace(/-([a-z0-9])/g, (_whole, letter: string) => letter.toUpperCase());
        let name = stem;
        for (let index = 2; Object.hasOwn(taken, name); index++) name = `${stem}${index}`;
        return name;
    }

    /**
     * The app's revision a change of the app was made at, from its body: the page sends the one it holds. A change
     * without one is refused, and one made at another revision than the app is at now is a conflict, said before
     * anything is made, so a dataset or a theme is not left behind unused
     */
    async function madeAt(place: ViewPlace, body: JsonRecord): Promise<number> {
        const revision = body['revision'];
        if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new Refused(400, 'Send "revision": the revision of the app the change was made at, a whole number.');
        if ((await appNow(place)).revision !== revision) throw new Refused(409, 'The app changed since it was read.');
        return revision;
    }

    /** The app's `uses` with one more data binding or logic module, written through `ui_app_configure` at the revision the change was made at; the revision it left */
    async function useInApp(place: ViewPlace, revision: number, change: (uses: JsonRecord) => JsonRecord): Promise<number> {
        const app = await appNow(place);
        await call(place.services, 'ui_app_configure', { name: app.name, expectedRevision: revision, uses: change(usesOf(app)) });
        return (await appNow(place)).revision;
    }

    /**
     * What a + of the tree makes, through the person's tools, and puts to use in the app: a dataset with its first
     * record (bound in the app), a model with its first field, a logic module (used by the app), a binding of a dataset
     * the owner has, or the app's use of a part it does not use yet
     */
    async function addPart(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        // `part`, not `what`: the write effect's route takes `what` for the view (views/add)
        const what = typeof body['part'] === 'string' ? body['part'] : '';
        const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
        const named = (words: string): void => {
            if (!NAME.test(name)) throw new Refused(400, `A ${words} name is lower case letters, digits and dashes, starting with a letter.`);
        };
        switch (what) {
            case 'dataset': {
                named('dataset');
                const model = typeof body['model'] === 'string' ? body['model'] : '';
                const record = isRecord(body['record']) ? body['record'] : {};
                if ((await place.services.parts.findByName('data', name)) !== undefined) throw new Refused(400, 'A dataset with that name exists.');
                const revision = await madeAt(place, body);
                // A first record left empty makes the dataset without records (a cart, an inbox): the model would refuse an empty one
                const operations = Object.keys(record).length === 0 ? [{ op: 'set', path: 'first', value: {} }, { op: 'remove', path: 'first' }] : [{ op: 'add', value: record }];
                await call(place.services, 'ui_data_write', { dataset: name, model, operations });
                const appRevision = await useInApp(place, revision, (uses) => {
                    const data = isRecord(uses['data']) ? uses['data'] : {};
                    return { ...uses, data: { ...data, [bindingFor(name, data)]: { dataset: name } } };
                });
                return { path: `$.data.${name}`, appRevision };
            }
            case 'model': {
                named('model');
                const field = typeof body['field'] === 'string' ? body['field'].trim() : '';
                const type = typeof body['type'] === 'string' ? body['type'] : 'string';
                if (field === '') throw new Refused(400, 'A model starts with a field: give it a name.');
                if ((await place.services.parts.findByName('models', name)) !== undefined) throw new Refused(400, 'A model with that name exists.');
                await call(place.services, 'ui_model_write', { model: name, operations: [{ op: 'set', field, type }] });
                return { path: `$.models.${name}` };
            }
            case 'module': {
                named('module');
                if ((await place.services.parts.findByName('logic', name)) !== undefined) throw new Refused(400, 'A logic module with that name exists.');
                const revision = await madeAt(place, body);
                // A module works on the data it needs: one of the app's dataset bindings, by the same name, with its model
                const need = typeof body['need'] === 'string' ? body['need'] : '';
                const use = usesOf(await appNow(place))['data'];
                const bound = isRecord(use) && isRecord(use[need]) ? use[need] : undefined;
                const dataset = bound !== undefined && typeof bound['dataset'] === 'string' ? await place.services.parts.findByName('data', bound['dataset']) : undefined;
                const model = dataset === undefined ? undefined : (dataset.body as unknown as JsonRecord)['model'];
                if (typeof model !== 'string') throw new Refused(400, 'A module works on a dataset the app binds: name one of its bindings.');
                await call(place.services, 'ui_logic_write', { module: name, needs: { [need]: { model } }, params: {}, operations: [] });
                const appRevision = await useInApp(place, revision, (uses) => ({ ...uses, logic: { ...(isRecord(uses['logic']) ? uses['logic'] : {}), [name]: {} } }));
                return { path: `$.logic.${name}`, appRevision };
            }
            case 'binding': {
                // A dataset the owner has, bound in the app; a module of the owner, used by it
                const dataset = typeof body['dataset'] === 'string' ? body['dataset'] : '';
                if ((await place.services.parts.findByName('data', dataset)) === undefined) throw new Refused(404, 'No dataset with that name.');
                let binding = '';
                const appRevision = await useInApp(place, await madeAt(place, body), (uses) => {
                    const data = isRecord(uses['data']) ? uses['data'] : {};
                    binding = typeof body['binding'] === 'string' && body['binding'] !== '' ? body['binding'] : bindingFor(dataset, data);
                    if (Object.hasOwn(data, binding)) throw new Refused(400, `The app already has a binding named ${binding}.`);
                    return { ...uses, data: { ...data, [binding]: { dataset } } };
                });
                return { path: `$.data.${binding}`, appRevision };
            }
            case 'useModule': {
                if ((await place.services.parts.findByName('logic', name)) === undefined) throw new Refused(404, 'No logic module with that name.');
                const appRevision = await useInApp(place, await madeAt(place, body), (uses) => ({ ...uses, logic: { ...(isRecord(uses['logic']) ? uses['logic'] : {}), [name]: {} } }));
                return { path: `$.logic.${name}`, appRevision };
            }
            default:
                throw new Refused(400, 'Say dataset, model, module, binding or useModule.');
        }
    }

    /** A connection as its editor shows it: whether its secrets are set, never what they are */
    async function connectionInfo(place: ViewPlace, name: string): Promise<JsonRecord> {
        const connection = (await context.connections.list(place.workspaceId)).find((each) => each.name === name);
        if (connection === undefined) throw new Refused(404, 'No such connection.');
        const auth: JsonRecord = { ...connection.auth };
        return {
            id: connection.id,
            name: connection.name,
            baseUrl: connection.baseUrl,
            auth,
            keySet: connection.keySet,
            clientSecretSet: connection.clientSecretSet,
            connected: connection.connected,
            endpoints: connection.endpoints.map((endpoint) => ({ name: endpoint.name, method: endpoint.method, path: endpoint.path, query: endpoint.query ?? {}, ...(endpoint.body !== undefined && { body: endpoint.body }), records: endpoint.records ?? '' })),
            manages: place.manages
        };
    }

    async function part(place: ViewPlace, kind: string, name: string): Promise<JsonRecord> {
        if (kind === 'connections') return connectionInfo(place, name);
        if (kind === 'logic') {
            const found = await place.services.parts.findByName('logic', name);
            if (found === undefined) throw new Refused(404, `No logic module named ${name}.`);
            return { kind, name, revision: found.revision, body: found.body };
        }
        if (kind !== 'data' && kind !== 'models') throw new Refused(400, 'Say data, models, logic or connections.');
        const found = await place.services.parts.findByName(kind, name);
        if (found === undefined) throw new Refused(404, `No ${kind === 'data' ? 'dataset' : 'model'} named ${name}.`);
        const body = found.body as unknown as JsonRecord;
        if (kind === 'models') return { kind, name, revision: found.revision, fields: isRecord(body['fields']) ? body['fields'] : {} };
        const records = isRecord(body['records']) ? body['records'] : {};
        const model = typeof body['model'] === 'string' ? body['model'] : undefined;
        const modelPart = model === undefined ? undefined : await place.services.parts.findByName('models', model);
        const keys = Object.keys(records);
        return {
            kind,
            name,
            revision: found.revision,
            ...(model !== undefined && { model }),
            fields: modelPart !== undefined && isRecord((modelPart.body as unknown as JsonRecord)['fields']) ? (modelPart.body as unknown as JsonRecord)['fields'] : {},
            records: Object.fromEntries(keys.slice(0, MOST_RECORDS).map((key) => [key, records[key]])),
            count: keys.length
        };
    }

    /**
     * The Theme view's read: every theme and facet of the workspace and every facet of the theme org, each with its
     * values in light at the paths the cards draw, the themes it names or that name it, and the apps that use it. The
     * page lays them out as layers of cards in the browser
     */
    async function theme(place: ViewPlace): Promise<JsonRecord> {
        const app = await appNow(place);
        const readers = await themeReaders(place);
        const bodies = new Map<string, FacetedTheme>();
        const revisions = new Map<string, number>();
        for (const summary of await place.services.parts.list('themes')) {
            const part = await place.services.parts.findByName('themes', summary.name);
            if (part === undefined) continue;
            bodies.set(summary.name, part.body as unknown as FacetedTheme);
            revisions.set(summary.name, part.revision);
        }
        return { appRevision: app.revision, appThemes: themesOf(app), parts: themeLayerParts(bodies, readers, revisions) };
    }

    async function changeTheme(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        const app = await appNow(place);
        const themes = themesOf(app);
        const action = typeof body['action'] === 'string' ? body['action'] : 'write';
        const name = typeof body['theme'] === 'string' ? body['theme'] : '';
        /** A theme of that name is the workspace's already: the tool's refusal is in the agent's words, this one the page says in the person's */
        const free = async (to: string): Promise<void> => {
            if ((await place.services.parts.findByName('themes', to)) !== undefined) throw new Refused(400, `There is a theme named "${to}" already.`, [], { reason: 'themeTaken', name: to });
        };
        /** The app's themes written at the revision the change was made at; the revision that left */
        const configure = async (revision: number, next: string[]): Promise<number> => {
            try {
                await call(place.services, 'ui_app_configure', { name: app.name, expectedRevision: revision, uses: { ...usesOf(app), themes: next } });
            } catch (error) {
                // The Themes panel says one message: the first problem a theme would bring (its path), not only that there are some
                const first = error instanceof Refused && Array.isArray(error.errors) && isRecord(error.errors[0]) ? error.errors[0]['message'] : undefined;
                if (error instanceof Refused && typeof first === 'string') throw new Refused(error.status, 'The app cannot use that theme: ' + first, error.errors);
                throw error;
            }
            return (await appNow(place)).revision;
        };
        switch (action) {
            case 'write': {
                const operations = Array.isArray(body['operations']) ? body['operations'] : [];
                if (!themes.includes(name)) throw new Refused(404, 'The app does not use that theme.');
                if (operations.length === 0) throw new Refused(400, 'Send the operations to make.');
                const written = await call(place.services, 'ui_theme_write', { theme: name, expectedRevision: typeof body['revision'] === 'number' ? body['revision'] : undefined, operations });
                return { revision: written['revision'], contrast: failingPairs(written['contrast']), warnings: written['warnings'] ?? [] };
            }
            case 'facet': {
                // Any theme of the workspace, which the Theme view manages, used by this app or not. A facet of the theme
                // org is linked first, under its org name; an empty one takes the kind's facet away
                const kind = typeof body['facet'] === 'string' ? body['facet'] : '';
                const facet = typeof body['name'] === 'string' ? body['name'] : '';
                if (!isFacetKind(kind)) throw new Refused(400, `Say which facet: ${FACET_KINDS.join(', ')}.`);
                const current = await place.services.parts.findByName('themes', name);
                if (current === undefined || (current.body as unknown as FacetedTheme).facet !== undefined) throw new Refused(404, 'No theme with that name.');
                // A theme written since the page read it is read again before anything is linked for it
                if (typeof body['revision'] === 'number' && body['revision'] !== current.revision) throw new Refused(409, 'The theme changed since you read it.');
                if (facet !== '' && (await place.services.parts.findByName('themes', facet)) === undefined) {
                    const org = themeFacetChoices().find((each) => each.name === facet && each.kind === kind);
                    if (org === undefined) throw new Refused(404, 'No facet with that name.');
                    await call(place.services, 'ui_version', { take: 'link', from: org.address, kind: 'themes' });
                }
                // A facet named takes the kind's values: the theme's own tokens of that kind, which would win over it, go
                const operations = facet === '' ? [{ op: 'remove-facet', facet: kind }] : [{ op: 'set-facet', facet: kind, name: facet }, ...ownTokenRemovals(current.body as unknown as FacetedTheme, kind)];
                const written = await call(place.services, 'ui_theme_write', { theme: name, expectedRevision: typeof body['revision'] === 'number' ? body['revision'] : undefined, operations });
                return { theme: name, revision: written['revision'], contrast: failingPairs(written['contrast']), warnings: written['warnings'] ?? [] };
            }
            case 'delete': {
                // A workspace theme no app uses, this one or another, goes from the workspace
                const current = await place.services.parts.findByName('themes', name);
                if (current === undefined || (current.body as unknown as FacetedTheme).facet !== undefined) throw new Refused(404, 'No theme with that name.');
                if (themes.includes(name) || ((await themeReaders(place)).get(name) ?? []).length > 0) throw new Refused(400, 'An app uses that theme.', [], { reason: 'themeUsed', name });
                await call(place.services, 'ui_delete', { kind: 'themes', name, expectedRevision: typeof body['revision'] === 'number' ? body['revision'] : current.revision });
                return { theme: name, deleted: true };
            }
            case 'clone': {
                // The app gets its own copy: the clone takes the theme's place in the app's list
                const to = typeof body['to'] === 'string' ? body['to'] : '';
                if (!NAME.test(to)) throw new Refused(400, 'A theme name is lower case letters, digits and dashes, starting with a letter.');
                if (!themes.includes(name)) throw new Refused(404, 'The app does not use that theme.');
                await free(to);
                const revision = await madeAt(place, body);
                await call(place.services, 'ui_theme_create', { name: to, from: name });
                return { theme: to, appRevision: await configure(revision, themes.map((each) => (each === name ? to : each))) };
            }
            case 'create': {
                const preset = typeof body['preset'] === 'string' && themePresetChoices().some((each) => each.name === body['preset']) ? body['preset'] : THEME_DEFAULT_PRESET;
                if (!NAME.test(name)) throw new Refused(400, 'A theme name is lower case letters, digits and dashes, starting with a letter.');
                await free(name);
                const revision = await madeAt(place, body);
                await call(place.services, 'ui_theme_create', { name, preset });
                return { theme: name, appRevision: await configure(revision, [...themes, name]) };
            }
            case 'add': {
                if (themes.includes(name)) return { theme: name };
                const added = await place.services.parts.findByName('themes', name);
                if (added === undefined || (added.body as unknown as FacetedTheme).facet !== undefined) throw new Refused(404, 'No theme with that name.');
                return { theme: name, appRevision: await configure(await madeAt(place, body), [...themes, name]) };
            }
            case 'default':
                if (!themes.includes(name)) throw new Refused(404, 'The app does not use that theme.');
                return { theme: name, appRevision: await configure(await madeAt(place, body), [name, ...themes.filter((each) => each !== name)]) };
            case 'remove':
                if (!themes.includes(name)) throw new Refused(404, 'The app does not use that theme.');
                return { theme: themes.find((each) => each !== name) ?? null, appRevision: await configure(await madeAt(place, body), themes.filter((each) => each !== name)) };
            default:
                throw new Refused(400, 'Say write, facet, clone, create, add, default or remove.');
        }
    }

    /**
     * The Components view's read (docs/design/components-view.md): every component of the owner's with its revision,
     * tree, exposed paths and search fields, and the apps and other components that use it. The page lays them out
     * as cards in the browser; the library's components it reads from the editor's `GET components`
     */
    /** The previews' sources for one place: the workspace's components in the app's scope, then the library's and the universal org's */
    function previewSources(place: ViewPlace): PreviewSources {
        return {
            ...context.previews,
            own: async (name) => {
                const part = await place.services.parts.findByName('components', name);
                const body = part?.body as unknown as JsonRecord | undefined;
                return body === undefined || (typeof body['app'] === 'string' && body['app'] !== place.app.name) ? undefined : body;
            }
        };
    }

    async function components(place: ViewPlace): Promise<JsonRecord> {
        const found = await Promise.all((await place.services.parts.list('components')).map((summary) => place.services.parts.findByName('components', summary.name)));
        const owned = found.flatMap((part) => (part === undefined ? [] : [part]));
        const apps = await Promise.all((await place.services.parts.list('apps')).map((summary) => place.services.parts.findByName('apps', summary.name)));
        const appUses = apps.flatMap((part) => (part === undefined ? [] : [{ name: part.name, uses: componentsOf(part.body) }]));
        const componentUses = owned.map((part) => ({ name: part.name, uses: componentsOf((part.body as unknown as JsonRecord)['tree']) }));
        return {
            // the app the view is open on, and whose the workspace is: a person's components are their own, an org's the org's
            app: place.app.name,
            owner: place.workspaceId === place.user.id ? 'person' : 'org',
            universal: [...(await context.universalComponents())],
            components: owned.map((part) => {
                const body = part.body as unknown as JsonRecord;
                return {
                    name: part.name,
                    revision: part.revision,
                    tree: body['tree'] ?? {},
                    exposes: Array.isArray(body['exposes']) ? body['exposes'] : [],
                    ...(typeof body['summary'] === 'string' && { summary: body['summary'] }),
                    ...(typeof body['category'] === 'string' && { category: body['category'] }),
                    ...(Array.isArray(body['purposes']) && { purposes: body['purposes'] }),
                    ...(typeof body['app'] === 'string' && { app: body['app'] }),
                    usedBy: appUses.filter((app) => app.uses.has(part.name)).map((app) => app.name),
                    usedIn: componentUses.filter((other) => other.name !== part.name && other.uses.has(part.name)).map((other) => other.name)
                };
            })
        };
    }

    /**
     * A change of the Components view: `create` a component of a free name, which starts as a column panel holding a
     * text; `details` (summary, category, purposes), `tree` or `delete` one, at the revision the page read it at. A
     * name taken, one the library reserves and a component in use are said in the person's words
     */
    async function changeComponent(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
        const revision = body['revision'];
        switch (body['action']) {
            case 'create': {
                if (!NAME.test(name)) throw new Refused(400, 'A component name is lower case letters, digits and dashes, starting with a letter.');
                if (Object.hasOwn(context.shapes, name)) throw new Refused(400, `"${name}" is a library component: give another name.`, [], { reason: 'componentReserved', name });
                if ((await place.services.parts.findByName('components', name)) !== undefined) throw new Refused(400, `You already have a component named "${name}": give another name.`, [], { reason: 'componentTaken', name });
                // made in the layer's category, and for this app alone unless the person made it the workspace's
                const category = typeof body['category'] === 'string' && body['category'] !== '' ? { category: body['category'] } : {};
                const scope = body['scope'] === 'owner' ? {} : { app: place.app.name };
                try {
                    const written = await call(place.services, 'ui_composed_write', { name, tree: NEW_COMPONENT, exposes: [{ path: 'children.text._text', description: 'text' }], ...category, ...scope });
                    return { component: name, revision: written['revision'] };
                } catch (error) {
                    const first = error instanceof Refused && Array.isArray(error.errors) && isRecord(error.errors[0]) ? error.errors[0]['message'] : undefined;
                    if (error instanceof Refused && typeof first === 'string') throw new Refused(error.status, `The component was refused: ${first}`, error.errors);
                    throw error;
                }
            }
            case 'details':
            case 'tree': {
                if (typeof revision !== 'number') throw new Refused(400, REVISION_SAY);
                const fields: JsonRecord = body['action'] === 'tree'
                    ? { tree: isRecord(body['tree']) ? body['tree'] : {} }
                    : { summary: typeof body['summary'] === 'string' ? body['summary'] : '', category: typeof body['category'] === 'string' ? body['category'] : '', purposes: Array.isArray(body['purposes']) ? body['purposes'] : [], ...(body['scope'] === 'app' ? { app: place.app.name } : body['scope'] === 'owner' ? { app: '' } : {}) };
                try {
                    const written = await call(place.services, 'ui_composed_write', { name, expectedRevision: revision, ...fields });
                    return { component: name, revision: written['revision'] };
                } catch (error) {
                    // The page says one message: the first problem the component check found, at its path
                    const first = error instanceof Refused && Array.isArray(error.errors) && isRecord(error.errors[0]) ? error.errors[0]['message'] : undefined;
                    if (error instanceof Refused && error.status === 409) throw new Refused(409, 'The component changed since you read it; it is read again.');
                    if (error instanceof Refused && typeof first === 'string') throw new Refused(error.status, `The component was refused: ${first}`, error.errors);
                    throw error;
                }
            }
            case 'delete': {
                if (typeof revision !== 'number') throw new Refused(400, REVISION_SAY);
                const read = await components(place);
                const own = (read['components'] as JsonRecord[]).find((each) => each['name'] === name);
                if (own === undefined) throw new Refused(404, 'No component with that name.');
                const users = [...(own['usedBy'] as string[]), ...(own['usedIn'] as string[])];
                if (users.length > 0) throw new Refused(400, `"${name}" is in use, by ${users.join(', ')}: take it out of them first.`, [], { reason: 'componentUsed', name });
                await call(place.services, 'ui_delete', { kind: 'components', name, expectedRevision: revision });
                return { component: name, deleted: true };
            }
            default:
                throw new Refused(400, 'Say create, details, tree or delete.');
        }
    }

    async function logic(place: ViewPlace): Promise<JsonRecord> {
        const app = await appNow(place);
        const document = await documentOf(place);
        const own = isRecord((app.body as unknown as JsonRecord)['logic']) ? ((app.body as unknown as JsonRecord)['logic'] as JsonRecord) : {};
        const assembled = isRecord(document['logic']) ? document['logic'] : {};
        // The test run's last failure of each unit, so the view shows it on the card: logic that never ran has no trace
        const trace = await call(place.services, 'ui_logic_trace', { app: app.name, limit: 25 }).catch(() => ({}) as JsonRecord);
        const failures = unitFailures(trace['runs']);
        const units = unitsOf(document).map((unit) => {
            const records = assembled[unit.group];
            const failed = failures[`${unit.kind}:${unit.name}`];
            return {
                ...unit,
                value: isRecord(records) ? (records[unit.name] ?? null) : null,
                own: isRecord(own[unit.group]) && unit.name in (own[unit.group] as JsonRecord),
                ...(failed !== undefined && { failed })
            };
        });
        // Units the run order leaves out (an invalid one is not run) are still the app's to edit
        for (const [group, records] of Object.entries(own)) {
            if (!isRecord(records)) continue;
            for (const [name, value] of Object.entries(records)) {
                if (units.some((unit) => unit.group === group && unit.name === name)) continue;
                units.push({ kind: group.replace(/s$/, ''), group, name, reads: [], writes: [], runs: isRecord(value) && value['runs'] === 'browser' ? 'browser' : 'server', value: value as JsonRecord, own: true });
            }
        }
        const screens = isRecord(document['screens']) ? Object.keys(document['screens']) : [];
        const handlers = screens.flatMap((screen) => (screenInfoOf(document, screen, context.shapes)?.handlers ?? []).map((handler) => ({ screen, ...handler })));
        const connections = (await context.connections.list(place.workspaceId)).map((connection) => ({ name: connection.name, endpoints: connection.endpoints.map((endpoint) => endpoint.name) }));
        // The functions a compute or an effect may run, for the forms' choice lists: path, kind, summary and schemas, never code
        const functions = place.services.functions
            .filter((entry) => entry.kind === 'compute' || entry.kind === 'effect')
            .map((entry) => ({ path: entry.path, kind: entry.kind, summary: entry.summary, runs: [...entry.runs], inputs: entry.inputs, outputs: entry.outputs }));
        return { revision: app.revision, units, handlers, screens, connections, functions };
    }

    /** The Locale view's read: the app's texts and translations at the app's revision */
    async function locale(place: ViewPlace): Promise<JsonRecord> {
        const app = await appNow(place);
        const document = await documentOf(place);
        return { revision: app.revision, ...localeInfo(document, app.body as unknown as JsonRecord, context.locale) };
    }

    /** The overlays of one language by tree, in the app part's body: the app node's `locales` and each screen's own */
    function overlaysIn(body: JsonRecord, language: string): { tree: string; overlay: JsonRecord }[] {
        const found: { tree: string; overlay: JsonRecord }[] = [];
        const of = (holder: unknown): JsonRecord | undefined => {
            const locales = isRecord(holder) ? holder['locales'] : undefined;
            return isRecord(locales) && isRecord(locales[language]) ? locales[language] : undefined;
        };
        const app = of(body);
        if (app !== undefined) found.push({ tree: APP_TREE, overlay: app });
        for (const [name, screen] of Object.entries(isRecord(body['screens']) ? body['screens'] : {})) {
            const overlay = of(screen);
            if (overlay !== undefined) found.push({ tree: name, overlay });
        }
        return found;
    }

    /**
     * Writes removals of one tree and language through `ui_locale_write`, `MAX_LOCALE_WRITES` at a time, each at the
     * revision the one before answered; the revision the last left
     */
    async function removeChained(place: ViewPlace, revision: number, tree: string, language: string, paths: readonly string[]): Promise<number> {
        let at = revision;
        for (let start = 0; start < paths.length; start += MAX_LOCALE_WRITES) {
            const operations = paths.slice(start, start + MAX_LOCALE_WRITES).map((path) => ({ op: 'remove', path }));
            const written = await call(place.services, 'ui_locale_write', { app: place.app.name, screen: tree, language, expectedRevision: at, operations });
            at = written['revision'] as number;
        }
        return at;
    }

    /**
     * A refusal of a write that came after others of the same change were saved: it answers the revision those reached
     * (`appRevision`) and the trees saved (`saved`), so the page goes on from there rather than from the one it sent
     */
    function partSaved(error: unknown, revision: number, at: number, saved: readonly string[]): unknown {
        if (!(error instanceof Refused) || at === revision) return error;
        return new Refused(error.status, error.message, error.errors, { ...error.why, appRevision: at, saved: [...new Set(saved)] });
    }

    /** The warnings of a translation write the view shows: what is left untranslated it counts itself */
    function shownWarnings(written: JsonRecord): unknown[] {
        const warnings = Array.isArray(written['warnings']) ? written['warnings'] : [];
        return warnings.filter((warning) => !(isRecord(warning) && UNTRANSLATED.has(warning['code'] as string)));
    }

    /**
     * A change of the app's translations, at the revision the page holds (400 without one; a conflict is the tool's
     * 409): `writes`, 1 to `MAX_LOCALE_WRITES` set or remove operations in one language, one `ui_locale_write` per tree
     * in the order the trees first come, chained by the revision each answers; `remove: true`,
     * the language taken out of every tree that holds it; or `removeStale: true`, every translation whose text is gone
     * taken out; or `default`, the language the app's texts are written in, set through `ui_app_configure` (a language
     * that holds translations is refused there with `SUI-LOCALE-BASE`). A removal is one `ui_locale_write` per tree and
     * language, `MAX_LOCALE_WRITES` paths at a time, chained by the revision each answers. A language is a
     * `LANGUAGE_CODE`, and one translated is other than the app's default
     */
    async function changeLocale(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        const revision = body['revision'];
        if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new Refused(400, 'Send "revision": the revision of the app the change was made at, a whole number.');
        const app = await appNow(place);
        const appBody = app.body as unknown as JsonRecord;
        if (body['removeStale'] === true) {
            if (app.revision !== revision) throw new Refused(409, 'The app changed since it was read.');
            const { stale } = localeInfo(await documentOf(place), appBody, context.locale);
            const groups = new Map<string, { tree: string; language: string; paths: string[] }>();
            for (const each of stale) {
                const key = `${each.tree}|${each.language}`;
                const group = groups.get(key) ?? { tree: each.tree, language: each.language, paths: [] };
                group.paths.push(each.path);
                groups.set(key, group);
            }
            let at = revision;
            const saved: string[] = [];
            try {
                for (const group of groups.values()) {
                    at = await removeChained(place, at, group.tree, group.language, group.paths);
                    saved.push(group.tree);
                }
            } catch (error) {
                throw partSaved(error, revision, at, saved);
            }
            return { appRevision: at, removed: stale.length };
        }
        if (body['default'] !== undefined) {
            const chosen = body['default'];
            if (!isLanguageCode(chosen)) throw new Refused(400, 'Name the default language by a code such as "de" or "pt-BR".');
            if (app.revision !== revision) throw new Refused(409, 'The app changed since it was read.');
            // Already the app's own: nothing to write
            if (appBody['locale'] === chosen) return { appRevision: revision, warnings: [] };
            const written = await call(place.services, 'ui_app_configure', { name: app.name, expectedRevision: revision, locale: chosen });
            return { appRevision: written['revision'], warnings: shownWarnings(written) };
        }
        const language = body['language'];
        if (!isLanguageCode(language)) throw new Refused(400, 'Name the language by a code such as "de" or "pt-BR".');
        const locale = typeof appBody['locale'] === 'string' ? appBody['locale'] : DEFAULT_LOCALE;
        if (language === locale) throw new Refused(400, `${language} is the app's default language: its texts are written in it.`);
        if (body['remove'] === true) {
            const trees = overlaysIn(appBody, language);
            if (trees.length === 0) throw new Refused(404, 'The app has no translations in that language.');
            let at = revision;
            const saved: string[] = [];
            try {
                for (const { tree, overlay } of trees) {
                    const paths = overlayPaths(overlay, ['root']);
                    if (paths.length > 0) at = await removeChained(place, at, tree, language, paths);
                    saved.push(tree);
                }
            } catch (error) {
                throw partSaved(error, revision, at, saved);
            }
            return { appRevision: at };
        }
        const writes = body['writes'];
        if (!Array.isArray(writes) || writes.length === 0 || writes.length > MAX_LOCALE_WRITES || !writes.every(isRecord)) {
            throw new Refused(400, `Send "writes": 1 to ${MAX_LOCALE_WRITES} writes, each { tree, op, path, value? }.`);
        }
        const trees = new Map<string, JsonRecord[]>();
        for (const write of writes as JsonRecord[]) {
            const tree = write['tree'];
            if (typeof tree !== 'string' || tree === '') throw new Refused(400, 'Name the tree of each write: app, or a screen.');
            const path = write['path'];
            if (typeof path !== 'string' || !path.startsWith('root.')) throw new Refused(400, 'A write names a path below the tree, starting with root.');
            if (write['op'] !== 'remove' && write['op'] !== 'set') throw new Refused(400, 'A write is set or remove.');
            if (write['op'] === 'set' && (typeof write['value'] !== 'string' || write['value'] === '')) throw new Refused(400, 'A translation is a text; clear it with remove.');
            trees.set(tree, [...(trees.get(tree) ?? []), write['op'] === 'remove' ? { op: 'remove', path } : { op: 'set', path, value: write['value'] as string }]);
        }
        let at = revision;
        const warnings: unknown[] = [];
        const saved: string[] = [];
        try {
            for (const [tree, operations] of trees) {
                const written = await call(place.services, 'ui_locale_write', { app: app.name, screen: tree, language, expectedRevision: at, operations });
                at = written['revision'] as number;
                warnings.push(...shownWarnings(written));
                saved.push(tree);
            }
        } catch (error) {
            throw partSaved(error, revision, at, saved);
        }
        return { appRevision: at, warnings: warnings as JsonRecord[] };
    }

    /**
     * The operations of one logic write: one unit (`unit` with `value`, or `remove: true`), or `units`, 1 to
     * `MAX_LOGIC_UNITS` entries of the same, written as one `ui_logic_write` and so as one revision step
     */
    function logicOperations(body: JsonRecord): JsonRecord[] {
        const one = (entry: JsonRecord): JsonRecord => {
            const unit = typeof entry['unit'] === 'string' ? entry['unit'] : '';
            if (!/^(machines|rules|tables|computes|effects)\.[A-Za-z_][\w-]*$/.test(unit)) throw new Refused(400, 'Name the unit as machines, rules, tables, computes or effects, a dot and its name.');
            if (entry['remove'] === true) return { op: 'remove', unit };
            if (!isRecord(entry['value'])) throw new Refused(400, 'A unit is an object.');
            return { op: 'set', unit, value: entry['value'] };
        };
        if (body['units'] === undefined) return [one(body)];
        if (body['unit'] !== undefined) throw new Refused(400, 'Send either "unit" or "units".');
        const units = body['units'];
        if (!Array.isArray(units) || units.length === 0 || units.length > MAX_LOGIC_UNITS || !units.every(isRecord)) {
            throw new Refused(400, `Send "units": 1 to ${MAX_LOGIC_UNITS} units, each { unit, value } or { unit, remove: true }.`);
        }
        const operations = (units as JsonRecord[]).map(one);
        if (new Set(operations.map((operation) => operation['unit'])).size !== operations.length) throw new Refused(400, 'Name each unit once.');
        return operations;
    }

    /** The kinds of part the Code pane shows: the app's screens, its app node and own logic, and the modules, themes and models it uses */
    type CodeKind = 'screen' | 'app' | 'appLogic' | 'module' | 'theme' | 'model';
    const CODE_KINDS: readonly CodeKind[] = ['screen', 'app', 'appLogic', 'module', 'theme', 'model'];
    const PART_KIND: Partial<Record<CodeKind, string>> = { module: 'logic', theme: 'themes', model: 'models' };

    /** The models the app's data bindings use, by a model named or a dataset's */
    async function modelsOf(place: ViewPlace, app: AppPart): Promise<string[]> {
        const data = usesOf(app)['data'];
        const bindings = isRecord(data) ? Object.values(data).filter(isRecord) : [];
        const names = new Set<string>();
        for (const use of bindings) {
            if (typeof use['model'] === 'string') names.add(use['model']);
            else if (typeof use['dataset'] === 'string') {
                const model = (await bodyOf(place, 'data', use['dataset']))['model'];
                if (typeof model === 'string') names.add(model);
            }
        }
        return [...names];
    }

    /** `GET views/code`: the parts the Code pane lists, with the app's revision */
    async function codeParts(place: ViewPlace): Promise<JsonRecord> {
        const app = await appNow(place);
        const body = app.body as unknown as JsonRecord;
        const screens = isRecord(body['screens']) ? Object.keys(body['screens']) : [];
        const logic = usesOf(app)['logic'];
        const modules = isRecord(logic) ? Object.keys(logic) : [];
        return {
            revision: app.revision,
            parts: [
                ...screens.map((name) => ({ kind: 'screen', name })),
                ...(isRecord(body['app']) ? [{ kind: 'app', name: 'app' }] : []),
                { kind: 'appLogic', name: 'logic' },
                ...modules.map((name) => ({ kind: 'module', name })),
                ...themesOf(app).map((name) => ({ kind: 'theme', name })),
                ...(await modelsOf(place, app)).map((name) => ({ kind: 'model', name }))
            ]
        };
    }

    function codeKindOf(kind: unknown): CodeKind {
        if (!CODE_KINDS.includes(kind as CodeKind)) throw new Refused(400, `kind is one of ${CODE_KINDS.join(', ')}.`);
        return kind as CodeKind;
    }

    /** A screen as the Code pane shows it: its title, params and root, without its translations (the Locale view's) */
    function screenCode(screen: unknown): JsonRecord {
        if (!isRecord(screen)) return {};
        const { locales: _locales, ...rest } = screen;
        return rest;
    }

    /** The part's stored JSON and its revision: the app's for what is part of the app, the part's own otherwise */
    async function storedCode(place: ViewPlace, kind: CodeKind, name: string): Promise<{ revision: number; body: JsonRecord }> {
        const app = await appNow(place);
        const body = app.body as unknown as JsonRecord;
        if (kind === 'screen') {
            const screens = isRecord(body['screens']) ? body['screens'] : {};
            if (!Object.hasOwn(screens, name)) throw new Refused(404, 'No such screen.');
            return { revision: app.revision, body: screenCode(screens[name]) };
        }
        if (kind === 'app') return { revision: app.revision, body: isRecord(body['app']) ? body['app'] : {} };
        if (kind === 'appLogic') return { revision: app.revision, body: isRecord(body['logic']) ? body['logic'] : {} };
        const found = await place.services.parts.findByName(PART_KIND[kind] as never, name);
        if (found === undefined) throw new Refused(404, 'No such part.');
        const { '@part': _part, '@version': _version, ...rest } = found.body as unknown as JsonRecord;
        return { revision: found.revision, body: rest };
    }

    /** What the app runs of a part, from the assembled app: the Code pane's read-only Expanded */
    async function expandedCode(place: ViewPlace, kind: CodeKind, name: string): Promise<JsonRecord | null> {
        if (kind === 'model') return expandedModel(place, name);
        const document = await documentOf(place);
        const withComposed = (tree: unknown, shown: JsonRecord): JsonRecord => {
            const composed = isRecord(document['composed']) ? document['composed'] : {};
            const used = Object.fromEntries([...componentsOf(tree)].filter((component) => Object.hasOwn(composed, component)).map((component) => [component, composed[component]]));
            return Object.keys(used).length > 0 ? { ...shown, composed: used } : shown;
        };
        switch (kind) {
            case 'screen': {
                const screen = isRecord(document['screens']) ? document['screens'][name] : undefined;
                return isRecord(screen) ? withComposed(screen['root'], screenCode(screen)) : null;
            }
            case 'app':
                return isRecord(document['app']) ? withComposed(document['app'], document['app']) : null;
            case 'theme': {
                const theme = isRecord(document['appThemes']) ? document['appThemes'][name] : undefined;
                if (!isRecord(theme)) return null;
                const { '@part': _part, '@version': _version, ...rest } = theme;
                return rest;
            }
            default:
                return isRecord(document['logic']) ? document['logic'] : {};
        }
    }

    /** A model with every base along its `extends` chain applied, or null when the chain does not resolve */
    async function expandedModel(place: ViewPlace, name: string): Promise<JsonRecord | null> {
        const models: Record<string, JsonRecord> = {};
        for (let current: string | undefined = name; current !== undefined && !Object.hasOwn(models, current) && Object.keys(models).length < 16; ) {
            const found = await place.services.parts.findByName('models' as never, current);
            if (found === undefined) break;
            const body = found.body as unknown as JsonRecord;
            models[current] = body;
            current = typeof body['extends'] === 'string' ? body['extends'] : undefined;
        }
        const first = models[name];
        if (first === undefined) return null;
        const resolved = resolveModel(first as never, (target) => models[target] as never);
        if (resolved.model === undefined) return null;
        const { '@part': _part, '@version': _version, ...rest } = resolved.model as unknown as JsonRecord;
        return rest;
    }

    /** `GET views/code?kind=&name=`: one part's stored JSON, revision and Expanded */
    async function codePart(place: ViewPlace, kindParam: string, name: string): Promise<JsonRecord> {
        const kind = codeKindOf(kindParam);
        const stored = await storedCode(place, kind, name);
        return { kind, name, revision: stored.revision, body: stored.body, expanded: await expandedCode(place, kind, name) };
    }

    /** The state path prefixes a tool's errors of this part start with */
    function errorPrefixes(kind: CodeKind, name: string): string[] {
        switch (kind) {
            case 'screen':
                return [`$.screens.${name}`];
            case 'app':
                return ['$.app'];
            case 'appLogic':
                return ['$.logic'];
            default:
                return ['$'];
        }
    }

    /** Writes a screen or the app node: its tree by node operations, a screen's title through the app's configuration */
    async function writeTree(place: ViewPlace, kind: 'screen' | 'app', name: string, stored: JsonRecord, after: JsonRecord, revision: number): Promise<number | undefined> {
        let now: number | undefined;
        if (kind === 'screen') {
            const extra = Object.keys(after).find((key) => !['title', 'params', 'root'].includes(key));
            if (extra !== undefined) throw new CodeRefusal(`A screen has no key "${extra}"; its keys are title, params and root`, `$.${extra}`);
            if (!sameJson(stored['params'] ?? null, after['params'] ?? null)) throw new CodeRefusal('A screen\'s params are set when it is made: make a new screen for other params', '$.params');
            if (after['title'] !== undefined && typeof after['title'] !== 'string') throw new CodeRefusal('A screen\'s title is text', '$.title');
        }
        const operations = kind === 'screen' ? treeOperations(stored['root'], (after['root'] ?? null) as never) : treeOperations(stored, after as never);
        if (operations.length > 0) {
            const written = await call(place.services, 'ui_nodes_write', { app: place.app.name, screen: kind === 'screen' ? name : 'app', expectedRevision: revision, operations });
            now = written['revision'] as number;
        }
        if (kind === 'screen' && (stored['title'] ?? '') !== (after['title'] ?? '')) {
            const app = await appNow(place);
            const screens = Object.entries((app.body as unknown as JsonRecord)['screens'] as JsonRecord).map(([screen, value]) => ({
                name: screen,
                title: screen === name ? ((after['title'] as string | undefined) ?? '') : isRecord(value) && typeof value['title'] === 'string' ? value['title'] : ''
            }));
            const configured = await call(place.services, 'ui_app_configure', { name: place.app.name, expectedRevision: now ?? revision, screens });
            now = configured['revision'] as number;
        }
        return now;
    }

    /**
     * A save's operations as the one write of the tool it goes through: more than the tool takes at once is refused, so a
     * save is written whole or not at all
     */
    function oneWrite<T>(items: readonly T[]): T[][] {
        const writes = batches(items);
        if (writes.length > 1) throw new CodeRefusal(`This save changes ${items.length} entries; save at most ${MOST_OPERATIONS} at a time`, '$');
        return writes;
    }

    /** Writes logic, the app's own or a module's, unit by unit */
    async function writeLogicCode(place: ViewPlace, kind: 'appLogic' | 'module', name: string, stored: JsonRecord, after: JsonRecord, revision: number): Promise<number | undefined> {
        const items = logicCodeOperations(stored, after, kind === 'module' ? ['needs', 'params'] : []);
        const needs = kind === 'module' && !sameJson(stored['needs'], after['needs']) ? { needs: after['needs'] ?? {} } : {};
        const params = kind === 'module' && !sameJson(stored['params'], after['params']) ? { params: after['params'] ?? {} } : {};
        const writes = oneWrite(items);
        if (writes.length === 0 && Object.keys({ ...needs, ...params }).length > 0) writes.push([]);
        let now: number | undefined;
        for (const [index, operations] of writes.entries()) {
            const target = kind === 'appLogic' ? { app: place.app.name } : { module: name };
            const written = await call(place.services, 'ui_logic_write', { ...target, expectedRevision: now ?? revision, operations, ...(index === 0 && { ...needs, ...params }) });
            now = written['revision'] as number;
        }
        return now;
    }

    /** Writes a theme token by token, or a model field by field with its header keys */
    async function writePartCode(place: ViewPlace, kind: 'theme' | 'model', name: string, stored: JsonRecord, after: JsonRecord, revision: number): Promise<number | undefined> {
        let now: number | undefined;
        if (kind === 'theme') {
            for (const operations of oneWrite(themeOperations(stored, after))) {
                const written = await call(place.services, 'ui_theme_write', { theme: name, expectedRevision: now ?? revision, operations });
                now = written['revision'] as number;
            }
            return now;
        }
        const { operations, header } = modelOperations(stored, after);
        const writes = oneWrite(operations);
        if (writes.length === 0 && Object.keys(header).length > 0) writes.push([]);
        for (const [index, batch] of writes.entries()) {
            const written = await call(place.services, 'ui_model_write', { model: name, expectedRevision: now ?? revision, ...(batch.length > 0 && { operations: batch }), ...(index === 0 && header) });
            now = written['revision'] as number;
        }
        return now;
    }

    /**
     * `POST views/code` `{ kind, name, revision, body }`: the part written as edited, through the tool that writes it,
     * the difference as its operations (`codeDiff.ts`). Answers `{ revision }`, the part's revision after the write (the
     * app's for a screen, the app node and its own logic, which it also answers as `appRevision`), and `unchanged`
     * when there was nothing to write. A refusal answers its problems as `errors` with paths into the part's JSON
     */
    async function changeCode(place: ViewPlace, request: JsonRecord): Promise<JsonRecord> {
        const kind = codeKindOf(request['kind']);
        const name = typeof request['name'] === 'string' ? request['name'] : '';
        const revision = request['revision'];
        if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new Refused(400, 'The revision the code was read at is needed.');
        const after = request['body'];
        if (!isRecord(after)) throw new Refused(400, 'The code must be a JSON object.', [{ path: '$', message: 'The code must be a JSON object' }]);
        const stored = await storedCode(place, kind, name);
        // A revision moved by a write of another part of the app (or of this one that left it as it was read) is no conflict
        const base = request['base'];
        if (stored.revision !== revision && !(isRecord(base) && sameJson(stored.body, base))) throw new Refused(409, 'This part was changed elsewhere since you opened it.');
        const at = stored.revision;
        let now: number | undefined;
        try {
            if (kind === 'screen' || kind === 'app') now = await writeTree(place, kind, name, stored.body, after, at);
            else if (kind === 'appLogic' || kind === 'module') now = await writeLogicCode(place, kind, name, stored.body, after, at);
            else now = await writePartCode(place, kind, name, stored.body, after, at);
        } catch (error) {
            if (error instanceof CodeRefusal) throw new Refused(400, error.message, [{ path: error.path, message: error.message }]);
            if (!(error instanceof Refused)) throw error;
            const prefixes = errorPrefixes(kind, name);
            const problems = (Array.isArray(error.errors) ? error.errors : []).filter(isRecord).map((problem) => ({
                path: codePath(typeof problem['statePath'] === 'string' ? problem['statePath'] : undefined, prefixes, kind === 'screen') ?? '$',
                message: typeof problem['message'] === 'string' ? problem['message'] : error.message
            }));
            context.report('Code write refused', { kind, status: error.status, problems: problems.length });
            throw new Refused(error.status, error.message, problems.length > 0 ? problems : [{ path: '$', message: error.message }], error.why);
        }
        context.report('Code written', { kind, wrote: now !== undefined });
        const ofApp = kind === 'screen' || kind === 'app' || kind === 'appLogic';
        const settled = now ?? at;
        return { revision: settled, ...(ofApp && { appRevision: settled }), ...(now === undefined && { unchanged: true }) };
    }

    async function changeLogic(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        const app = await appNow(place);
        const operations = logicOperations(body);
        if (typeof body['module'] === 'string') {
            // A unit of a logic module: the module's own revision, which a new module's first write leaves out
            const written = await call(place.services, 'ui_logic_write', { module: body['module'], ...(typeof body['revision'] === 'number' && { expectedRevision: body['revision'] }), operations });
            return { revision: written['revision'], units: written['units'] ?? [], warnings: written['warnings'] ?? [] };
        }
        // A unit of the app: at the revision the person saw, never at whatever the app is at now
        const revision = body['revision'];
        if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new Refused(400, 'Send "revision": the revision of the app the change was made at, a whole number.');
        const before = await documentOf({ ...place, app });
        // An expression that reads data the app lacks, or a field its dataset's records lack, would run and show nothing
        const sets = operations.filter((operation) => operation['op'] === 'set').map((operation) => ({ unit: String(operation['unit']), value: operation['value'] }));
        if (sets.length > 0) {
            const parts = await scopePartsFor(app.body as unknown as JsonRecord, async (kind, name) => (await place.services.parts.findByName(kind, name))?.body);
            const problems = logicDataProblems(before, parts, sets);
            if (problems.length > 0) {
                const errors = problems.map((problem) => ({
                    code: 'SUI-LOGIC-EXPRESSION',
                    severity: 'error',
                    message:
                        problem.data !== undefined
                            ? `Expression at ${problem.path} reads ${problem.data}, which the app binds no data at`
                            : `Expression at ${problem.path} names the field ${problem.field ?? ''}, which the records of ${problem.dataset ?? ''} lack`,
                    path: problem.path,
                    statePath: problem.path
                }));
                throw new Refused(400, errors[0]!.message, errors);
            }
        }
        // What a removed rule held (a computed value's text) stays in the running app's instance: it is dropped after the write
        const removed = operations.filter((operation) => operation['op'] === 'remove').map((operation) => String(operation['unit']));
        const held = removed.length === 0 ? [] : removed.flatMap((unit) => heldContent(before, unit));
        const written = await call(place.services, 'ui_logic_write', { app: app.name, expectedRevision: revision, operations });
        // The rule is gone either way: a text the instance cannot drop (its part since unnamed, say) is left as it is
        for (const path of held) await call(place.services, 'ui_state_set', { app: app.name, path, remove: true }).catch(() => undefined);
        return { revision: written['revision'], appRevision: written['revision'], units: written['units'] ?? [], warnings: written['warnings'] ?? [] };
    }

    async function changeData(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        const operations = Array.isArray(body['operations']) ? body['operations'] : [];
        const revision = typeof body['revision'] === 'number' ? body['revision'] : undefined;
        if (operations.length === 0) throw new Refused(400, 'Send the operations to make.');
        if (typeof body['dataset'] === 'string') {
            const written = await call(place.services, 'ui_data_write', { dataset: body['dataset'], ...(revision !== undefined && { expectedRevision: revision }), operations });
            return { revision: written['revision'] };
        }
        if (typeof body['model'] === 'string') {
            const written = await call(place.services, 'ui_model_write', { model: body['model'], ...(revision !== undefined && { expectedRevision: revision }), operations });
            return { revision: written['revision'], readers: written['readers'] ?? [] };
        }
        throw new Refused(400, 'Name a dataset or a model.');
    }

    async function changeState(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        const path = typeof body['path'] === 'string' ? body['path'] : '';
        if (!/^\$\.data\.[A-Za-z_][\w-]*/.test(path)) throw new Refused(400, 'Only paths under $.data are changed here.');
        const written = await call(place.services, 'ui_state_set', { app: place.app.name, path, ...(body['remove'] === true ? { remove: true } : { value: body['value'] }) });
        return { revision: written['revision'] ?? null };
    }

    /** A connection change from the graph, in the ConnectionStore page's terms, for those who manage the workspace's connections */
    async function changeConnection(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        if (!place.manages) throw new Refused(403, 'You do not manage the connections of this workspace.');
        const form = new URLSearchParams();
        for (const [key, value] of Object.entries(body)) {
            if (value === undefined || value === null) continue;
            form.set(key, typeof value === 'string' ? value : JSON.stringify(value));
        }
        form.set('w', place.workspaceId);
        try {
            const outcome = await context.changeConnection(place.user, form);
            if (outcome.continueTo !== undefined) return { continueTo: outcome.continueTo };
            return outcome.tried === undefined ? { done: true } : { tried: { status: outcome.tried.status, body: outcome.tried.body } };
        } catch (error) {
            if (error instanceof CallRefused) throw new Refused(400, error.message);
            throw error;
        }
    }

    /**
     * The library's blocks of a layer for the editor's Blocks modal (docs/design/magnetic-editor-blocks.md): the screen
     * patterns, the theme org's presets, the sample datasets or the logic modules, each with its card's words and icon
     */
    async function blocks(place: ViewPlace, layer: string | null): Promise<JsonRecord> {
        if (!isLibraryLayer(layer)) throw new Refused(400, 'Say assets, screens, themes, data or logic.');
        if (layer === 'themes') return { layer, blocks: themeBlocks(themeOrgPresets().presets()) as unknown as JsonRecord[], icons: context.iconPaths([LAYER_ICONS.themes]) };
        const releases = place.services.libraryReleases;
        if (releases === undefined) return { layer, blocks: [], icons: {} };
        const kinds = layer === 'assets' ? (['assets'] as const) : layer === 'screens' ? (['patterns'] as const) : layer === 'data' ? (['data'] as const) : (['logic'] as const);
        const library = releases.owners.find((owner) => owner.address === LIBRARY_ADDRESS_OWNER)?.id;
        const listed: Block[] = libraryBlocks(layer, await releases.latest(kinds), (release) => layer === 'assets' || releases.ownerIdOf(release) === library, (release) => releases.fromOf(release));
        return { layer, blocks: listed as unknown as JsonRecord[], icons: context.iconPaths([LAYER_ICONS[layer]]) };
    }

    /**
     * A press of a block the server makes whole, at the revision the page holds: a theme preset becomes a theme of the
     * owner's, the app's default; a sample dataset of the library is written as a dataset of the owner's with its records
     * (its model linked from the library) under a name of the owner's, and bound in the app by the name the library's screens read it under (`sampleCashEntries`
     * as `cashEntries`). Pressed again, it is bound once. Dropped on a part that names no fields (`component`: a
     * table, a chart), the answer's `fill` holds the columns or series it takes from the model's fields. An asset of an
     * org is linked into the owner's assets (once) and the answer's `node` is the node that places it
     */
    async function useBlock(place: ViewPlace, body: JsonRecord): Promise<JsonRecord> {
        const name = typeof body['name'] === 'string' ? body['name'] : '';
        switch (body['layer']) {
            case 'themes': {
                if (!themePresetChoices().some((each) => each.name === name)) throw new Refused(404, 'No theme preset with that name.');
                const revision = await madeAt(place, body);
                // A theme name is lower case and dashes: nightOwl's theme is night-owl, then night-owl-2…
                const existing = new Set((await place.services.parts.list('themes')).map((part) => part.name));
                const made = freeName(name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase(), (each) => existing.has(each));
                await call(place.services, 'ui_theme_create', { name: made, preset: name });
                const appRevision = await useInApp(place, revision, (uses) => ({ ...uses, themes: [made, ...(Array.isArray(uses['themes']) ? uses['themes'].filter((each) => each !== made) : [])] }));
                return { theme: made, appRevision };
            }
            case 'data': {
                const releases = place.services.libraryReleases;
                const library = releases?.owners.find((owner) => owner.address === LIBRARY_ADDRESS_OWNER)?.id;
                const release = releases === undefined ? undefined : (await releases.latest(['data'])).find((each) => each.name === name && releases.ownerIdOf(each) === library);
                const model = release?.body['model'];
                if (release === undefined || typeof model !== 'string') throw new Refused(404, 'No library dataset with that name.');
                const revision = await madeAt(place, body);
                const wanted = bindingOfSample(name);
                const component = typeof body['component'] === 'string' ? body['component'] : '';
                const fill = component === '' ? {} : fieldsFill(component, (await releases!.latest(['models'])).find((each) => each.name === model && releases!.ownerIdOf(each) === library)?.body['fields']);
                const uses = usesOf(await appNow(place));
                const data = isRecord(uses['data']) ? uses['data'] : {};
                // The app binds a dataset of the sample's model by the sample's name already: it is not made twice
                const bound = data[wanted];
                const held = isRecord(bound) && typeof bound['dataset'] === 'string' ? await place.services.parts.findByName('data', bound['dataset']) : undefined;
                if (held !== undefined && (held.body as unknown as JsonRecord)['model'] === model) return { path: `$.data.${wanted}`, fill, appRevision: revision };
                // The model linked from the library (a dataset is never taken alone), then a dataset of the owner's with the
                // sample's records, under a name of its own
                if ((await place.services.parts.findByName('models', model)) === undefined) await call(place.services, 'ui_version', { take: 'link', from: `library.model.${model}` });
                const taken = new Set((await place.services.parts.list('data')).map((part) => part.name));
                const dataset = freeName(wanted.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase(), (each) => taken.has(each));
                const records = isRecord(release.body['records']) ? release.body['records'] : {};
                const operations = Object.entries(records).slice(0, MOST_RECORDS).map(([key, value]) => ({ op: 'set', path: key, value }));
                await call(place.services, 'ui_data_write', { dataset, model, operations });
                let binding = wanted;
                for (let index = 2; Object.hasOwn(data, binding); index++) binding = `${wanted}${index}`;
                const appRevision = await useInApp(place, revision, (now) => ({ ...now, data: { ...(isRecord(now['data']) ? now['data'] : {}), [binding]: { dataset } } }));
                return { path: `$.data.${binding}`, fill, appRevision };
            }
            case 'assets': {
                const releases = place.services.libraryReleases;
                const release = releases === undefined ? undefined : (await releases.latest(['assets'])).find((each) => each.name === name);
                const type = release?.body['type'];
                if (release === undefined || typeof type !== 'string' || type === 'icon') throw new Refused(404, 'No asset with that name.');
                if ((await place.services.parts.findByName('assets', name)) === undefined) await call(place.services, 'ui_version', { take: 'link', from: releases!.fromOf(release) });
                const node = assetNode(name, type);
                return { asset: name, type, ...(node !== undefined && { node: node as JsonRecord }) };
            }
            default:
                throw new Refused(400, 'Say themes, data or assets: screens and logic are asked of the agent.');
        }
    }

    /** Answers `/views/<what>`; true when it was one */
    return async (request: IncomingMessage, response: ServerResponse, method: string, what: string, place: ViewPlace): Promise<boolean> => {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const body = async (): Promise<JsonRecord> => {
            const read = await context.readJson(request);
            return isRecord(read) ? read : {};
        };
        try {
            let answer: unknown;
            const key = `${method} ${what}`;
            switch (key) {
                case 'GET graph':
                    answer = await graph(place);
                    break;
                case 'GET part':
                    answer = await part(place, url.searchParams.get('kind') ?? '', url.searchParams.get('name') ?? '');
                    break;
                case 'GET state': {
                    const path = url.searchParams.get('path') ?? '$.data';
                    if (!path.startsWith('$.data') && !path.startsWith('$.external')) throw new Refused(400, 'Only $.data and $.external are read here.');
                    const read = await call(place.services, 'ui_state_get', { app: place.app.name, path, full: true });
                    answer = { path, value: read['value'] ?? null };
                    break;
                }
                case 'POST state':
                    answer = await changeState(place, await body());
                    break;
                case 'POST data':
                    answer = await changeData(place, await body());
                    break;
                case 'POST add':
                    answer = await addPart(place, await body());
                    break;
                case 'POST connections':
                    answer = await changeConnection(place, await body());
                    break;
                case 'GET theme':
                    answer = await theme(place);
                    break;
                case 'POST theme':
                    answer = await changeTheme(place, await body());
                    break;
                case 'GET code': {
                    const kind = url.searchParams.get('kind');
                    answer = kind === null ? await codeParts(place) : await codePart(place, kind, url.searchParams.get('name') ?? '');
                    break;
                }
                case 'POST code': {
                    const read = await context.readCode(request);
                    answer = await changeCode(place, isRecord(read) ? read : {});
                    break;
                }
                case 'GET blocks':
                    answer = await blocks(place, url.searchParams.get('layer'));
                    break;
                case 'POST blocks':
                    answer = await useBlock(place, await body());
                    break;
                case 'GET components':
                    answer = await components(place);
                    break;
                case 'GET previews': {
                    const sources = previewSources(place);
                    const name = url.searchParams.get('name');
                    if (name !== null) {
                        // one component, drawn large, with the settings a person may try
                        const previews = await componentPreviews(previewNames(JSON.stringify([name])), sources);
                        answer = { name, preview: previews[name] ?? null, settings: previews[name] === undefined ? {} : await componentSettings(name, previews[name], sources) };
                    } else answer = { previews: await componentPreviews(previewNames(url.searchParams.get('names')), sources) };
                    break;
                }
                case 'POST components':
                    answer = await changeComponent(place, await body());
                    break;
                case 'GET logic':
                    answer = await logic(place);
                    break;
                case 'GET locale':
                    answer = await locale(place);
                    break;
                case 'POST locale':
                    answer = await changeLocale(place, await body());
                    break;
                case 'POST logic':
                    answer = await changeLogic(place, await body());
                    break;
                case 'GET kept': {
                    const view = url.searchParams.get('view');
                    if (!isKeptView(view)) throw new Refused(400, 'No such view.');
                    answer = { place: (await context.kept.of(place.user.id, place.app.id, view)) ?? null };
                    break;
                }
                case 'POST kept': {
                    const read = await body();
                    const kept = keptPlaceOf(read['place']);
                    if (!isKeptView(read['view']) || kept === undefined) throw new Refused(400, 'A view and a place { x, y, zoom } are needed.');
                    await context.kept.keep(place.user.id, place.app.id, read['view'], kept);
                    context.sendJson(response, 200, { kept: true });
                    return true;
                }
                default:
                    return false;
            }
            if (method === 'POST') context.report('Editor view changed', { app: place.app.id, view: what });
            context.sendJson(response, 200, answer);
        } catch (error) {
            if (!(error instanceof Refused)) throw error;
            context.sendJson(response, error.status, { message: error.message, errors: error.errors, ...error.why });
        }
        return true;
    };
}
