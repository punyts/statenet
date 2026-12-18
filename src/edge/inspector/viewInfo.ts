import { DEFAULT_TOKENS, flattenTokens, functionPaths, KIND_GROUPS, OVERLAY_KINDS, SHIPPED_OVERLAYS, themeTokens, tokenTypeOf } from '@punyts/stateui-app/core';
import type { FunctionEntry, JsonObject, ThemeSource } from '@punyts/stateui-app/core';
import { logicRunOrder } from '@punyts/stateui-app/core';
import type { LogicDocument } from '@punyts/stateui-app/core';
import { linkWrites, namesNoFields, recordsProperty } from './editInfo.js';
import type { Shapes } from './editInfo.js';

/**
 * What the editor's views show of an app, read from its assembled document and its parts, never from the frame: a
 * screen's layout tree, the state and outside data it uses, its handlers and where it leads (the Screens view's
 * layers); the app's statenet as a graph (Statenet); its logic units and where each runs (Logic); and its theme's token
 * values in each mode (Theme). See docs/design/magnetic-show-views.md.
 */

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The keys of a node that hold nodes of its own besides `children`: its slots */
function slotsOf(node: JsonRecord): [string, JsonRecord][] {
    return Object.entries(node).filter((entry): entry is [string, JsonRecord] => entry[0] !== 'children' && isRecord(entry[1]) && typeof entry[1]['component'] === 'string');
}

function childrenOf(node: JsonRecord): [string, JsonRecord][] {
    const children = isRecord(node['children']) ? node['children'] : {};
    return Object.entries(children).filter((entry): entry is [string, JsonRecord] => isRecord(entry[1]) && typeof entry[1]['component'] === 'string');
}

/** The root node of a screen of the assembled document */
function screenRoot(document: JsonRecord, screen: string): JsonRecord | undefined {
    const screens = isRecord(document['screens']) ? document['screens'] : {};
    const entry = screens[screen];
    return isRecord(entry) && isRecord(entry['root']) ? entry['root'] : undefined;
}

/** Each node of a tree with its runtime path, the root first */
function walkNodes(root: JsonRecord, path: string, visit: (node: JsonRecord, path: string) => void): void {
    visit(root, path);
    for (const [key, child] of childrenOf(root)) walkNodes(child, `${path}.children.${key}`, visit);
    for (const [key, slot] of slotsOf(root)) walkNodes(slot, `${path}.${key}`, visit);
}

// ---- Layout --------------------------------------------------------------------------------------------------------

/** One part of a screen's layout: a node that lays out others (named), or one that lays out nothing (a leaf) */
export interface LayoutBox {
    readonly path: string;
    /** The node's key in its parent, or the screen's name for its root */
    readonly key: string;
    readonly component: string;
    /**
     * Its layout type, `column` when it has children and no layout; the component's name for one that arranges its
     * children itself (a toolbar, tabs); null for a leaf
     */
    readonly layout: string | null;
    /**
     * Whether it is a container: it has a layout of its own, or its component's shape lays out children (a panel, a
     * card, a form) or takes children it arranges itself (a toolbar, tabs, a menu), also while it holds none. Any other
     * node is a part of its container, even one with slots
     */
    readonly container: boolean;
    /** The components its children may be (an accordion's disclosures, a menu's items); null when any */
    readonly accepts: readonly string[] | null;
    /** The layout's settings in words, such as "gap md · align center" */
    readonly note: string;
    /** The events its component fires, from its shape: what a handler of it can be on */
    readonly events: readonly string[];
    /** Its links to state paths: the property, the path, and whether the component writes it */
    readonly links: readonly BoxLink[];
    /** Whether its component could take data: a field (it has a `value`) or a part that shows records */
    readonly takesData: boolean;
    readonly children: readonly LayoutBox[];
}

/** A node's link of one of its properties to a state path */
export interface BoxLink {
    readonly property: string;
    readonly path: string;
    readonly writes: boolean;
}

/** The settings of a layout in a few words, `type` left out */
function layoutNote(layout: unknown): string {
    if (!isRecord(layout)) return '';
    return Object.entries(layout)
        .filter(([name]) => name !== 'type')
        .map(([name, value]) => (value === true ? name : `${name} ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`))
        .join(' · ');
}

/** Whether a component's shape lays out children of its own (`layout: true`) */
function laysOut(shapes: Shapes, component: unknown): boolean {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    return isRecord(shape) && shape['layout'] === true;
}

/** The components a component's children may be, from its shape's `childComponents`; null when any */
function acceptsOf(shapes: Shapes, component: unknown): string[] | null {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    const names = isRecord(shape) ? shape['childComponents'] : undefined;
    return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : null;
}

/** Whether a component takes children it arranges itself, with no `layout` (a toolbar, tabs, a menu) */
function arranges(shapes: Shapes, component: unknown): boolean {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    return isRecord(shape) && shape['layout'] !== true && (shape['takesChildren'] === true || Array.isArray(shape['childComponents']));
}

/** The events a component fires, from its shape */
function eventsOf(shapes: Shapes, component: unknown): string[] {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    const events = isRecord(shape) ? shape['events'] : undefined;
    return Array.isArray(events) ? events.filter((event): event is string => typeof event === 'string') : isRecord(events) ? Object.keys(events) : [];
}

/** Whether a component could take data: its shape has a `value` or a records property */
function takesData(shapes: Shapes, component: unknown): boolean {
    const shape = typeof component === 'string' ? shapes[component] : undefined;
    const properties = isRecord(shape) && isRecord(shape['properties']) ? shape['properties'] : {};
    return 'value' in properties || recordsProperty(shapes, component) !== null;
}

function boxOf(node: JsonRecord, path: string, key: string, depth: number, shapes: Shapes): LayoutBox {
    const layout = node['layout'];
    const children = [...childrenOf(node).map(([childKey, child]) => ({ child, path: `${path}.children.${childKey}`, key: childKey })), ...slotsOf(node).map(([slot, child]) => ({ child, path: `${path}.${slot}`, key: slot }))];
    const own = arranges(shapes, node['component']);
    const type = isRecord(layout) && typeof layout['type'] === 'string' ? layout['type'] : own ? String(node['component']) : children.length > 0 ? 'column' : null;
    return {
        path,
        key,
        component: String(node['component']),
        layout: type,
        container: isRecord(layout) || own || laysOut(shapes, node['component']),
        accepts: acceptsOf(shapes, node['component']),
        note: layoutNote(layout),
        events: eventsOf(shapes, node['component']),
        links: Object.entries(node)
            .filter((entry): entry is [string, string] => entry[0].startsWith('<-') && typeof entry[1] === 'string')
            .map(([name, target]) => ({ property: name.slice(2), path: target, writes: linkWrites(shapes, node['component'], name.slice(2)) })),
        takesData: takesData(shapes, node['component']),
        // A tree is bounded: a screen is never deeper than this in practice, and the schematic stays drawable
        children: depth >= 24 ? [] : children.map((entry) => boxOf(entry.child, entry.path, entry.key, depth + 1, shapes))
    };
}

