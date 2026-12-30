import type { PartKind } from './partName.js';
import type { UiPartBodies } from './UiPart.js';

type Json = unknown;

function isRecord(value: Json): value is Record<string, Json> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A copy of `record` with the key `from` called `to`, in the same place; every other key keeps its place */
function renameKey(record: Record<string, Json>, from: string, to: string): Record<string, Json> {
    return Object.fromEntries(Object.entries(record).map(([key, value]) => [key === from ? to : key, value]));
}

/** A copy of `value` in which every object whose `component` is `from` names `to` instead */
function renameComponents(value: Json, from: string, to: string): Json {
    if (Array.isArray(value)) return value.map((item) => renameComponents(item, from, to));
    if (!isRecord(value)) return value;
    return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [key, key === 'component' && child === from ? to : renameComponents(child, from, to)])
    );
}

/** A copy of `value` in which every `navigate` command to the screen `from` goes to `to` */
function renameNavigateTargets(value: Json, from: string, to: string): Json {
    if (Array.isArray(value)) return value.map((item) => renameNavigateTargets(item, from, to));
    if (!isRecord(value)) return value;
    const navigates = value['command'] === 'navigate' && value['target'] === from;
    return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [key, navigates && key === 'target' ? to : renameNavigateTargets(child, from, to)])
    );
}

function appWithReferences(app: Record<string, Json>, kind: PartKind, from: string, to: string): Record<string, Json> {
    const next: Record<string, Json> = { ...app };
    const uses = isRecord(app['uses']) ? { ...app['uses'] } : undefined;
    if (uses !== undefined) {
        if (kind === 'themes' && Array.isArray(uses['themes'])) uses['themes'] = uses['themes'].map((theme) => (theme === from ? to : theme));
        if ((kind === 'data' || kind === 'models') && isRecord(uses['data'])) {
            const field = kind === 'data' ? 'dataset' : 'model';
            uses['data'] = Object.fromEntries(
                Object.entries(uses['data']).map(([key, binding]) => [key, isRecord(binding) && binding[field] === from ? { ...binding, [field]: to } : binding])
            );
        }
        if (kind === 'logic' && isRecord(uses['logic']) && Object.hasOwn(uses['logic'], from)) uses['logic'] = renameKey(uses['logic'], from, to);
        next['uses'] = uses;
    }
    if (kind === 'components') {
        if ('app' in app) next['app'] = renameComponents(app['app'], from, to);
        if (isRecord(app['screens'])) next['screens'] = renameComponents(app['screens'], from, to);
    }
    return next;
}

/** A target naming `from` (alone or with an `@range`) as naming `to`, the range kept; any other value as it is */
function retarget(value: Json, from: string, to: string): Json {
    if (value === from) return to;
    if (typeof value === 'string' && value.startsWith(`${from}@`)) return `${to}${value.slice(from.length)}`;
    return value;
}

/** A field map with each `model` (for a renamed model) or `reference` and `units` (for a renamed set) retargeted */
function retargetFields(fields: Json, kind: PartKind, from: string, to: string): Json {
    if (!isRecord(fields)) return fields;
    const keys = kind === 'models' ? ['model'] : ['reference', 'units'];
    return Object.fromEntries(
        Object.entries(fields).map(([name, field]) => [
            name,
            isRecord(field) ? Object.fromEntries(Object.entries(field).map(([key, value]) => [key, keys.includes(key) ? retarget(value, from, to) : value])) : field
        ])
    );
}

/** A model body with the models or reference sets it names retargeted: its form's ends and its fields' targets */
function modelWithReferences(model: Record<string, Json>, kind: PartKind, from: string, to: string): Record<string, Json> {
    const next: Record<string, Json> = { ...model };
    if (kind === 'models') {
        if ('roleOf' in model) next['roleOf'] = retarget(model['roleOf'], from, to);
        if (isRecord(model['relates'])) next['relates'] = { ...model['relates'], from: retarget(model['relates']['from'], from, to), to: retarget(model['relates']['to'], from, to) };
        if (isRecord(model['classifies'])) next['classifies'] = { ...model['classifies'], of: retarget(model['classifies']['of'], from, to) };
        if ('extends' in model) next['extends'] = retarget(model['extends'], from, to);
        if (isRecord(model['composes'])) next['composes'] = mapSources(model['composes'], (source) => ({ ...source, model: retarget(source['model'], from, to) }));
    } else if (isRecord(model['classifies'])) next['classifies'] = { ...model['classifies'], by: retarget(model['classifies']['by'], from, to) };
    if ('fields' in model) next['fields'] = retargetFields(model['fields'], kind, from, to);
    if (isRecord(model['subtypes'])) {
        next['subtypes'] = Object.fromEntries(
            Object.entries(model['subtypes']).map(([name, subtype]) => [name, isRecord(subtype) ? { ...subtype, fields: retargetFields(subtype['fields'], kind, from, to) } : subtype])
        );
    }
    return next;
}

/** A composed model's sources, each changed by `change` in its place */
function mapSources(sources: Record<string, Json>, change: (source: Record<string, Json>) => Record<string, Json>): Record<string, Json> {
    return Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, isRecord(source) ? change(source) : source]));
}

