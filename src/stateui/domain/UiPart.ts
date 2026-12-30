import type { AppBlueprint, AssetPart, BundlePart, ComposedPart, DatasetPart, LensPart, LogicModule, ModelPart, PatternPart, PromptPart, ReferencePart, ThemePart } from '@punyts/stateui-app/core';
import { PART_KINDS, isPartName, isScreenName } from './partName.js';
import type { PartKind } from './partName.js';
import { INITIAL_REVISION, nextRevision } from './revision.js';
import type { JsonObject } from './JsonValue.js';

/** The body of a part of each kind: what the owner writes, without the storage fields */
export interface UiPartBodies {
    apps: AppBlueprint;
    themes: ThemePart;
    logic: LogicModule;
    models: ModelPart;
    references: ReferencePart;
    lenses: LensPart;
    data: DatasetPart;
    components: ComposedPart;
    patterns: PatternPart;
    assets: AssetPart;
    bundles: BundlePart;
    prompts: PromptPart;
}

/**
 * One part of the owner tree as stored: a body under a name, with an immutable `id` (a UUID the adapter makes; files are
 * named by it, so a rename moves no file) and a revision that rises by one with every committed change
 */
export interface UiPart<K extends PartKind = PartKind> {
    readonly id: string;
    readonly kind: K;
    readonly name: string;
    readonly revision: number;
    readonly body: UiPartBodies[K];
    readonly createdAt: Date;
    readonly updatedAt: Date;
    /**
     * Set when the part links a library release (docs/design/statenet-library.md, "Library reading across owners"): its
     * body is that release's, read-only. `version` is the release read, absent when none is in the range
     */
    readonly link?: UiPartLink;
    /** A linked part's stored body, its link, which a copy of the part keeps instead of the release it reads */
    readonly storedLink?: JsonObject;
}

/** What a linked part follows, and the release it reads now */
export interface UiPartLink {
    /** The library part's name */
    readonly name: string;
    readonly range: string;
    readonly version?: string;
}

/** True for one of `PART_KINDS` */
export function isPartKind(value: unknown): value is PartKind {
    return (PART_KINDS as readonly unknown[]).includes(value);
}

/** Why `name` cannot name a part, or undefined when it can */
export function partNameProblem(name: unknown): string | undefined {
    if (isPartName(name)) return undefined;
    return `"${String(name)}" is not a part name: one to four segments joined by dots, each a lower-case letter followed by letters, digits and dashes, at most 127 characters`;
}

/**
 * Why a writer may not give a dataset `name`: a double dash joins a dataset family's name and a member's id
 * (`<family>--<id>`, docs/design/stateui-hard-ip-gaps.md, G1), and only the dataset hub makes members, for the
 * parties their family's readers list
 */
export function memberNameProblem(kind: string, name: string): string | undefined {
    return kind === 'data' && name.includes('--') ? `"${name}" is not a dataset name a writer may give: a double dash names a member of a dataset family` : undefined;
}

/** Why `name` cannot name a screen, or undefined when it can */
export function screenNameProblem(name: unknown): string | undefined {
    if (isScreenName(name)) return undefined;
    return `"${String(name)}" is not a screen name: lower-case letters, digits and dashes, starting with a letter, at most 63 characters`;
}

/**
 * Why `name` cannot sit beside `names` under one key (docs/design/statenet-library.md, "Part names"), or undefined:
 * a name's dots are path steps, so one name may not be the dot-prefix of another (`common.party` beside
 * `common.party.person`), and two names may not differ only in case
 */
export function nestedNameProblem(name: string, names: Iterable<string>): string | undefined {
    const lower = name.toLowerCase();
    for (const other of names) {
        if (other === name) continue;
        const otherLower = other.toLowerCase();
        if (otherLower === lower) return `"${name}" differs from the part "${other}" only in case`;
        if (otherLower.startsWith(`${lower}.`) || lower.startsWith(`${otherLower}.`)) return `"${name}" and the part "${other}" would lie one inside the other: no name may start with another name and a dot`;
    }
    return undefined;
}

/** The error code of a part whose body does not have the shape of its kind, where the library has no reader of its own */
export const PART_SHAPE_CODE = 'SUI-PART-SHAPE';

/** The reason a repository gives for a body that is not a JSON object */
export const PART_BODY_PROBLEM = 'a part body must be a JSON object';

/** True for a non-array object, the only body a repository stores; whether it is a valid part of its kind is the use cases' */
export function isPartBody(value: unknown): boolean {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Why a repository refuses this kind, name and body, or undefined when it stores them */
export function partInputProblem(kind: unknown, name: unknown, body: unknown): string | undefined {
    if (!isPartKind(kind)) return `"${String(kind)}" is not a part kind`;
    return partNameProblem(name) ?? (isPartBody(body) ? undefined : PART_BODY_PROBLEM);
}

export interface NewUiPartInput<K extends PartKind> {
    readonly id: string;
    readonly kind: K;
    readonly name: string;
    readonly body: UiPartBodies[K];
    readonly now: Date;
}

/** A new part at `INITIAL_REVISION`; throws a `RangeError` for an unknown kind or a name that is not a slug */
export function createUiPart<K extends PartKind>(input: NewUiPartInput<K>): UiPart<K> {
    if (!isPartKind(input.kind)) throw new RangeError(`Invalid part kind: ${String(input.kind)}`);
    const problem = partNameProblem(input.name);
    if (problem !== undefined) throw new RangeError(problem);
    return { id: input.id, kind: input.kind, name: input.name, revision: INITIAL_REVISION, body: input.body, createdAt: input.now, updatedAt: input.now };
}

/** The part with a new body, one revision up */
export function reviseUiPart<K extends PartKind>(part: UiPart<K>, body: UiPartBodies[K], now: Date): UiPart<K> {
    return { ...part, body, revision: nextRevision(part.revision), updatedAt: now };
}

/** The part under a new name, one revision up; the id stays. Throws a `RangeError` for a name that is not a slug */
export function renameUiPart<K extends PartKind>(part: UiPart<K>, name: string, now: Date): UiPart<K> {
    const problem = partNameProblem(name);
    if (problem !== undefined) throw new RangeError(problem);
    return { ...part, name, revision: nextRevision(part.revision), updatedAt: now };
}
