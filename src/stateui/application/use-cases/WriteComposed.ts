import { isRigFamily, RIG_FAMILY_NAMES, socketsProblem } from '@punyts/stateui-app/core';
import type { ComposedSockets, RigFamilyName } from '@punyts/stateui-app/core';
import { mergeSearch, isSearchable, searchFieldProblem } from '../../domain/composedSearch.js';
import type { ComposedSearch } from '../../domain/composedSearch.js';
import { nearestNames } from '../../domain/nearestNames.js';
import { partNameProblem } from '../../domain/UiPart.js';
import type { ComponentCatalog } from '../ports/ComponentCatalog.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPartBodies } from '../../domain/UiPart.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import type { AppWarning, WritePart } from './WritePart.js';
import { frameOf, valueAt } from '../screenFrames.js';
import { isJsonObject } from '../../domain/JsonValue.js';

type ComposedBody = UiPartBodies['components'];

/** One exposed path of a composed component: a path in its tree a user of the component may set or link */
export interface ExposedPathInput {
    readonly path: string;
    readonly description: string;
}

export interface WriteComposedInput {
    readonly name: string;
    /** Absent: the first write, which creates the component. Present: the revision the caller read */
    readonly expectedRevision?: number;
    /** Required to create; kept when absent on an update */
    readonly tree?: JsonObject;
    /** Kept when absent on an update; none when absent on a create */
    readonly exposes?: readonly ExposedPathInput[];
    /** The paths of look values the tree means as node values; its other look values are suggestions. Kept when absent; an empty list removes them */
    readonly fixed?: readonly string[];
    /** Kept when absent; an empty string removes it */
    readonly summary?: string;
    /** Kept when absent; an empty string removes it */
    readonly category?: string;
    /** Kept when absent; an empty list removes them */
    readonly purposes?: readonly string[];
    /** A figure's rig family (docs/design/scene-org.md), whose bones its skins keep to. Kept when absent; an empty string removes it */
    readonly rig?: string;
    /** A 3D prop's named points in metres (docs/design/scene-org.md). Kept when absent; an empty map removes them */
    readonly sockets?: ComposedSockets;
    /** The one app of the owner that may use it (docs/design/components-view.md). Kept when absent; an empty string makes it the owner's, for every app */
    readonly app?: string;
}

export type WriteComposedResult =
    | {
          readonly kind: 'written';
          readonly created: boolean;
          readonly revision: number;
          /** True when the component has a summary, a category and purposes, so the component search can find it */
          readonly searchable: boolean;
          /** The apps the write breaks, at most `MAX_WARNED_APPS` */
          readonly appWarnings: readonly AppWarning[];
          readonly moreApps: number;
      }
    | { readonly kind: 'invalid-name'; readonly reason: string }
    | { readonly kind: 'duplicate-name' }
    | { readonly kind: 'not-found'; readonly nearest: readonly string[] }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    /** A search field that breaks its rule, or a create without a tree */
    | { readonly kind: 'invalid-argument'; readonly argument: string; readonly reason: string }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

/**
 * Writes an owner component: its tree and exposed paths, and the search fields `summary`, `category` and `purposes`
 * that the component search reads, a figure's `rig` and a prop's `sockets`. The search fields, rig and sockets are
 * stored beside the tree (a shape's anchors are in it, the `anchors` of a `drawGroup`),
 * never in it, and a write that leaves one out keeps the stored value. The first write creates the component. The part is checked through `WritePart`: the
 * tree resolves as a composed component (a component that contains itself is `SUI-NODE-CYCLE`), and the apps it breaks
 * come back as warnings. A name the library's catalog has is refused: the library reserves its component names
 */
