import { setCreatingParents } from './documentOperations.js';
import { isJsonObject } from './JsonValue.js';
import { resolveDocumentPath } from './DocumentPath.js';
import type { JsonObject, JsonValue } from './JsonValue.js';
import type { NodeOperation } from './nodeOperations.js';
import { TREE_ROOT, removePruning } from './nodeOperations.js';

/** The first character of a content property (`_text`) */
const CONTENT_PREFIX = '_';

/** A path of a tree operation (`root.children.a`) as an overlay addresses it (`children.a`), or undefined outside the root */
function overlayPath(path: string | undefined): string[] | undefined {
    if (path === undefined) return undefined;
    const segments = path.split('.');
    return segments[0] === TREE_ROOT ? segments.slice(1) : undefined;
}

/** Moves an overlay's entry for a node that a `move` moved, so its translations go with it */
function carryMove(overlay: JsonObject, operation: { readonly path: string; readonly to?: string }): JsonObject {
    const source = overlayPath(operation.path);
    if (source === undefined || source.length === 0) return overlay;
    const found = resolveDocumentPath(overlay, source);
    if (!found.found) return overlay;
    const target = operation.to === undefined ? source.slice(0, -1) : overlayPath(operation.to);
    if (target === undefined) return overlay;
    const removed = removePruning(overlay, source);
    if (!removed.ok) return overlay;
    const placed = setCreatingParents(removed.tree, [...target, source[source.length - 1] as string], found.value);
    return placed.ok ? (placed.document as JsonObject) : removed.tree;
}

/**
 * Drops an overlay's entry for a node or part that a `remove` removed or a `set` replaced, so a node or part made at
 * the same key does not take its translations. A `set` of a `_` property only changes text, which keeps them; a
 * `set` of the root replaces the whole tree
 */
function dropReplaced(overlay: JsonObject, operation: { readonly op: 'set' | 'remove'; readonly path: string }): JsonObject {
    const path = overlayPath(operation.path);
    if (path === undefined) return overlay;
    if (path.length === 0) return operation.op === 'set' ? {} : overlay;
    if (operation.op === 'set' && (path[path.length - 1] as string).startsWith(CONTENT_PREFIX)) return overlay;
    if (!resolveDocumentPath(overlay, path).found) return overlay;
    const removed = removePruning(overlay, path);
    return removed.ok ? removed.tree : overlay;
}

/** Every leaf of an overlay at or under `at` (a path into `value`), by its path */
export function overlayLeaves(value: JsonValue, at: string[] = [], into: string[][] = []): string[][] {
    if (isJsonObject(value)) for (const [key, inner] of Object.entries(value)) overlayLeaves(inner as JsonValue, [...at, key], into);
    else into.push(at);
    return into;
}

/**
 * Drops each entry of an overlay whose node is no longer in the tree or now links that property (`<-_text`: an overlay
 * may not set a linked property), and the objects that leaves empty
 */
function prune(overlay: JsonObject, root: JsonValue): JsonObject {
    let result = overlay;
    for (const path of overlayLeaves(overlay)) {
        if (path.length === 0) continue;
        const node = resolveDocumentPath(root, path.slice(0, -1));
        if (node.found && !(isJsonObject(node.value) && Object.hasOwn(node.value, `<-${path[path.length - 1] as string}`))) continue;
        const removed = removePruning(result, path);
        if (removed.ok) result = removed.tree;
    }
    return result;
}

/**
 * The locale overlays of a tree (a screen, or the app node) after a node write, following its operations in order: a
 * moved node's translations move with it, those of a node or part a `remove` removed or a `set` replaced go (so one
 * made again at the same key starts untranslated), and then those of a node that is gone, or of a property the write
 * linked, go too, so no overlay names a path that no longer exists or is linked. A language left with no entry is
 * dropped. `root` is the tree after the write
 */
export function carryOverlays(locales: JsonObject, operations: readonly NodeOperation[], root: JsonValue): JsonObject {
    const carried: Record<string, JsonValue> = {};
    for (const [language, value] of Object.entries(locales)) {
        if (!isJsonObject(value)) {
            carried[language] = value as JsonValue;
            continue;
        }
        let overlay: JsonObject = value;
        for (const operation of operations) {
            if (operation.op === 'move') overlay = carryMove(overlay, operation);
            else if (operation.op === 'remove' || operation.op === 'set') overlay = dropReplaced(overlay, operation);
        }
        overlay = prune(overlay, root);
        if (Object.keys(overlay).length > 0) carried[language] = overlay;
    }
    return carried as JsonObject;
}