/** A screen's layout as nested boxes, its root first, each container marked by the library's `shapes`; undefined when there is no such screen */
export function layoutOf(document: JsonRecord, screen: string, shapes: Shapes): LayoutBox | undefined {
    const root = screenRoot(document, screen);
    return root === undefined ? undefined : boxOf(root, `$.screens.${screen}`, screen, 0, shapes);
}

// ---- A screen's data and logic -------------------------------------------------------------------------------------

/** A state path a screen uses: read by a link, written by a handler or by a link whose component writes the property; outside when it is `$.external` */
export interface ScreenPath {
    readonly path: string;
    reads: boolean;
    writes: boolean;
    readonly outside: boolean;
    /** The nodes that use it, by path */
    readonly nodes: string[];
}

/** A node's handler of one event: the commands it runs, in the browser */
export interface Handler {
    readonly node: string;
    readonly event: string;
    readonly commands: readonly JsonRecord[];
}

/** A move from a node's handler or a logic unit to another screen */
export interface Navigate {
    /** A node path, or `logic:<group>.<name>` */
    readonly from: string;
    readonly to: string;
}

/** Where a unit of the app's logic runs: on the app's server (its authority), or in the browser of each person */
export type Runs = 'server' | 'browser';

/** One unit of the app's logic: its kind, group, name, place in the run order, the paths it reads and writes, and where it runs */
export interface UnitInfo {
    readonly kind: string;
    readonly group: string;
    readonly name: string;
    readonly position?: number;
    readonly reads: readonly string[];
    readonly writes: readonly string[];
    readonly runs: Runs;
    /** The module it comes from (`module:unit` names), when it is not the app's own */
    readonly module?: string;
}

export interface ScreenInfo {
    readonly screen: string;
    readonly layout: LayoutBox;
    readonly paths: readonly ScreenPath[];
    readonly handlers: readonly Handler[];
    readonly navigates: readonly Navigate[];
    /** The app's units that read or write a path the screen uses */
    readonly units: readonly UnitInfo[];
    /** The nodes of the screen a rule of the app runs on a press of (its trigger is `#<name>.pressed`), with the rule */
    readonly pressed: readonly Pressed[];
    /** The nodes of the screen whose component shows records (a table, list, chart...): where a dataset can be dropped */
    readonly records: readonly RecordsPart[];
}

/** A node that shows records: its path, key and component, the property its records go in, and what that holds now */
export interface RecordsPart {
    readonly node: string;
    readonly key: string;
    readonly component: string;
    readonly property: string;
    /** The state path the property links to, or null; `literal` when it holds records of its own */
    readonly linked: string | null;
    readonly literal: boolean;
    /** It names no fields to show (a table without columns, a chart without series): a dataset dropped on it fills them */
    readonly bare: boolean;
}

/** A node a rule runs on a press of, and the rule as `rules.<name>` */
export interface Pressed {
    readonly node: string;
    /** The name the rule's trigger finds the node by */
    readonly part: string;
    readonly unit: string;
}

/** A rule's trigger that is only a node's press: `#addBook.pressed` names `addBook` */
const PRESS_TRIGGER = /^#([A-Za-z_][\w-]*)\.pressed$/;

/** The rules of the app's own logic that run on a press of a node, by the node's name */
function pressRules(document: JsonRecord): Map<string, string[]> {
    const rules = isRecord(document['logic']) && isRecord(document['logic']['rules']) ? document['logic']['rules'] : {};
    const found = new Map<string, string[]>();
    for (const [name, rule] of Object.entries(rules)) {
        const when = isRecord(rule) ? rule['when'] : undefined;
        const path = isRecord(when) && Object.keys(when).length === 1 && typeof when['path'] === 'string' ? when['path'] : '';
        const node = PRESS_TRIGGER.exec(path)?.[1];
        if (node !== undefined) found.set(node, [...(found.get(node) ?? []), `rules.${name}`]);
    }
    return found;
}

const GROUP_OF: Record<string, string> = { machine: 'machines', rule: 'rules', guard: 'rules', table: 'tables', compute: 'computes', effect: 'effects' };

/** The commands of a handler entry: one command or a list */
function commandsOf(entry: unknown): JsonRecord[] {
    return (Array.isArray(entry) ? entry : [entry]).filter(isRecord);
}

/** Every command in a value, however deep (a machine's transitions, a rule's `do`, a handler) */
function commandsIn(value: unknown, found: JsonRecord[] = []): JsonRecord[] {
    if (Array.isArray(value)) for (const item of value) commandsIn(item, found);
    else if (isRecord(value)) {
        if (typeof value['command'] === 'string') found.push(value);
        for (const inner of Object.values(value)) if (typeof inner === 'object') commandsIn(inner, found);
    }
    return found;
}

/** A path as far as a dataset or a value of `$.data`, `$.external` or `$.app`: `$.data.tasks.r1.done` is `$.data.tasks` */
export function rootOf(path: string): string {
    return path.split('.').slice(0, 3).join('.');
}

/** Whether two paths, which may hold `*` and `{name}` segments, meet: one is the other or lies under it */
function meets(a: string, b: string): boolean {
    const left = a.split('.');
    const right = b.split('.');
    for (let index = 0; index < Math.min(left.length, right.length); index++) {
        const x = left[index] as string;
        const y = right[index] as string;
        if (x === y || x === '*' || y === '*' || /^\{.*\}$/.test(x) || /^\{.*\}$/.test(y)) continue;
        return false;
    }
    return true;
}

/** The app's logic units in run order, with where each runs and the module it comes from */
export function unitsOf(document: JsonRecord): UnitInfo[] {
    const logic = document['logic'];
    if (!isRecord(logic)) return [];
    let places: ReturnType<typeof logicRunOrder>;
    try {
        places = logicRunOrder(logic as unknown as LogicDocument);
    } catch {
        return [];
    }
    return places.map((place) => {
        const group = GROUP_OF[place.kind] ?? `${place.kind}s`;
        const records = logic[group];
        const unit = isRecord(records) ? records[place.name] : undefined;
        const colon = place.name.indexOf(':');
        return {
            kind: place.kind,
            group,
            name: place.name,
            ...(place.position !== undefined && { position: place.position }),
            reads: place.reads,
            writes: place.writes,
            runs: isRecord(unit) && unit['runs'] === 'browser' ? 'browser' : 'server',
            ...(colon > 0 && { module: place.name.slice(0, colon) })
        };
    });
}

/**
 * The units whose last run failed, by `<kind>:<name>`, with the engine's reason, from the runs of the logic trace
 * (`ui_logic_trace`, oldest first). A unit that fired or was refused by a guard after it failed is no longer failing;
 * one whose trigger matched without running (a false condition, another state) keeps its last failure
 */
