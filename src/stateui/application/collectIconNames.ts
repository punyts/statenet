import { isJsonObject } from '../domain/JsonValue.js';
import type { JsonObject, JsonValue } from '../domain/JsonValue.js';
import { isNodeValue } from '../domain/nodeDepth.js';
import type { UiDocument } from '../domain/UiApp.js';
import type { ComponentCatalog } from './ports/ComponentCatalog.js';

/** Names of the properties of a root component whose shape type is `icon` */
function iconProperties(catalog: Pick<ComponentCatalog, 'get'>, component: string): ReadonlySet<string> {
    const entry = catalog.get(component);
    const properties = entry?.tier === 'root' ? entry.shape['properties'] : undefined;
    if (!isJsonObject(properties)) return new Set();
    return new Set(
        Object.entries(properties)
            .filter(([, shape]) => isJsonObject(shape) && shape['type'] === 'icon')
            .map(([name]) => name)
    );
}

/** The default tree of a composed component: the document's own (`composed`) first, then the catalog's */
function composedTree(document: UiDocument, catalog: Pick<ComponentCatalog, 'get'>, component: string): JsonObject | undefined {
    const own = document['composed'];
    if (isJsonObject(own) && Object.hasOwn(own, component) && isJsonObject(own[component])) return own[component];
    const entry = catalog.get(component);
    return entry?.tier === 'composed' ? entry.tree : undefined;
}

/** The default tree with a node's overrides merged in, object by object; an override value wins over the default */
function merge(base: JsonValue, overrides: JsonValue): JsonValue {
    if (!isJsonObject(base) || !isJsonObject(overrides)) return overrides;
    const merged: Record<string, JsonValue> = { ...base };
    for (const [key, value] of Object.entries(overrides)) merged[key] = Object.hasOwn(base, key) ? merge(base[key] as JsonValue, value) : value;
    return merged as JsonObject;
}

/**
 * The icon names a document sets: a property the component's shape types as `icon`, and any `icon` key (the
 * placement, option and item entries that carry one). A node of a composed component is read as its default tree with
 * the node's overrides merged in, so an override that names no component (`children.icon.name`) is read as the
 * component it lands on. Strings that are not icon names drop out later, when the catalog is asked for path data
 */
export function collectIconNames(document: UiDocument, catalog: Pick<ComponentCatalog, 'get'>): Set<string> {
    const names = new Set<string>();
    const visit = (current: JsonValue, expanding: ReadonlySet<string>): void => {
        if (Array.isArray(current)) {
            for (const item of current as readonly JsonValue[]) visit(item, expanding);
            return;
        }
        if (!isJsonObject(current)) return;
        if (isNodeValue(current) && !expanding.has(current.component)) {
            const tree = composedTree(document, catalog, current.component);
            if (tree !== undefined) {
                const { component: _component, ...overrides } = current;
                visit(merge(tree, overrides), new Set([...expanding, current.component]));
                return;
            }
        }
        const typed = isNodeValue(current) ? iconProperties(catalog, current.component) : new Set<string>();
        for (const [key, value] of Object.entries(current)) {
            if (typeof value === 'string' && value !== '' && (key === 'icon' || typed.has(key))) names.add(value);
            else visit(value, expanding);
        }
    };
    visit(document, new Set());
    return names;
}
