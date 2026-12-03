/**
 * The differences between a part's stored JSON and the JSON a person edited in the editor's Code mode, as the
 * operations of the tool that writes that part (docs/design/magnetic-code-mode.md): the code pane writes only what the
 * agent could write, through the same checks
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonRecord = { [key: string]: Json };

/** The most operations one tool write takes (`MAX_OPERATIONS_PER_WRITE`) */
export const MOST_OPERATIONS = 50;

export function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether two JSON values are the same, keys in the same order included */
export function sameJson(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

/** A key a dotted tool path can name */
const PLAIN_KEY = /^[^.[\]"\s]+$/;

/** Whether `after`'s keys are `before`'s, less the removed ones, in their order, with new keys after them */
function keepsOrder(before: JsonRecord, after: JsonRecord): boolean {
    const kept = Object.keys(before).filter((key) => Object.hasOwn(after, key));
    const afterKeys = Object.keys(after);
    return kept.every((key, index) => afterKeys[index] === key);
}

export type NodeOperation = { readonly op: 'set'; readonly path: string; readonly value: Json } | { readonly op: 'remove'; readonly path: string };

/**
 * The node operations that turn one tree into another: a `set` of each changed value and a `remove` of each removed
 * key, deepest first where it can be. An object whose keys were reordered, an array, or a key a dotted path cannot name
 * is set whole. Where that takes more than one write may hold, the difference is taken at the levels above, down to the
 * whole root, so the tree is always written in one write
 */
export function treeOperations(before: unknown, after: Json, root = 'root'): NodeOperation[] {
    if (sameJson(before, after)) return [];
    for (let depth = 16; depth >= 0; depth--) {
        const operations: NodeOperation[] = [];
        collect(before, after, root, depth, operations);
        if (operations.length <= MOST_OPERATIONS) return operations;
    }
    return [{ op: 'set', path: root, value: after }];
}

function collect(before: unknown, after: Json, path: string, depth: number, into: NodeOperation[]): void {
    if (sameJson(before, after)) return;
    if (depth === 0 || !isRecord(before) || !isRecord(after) || !keepsOrder(before, after) || Object.keys(after).some((key) => !PLAIN_KEY.test(key)) || Object.keys(before).some((key) => !PLAIN_KEY.test(key))) {
        into.push({ op: 'set', path, value: after });
        return;
    }
    for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) into.push({ op: 'remove', path: `${path}.${key}` });
    for (const [key, value] of Object.entries(after)) {
        if (Object.hasOwn(before, key)) collect(before[key], value, `${path}.${key}`, depth - 1, into);
        else into.push({ op: 'set', path: `${path}.${key}`, value });
    }
}

/** The groups of a logic document */
export const LOGIC_GROUPS = ['machines', 'rules', 'tables', 'computes', 'effects'] as const;

export type LogicItem = { readonly op: 'set'; readonly unit: string; readonly value: Json } | { readonly op: 'remove'; readonly unit: string };

/** A refusal of edited JSON, with the path it names (from `$`, the part's own) */
export class CodeRefusal extends Error {
    constructor(
        message: string,
        readonly path: string
    ) {
        super(message);
    }
}

/** Refuses keys a part does not have */
function onlyKeys(body: JsonRecord, allowed: readonly string[], what: string): void {
    const extra = Object.keys(body).find((key) => !allowed.includes(key));
    if (extra !== undefined) throw new CodeRefusal(`${what} has no key "${extra}"; its keys are ${allowed.join(', ')}`, `$.${extra}`);
}

/** The unit operations between two logic documents: each unit set whole when it changed or is new, removed when gone */
export function logicOperations(before: unknown, edited: Record<string, unknown>, extraKeys: readonly string[] = []): LogicItem[] {
    const after = edited as JsonRecord;
    onlyKeys(after, [...LOGIC_GROUPS, ...extraKeys], 'Logic');
    const old = isRecord(before) ? before : {};
    const items: LogicItem[] = [];
    for (const group of LOGIC_GROUPS) {
        const was = isRecord(old[group]) ? old[group] : {};
        const now = after[group] ?? {};
        if (!isRecord(now)) throw new CodeRefusal(`${group} holds units by name`, `$.${group}`);
        for (const name of Object.keys(was)) if (!Object.hasOwn(now, name)) items.push({ op: 'remove', unit: `${group}.${name}` });
        for (const [name, value] of Object.entries(now)) if (!sameJson(was[name], value)) items.push({ op: 'set', unit: `${group}.${name}`, value });
    }
    return items;
}

export type ThemeItem =
    | { readonly op: 'set'; readonly path: string; readonly value: Json; readonly overlay?: string }
    | { readonly op: 'remove'; readonly path: string; readonly overlay?: string }
    | { readonly op: 'add-overlay'; readonly overlay: string; readonly kind: string }
    | { readonly op: 'remove-overlay'; readonly overlay: string };

/** The leaves of two token trees that differ: a `set` of each changed or new token, a `remove` of each gone one */
function tokenItems(before: unknown, after: unknown, at: string[], overlay: string | undefined, into: ThemeItem[]): void {
    if (sameJson(before, after)) return;
    const on = overlay === undefined ? {} : { overlay };
    if (isRecord(after) && (isRecord(before) || before === undefined)) {
        const was = isRecord(before) ? before : {};
        for (const key of Object.keys(was)) if (!Object.hasOwn(after, key)) into.push({ op: 'remove', path: [...at, key].join('.'), ...on });
        for (const [key, value] of Object.entries(after)) tokenItems(was[key], value, [...at, key], overlay, into);
        return;
    }
    if (isRecord(before)) into.push({ op: 'remove', path: at.join('.'), ...on });
    if (after !== undefined) into.push({ op: 'set', path: at.join('.'), value: after as Json, ...on });
}

/** The theme operations between two theme bodies: tokens by leaf, overlays added, removed or changed */
export function themeOperations(before: unknown, edited: Record<string, unknown>): ThemeItem[] {
    const after = edited as JsonRecord;
    onlyKeys(after, ['tokens', 'overlays'], 'A theme');
    const old = isRecord(before) ? before : {};
    const items: ThemeItem[] = [];
    tokenItems(old['tokens'] ?? {}, after['tokens'] ?? {}, [], undefined, items);
    const wasOverlays = isRecord(old['overlays']) ? old['overlays'] : {};
    const nowOverlays = after['overlays'] ?? {};
    if (!isRecord(nowOverlays)) throw new CodeRefusal('overlays holds overlays by name', '$.overlays');
    for (const name of Object.keys(wasOverlays)) if (!Object.hasOwn(nowOverlays, name)) items.push({ op: 'remove-overlay', overlay: name });
    for (const [name, overlay] of Object.entries(nowOverlays)) {
        if (!isRecord(overlay) || typeof overlay['kind'] !== 'string') throw new CodeRefusal(`The overlay "${name}" needs a kind and tokens`, `$.overlays.${name}`);
        onlyKeys(overlay, ['kind', 'tokens'], `The overlay "${name}"`);
        const was = wasOverlays[name];
        const fresh = !isRecord(was) || was['kind'] !== overlay['kind'];
        if (fresh && isRecord(was)) items.push({ op: 'remove-overlay', overlay: name });
        if (fresh) items.push({ op: 'add-overlay', overlay: name, kind: overlay['kind'] });
        tokenItems(fresh ? {} : (was as JsonRecord)['tokens'] ?? {}, overlay['tokens'] ?? {}, [], name, items);
    }
    return items;
}

/** The keys of a model besides its fields and subtypes (`MODEL_HEADER_KEYS`) */
export const MODEL_HEADER_KEYS = ['summary', 'purposes', 'fits', 'roleOf', 'relates', 'classifies', 'extends', 'composes'] as const;

export type ModelItem =
    | ({ readonly op: 'set'; readonly field: string; readonly subtype?: string } & JsonRecord)
    | { readonly op: 'remove'; readonly field: string; readonly subtype?: string }
    | { readonly op: 'subtype'; readonly subtype: string; readonly summary?: string }
    | { readonly op: 'removeSubtype'; readonly subtype: string };

function fieldItems(before: unknown, after: unknown, subtype: string | undefined, at: string, into: ModelItem[]): void {
    const was = isRecord(before) ? before : {};
    if (after !== undefined && !isRecord(after)) throw new CodeRefusal('fields holds declarations by name', at);
    const now = after ?? {};
    const on = subtype === undefined ? {} : { subtype };
    for (const field of Object.keys(was)) if (!Object.hasOwn(now, field)) into.push({ op: 'remove', field, ...on });
    for (const [field, declaration] of Object.entries(now)) {
        if (sameJson(was[field], declaration)) continue;
        if (!isRecord(declaration)) throw new CodeRefusal(`The field "${field}" needs a declaration such as { "type": "string" }`, `${at}.${field}`);
        into.push({ op: 'set', field, ...on, ...declaration } as ModelItem);
    }
}

/** The model write between two model bodies: field operations, subtypes, and the header keys that changed (null removes one) */
export function modelOperations(before: unknown, edited: Record<string, unknown>): { readonly operations: ModelItem[]; readonly header: JsonRecord } {
    const after = edited as JsonRecord;
    onlyKeys(after, [...MODEL_HEADER_KEYS, 'fields', 'subtypes'], 'A model');
    const old = isRecord(before) ? before : {};
    const operations: ModelItem[] = [];
    fieldItems(old['fields'], after['fields'], undefined, '$.fields', operations);
    const wasSubtypes = isRecord(old['subtypes']) ? old['subtypes'] : {};
    const nowSubtypes = after['subtypes'] ?? {};
    if (!isRecord(nowSubtypes)) throw new CodeRefusal('subtypes holds subtypes by name', '$.subtypes');
    for (const name of Object.keys(wasSubtypes)) if (!Object.hasOwn(nowSubtypes, name)) operations.push({ op: 'removeSubtype', subtype: name });
    for (const [name, subtype] of Object.entries(nowSubtypes)) {
        if (!isRecord(subtype)) throw new CodeRefusal(`The subtype "${name}" needs fields`, `$.subtypes.${name}`);
        onlyKeys(subtype, ['summary', 'fields'], `The subtype "${name}"`);
        const was = isRecord(wasSubtypes[name]) ? (wasSubtypes[name] as JsonRecord) : undefined;
        const summary = typeof subtype['summary'] === 'string' ? subtype['summary'] : undefined;
        if (was === undefined || was['summary'] !== subtype['summary']) operations.push({ op: 'subtype', subtype: name, ...(summary !== undefined && { summary }) });
        fieldItems(was?.['fields'], subtype['fields'], name, `$.subtypes.${name}.fields`, operations);
    }
    const header: JsonRecord = {};
    for (const key of MODEL_HEADER_KEYS) if (!sameJson(old[key], after[key])) header[key] = after[key] ?? null;
    return { operations, header };
}

/** The operations in writes of at most `MOST_OPERATIONS` each */
export function batches<T>(items: readonly T[]): T[][] {
    const out: T[][] = [];
    for (let index = 0; index < items.length; index += MOST_OPERATIONS) out.push(items.slice(index, index + MOST_OPERATIONS));
    return out;
}

/** The names of the components a tree places, for its expanded form */
export function componentsOf(tree: unknown, into = new Set<string>()): Set<string> {
    if (Array.isArray(tree)) for (const item of tree) componentsOf(item, into);
    else if (isRecord(tree)) {
        if (typeof tree['component'] === 'string') into.add(tree['component']);
        for (const value of Object.values(tree)) componentsOf(value, into);
    }
    return into;
}

/**
 * A tool error's state path as a path into the part's JSON in the code pane, or undefined when it is not in the part.
 * `screen` says the prefix is a screen's, whose tool paths name its root node (`$.screens.home.children.x` is
 * `$.root.children.x` of the screen `home`) and whose title and params are beside it
 */
export function codePath(statePath: string | undefined, prefixes: readonly string[], screen = false): string | undefined {
    if (statePath === undefined) return undefined;
    for (const prefix of prefixes) {
        if (statePath === prefix) return screen ? '$.root' : '$';
        if (!statePath.startsWith(`${prefix}.`) && !statePath.startsWith(`${prefix}[`)) continue;
        const rest = statePath.slice(prefix.length);
        if (screen && !/^\.(root|title|params)(?=$|[.[])/.test(rest)) return `$.root${rest}`;
        return `$${rest}`;
    }
    return undefined;
}