export function unitFailures(runs: unknown): Record<string, string> {
    const failures: Record<string, string> = {};
    for (const run of Array.isArray(runs) ? runs : []) {
        const events = isRecord(run) && Array.isArray(run['events']) ? run['events'] : [];
        for (const event of events) {
            if (!isRecord(event) || typeof event['kind'] !== 'string' || typeof event['name'] !== 'string') continue;
            const key = `${event['kind']}:${event['name']}`;
            if (event['outcome'] === 'failed') failures[key] = typeof event['reason'] === 'string' ? event['reason'] : '';
            else if (event['outcome'] === 'fired' || event['outcome'] === 'refused') delete failures[key];
        }
    }
    return failures;
}

/** The screens each `navigate` of the app's logic leads to, by unit */
function logicNavigates(document: JsonRecord): Navigate[] {
    const logic = document['logic'];
    if (!isRecord(logic)) return [];
    const found: Navigate[] = [];
    for (const [group, records] of Object.entries(logic)) {
        if (!isRecord(records)) continue;
        for (const [name, unit] of Object.entries(records)) {
            for (const command of commandsIn(unit)) {
                if (command['command'] === 'navigate' && typeof command['target'] === 'string') found.push({ from: `logic:${group}.${name}`, to: command['target'] });
            }
        }
    }
    return found;
}

/**
 * What a screen uses and does: its layout, the state paths its nodes link to and its handlers write (each with the
 * nodes that use it), its handlers, the screens it leads to (from its handlers, and from the app's units that read or
 * write its paths), and those units. A link is a store alias: it reads its target, and writes it too when the
 * component writes the linked property (a field's `value`; never content or a runtime property), which the library's
 * `shapes` say. Undefined when there is no such screen
 */
export function screenInfoOf(document: JsonRecord, screen: string, shapes: Shapes): ScreenInfo | undefined {
    const root = screenRoot(document, screen);
    if (root === undefined) return undefined;
    const paths = new Map<string, ScreenPath>();
    const use = (path: string, node: string, how: 'reads' | 'writes'): void => {
        if (!/^\$\.(data|external|app)\./.test(path)) return;
        const key = rootOf(path);
        const entry = paths.get(key) ?? { path: key, reads: false, writes: false, outside: key.startsWith('$.external.'), nodes: [] };
        entry[how] = true;
        if (!entry.nodes.includes(node)) entry.nodes.push(node);
        paths.set(key, entry);
    };
    const handlers: Handler[] = [];
    const navigates: Navigate[] = [];
    const presses = pressRules(document);
    const pressed: Pressed[] = [];
    const records: RecordsPart[] = [];
    walkNodes(root, `$.screens.${screen}`, (node, path) => {
        const name = typeof node['@id'] === 'string' ? node['@id'] : path.slice(path.lastIndexOf('.') + 1);
        const property = recordsProperty(shapes, node['component']);
        if (property !== null) {
            const linked = node[`<-${property}`];
            records.push({ node: path, key: path.slice(path.lastIndexOf('.') + 1), component: String(node['component']), property, linked: typeof linked === 'string' ? linked : null, literal: property in node, bare: namesNoFields(node) });
        }
        for (const unit of presses.get(name) ?? []) pressed.push({ node: path, part: name, unit });
        for (const [key, value] of Object.entries(node)) {
            if (typeof value !== 'string' || !key.startsWith('<-')) continue;
            use(value, path, 'reads');
            if (linkWrites(shapes, node['component'], key.slice(2))) use(value, path, 'writes');
        }
        const on = node['on'];
        if (!isRecord(on)) return;
        for (const [event, entry] of Object.entries(on)) {
            const commands = commandsOf(entry);
            handlers.push({ node: path, event, commands });
            for (const command of commands) {
                if (command['command'] === 'navigate' && typeof command['target'] === 'string') navigates.push({ from: path, to: command['target'] });
                else if (typeof command['target'] === 'string') use(command['target'], path, 'writes');
                if (typeof command['from'] === 'string') use(command['from'], path, 'reads');
            }
        }
    });
    const used = [...paths.keys()];
    const units = unitsOf(document).filter((unit) => [...unit.reads, ...unit.writes].some((path) => used.some((mine) => meets(path, mine))));
    const touching = new Set(units.map((unit) => `logic:${unit.group}.${unit.name}`));
    navigates.push(...logicNavigates(document).filter((navigate) => touching.has(navigate.from)));
    return { screen, layout: boxOf(root, `$.screens.${screen}`, screen, 0, shapes), paths: [...paths.values()], handlers, navigates, units, pressed, records };
}

// ---- The statenet tree ---------------------------------------------------------------------------------------------

/** The kinds of node of the Statenet view: `$`, a branch (a path that holds others), a part, or what a part holds */
export type TreeKind =
    | 'owner'
    | 'branch'
    | 'app'
    | 'screen'
    | 'binding'
    | 'personal'
    | 'state'
    | 'shared'
    | 'otherApp'
    | 'theme'
    | 'dataset'
    | 'record'
    | 'model'
    | 'field'
    | 'module'
    | 'unit'
    | 'component'
    | 'pattern'
    | 'connection'
    | 'endpoint'
    | 'person'
    | 'instance'
    | 'node'
    | 'library'
    | 'function'
    | 'index'
    | 'token'
    | 'overlay';

/** What the + of a node makes under it */
export type TreeAdd = 'app' | 'screen' | 'binding' | 'theme' | 'dataset' | 'record' | 'model' | 'field' | 'module' | 'unit' | 'connection';

export interface TreeNode {
    /** Its state path in the owner's tree (`$.themes.calm`, `$.apps.tasks.screens.home`): unique, and the node's id */
    readonly id: string;
    /** The path of the node it hangs from; null for `$` */
    readonly parent: string | null;
    readonly kind: TreeKind;
    /** A part's name, an app's title, or a branch's path below its parent (`$.themes`, `screens`, `uses.data`) */
    readonly label: string;
    /**
     * Data, never words (the view writes those in the person's language): a binding's dataset or model, a dataset's
     * model, a field's type, a unit's group, a state key's path, a shared dataset's owner, another app's path, a
     * connection's host, an endpoint's method and path (or, missing, its connection)
     */
    readonly note: string;
    /** Whether the app being edited uses it: what it does not is drawn dimmed */
    readonly used: boolean;
    /** The app being edited */
    readonly current?: boolean;
    /** Another app: its id, to open it */
    readonly appId?: string;
    /** The app being edited: how many links share it */
    readonly count?: number;
    /** The app being edited: its screens; a composed component: the screens of that app that place it */
    readonly screens?: readonly string[];
    /** A theme: the app's default */
    readonly isDefault?: boolean;
    /** Drawn as outside the owner: dashed */
    readonly outside?: boolean;
    /** An endpoint the app's logic calls that its connection does not have */
    readonly missing?: boolean;
    /** A dataset: how many records it has beyond the ones drawn */
    readonly more?: number;
    /** An instance: when the person's state of the app was last saved */
    readonly updatedAt?: string;
    /** What its + makes; none when there is no + */
    readonly add?: TreeAdd;
    /**
     * A function (hard IP): its GUID, where it runs, what it does and its schemas. `note` is its kind. `fixed` when it
     * belongs to a component, which cannot be turned off on its own
     */
    readonly fn?: { readonly id: string; readonly runs: readonly string[]; readonly summary: string; readonly inputs?: unknown; readonly outputs?: unknown; readonly fixed: boolean };
    /** A namespace: its address (`<owner>/<key>/<name>`, `<owner>/system/parts`, `<person>/instance/<appId>`) */
    readonly address?: string;
    /** A stored namespace: its revision */
    readonly revision?: number;
    /** A part: its `@part` */
    readonly part?: PartHeaderView;
    /** A namespace a node orders now: which node, under which epoch */
    readonly authority?: { readonly node: string; readonly epoch: number };
    /** A namespace a write token holds: a device orders it until the token is returned */
    readonly held?: boolean;
    /** A token: until when, whether it is fenced, and whether its device is connected */
    readonly token?: { readonly until: string; readonly status: 'held' | 'fenced'; readonly offline: boolean; readonly connected: boolean };
    /** A node of the instance's tree that the person's instance sets values of, over the definition */
    readonly overlaid?: boolean;
}

