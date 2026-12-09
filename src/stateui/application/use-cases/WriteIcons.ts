import type { AppIconPath, IconPart } from '@punyts/stateui-app/core';
import { checkOperationLimit } from '../../domain/limits.js';
import { nearestNames } from '../../domain/nearestNames.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import type { WritePart } from './WritePart.js';

/** Sets one of the owner's icon parts (its outline paths, optionally a filled variant, a category and tags), or removes it */
export type IconOperation =
    | {
          readonly op: 'set';
          readonly name: string;
          readonly outline: readonly AppIconPath[];
          readonly filled?: readonly AppIconPath[];
          readonly category?: string;
          readonly tags?: readonly string[];
      }
    | { readonly op: 'remove'; readonly name: string };

export interface WriteIconsInput {
    readonly operations: readonly IconOperation[];
}

export type WriteIconsResult =
    | { readonly kind: 'written'; readonly set: readonly string[]; readonly removed: readonly string[]; readonly warnings: readonly UiBuildError[] }
    | { readonly kind: 'invalid-operation'; readonly index: number; readonly error: UiBuildError; readonly set: readonly string[]; readonly removed: readonly string[] }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

/** The icon part an operation sets, keys in the order the part kind lists them */
function bodyOf(operation: Extract<IconOperation, { op: 'set' }>): IconPart {
    return {
        ...(operation.category !== undefined && { category: operation.category }),
        ...(operation.tags !== undefined && { tags: [...operation.tags] }),
        outline: [...operation.outline] as IconPart['outline'],
        ...(operation.filled !== undefined && { filled: [...operation.filled] as IconPart['outline'] })
    };
}

/**
 * Writes the owner's icon parts (`icons`): each operation sets an icon by name (its outline paths in a 24×24 view box,
 * a filled variant, a category and tags when given) or removes one. A node of any of the owner's apps names it as it
 * names any icon, and it wins over the icons org's icon of that name. The operations apply in order, each through
 * `WritePart` (checked on its own, the apps it breaks returned as warnings); the first that fails stops the write and
 * the ones before it stay written
 */
export class WriteIcons {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly writePart: WritePart,
        private readonly report: UseCaseReport
    ) {}

    async execute(input: WriteIconsInput): Promise<WriteIconsResult> {
        const result = await this.write(input);
        this.report.info('Icons write', {
            operationCount: input.operations.length,
            outcome: result.kind,
            ...(result.kind !== 'invalid' && { setCount: result.set.length, removedCount: result.removed.length })
        });
        return result;
    }

    private async write(input: WriteIconsInput): Promise<WriteIconsResult> {
        const { operations } = input;
        if (operations.length === 0) return { kind: 'invalid', errors: [{ code: 'SUI-DOC-OPERATION', message: 'A write needs at least one operation', statePath: '$' }] };
        const overLimit = checkOperationLimit(operations.length);
        if (overLimit !== undefined) return { kind: 'invalid', errors: [overLimit] };

        const set: string[] = [];
        const removed: string[] = [];
        const warnings: UiBuildError[] = [];
        const stop = (index: number, error: UiBuildError): WriteIconsResult => ({ kind: 'invalid-operation', index, error, set, removed });
        for (const [index, operation] of operations.entries()) {
            const at = `$.operations.${index}`;
            const current = await this.parts.findByName('icons', operation.name);
            if (operation.op === 'remove') {
                if (current === undefined) {
                    const nearest = nearestNames(operation.name, (await this.parts.list('icons')).map((summary) => summary.name));
                    const near = nearest.length > 0 ? `; nearest: ${nearest.join(', ')}` : '';
                    return stop(index, { code: 'SUI-DOC-PATH', message: `The owner has no icon "${operation.name}"${near}`, statePath: at });
                }
                const deleted = await this.parts.delete('icons', operation.name, current.revision);
                if (deleted.kind !== 'deleted') return stop(index, { code: 'SUI-DOC-PATH', message: `The icon "${operation.name}" was not removed: ${deleted.kind}`, statePath: at });
                removed.push(operation.name);
                continue;
            }
            const written = await this.writePart.execute({ kind: 'icons', name: operation.name, body: bodyOf(operation), ...(current !== undefined && { expectedRevision: current.revision }) });
            if (written.kind === 'invalid') return stop(index, written.errors[0] ?? { code: 'SUI-PART-SHAPE', message: `The icon "${operation.name}" is not valid`, statePath: at });
            if (written.kind !== 'written') return stop(index, { code: 'SUI-DOC-PATH', message: `The icon "${operation.name}" was not written: ${written.kind}`, statePath: at });
            warnings.push(...written.partWarnings);
            set.push(operation.name);
        }
        return { kind: 'written', set, removed, warnings };
    }
}
