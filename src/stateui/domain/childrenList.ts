import { isJsonObject } from './JsonValue.js';
import type { JsonObject, JsonValue } from './JsonValue.js';
import { childKey } from './nodeOperations.js';

/**
 * A child given in a list: a node with the key it is to be held under, or none for a key made from its component. Not
 * `key`, a property of several components (a table's record key field)
 */
export const CHILD_KEY = '@key';

export type ChildrenListResult = { readonly ok: true; readonly value: JsonValue } | { readonly ok: false; readonly message: string; readonly path: string };

/**
 * A node value with every `children` list made a keyed map, in the list's order. A writer that sorts the keys of
 * an object it writes (some models write JSON keys in alphabetical order) reorders a children map, and children render
 * in key order; a list keeps its order. Each item is a node, optionally with `@key`: the key it is held under, taken off
 * the node; without it the key is made from its component (`text`, `text2`). Only a `children` of a node (an object
 * with a `component`) is a list taken: no other array of a document is changed. `path` names where `value` is, for the
 * message of a list that cannot be taken
 */
export function childrenListsToMaps(value: JsonValue, path: string): ChildrenListResult {
    if (Array.isArray(value)) {
        const items: JsonValue[] = [];
        for (const [index, item] of (value as readonly JsonValue[]).entries()) {
            const result = childrenListsToMaps(item, `${path}[${index}]`);
            if (!result.ok) return result;
            items.push(result.value);
        }
        return { ok: true, value: items };
    }
    if (!isJsonObject(value)) return { ok: true, value };
    const out: Record<string, JsonValue> = {};
    for (const [name, entry] of Object.entries(value)) {
        const at = `${path}.${name}`;
        if (name === 'children' && Array.isArray(entry) && typeof value['component'] === 'string') {
            const map = listToMap(entry as readonly JsonValue[], at);
            if (!map.ok) return map;
            out[name] = map.value;
            continue;
        }
        const result = childrenListsToMaps(entry as JsonValue, at);
        if (!result.ok) return result;
        out[name] = result.value;
    }
    return { ok: true, value: out };
}

/** The node a value set on a node path stands for when it has a children list but no component (a merge, the app node) */
export function childrenOfNode(value: JsonValue, path: string): ChildrenListResult {
    if (!isJsonObject(value) || typeof value['component'] === 'string' || !Array.isArray(value['children'])) return childrenListsToMaps(value, path);
    const taken = childrenListsToMaps({ ...value, component: 'node' }, path);
    if (!taken.ok) return taken;
    const { component: _component, ...node } = taken.value as JsonObject;
    return { ok: true, value: node };
}

function listToMap(list: readonly JsonValue[], path: string): ChildrenListResult {
    const map: Record<string, JsonValue> = {};
    const given = list.flatMap((item) => (isJsonObject(item) && typeof item[CHILD_KEY] === 'string' ? [item[CHILD_KEY] as string] : []));
    for (const [index, item] of list.entries()) {
        const at = `${path}[${index}]`;
        if (!isJsonObject(item)) return { ok: false, message: `${at} is not a node: a children list holds nodes, each with an optional @key`, path: at };
        const { [CHILD_KEY]: own, ...node } = item as JsonObject;
        if (own !== undefined && (typeof own !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(own))) {
            return { ok: false, message: `${at}.@key must start with a letter and hold letters, digits, dashes and underscores ("o42", not "42")`, path: `${at}.@key` };
        }
        const key = own ?? childKey(typeof node['component'] === 'string' ? node['component'] : 'node', [...Object.keys(map), ...given]);
        if (Object.hasOwn(map, key)) return { ok: false, message: `${at}.@key "${key}" is used twice in one children list`, path: `${at}.@key` };
        const converted = childrenListsToMaps(node, `${path}.${key}`);
        if (!converted.ok) return converted;
        map[key] = converted.value;
    }
    return { ok: true, value: map };
}
