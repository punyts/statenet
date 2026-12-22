import { partWriteError } from '../../domain/partLink.js';
import { checkOperationLimit } from '../../domain/limits.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import { nearestNames } from '../../domain/nearestNames.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPart, UiPartBodies } from '../../domain/UiPart.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import { parseDocumentPath, resolveDocumentPath } from '../../domain/DocumentPath.js';
import { TREE_ROOT, applyNodeOperation, treeStatePath, withTreeStatePath } from '../../domain/nodeOperations.js';
import type { NodeOperation, TreeTarget } from '../../domain/nodeOperations.js';
import { orderedMapKeyErrors } from '../../domain/orderedMap.js';
import { carryOverlays } from '../../domain/overlayCarry.js';
import { checkPartApp } from '../partAppCheck.js';
import type { MissingPart } from '../partAppCheck.js';
import type { UiAppValidator } from '../ports/UiAppValidator.js';

export interface WriteNodesInput {
    readonly app: string;
    readonly target: TreeTarget;
    /** The app's revision: a tree is part of its app */
    readonly expectedRevision: number;
    /** On paths relative to the tree (`root.children.hero`) */
    readonly operations: readonly NodeOperation[];
}

export type WriteNodesResult =
    /** `added`: the path of each node an `add` made, by operation index */
    /** `order`: the keys of each children map the write added to, moved in or set, in their order after it */
    | {
          readonly kind: 'written';
          readonly revision: number;
          readonly warnings: readonly UiBuildError[];
          readonly added: readonly { readonly index: number; readonly path: string }[];
          readonly order: readonly ChildOrder[];
      }
    | { readonly kind: 'not-found'; readonly nearest: readonly string[] }
    /** The app has no screen of that name; `nearest` are its screen names */
    | { readonly kind: 'screen-not-found'; readonly nearest: readonly string[] }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'invalid-operation'; readonly index: number; readonly error: UiBuildError }
    | { readonly kind: 'missing-parts'; readonly missing: readonly MissingPart[] }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

/** The keys of one children map after a write, in order: children render in this order */
export interface ChildOrder {
    readonly path: string;
    readonly keys: readonly string[];
}

/** The path of the map holding the entry at `path`: the path without its last segment */
function parentOf(path: string): string {
    return path.slice(0, Math.max(0, path.lastIndexOf('.')));
}

/** The children maps the operations wrote into, with their keys in order in the written tree `holder` */
function childOrders(holder: JsonObject, operations: readonly NodeOperation[], added: readonly { index: number; path: string }[]): ChildOrder[] {
    const maps: string[] = [];
    const note = (path: string): void => {
        if (/(^|\.)children$/.test(path) && !maps.includes(path)) maps.push(path);
    };
    for (const each of added) note(parentOf(each.path));
    for (const operation of operations) {
        if (operation.op === 'move') note(operation.to ?? parentOf(operation.path));
        else if (operation.op === 'set' || operation.op === 'merge') note(operation.path);
    }
    const orders: ChildOrder[] = [];
    for (const path of maps) {
        const parsed = parseDocumentPath(path);
        if (!parsed.ok) continue;
        const resolved = resolveDocumentPath(holder, parsed.path);
        if (resolved.found && isJsonObject(resolved.value)) orders.push({ path, keys: Object.keys(resolved.value) });
    }
    return orders;
}

/** The tree of the target in an app body, or `undefined` for a screen the app does not have */
export function targetTree(body: UiPartBodies['apps'], target: TreeTarget): JsonObject | undefined {
    if (target.kind === 'app') return body.app as unknown as JsonObject;
    const screens = body.screens as unknown as JsonObject;
    const screen = Object.hasOwn(screens, target.screen) ? screens[target.screen] : undefined;
    return isJsonObject(screen) ? (screen['root'] as JsonObject) : undefined;
}

/**
 * The app body with the target's tree replaced. The tree's locale overlays (the app's `locales` for the app node, the
 * screen's own for a screen) follow the write (`carryOverlays`): a moved node keeps its translations, and those of a
 * removed node or of a property the write linked go
 */