export class WriteComposed {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly writePart: WritePart,
        private readonly catalog: Pick<ComponentCatalog, 'get'>,
        private readonly report: UseCaseReport
    ) {}

    async execute(input: WriteComposedInput): Promise<WriteComposedResult> {
        const result = await this.write(input);
        this.report.info('Composed component write', {
            outcome: result.kind,
            ...(result.kind === 'written' && { revision: result.revision, created: result.created, searchable: result.searchable })
        });
        return result;
    }

    private async write(input: WriteComposedInput): Promise<WriteComposedResult> {
        const problem = searchFieldProblem(input);
        if (problem !== undefined) return { kind: 'invalid-argument', argument: problem.field, reason: `${problem.field} ${problem.reason}` };
        if (input.rig !== undefined && input.rig !== '' && !isRigFamily(input.rig)) {
            return { kind: 'invalid-argument', argument: 'rig', reason: `rig must be one of ${RIG_FAMILY_NAMES.join(', ')}` };
        }
        const socketProblem = input.sockets === undefined ? undefined : socketsProblem(input.sockets);
        if (socketProblem !== undefined) return { kind: 'invalid-argument', argument: 'sockets', reason: `sockets ${socketProblem}` };

        let stored: ComposedBody | undefined;
        if (input.expectedRevision === undefined) {
            const nameProblem = partNameProblem(input.name);
            if (nameProblem !== undefined) return { kind: 'invalid-name', reason: nameProblem };
            if (this.catalog.get(input.name) !== undefined) {
                return { kind: 'invalid-name', reason: `"${input.name}" is a library component; the library reserves its component names, so pick another name` };
            }
            if ((await this.parts.findByName('components', input.name)) !== undefined) return { kind: 'duplicate-name' };
            // A shape or a prop asset is a node's component by its name too (docs/design/assets.md)
            const asset = (await this.parts.findByName('assets', input.name))?.body as { type?: unknown } | undefined;
            if (asset?.type === 'shape' || asset?.type === 'prop') return { kind: 'invalid-name', reason: `"${input.name}" is one of the owner's ${asset.type} assets, used as a component by that name, so pick another name` };
            if (input.tree === undefined) return { kind: 'invalid-argument', argument: 'tree', reason: 'tree is required to create a component' };
        } else {
            const part = await this.parts.findByName('components', input.name);
            if (part === undefined) return { kind: 'not-found', nearest: nearestNames(input.name, (await this.parts.list('components')).map((summary) => summary.name)) };
            if (part.revision !== input.expectedRevision) return { kind: 'conflict', currentRevision: part.revision };
            stored = part.body;
        }

        const search = mergeSearch((stored ?? {}) as ComposedSearch, input);
        const kept = stored as { rig?: RigFamilyName; sockets?: ComposedSockets } | undefined;
        const rig = input.rig ?? kept?.rig;
        const sockets = input.sockets ?? kept?.sockets;
        const app = input.app ?? (stored as { app?: string } | undefined)?.app;
        const fixed = input.fixed ?? stored?.fixed;
        // A frame (docs/design/framed-screens.md) is made by ui_app_create and kept by every write
        const frame = (stored as { frame?: unknown } | undefined)?.frame;
        const tree = input.tree ?? stored?.tree;
        const framed = frameOf(stored);
        const paths: [string, string][] = framed === undefined ? [] : [['content', framed.content], ...(framed.menu === undefined ? [] : [['menu', framed.menu] as [string, string]])];
        const lost = tree === undefined ? [] : paths.filter(([, path]) => !isJsonObject(valueAt(tree as unknown as JsonObject, path)));
        if (lost.length > 0) {
            const [role, path] = lost[0] as [string, string];
            return { kind: 'invalid-argument', argument: 'tree', reason: `the tree has no children at ${path}, the frame's ${role}: screens place their content and the menu its items there, so keep that path` };
        }
        const body = {
            tree,
            exposes: input.exposes ?? stored?.exposes ?? [],
            ...(fixed !== undefined && fixed.length > 0 && { fixed }),
            ...(frame !== undefined && { frame }),
            ...search,
            ...(rig !== undefined && rig !== '' && { rig }),
            ...(sockets !== undefined && Object.keys(sockets).length > 0 && { sockets }),
            ...(app !== undefined && app !== '' && { app })
        } as unknown as ComposedBody;
        const written = await this.writePart.execute({ kind: 'components', name: input.name, body, ...(input.expectedRevision !== undefined && { expectedRevision: input.expectedRevision }) });
        switch (written.kind) {
            case 'written':
                return {
                    kind: 'written',
                    created: input.expectedRevision === undefined,
                    revision: written.revision,
                    searchable: isSearchable(search),
                    appWarnings: written.warnings,
                    moreApps: written.moreApps
                };
            case 'not-found':
                return { kind: 'not-found', nearest: [] };
            default:
                return written;
        }
    }
}