/** A part's `@part`: its id, kind and when it was made */
export interface PartHeaderView {
    readonly id: string;
    readonly kind: string;
    readonly createdAt: string;
}

/** A namespace as stored: its address, revision and when it last changed, and the node that orders it now, if any */
export interface NamespaceRow {
    readonly address: string;
    readonly revision: number;
    readonly updatedAt: string;
    readonly authority?: { readonly node: string; readonly epoch: number };
}

/** A write token held over the owner's namespaces: what it covers and who holds it; never the token itself */
export interface TokenRow {
    /** Its scope entries as text: an address or a prefix, with the path pattern */
    readonly scope: readonly string[];
    /** The addresses it covers */
    readonly addresses: readonly string[];
    /** Who holds it: an owner's name in addresses */
    readonly subject: string;
    readonly until: string;
    readonly status: 'held' | 'fenced';
    readonly offline: boolean;
    readonly connected: boolean;
}

/** The owner's namespaces as they are now, which the tree is drawn over (docs/design/statenet-patterns.md, "Where parts are kept") */
export interface StatenetInput {
    /** The owner's name in addresses */
    readonly owner: string;
    /** The person's name in addresses */
    readonly person: string;
    /** The owner's stored namespaces and the person's instances */
    readonly namespaces: readonly NamespaceRow[];
    readonly tokens: readonly TokenRow[];
    /** Each part's `@part`, by its address */
    readonly headers: Readonly<Record<string, PartHeaderView>>;
    /** How many entries the derived part index holds */
    readonly indexed: number;
    /** The stored state of the person's instance of the app being edited: what it lays over the definition */
    readonly overlay?: JsonRecord;
}

export interface TreeEdge {
    readonly from: string;
    readonly to: string;
    readonly kind: 'binding' | 'read' | 'call' | 'model' | 'uses' | 'instance' | 'run' | 'token';
    readonly label?: string;
}

/** A connection of the workspace as the tree sees it: never a secret, only its host and endpoints */
export interface GraphConnection {
    readonly name: string;
    readonly host: string;
    readonly endpoints: readonly { readonly name: string; readonly method: string; readonly path: string }[];
}

export interface TreeInput {
    /** The app being edited */
    readonly app: {
        readonly id: string;
        readonly name: string;
        readonly title: string;
        /** The app part's `uses` */
        readonly uses: JsonRecord;
        /** The assembled document: its `screens`, `data`, `logic` and `composed` */
        readonly document: JsonRecord;
        /** The people it is shared with: links and grants */
        readonly sharedWith: number;
    };
    /** Every part of the owner, by kind */
    readonly apps: readonly { readonly id: string; readonly name: string; readonly title: string }[];
    readonly themes: readonly string[];
    readonly datasets: readonly { readonly name: string; readonly model?: string; readonly keys: readonly string[] }[];
    readonly models: readonly { readonly name: string; readonly fields: Readonly<Record<string, string>> }[];
    readonly modules: readonly { readonly name: string; readonly units: readonly { readonly group: string; readonly name: string }[]; readonly needs: readonly string[] }[];
    readonly components: readonly string[];
    readonly patterns: readonly string[];
    readonly connections: readonly GraphConnection[];
    /** The name of each workspace that shares a dataset, by its id */
    readonly ownerNames: Readonly<Record<string, string>>;
    /** The name of each other app the app reads, by its id */
    readonly appNames: Readonly<Record<string, string>>;
    /** Whether the person manages the workspace's connections: only then does `$.connections` have a + */
    readonly manages: boolean;
    /**
     * The person editing: their owner id, under which their state of each app is kept (`<person>/instance/<appId>`), their
     * name, and the apps of the workspace they have state in, the most recently used first. Never another person's
     */
    readonly person: {
        readonly id: string;
        readonly name: string;
        readonly apps: readonly { readonly id: string; readonly updatedAt: string }[];
    };
    /** The functions the server runs: the host's under `$.functions.host`, others under `$.functions.<group>`, and each library component's under `$.components.<component>.functions` */
    readonly functions: readonly FunctionEntry[];
    /** The namespaces the tree is drawn over; without it the tree has no addresses */
    readonly statenet?: StatenetInput;
}

/** The most records of a dataset the tree draws */
export const TREE_RECORDS = 8;

/** The value at a `$.data…` path of the document's starting data */
function dataAt(document: JsonRecord, path: string): unknown {
    if (!path.startsWith('$.data.')) return undefined;
    let value: unknown = document['data'];
    for (const key of path.split('.').slice(2)) value = isRecord(value) ? value[key] : undefined;
    return value;
}

/**
 * The connection and endpoint each `$.functions.host.http` effect of the app's logic calls. An effect's request is a state path; what it
 * calls is in the request written there: by a command of a handler or a unit (`set` with a value naming the connection
 * and endpoint), or in the app's starting data
 */
export function callsOf(document: JsonRecord): { effect: string; connection: string; endpoint: string }[] {
    const logic = document['logic'];
    const effects = isRecord(logic) && isRecord(logic['effects']) ? logic['effects'] : {};
    const commands = commandsIn([document['screens'], logic]);
    const found: { effect: string; connection: string; endpoint: string }[] = [];
    for (const [name, effect] of Object.entries(effects)) {
        if (!isRecord(effect) || effect['run'] !== '$.functions.host.http' || typeof effect['request'] !== 'string') continue;
        const request = effect['request'];
        const values = [dataAt(document, request), ...commands.filter((command) => command['target'] === request).map((command) => command['value'])];
        const seen = new Set<string>();
        for (const value of values) {
            if (!isRecord(value) || typeof value['connection'] !== 'string' || typeof value['endpoint'] !== 'string') continue;
            const key = `${value['connection']}/${value['endpoint']}`;
            if (seen.has(key)) continue;
            seen.add(key);
            found.push({ effect: name, connection: value['connection'], endpoint: value['endpoint'] });
        }
    }
    return found;
}


