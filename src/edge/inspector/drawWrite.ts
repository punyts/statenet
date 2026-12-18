import { applyNodeOperation, treePath, TREE_ROOT } from '../../stateui/domain/nodeOperations.js';
import type { NodeOperation, TreeTarget } from '../../stateui/domain/nodeOperations.js';
import type { JsonObject } from '../../stateui/domain/JsonValue.js';
import { treeOf } from '@punyts/stateui-app/document';

type JsonRecord = Record<string, unknown>;

/** A node write drawn: the document it leaves and the node paths its adds made */
export interface DrawnWrite {
    readonly document: JsonRecord;
    readonly added: readonly string[];
}

const isRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The assembled document as a node write of the editor (`POST /edit/<id>/nodes`) leaves it, drawn before the server
 * answers: the operations, each with a node path of one tree (`$.screens.<name>…` or `$.app…`), applied in order to
 * that tree with the server's own `applyNodeOperation`. The server checks the write against the app's parts and
 * answers with the document it assembles, which replaces this one; undefined when the write is not one the page can
 * draw (operations over two trees, a tree the document lacks, an operation that does not apply). The input is never
 * changed. `added` is the node path of each node an `add` made, in the editor's form (`$.screens.home.children.text`), so a
 * drop selects the new node before the server answers
 */
export function drawnDocument(document: JsonRecord, operations: readonly unknown[]): DrawnWrite | undefined {
    const trees = new Set(operations.map((operation) => (isRecord(operation) && typeof operation['path'] === 'string' ? treeOf(operation['path']) : undefined)));
    const tree = [...trees][0];
    if (operations.length === 0 || trees.size !== 1 || tree === undefined) return undefined;
    const target: TreeTarget = tree === 'app' ? { kind: 'app' } : { kind: 'screen', screen: tree };
    const screens = isRecord(document['screens']) ? document['screens'] : {};
    const screen = target.kind === 'screen' && Object.hasOwn(screens, target.screen) && isRecord(screens[target.screen]) ? (screens[target.screen] as JsonRecord) : undefined;
    const start = target.kind === 'app' ? document['app'] : screen?.['root'];
    if (!isRecord(start)) return undefined;
    let holder = { [TREE_ROOT]: start } as JsonObject;
    const added: string[] = [];
    const base = target.kind === 'app' ? '$.app' : '$.screens.' + target.screen;
    for (const operation of operations) {
        if (!isRecord(operation) || typeof operation['path'] !== 'string') return undefined;
        const path = treePath(operation['path'], target);
        if (path === undefined) return undefined;
        const applied = applyNodeOperation(holder, { ...operation, path } as unknown as NodeOperation);
        if (!applied.ok) return undefined;
        holder = applied.tree;
        if (applied.added !== undefined) added.push(base + applied.added.slice(TREE_ROOT.length));
    }
    const root = holder[TREE_ROOT];
    if (!isRecord(root)) return undefined;
    if (target.kind === 'app') return { document: { ...document, app: root }, added };
    return { document: { ...document, screens: { ...screens, [tree]: { ...screen, root } } }, added };
}