/** A lens body with its models (`from`, `to`) or the unit sets of its conversions retargeted */
function lensWithReferences(lens: Record<string, Json>, kind: PartKind, from: string, to: string): Record<string, Json> {
    if (kind === 'models') return { ...lens, from: retarget(lens['from'], from, to), to: retarget(lens['to'], from, to) };
    const operations = lens['operations'];
    if (!isRecord(operations)) return lens;
    const steps = Object.entries(operations).map(([step, operation]) => [step, isRecord(operation) && operation['op'] === 'convert' ? { ...operation, units: retarget(operation['units'], from, to) } : operation] as const);
    return { ...lens, operations: Object.fromEntries(steps) };
}

/**
 * The body of a part of kind `of` with every reference to the part `kind`/`from` naming `to` instead, or undefined
 * when the body names no such part. What is rewritten: an app's theme list, its bindings' `dataset` or `model`, its
 * `uses.logic` key (in its place) and the `component` of its app node and screen nodes; a logic module's `needs` models; a
 * theme's `facets`; a dataset's `model`; a model's form ends, base, composed sources (models and datasets) and field targets and a lens's models and unit sets; the `component` of the nodes of a component's or a pattern's tree; a prompt's answer model; a bundle's name of the part. The input is not changed and
 * every key keeps its place
 */
export function bodyWithRenamedPart<K extends PartKind>(of: K, body: UiPartBodies[K], kind: PartKind, from: string, to: string): UiPartBodies[K] | undefined {
    const source = body as unknown as Record<string, Json>;
    let next: Record<string, Json> = source;
    if (of === 'apps') next = appWithReferences(source, kind, from, to);
    else if (of === 'logic' && kind === 'models' && isRecord(source['needs'])) {
        const needs = Object.fromEntries(
            Object.entries(source['needs']).map(([key, need]) => [key, isRecord(need) && need['model'] === from ? { ...need, model: to } : need])
        );
        next = { ...source, needs };
    } else if (of === 'data' && kind === 'models' && source['model'] === from) next = { ...source, model: to };
    else if (of === 'themes' && kind === 'themes' && isRecord(source['facets']) && Object.values(source['facets']).includes(from)) {
        next = { ...source, facets: Object.fromEntries(Object.entries(source['facets']).map(([facet, name]) => [facet, name === from ? to : name])) };
    }
    else if (of === 'models' && kind === 'data' && isRecord(source['composes'])) {
        next = { ...source, composes: mapSources(source['composes'], (item) => (item['dataset'] === from ? { ...item, dataset: to } : item)) };
    } else if ((of === 'models' || of === 'lenses') && (kind === 'models' || kind === 'references')) {
        next = of === 'models' ? modelWithReferences(source, kind, from, to) : lensWithReferences(source, kind, from, to);
    } else if (of === 'components' && kind === 'apps' && source['app'] === from) {
        next = { ...source, app: to };
    } else if ((of === 'components' || of === 'patterns') && kind === 'components' && 'tree' in source) {
        next = { ...source, tree: renameComponents(source['tree'], from, to) };
    } else if (of === 'prompts' && kind === 'models' && source['answer'] === from) {
        next = { ...source, answer: to };
    } else if (of === 'bundles' && isRecord(source['parts']) && Array.isArray(source['parts'][kind])) {
        next = { ...source, parts: { ...source['parts'], [kind]: source['parts'][kind].map((name) => (name === from ? to : name)) } };
    }
    return JSON.stringify(next) === JSON.stringify(source) ? undefined : (structuredClone(next) as unknown as UiPartBodies[K]);
}

/**
 * The app with its screen `from` called `to`: the key in `screens` (in its place), `start` and every `navigate` command
 * to it anywhere in the body. Undefined when the app has no such screen
 */
export function appWithRenamedScreen(app: UiPartBodies['apps'], from: string, to: string): UiPartBodies['apps'] | undefined {
    const source = app as unknown as Record<string, Json>;
    const screens = source['screens'];
    if (!isRecord(screens) || !Object.hasOwn(screens, from)) return undefined;
    const next = renameNavigateTargets({ ...source, screens: renameKey(screens, from, to) }, from, to) as Record<string, Json>;
    if (next['start'] === from) next['start'] = to;
    return structuredClone(next) as unknown as UiPartBodies['apps'];
}

/** The app without the screen `name`, the other screens in their places; undefined when it has no such screen */
export function appWithoutScreen(app: UiPartBodies['apps'], name: string): UiPartBodies['apps'] | undefined {
    const source = app as unknown as Record<string, Json>;
    const screens = source['screens'];
    if (!isRecord(screens) || !Object.hasOwn(screens, name)) return undefined;
    const kept = Object.fromEntries(Object.entries(screens).filter(([key]) => key !== name));
    const without: Record<string, Json> = { ...source, screens: kept };
    // The start passes to the screen after it, else the one before; the last screen leaves the app with none
    if (source['start'] === name) {
        const names = Object.keys(screens);
        const at = names.indexOf(name);
        const next = names[at + 1] ?? names[at - 1];
        if (next === undefined) delete without['start'];
        else without['start'] = next;
    }
    return structuredClone(without) as unknown as UiPartBodies['apps'];
}

/** True when the app has a screen of this name */
export function hasScreen(app: UiPartBodies['apps'], name: string): boolean {
    const screens = (app as unknown as Record<string, Json>)['screens'];
    return isRecord(screens) && Object.hasOwn(screens, name);
}