/** True when the node or one under it is the component */
function places(node: unknown, component: string): boolean {
    if (Array.isArray(node)) return node.some((child) => places(child, component));
    if (!isRecord(node)) return false;
    if (node['component'] === component) return true;
    // Children, and the slots a node fills (`start`, `row`, `card`)
    return Object.values(node).some((child) => places(child, component));
}


/**
 * The owner's statenet as a tree of state paths: `$`, then `$.components`, `$.themes`, `$.data`, `$.models`, `$.logic`,
 * `$.connections`, `$.functions` and `$.people`, each holding every part of that kind the owner has. An
 * app's definition is a component (docs/design/state-definitions-and-instances.md), so the owner's apps are under
 * `$.components` beside its composed and library components. A part the
 * app being edited does not use is drawn dimmed (`used: false`). One level is drawn below a part: the app's screens,
 * bindings (`uses.data`), own state (`data`) and outside reads (`uses.external`); a dataset's records (the first
 * `TREE_RECORDS`); a model's fields; a module's units; a connection's endpoints; the person editing with the apps
 * they have state in (`$.people.<person>.apps.<app id>`, their own state at their own id: the app being edited and the most recent others,
 * `TREE_RECORDS` in all), the instance of the app being edited with its own tree, branching at components: its screens,
 * and in each the nodes that carry an `@id` or place a composed component, under the nearest such node above them; the server's functions by group
 * (`$.functions.<group>.<name>`), and a library component's under it (`$.components.<component>.functions.<name>`). A branch the person can add to has
 * `add`. The edges are what the tree does not show: what the app uses, a binding's dataset, a dataset's model, an
 * endpoint the app calls, the function a unit runs. The tree is a view: each part is stored at its own address
 * `<owner>/<key>/<name>` (`<owner>/component/<app>` for an app), and a person's state of an app at `<person>/instance/<appId>`;
 * with `statenet` the tree is drawn over those namespaces as they are now (`overlayTree`)
 */
