import { resolveNode } from '@punyts/stateui-app/core';
import type { ComponentLibrary } from '@punyts/stateui-app/core';
import type { Shapes } from '@punyts/stateui-app/document';
import { componentsOf } from './codeDiff.js';

type JsonRecord = Record<string, unknown>;

/** The most components one read of previews draws: about the cards a screen shows at once */
export const MOST_PREVIEWS = 48;
/** The most settings a component's form shows */
const MOST_SETTINGS = 24;
/** A component's name as a preview read takes it */
const COMPONENT_NAME = /^[A-Za-z][A-Za-z0-9._-]{0,199}$/;

/** Where the Components view's previews come from (docs/design/components-view.md) */
export interface PreviewSources {
    /** The built-in components, which resolve a node */
    readonly library: ComponentLibrary;
    /** Their shapes, whose properties are a built-in's settings */
    readonly shapes: Shapes;
    /** A built-in's example node, as the component showcase shows it */
    readonly examples: () => Promise<Readonly<Record<string, JsonRecord>>>;
    /** The body of a component of the workspace's that the view's app may use */
    readonly own: (name: string) => Promise<JsonRecord | undefined>;
    /** The body of a component of the universal org's */
    readonly universal: (name: string) => Promise<JsonRecord | undefined>;
}

/** One setting of a component, as the drill's form shows it: a property of a built-in, or a path a component exposes */
export interface PreviewSetting {
    readonly path: string;
    readonly label: string;
    readonly note: string;
    readonly kind: 'boolean' | 'number' | 'choice' | 'text';
    readonly options: Readonly<Record<string, { readonly _label: string }>>;
    readonly value: unknown;
    /** Which field the form shows it in: one of these is false */
    readonly notBoolean: boolean;
    readonly notNumber: boolean;
    readonly notChoice: boolean;
    readonly notText: boolean;
}

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The names a preview read asks for: a JSON list of component names, at most `MOST_PREVIEWS`, each once */
export function previewNames(raw: string | null): string[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw ?? '[]');
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((name): name is string => typeof name === 'string' && COMPONENT_NAME.test(name)))].slice(0, MOST_PREVIEWS);
}

/**
 * A node made safe to draw inside the view's page: no events (`on`), names (`@id`), links (`<-`) or own maps
 * (`own:`), no `{{ }}` text, which would read the page's state, and at the top no placement
 */
export function inertNode(value: unknown, top = true): unknown {
    if (Array.isArray(value)) return value.map((item) => inertNode(item, false));
    if (typeof value === 'string') return value.includes('{{') ? '' : value;
    if (!isRecord(value)) return value;
    const out: JsonRecord = {};
    for (const [key, item] of Object.entries(value)) {
        if (key === 'on' || key === '@id' || key.startsWith('<-') || key.includes(':') || (top && key === 'placement')) continue;
        out[key] = inertNode(item, false);
    }
    return out;
}

/** The example node of each built-in in the component showcase's app: the child of its card that is the component */
export function showcaseExamples(showcase: unknown): Record<string, JsonRecord> {
    const examples: Record<string, JsonRecord> = {};
    const screens = isRecord(showcase) && isRecord(showcase['screens']) ? showcase['screens'] : {};
    for (const screen of Object.values(screens)) {
        const root = isRecord(screen) ? screen['root'] : undefined;
        const content = isRecord(root) && isRecord(root['children']) ? root['children']['content'] : undefined;
        const cards = isRecord(content) && isRecord(content['children']) ? content['children'] : {};
        for (const [name, card] of Object.entries(cards)) {
            const children = isRecord(card) && isRecord(card['children']) ? Object.values(card['children']) : [];
            const example = children.find((child) => isRecord(child) && child['component'] === name);
            if (isRecord(example)) examples[name] = example;
        }
    }
    return examples;
}

/** The node a component is previewed with: a built-in's example, or the component named alone */
async function startNode(name: string, sources: PreviewSources): Promise<JsonRecord> {
    const entry = sources.library[name];
    if (entry !== undefined && entry.tier === 'root') return (await sources.examples())[name] ?? { component: name };
    return { component: name };
}

/** The composed trees a node uses, the workspace's first, then the universal org's, nested ones too */
async function composedOf(node: unknown, sources: PreviewSources, into: Record<string, JsonRecord> = {}): Promise<Record<string, JsonRecord>> {
    const queue = [...componentsOf(node)];
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        if (Object.hasOwn(into, name) || sources.library[name] !== undefined) continue;
        const body = (await sources.own(name)) ?? (await sources.universal(name));
        if (body === undefined || !isRecord(body['tree'])) continue;
        into[name] = body['tree'];
        queue.push(...componentsOf(body['tree']));
    }
    return into;
}

