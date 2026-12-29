import type { AssetPart } from '@punyts/stateui-app/core';
import { checkOperationLimit } from '../../domain/limits.js';
import { nearestNames } from '../../domain/nearestNames.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { ComponentCatalog } from '../ports/ComponentCatalog.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import type { WritePart } from './WritePart.js';

/** Sets one of the owner's assets by name (its whole body: type, taxonomy, words and the content of its type), or removes it */
export type AssetOperation = { readonly op: 'set'; readonly name: string; readonly asset: AssetPart } | { readonly op: 'remove'; readonly name: string };

export interface WriteAssetsInput {
    readonly operations: readonly AssetOperation[];
}

export type WriteAssetsResult =
    | { readonly kind: 'written'; readonly set: readonly string[]; readonly removed: readonly string[]; readonly warnings: readonly UiBuildError[] }
    | { readonly kind: 'invalid-operation'; readonly index: number; readonly error: UiBuildError; readonly set: readonly string[]; readonly removed: readonly string[] }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

/**
 * Writes the owner's assets (`assets`, docs/design/assets.md): each operation sets an asset by name or removes one. An
 * icon is named by any of the owner's apps as it names any icon and wins over the icons org's of that name; a shape or a
 * prop is a node's `component`; an image or a clip is read at `$.runtime.assets.<name>`. The operations apply in order;
 * a run of sets is written together through `WritePart.executeAll` (each checked on its own, the apps it breaks returned
 * as warnings), all of the run or none. The first operation that fails stops the write: the runs and removals before it
 * stay written, and none of its run is. A shape or a prop is a node's component, so it may not take the name of
 * a library component or of one of the owner's composed components
 */
export class WriteAssets {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly writePart: WritePart,
        private readonly catalog: Pick<ComponentCatalog, 'get'>,
        private readonly report: UseCaseReport
    ) {}

    async execute(input: WriteAssetsInput): Promise<WriteAssetsResult> {
        const result = await this.write(input);
        this.report.info('Assets write', {
            operationCount: input.operations.length,
            outcome: result.kind,
            ...(result.kind !== 'invalid' && { setCount: result.set.length, removedCount: result.removed.length })
        });
        return result;
    }

    private async write(input: WriteAssetsInput): Promise<WriteAssetsResult> {
        const { operations } = input;
        if (operations.length === 0) return { kind: 'invalid', errors: [{ code: 'SUI-DOC-OPERATION', message: 'A write needs at least one operation', statePath: '$' }] };
        const overLimit = checkOperationLimit(operations.length);
        if (overLimit !== undefined) return { kind: 'invalid', errors: [overLimit] };

        const set: string[] = [];
        const removed: string[] = [];
        const warnings: UiBuildError[] = [];
        const stop = (index: number, error: UiBuildError): WriteAssetsResult => ({ kind: 'invalid-operation', index, error, set, removed });
        /** Sets waiting to be written together, with their operation's index */
        let run: Array<{ index: number; name: string; asset: AssetPart; expectedRevision?: number }> = [];
        const flush = async (): Promise<WriteAssetsResult | undefined> => {
            if (run.length === 0) return undefined;
            const pending = run;
            run = [];
            const written = await this.writePart.executeAll(pending.map((each) => ({ kind: 'assets', name: each.name, body: each.asset, ...(each.expectedRevision !== undefined && { expectedRevision: each.expectedRevision }) })));
            if (written.kind === 'refused') {
                const failed = pending[written.index] as (typeof pending)[number];
                const at = `$.operations.${failed.index}`;
                const { result } = written;
                if (result.kind === 'invalid') return stop(failed.index, result.errors[0] ?? { code: 'SUI-PART-SHAPE', message: `The asset "${failed.name}" is not valid`, statePath: at });
                return stop(failed.index, { code: 'SUI-DOC-PATH', message: `The asset "${failed.name}" was not written: ${result.kind}`, statePath: at });
            }
            for (const result of written.results) warnings.push(...result.partWarnings);
            set.push(...pending.map((each) => each.name));
            return undefined;
        };
        const named = new Set<string>();
        for (const [index, operation] of operations.entries()) {
            const at = `$.operations.${index}`;
            // a name set or removed twice is written in order: the run so far lands first
            if (named.has(operation.name) || operation.op === 'remove') {
                const stopped = await flush();
                if (stopped !== undefined) return stopped;
                named.clear();
            }
            const current = await this.parts.findByName('assets', operation.name);
            if (operation.op === 'remove') {
                if (current === undefined) {
                    const nearest = nearestNames(operation.name, (await this.parts.list('assets')).map((summary) => summary.name));
                    const near = nearest.length > 0 ? `; nearest: ${nearest.join(', ')}` : '';
                    return stop(index, { code: 'SUI-DOC-PATH', message: `The owner has no asset "${operation.name}"${near}`, statePath: at });
                }
                const deleted = await this.parts.delete('assets', operation.name, current.revision);
                if (deleted.kind !== 'deleted') return stop(index, { code: 'SUI-DOC-PATH', message: `The asset "${operation.name}" was not removed: ${deleted.kind}`, statePath: at });
                removed.push(operation.name);
                continue;
            }
            const type = operation.asset.type;
            if (type === 'shape' || type === 'prop') {
                if (this.catalog.get(operation.name) !== undefined) return stop(index, { code: 'SUI-DOC-OPERATION', message: `"${operation.name}" is a library component; a ${type} is a node's component, so pick another name`, statePath: `${at}.name` });
                if ((await this.parts.findByName('components', operation.name)) !== undefined) return stop(index, { code: 'SUI-DOC-OPERATION', message: `"${operation.name}" is one of the owner's components; a ${type} is a node's component, so pick another name`, statePath: `${at}.name` });
            }
            run.push({ index, name: operation.name, asset: operation.asset, ...(current !== undefined && { expectedRevision: current.revision }) });
            named.add(operation.name);
        }
        const stopped = await flush();
        if (stopped !== undefined) return stopped;
        return { kind: 'written', set, removed, warnings };
    }
}