export function ownerTreeOf(input: TreeInput): { nodes: TreeNode[]; edges: TreeEdge[] } {
    const nodes = new Map<string, TreeNode>();
    const edges: TreeEdge[] = [];
    const add = (node: TreeNode): void => {
        if (!nodes.has(node.id)) nodes.set(node.id, node);
    };
    const branch = (id: string, parent: string, label: string, used: boolean, adds?: TreeAdd): string => {
        add({ id, parent, kind: 'branch', label, note: '', used, ...(adds !== undefined && { add: adds }) });
        return id;
    };
    const { uses, document } = input.app;
    const app = `$.components.${input.app.name}`;
    const screens = isRecord(document['screens']) ? document['screens'] : {};
    const themes = Array.isArray(uses['themes']) ? uses['themes'].filter((name): name is string => typeof name === 'string') : [];
    const bindings = isRecord(uses['data']) ? uses['data'] : {};
    const modules = isRecord(uses['logic']) ? Object.keys(uses['logic']) : [];
    const composed = isRecord(document['composed']) ? Object.keys(document['composed']) : [];
    const bound = new Map<string, string>();
    for (const [binding, use] of Object.entries(bindings)) if (isRecord(use) && typeof use['dataset'] === 'string') bound.set(use['dataset'], binding);
    const modelOf = new Map(input.datasets.map((dataset) => [dataset.name, dataset.model]));
    const usedModels = new Set<string>();
    for (const [dataset] of bound) { const model = modelOf.get(dataset); if (model !== undefined) usedModels.add(model); }
    for (const use of Object.values(bindings)) if (isRecord(use) && typeof use['model'] === 'string') usedModels.add(use['model']);

    add({ id: '$', parent: null, kind: 'owner', label: '$', note: '', used: true });

    // $.components: the app being edited with what it holds, and the owner's other apps; components follow below
    branch('$.components', '$', '$.components', true, 'app');
    add({ id: app, parent: '$.components', kind: 'app', label: input.app.title, note: input.app.name, used: true, current: true, appId: input.app.id, count: input.app.sharedWith, screens: Object.keys(screens) });
    for (const other of input.apps) {
        if (other.id === input.app.id) continue;
        add({ id: `$.components.${other.name}`, parent: '$.components', kind: 'app', label: other.title, note: other.name, used: false, appId: other.id });
    }
    const appScreens = branch(`${app}.screens`, app, 'screens', true, 'screen');
    for (const screen of Object.keys(screens)) add({ id: `${appScreens}.${screen}`, parent: appScreens, kind: 'screen', label: screen, note: '', used: true });
    const appData = branch(`${app}.uses.data`, app, 'uses.data', true, 'binding');
    for (const [binding, use] of Object.entries(bindings)) {
        if (!isRecord(use)) continue;
        const id = `${appData}.${binding}`;
        if (typeof use['dataset'] === 'string') {
            add({ id, parent: appData, kind: 'binding', label: binding, note: use['dataset'], used: true });
            edges.push({ from: id, to: `$.data.${use['dataset']}`, kind: 'binding', label: `$.data.${binding}` });
        } else if (typeof use['model'] === 'string') {
            add({ id, parent: appData, kind: 'personal', label: binding, note: use['model'], used: true });
            edges.push({ from: id, to: `$.models.${use['model']}`, kind: 'model' });
        }
    }
    const own = (isRecord(document['data']) ? Object.keys(document['data']) : []).filter((key) => !Object.hasOwn(bindings, key));
    if (own.length > 0) {
        const appState = branch(`${app}.data`, app, 'data', true);
        for (const key of own) add({ id: `${appState}.${key}`, parent: appState, kind: 'state', label: key, note: `$.data.${key}`, used: true });
    }
    const external = isRecord(uses['external']) ? uses['external'] : {};
    if (Object.keys(external).length > 0) {
        const outside = branch(`${app}.uses.external`, app, 'uses.external', true);
        for (const [alias, use] of Object.entries(external)) {
            if (!isRecord(use)) continue;
            const id = `${outside}.${alias}`;
            if (typeof use['owner'] === 'string' && typeof use['dataset'] === 'string') {
                add({ id, parent: outside, kind: 'shared', label: use['dataset'], note: input.ownerNames[use['owner']] ?? '', used: true, outside: true });
            } else if (typeof use['app'] === 'string') {
                add({ id, parent: outside, kind: 'otherApp', label: input.appNames[use['app']] ?? use['app'], note: typeof use['path'] === 'string' ? use['path'] : '$.data', used: true, outside: true });
            }
        }
    }

    // $.themes, the app's first being its default
    branch('$.themes', '$', '$.themes', themes.length > 0, 'theme');
    for (const theme of [...themes, ...input.themes.filter((name) => !themes.includes(name))]) {
        const used = themes.includes(theme);
        add({ id: `$.themes.${theme}`, parent: '$.themes', kind: 'theme', label: theme, note: '', used, isDefault: used && themes[0] === theme });
        if (used) edges.push({ from: app, to: `$.themes.${theme}`, kind: 'uses' });
    }

    // $.data: each dataset with its first records
    branch('$.data', '$', '$.data', bound.size > 0, 'dataset');
    for (const dataset of input.datasets) {
        const id = `$.data.${dataset.name}`;
        const used = bound.has(dataset.name);
        const shown = dataset.keys.slice(0, TREE_RECORDS);
        add({ id, parent: '$.data', kind: 'dataset', label: dataset.name, note: dataset.model ?? '', used, add: 'record', ...(dataset.keys.length > shown.length && { more: dataset.keys.length - shown.length }) });
        for (const key of shown) add({ id: `${id}.${key}`, parent: id, kind: 'record', label: key, note: '', used });
        if (dataset.model !== undefined) edges.push({ from: `$.models.${dataset.model}`, to: id, kind: 'model' });
    }

    // $.models with their fields
    branch('$.models', '$', '$.models', usedModels.size > 0, 'model');
    for (const model of input.models) {
        const id = `$.models.${model.name}`;
        const used = usedModels.has(model.name);
        add({ id, parent: '$.models', kind: 'model', label: model.name, note: '', used, add: 'field' });
        const fields = `${id}.fields`;
        for (const [field, type] of Object.entries(model.fields)) add({ id: `${fields}.${field}`, parent: id, kind: 'field', label: field, note: type, used });
    }

    // $.logic: the modules with their units
    branch('$.logic', '$', '$.logic', modules.length > 0, 'module');
    for (const module of input.modules) {
        const id = `$.logic.${module.name}`;
        const used = modules.includes(module.name);
        add({ id, parent: '$.logic', kind: 'module', label: module.name, note: '', used, add: 'unit' });
        for (const unit of module.units) add({ id: `${id}.${unit.group}.${unit.name}`, parent: id, kind: 'unit', label: unit.name, note: unit.group, used });
        if (used) edges.push({ from: app, to: id, kind: 'uses' });
    }

    // The composed components, made from screens by the agent, and the patterns
    for (const component of [...composed, ...input.components.filter((name) => !composed.includes(name))]) {
        const used = composed.includes(component);
        const placing = used ? Object.entries(screens).filter(([, screen]) => isRecord(screen) && places(screen['root'], component)).map(([name]) => name) : [];
        add({ id: `$.components.${component}`, parent: '$.components', kind: 'component', label: component, note: '', used, screens: placing });
        if (used) edges.push({ from: app, to: `$.components.${component}`, kind: 'uses' });
    }
    // Patterns are stored at `component` too (`<owner>/component/<pattern>`): one name is one component
    for (const pattern of input.patterns) add({ id: `$.components.${pattern}`, parent: '$.components', kind: 'pattern', label: pattern, note: '', used: false });

    // $.connections with their endpoints, and an endpoint the logic calls that its connection lacks
    const calls = callsOf(document);
    const called = new Set(calls.map((call) => call.connection));
    branch('$.connections', '$', '$.connections', called.size > 0, input.manages ? 'connection' : undefined);
    for (const connection of input.connections) {
        const id = `$.connections.${connection.name}`;
        const used = called.has(connection.name);
        add({ id, parent: '$.connections', kind: 'connection', label: connection.name, note: connection.host, used });
        for (const endpoint of connection.endpoints) {
            add({ id: `${id}.endpoints.${endpoint.name}`, parent: id, kind: 'endpoint', label: endpoint.name, note: `${endpoint.method} ${endpoint.path}`, used });
        }
    }
    for (const call of calls) {
        const parent = nodes.has(`$.connections.${call.connection}`) ? `$.connections.${call.connection}` : '$.connections';
        const id = `$.connections.${call.connection}.endpoints.${call.endpoint}`;
        if (!nodes.has(id)) add({ id, parent, kind: 'endpoint', label: call.endpoint, note: call.connection, used: true, missing: true });
        edges.push({ from: app, to: id, kind: 'call', label: call.effect });
    }

    // $.functions, and the functions of the library's components under $.components: hard IP, so no + and no editor.
    // A unit links to the function it runs, as it links to data; a run named outside the logic links from the app
    const named = new Set(functionPaths(document));
    const logic = isRecord(document['logic']) ? document['logic'] : {};
    const unitsOf = new Map<string, string>();
    for (const module of input.modules) {
        if (!modules.includes(module.name)) continue;
        for (const unit of module.units) if (!unitsOf.has(`${unit.group}.${unit.name}`)) unitsOf.set(`${unit.group}.${unit.name}`, `$.logic.${module.name}.${unit.group}.${unit.name}`);
    }
    const runners = new Map<string, Set<string>>();
    const runBy = (path: string, from: string): void => {
        const set = runners.get(path) ?? new Set<string>();
        set.add(from);
        runners.set(path, set);
    };
    for (const [group, units] of Object.entries(logic)) {
        if (!isRecord(units)) continue;
        for (const [name, unit] of Object.entries(units)) for (const path of functionPaths(unit)) runBy(path, unitsOf.get(`${group}.${name}`) ?? app);
    }
    for (const path of named) if (!runners.has(path)) runBy(path, app);
    const fnOf = (entry: FunctionEntry, fixed: boolean): NonNullable<TreeNode['fn']> => ({
        id: entry.id,
        runs: [...entry.runs],
        summary: entry.summary,
        ...(entry.inputs !== undefined && { inputs: entry.inputs }),
        ...(entry.outputs !== undefined && { outputs: entry.outputs }),
        fixed
    });
    const served = input.functions.filter((entry) => entry.path.startsWith('$.functions.'));
    const usedFunction = (path: string): boolean => named.has(path);
    branch('$.functions', '$', '$.functions', served.some((entry) => usedFunction(entry.path)));
    for (const entry of served) {
        const [, , group, name] = entry.path.split('.') as [string, string, string, string];
        const parent = `$.functions.${group}`;
        if (!nodes.has(parent)) branch(parent, '$.functions', group, served.some((each) => each.path.startsWith(`${parent}.`) && usedFunction(each.path)));
        add({ id: entry.path, parent, kind: 'function', label: name, note: entry.kind, used: usedFunction(entry.path), fn: fnOf(entry, false) });
    }
    for (const entry of input.functions.filter((each) => each.path.startsWith('$.components.'))) {
        const [, , component, , name] = entry.path.split('.') as [string, string, string, string, string];
        const parent = `$.components.${component}`;
        const placed = Object.entries(screens).filter(([, screen]) => isRecord(screen) && places(screen['root'], component)).map(([screen]) => screen);
        // The component calls its functions itself wherever it is placed
        const used = placed.length > 0 || usedFunction(entry.path);
        if (!nodes.has(parent)) {
            add({ id: parent, parent: '$.components', kind: 'library', label: component, note: '', used, screens: placed });
            if (placed.length > 0) edges.push({ from: app, to: parent, kind: 'uses' });
        }
        add({ id: entry.path, parent, kind: 'function', label: name, note: entry.kind, used, fn: fnOf(entry, true) });
    }
    for (const [path, from] of runners) {
        if (!nodes.has(path)) continue;
        for (const each of from) edges.push({ from: each, to: path, kind: 'run' });
    }

    // $.people: the person editing, with their state of each app laid over its definition. Others' state is theirs
    const titles = new Map(input.apps.map((each) => [each.id.toLowerCase(), each]));
    const person = `$.people.${input.person.id.toLowerCase()}`;
    const mine = input.person.apps.filter((each) => titles.has(each.id.toLowerCase()));
    branch('$.people', '$', '$.people', mine.some((each) => each.id.toLowerCase() === input.app.id.toLowerCase()));
    // The app being edited and the most recent others, `TREE_RECORDS` in all, as a dataset shows its first records
    const isCurrent = (each: { id: string }): boolean => each.id.toLowerCase() === input.app.id.toLowerCase();
    const others = mine.filter((each) => !isCurrent(each)).slice(0, TREE_RECORDS - (mine.some(isCurrent) ? 1 : 0));
    const shownApps = mine.filter((each) => isCurrent(each) || others.includes(each));
    add({ id: person, parent: '$.people', kind: 'person', label: input.person.name, note: '', used: true, ...(mine.length > shownApps.length && { more: mine.length - shownApps.length }) });
    for (const each of shownApps) {
        const of = titles.get(each.id.toLowerCase()) as { id: string; name: string; title: string };
        const current = of.id.toLowerCase() === input.app.id.toLowerCase();
        const id = `${person}.apps.${of.id.toLowerCase()}`;
        add({ id, parent: person, kind: 'instance', label: current ? input.app.title : of.title, note: of.name, used: current, appId: of.id, updatedAt: each.updatedAt, ...(current && { current: true }) });
        edges.push({ from: `$.components.${of.name}`, to: id, kind: 'instance' });
        if (current) instanceTree(id, screens, composed, add);
    }
    if (input.statenet === undefined) return { nodes: [...nodes.values()], edges };
    const current = shownApps.some(isCurrent) ? `${person}.apps.${input.app.id.toLowerCase()}` : undefined;
    return overlayTree(nodes, edges, input.statenet, current);
}