function withTree(body: UiPartBodies['apps'], target: TreeTarget, tree: JsonObject | undefined, operations: readonly NodeOperation[]): UiPartBodies['apps'] {
    if (target.kind === 'app') {
        const { locales, ...rest } = body as unknown as JsonObject;
        const carried = isJsonObject(locales) ? carryOverlays(locales, operations, tree ?? null) : {};
        return { ...rest, app: tree, ...(Object.keys(carried).length > 0 && { locales: carried }) } as unknown as UiPartBodies['apps'];
    }
    const { locales, ...screen } = body.screens[target.screen] as unknown as JsonObject;
    const carried = isJsonObject(locales) ? carryOverlays(locales, operations, tree ?? null) : {};
    return { ...body, screens: { ...body.screens, [target.screen]: { ...screen, root: tree, ...(Object.keys(carried).length > 0 && { locales: carried }) } } } as unknown as UiPartBodies['apps'];
}

/**
 * Writes the nodes of one tree of an app, the app node or one screen, with the operations of `set`, `remove`, `merge` and `move` plus
 * `add`: the operations apply in order to a copy of the tree, then the app is checked as a whole (assembled with its
 * parts) and stored only when nothing blocks, as one write of the app that raises its revision once
 */
export class WriteNodes {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly validator: UiAppValidator,
        private readonly report: UseCaseReport
    ) {}

    async execute(input: WriteNodesInput): Promise<WriteNodesResult> {
        const result = await this.write(input);
        this.report.info('Nodes write', {
            target: input.target.kind,
            operationCount: input.operations.length,
            outcome: result.kind,
            ...(result.kind === 'written' && { revision: result.revision })
        });
        return result;
    }

    private async write(input: WriteNodesInput): Promise<WriteNodesResult> {
        const { target, operations } = input;
        if (operations.length === 0) return { kind: 'invalid', errors: [{ code: 'SUI-DOC-OPERATION', message: 'A write needs at least one operation', statePath: '$' }] };
        const overLimit = checkOperationLimit(operations.length);
        if (overLimit !== undefined) return { kind: 'invalid', errors: [overLimit] };

        const app = await this.parts.findByName('apps', input.app);
        if (app === undefined) return { kind: 'not-found', nearest: nearestNames(input.app, (await this.parts.list('apps')).map((summary) => summary.name)) };
        if (app.revision !== input.expectedRevision) return { kind: 'conflict', currentRevision: app.revision };
        const tree = targetTree(app.body, target);
        if (tree === undefined && target.kind === 'screen') return { kind: 'screen-not-found', nearest: nearestNames(target.screen, Object.keys(app.body.screens)) };

        const applied = this.apply({ [TREE_ROOT]: tree ?? null }, operations, target);
        if (applied.kind !== 'applied') return applied;
        const root = applied.holder[TREE_ROOT];
        const keyErrors = orderedMapKeyErrors({ app: root ?? null }).map((error) => ({
            ...error,
            ...(error.statePath !== undefined && { statePath: treeStatePath(target) + error.statePath.slice('$.app'.length) })
        }));
        if (keyErrors.length > 0) return { kind: 'invalid', errors: keyErrors };
        const order = childOrders(applied.holder, operations, applied.added);
        return this.store(app, target, isJsonObject(root) ? root : undefined, operations, input.expectedRevision, applied.added, order);
    }

    private apply(
        start: JsonObject,
        operations: readonly NodeOperation[],
        target: TreeTarget
    ): { readonly kind: 'applied'; readonly holder: JsonObject; readonly added: { index: number; path: string }[] } | WriteNodesResult {
        let holder = start;
        const added: { index: number; path: string }[] = [];
        for (const [index, operation] of operations.entries()) {
            const result = applyNodeOperation(holder, operation);
            if (!result.ok) return { kind: 'invalid-operation', index, error: withTreeStatePath(result.error, target) };
            holder = result.tree;
            if (result.added !== undefined) added.push({ index, path: result.added });
        }
        return { kind: 'applied', holder, added };
    }

    private async store(
        app: UiPart<'apps'>,
        target: TreeTarget,
        tree: JsonObject | undefined,
        operations: readonly NodeOperation[],
        expectedRevision: number,
        added: readonly { index: number; path: string }[],
        order: readonly ChildOrder[]
    ): Promise<WriteNodesResult> {
        const body = withTree(app.body, target, tree, operations);
        const check = await checkPartApp(this.parts, this.validator, app.name, body);
        if (check.kind !== 'checked') return check;
        const written = await this.parts.write('apps', app.name, body, expectedRevision);
        switch (written.kind) {
            case 'written':
                return { kind: 'written', revision: written.revision, warnings: check.warnings, added, order };
            case 'conflict':
                return written;
            case 'not-found':
                return { kind: 'not-found', nearest: [] };
            case 'invalid':
                return { kind: 'invalid', errors: [partWriteError(written.reason)] };
        }
    }
}