/**
 * Each named component drawn as one resolved node the page can show (`figure`'s content): a built-in from its
 * showcase example, a composed component from its tree, every composed component inside it resolved too, then made
 * inert. A name nothing knows is left out
 */
export async function componentPreviews(names: readonly string[], sources: PreviewSources): Promise<Record<string, unknown>> {
    const previews: Record<string, unknown> = {};
    const composed: Record<string, JsonRecord> = {};
    for (const name of names) {
        const node = await startNode(name, sources);
        await composedOf(node, sources, composed);
        // a shape draws only inside a drawing or a scene
        if (sources.library[name]?.tier === 'shape' || (sources.library[name] === undefined && !Object.hasOwn(composed, name))) continue;
        previews[name] = inertNode(resolveNode(node as never, sources.library, composed as never, { checkNames: false }).node);
    }
    return previews;
}

/** The value at a dotted path of a node, or undefined */
function valueAt(node: unknown, path: string): unknown {
    let at: unknown = node;
    for (const key of path.split('.')) at = isRecord(at) ? at[key] : undefined;
    return at;
}

/** A property's label: its name without the content mark, its words apart (`showValue` is Show value) */
function labelOf(name: string): string {
    const words = name.replace(/^_/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A setting's kind and options from its type, its values and its value */
function kindOf(type: unknown, values: unknown, value: unknown): Pick<PreviewSetting, 'kind' | 'options'> | undefined {
    const choices = Array.isArray(values) ? values.filter((each): each is string => typeof each === 'string' && each !== '' && !/^\d+$/.test(each)) : [];
    if (choices.length > 0 && choices.length === (values as unknown[]).length) return { kind: 'choice', options: Object.fromEntries(choices.map((each) => [each, { _label: each }])) };
    const of = type ?? typeof value;
    if (of === 'boolean') return { kind: 'boolean', options: {} };
    if (of === 'number' || of === 'integer') return { kind: 'number', options: {} };
    if (of === 'string') return { kind: 'text', options: {} };
    return undefined;
}

/**
 * The settings of one component, each with its value in the preview: a built-in's own properties that a person sets
 * (true, false, a number, a word of a list or a text; not ones the component sets, nodes or links), or the paths a
 * composed component exposes, by the type of their value. At most `MOST_SETTINGS`, keyed `s<n>`
 */
export async function componentSettings(name: string, preview: unknown, sources: PreviewSources): Promise<Record<string, PreviewSetting>> {
    const settings: Omit<PreviewSetting, 'notBoolean' | 'notNumber' | 'notChoice' | 'notText'>[] = [];
    const entry = sources.library[name];
    if (entry !== undefined && entry.tier === 'root') {
        const shape = sources.shapes[name];
        const properties = isRecord(shape) && isRecord(shape['properties']) ? shape['properties'] : {};
        for (const [property, spec] of Object.entries(properties)) {
            if (!isRecord(spec) || spec['runtime'] === true || spec['hidden'] === true || property === 'hidden') continue;
            const value = isRecord(preview) && preview[property] !== undefined ? preview[property] : spec['default'];
            const kind = kindOf(spec['type'], spec['values'], value);
            if (kind === undefined) continue;
            settings.push({ path: property, label: labelOf(property), note: text(spec['description']), ...kind, value: value ?? (kind.kind === 'boolean' ? false : kind.kind === 'number' ? 0 : '') });
        }
    } else {
        const body = (await sources.own(name)) ?? (await sources.universal(name));
        const exposes = body !== undefined && Array.isArray(body['exposes']) ? body['exposes'].filter(isRecord) : [];
        for (const exposed of exposes) {
            const path = text(exposed['path']);
            if (path === '') continue;
            const value = valueAt(preview, path);
            const kind = kindOf(undefined, undefined, value);
            if (kind === undefined) continue;
            settings.push({ path, label: labelOf(path.split('.').at(-1) ?? path), note: text(exposed['description']), ...kind, value });
        }
    }
    return Object.fromEntries(settings.slice(0, MOST_SETTINGS).map((setting, index) => [`s${index}`, { ...setting, notBoolean: setting.kind !== 'boolean', notNumber: setting.kind !== 'number', notChoice: setting.kind !== 'choice', notText: setting.kind !== 'text' }]));
}