// ---- The overlay tree ----------------------------------------------------------------------------------------------

/** The key under the owner each branch of parts is stored at */
const PART_BRANCHES: Readonly<Record<string, string>> = { '$.components': 'component', '$.themes': 'theme', '$.data': 'data', '$.models': 'model', '$.logic': 'logic' };
const PART_NODES = new Set<TreeKind>(['app', 'component', 'pattern', 'theme', 'dataset', 'model', 'module']);

/** True when the instance's stored state has a value at `path` */
function overlaySet(overlay: JsonRecord, path: readonly string[]): boolean {
    let value: unknown = overlay;
    for (const key of path) {
        if (!isRecord(value) || !Object.hasOwn(value, key)) return false;
        value = value[key];
    }
    return true;
}

/**
 * The tree drawn over the owner's namespaces as they are now: `$` is the owner, each branch of parts the key its parts
 * are stored at (`<owner>/component`, …), and each part the namespace `<owner>/<key>/<name>` with its `@part`, its
 * revision, the node that orders it (with the epoch) and whether a write token holds it. The derived part index
 * (`<owner>/system/parts`) hangs from `<owner>/system`. The person's instances are `<person>/instance/<appId>`, each
 * laid over its app's definition; the instance of the app being edited marks the nodes it sets values of and lists what
 * else it holds (`$.route`, its own data). The write tokens held over the owner's namespaces hang from `tokens`, each
 * linked to the namespaces it covers
 */
function overlayTree(nodes: Map<string, TreeNode>, edges: TreeEdge[], statenet: StatenetInput, current: string | undefined): { nodes: TreeNode[]; edges: TreeEdge[] } {
    const rows = new Map(statenet.namespaces.map((row) => [row.address, row]));
    const held = new Set(statenet.tokens.filter((token) => token.status === 'held').flatMap((token) => token.addresses));
    const at = (address: string): Partial<TreeNode> => {
        const row = rows.get(address);
        const header = statenet.headers[address];
        return {
            address,
            ...(row !== undefined && { revision: row.revision }),
            ...(row?.authority !== undefined && { authority: row.authority }),
            ...(held.has(address) && { held: true }),
            ...(header !== undefined && { part: header })
        };
    };
    const byAddress = new Map<string, string>();
    const drawn: TreeNode[] = [];
    for (const node of nodes.values()) {
        const key = PART_BRANCHES[node.id];
        const branchKey = node.parent === null ? undefined : PART_BRANCHES[node.parent];
        const last = node.id.slice(node.id.lastIndexOf('.') + 1);
        if (node.id === '$') {
            drawn.push({ ...node, label: statenet.owner });
        } else if (key !== undefined && node.kind === 'branch') {
            drawn.push({ ...node, label: `${statenet.owner}/${key}` });
        } else if (branchKey !== undefined && PART_NODES.has(node.kind)) {
            const address = `${statenet.owner}/${branchKey}/${last}`;
            byAddress.set(address, node.id);
            drawn.push({ ...node, ...at(address) });
        } else if (node.kind === 'instance') {
            const address = `${statenet.person}/instance/${(node.appId ?? last).toLowerCase()}`;
            byAddress.set(address, node.id);
            drawn.push({ ...node, ...at(address) });
        } else if (node.kind === 'person') {
            drawn.push({ ...node, note: statenet.person });
        } else if (current !== undefined && statenet.overlay !== undefined && node.kind === 'node' && node.id.startsWith(`${current}.`)) {
            drawn.push(overlaySet(statenet.overlay, node.id.slice(current.length + 1).split('.')) ? { ...node, overlaid: true } : node);
        } else {
            drawn.push(node);
        }
    }
    // What the person's instance holds besides node values: the route, their own data, …
    if (current !== undefined && statenet.overlay !== undefined) {
        for (const key of Object.keys(statenet.overlay)) {
            if (key === 'screens' || key === '@part') continue;
            drawn.push({ id: `${current}.${key}`, parent: current, kind: 'overlay', label: `$.${key}`, note: '', used: true });
        }
    }
    // The derived index of the owner's parts
    const index = `${statenet.owner}/system/parts`;
    drawn.push({ id: '$.system', parent: '$', kind: 'branch', label: `${statenet.owner}/system`, note: '', used: true });
    drawn.push({ id: '$.system.parts', parent: '$.system', kind: 'index', label: 'parts', note: String(statenet.indexed), used: true, ...at(index) });
    // The write tokens held over the owner's namespaces, each linked to those it covers
    if (statenet.tokens.length > 0) {
        drawn.push({ id: '$.tokens', parent: '$', kind: 'branch', label: 'tokens', note: '', used: true });
        statenet.tokens.forEach((token, place) => {
            const id = `$.tokens.t${place + 1}`;
            drawn.push({ id, parent: '$.tokens', kind: 'token', label: token.scope.join(', '), note: token.subject, used: true, token: { until: token.until, status: token.status, offline: token.offline, connected: token.connected } });
            for (const address of token.addresses) {
                const covered = byAddress.get(address) ?? (address === index ? '$.system.parts' : undefined);
                if (covered !== undefined) edges.push({ from: id, to: covered, kind: 'token' });
            }
        });
    }
    return { nodes: drawn, edges };
}

/**
 * The tree of the instance of the app being edited, branching at components: a branch `screens`, each screen, and in
 * it each node that carries an `@id` (labelled `#id`) or places a composed component, hung from the nearest such
 * node above it. A node's id is the instance's path to it
 */
function instanceTree(instance: string, screens: JsonRecord, composed: readonly string[], add: (node: TreeNode) => void): void {
    const screensId = `${instance}.screens`;
    add({ id: screensId, parent: instance, kind: 'branch', label: 'screens', note: '', used: true });
    const visit = (node: JsonRecord, path: string, parent: string): void => {
        const component = String(node['component']);
        const named = typeof node['@id'] === 'string' ? node['@id'] : undefined;
        let under = parent;
        if (named !== undefined || composed.includes(component)) {
            add({ id: path, parent, kind: 'node', label: named === undefined ? component : `#${named}`, note: component, used: true });
            under = path;
        }
        for (const [key, child] of childrenOf(node)) visit(child, `${path}.children.${key}`, under);
        for (const [key, slot] of slotsOf(node)) visit(slot, `${path}.${key}`, under);
    };
    for (const [screen, entry] of Object.entries(screens)) {
        const screenId = `${screensId}.${screen}`;
        add({ id: screenId, parent: screensId, kind: 'screen', label: screen, note: '', used: true });
        if (isRecord(entry) && isRecord(entry['root'])) visit(entry['root'], `${screenId}.root`, screenId);
    }
}

// ---- Theme ---------------------------------------------------------------------------------------------------------

/** A theme part's body: its base tokens and its named overlays */
export interface ThemeBody {
    readonly tokens?: JsonRecord;
    readonly overlays?: Record<string, { readonly kind: string; readonly tokens: JsonRecord }>;
}

/** The mode overlays a theme can show: the shipped ones and its own, light first */
export function modesOf(theme: ThemeBody): string[] {
    const own = Object.entries(theme.overlays ?? {})
        .filter(([, overlay]) => overlay.kind === 'mode')
        .map(([name]) => name);
    return [...new Set([...Object.keys(SHIPPED_OVERLAYS['mode'] ?? {}), ...own])];
}

/** A token's value made plain: a reference to another token followed to its value, a few steps at most */
function resolveValue(value: unknown, flat: ReadonlyMap<string, unknown>, depth = 0): unknown {
    if (typeof value !== 'string' || depth > 8) return value;
    const whole = /^\{([\w.-]+)\}$/.exec(value);
    if (whole !== null) return resolveValue(flat.get(whole[1] as string), flat, depth + 1);
    return value.replace(/\{([\w.-]+)\}/g, (match, path: string) => {
        const inner = resolveValue(flat.get(path), flat, depth + 1);
        return typeof inner === 'string' || typeof inner === 'number' ? String(inner) : match;
    });
}

/** One token of the Theme view: its path, type, group, its value in each mode, and where it is set */
export interface ThemeToken {
    readonly path: string;
    readonly type: string;
    readonly group: string;
    /** Whether a mode overlay may set it (its group is one KIND_GROUPS allows a mode); otherwise it is one value in all modes */
    readonly moded: boolean;
    /** The value as written in the base tokens, when the theme sets it */
    readonly own?: unknown;
    /** The value as written in each mode overlay of the theme that sets it, by mode */
    readonly modes: Record<string, unknown>;
    /** The plain value in each mode, references followed */
    readonly values: Record<string, unknown>;
}

function flatOf(tree: JsonRecord): Map<string, unknown> {
    return new Map(flattenTokens(tree as never).map((leaf) => [leaf.path, leaf.value as unknown]));
}

/**
 * The tokens of a theme as the app shows them in each mode, the brand and motion given, as the runtime layers them
 * (`themeTokens` in stateui-app): the defaults, the theme's base tokens over light and each mode the theme writes, its
 * own mode values over those, and a shipped mode it does not write (high contrast) over the base. Each token has its
 * plain value per mode and what the theme writes for it. `applied` is the theme with its facets applied (`resolveTheme`):
 * the values come from it, what the theme writes from `theme` alone
 */
export function themeTokensOf(theme: ThemeBody, active: { brand?: string; motion?: string } = {}, applied: ThemeBody = theme): { modes: string[]; tokens: ThemeToken[] } {
    const source = { tokens: (applied.tokens ?? {}) as JsonObject, ...(applied.overlays !== undefined && { overlays: applied.overlays }) } as unknown as ThemeSource;
    const modes = modesOf(applied);
    const perMode = new Map<string, Map<string, unknown>>();
    for (const mode of modes) {
        const names: Record<string, string> = { mode, brand: active.brand ?? 'default', motion: active.motion ?? 'full' };
        perMode.set(mode, flatOf(themeTokens(source, names) as unknown as JsonRecord));
    }
    const own = flatOf(theme.tokens ?? {});
    const ownModes = new Map<string, Map<string, unknown>>();
    for (const [name, overlay] of Object.entries(theme.overlays ?? {})) if (overlay.kind === 'mode') ownModes.set(name, flatOf(overlay.tokens));
    const paths = [...flatOf(DEFAULT_TOKENS as unknown as JsonRecord).keys()];
    for (const path of own.keys()) if (!paths.includes(path)) paths.push(path);
    const tokens = paths.map((path): ThemeToken => {
        const values: Record<string, unknown> = {};
        for (const [mode, flat] of perMode) values[mode] = resolveValue(flat.get(path), flat);
        const modesSet: Record<string, unknown> = {};
        for (const [mode, flat] of ownModes) if (flat.has(path)) modesSet[mode] = flat.get(path);
        return {
            path,
            type: tokenTypeOf(path) ?? 'unknown',
            group: path.split('.')[0] as string,
            moded: KIND_GROUPS.mode.some((group) => path === group || path.startsWith(group + '.')),
            ...(own.has(path) && { own: own.get(path) }),
            modes: modesSet,
            values
        };
    });
    return { modes, tokens };
}

/** The overlay kinds, for the Theme view's choice of brand and motion */
export const THEME_OVERLAY_KINDS = OVERLAY_KINDS;
