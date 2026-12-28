import { setCreatingParents } from '../../domain/documentOperations.js';
import { checkOperationLimit } from '../../domain/limits.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import { nearestNames } from '../../domain/nearestNames.js';
import { parseDocumentPath } from '../../domain/DocumentPath.js';
import { partNameProblem } from '../../domain/UiPart.js';
import type { ComponentCatalog } from '../ports/ComponentCatalog.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPartBodies } from '../../domain/UiPart.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import { removePruning } from '../../domain/nodeOperations.js';
import type { ThemePresets } from '../ports/ThemePresets.js';
import type { ContrastPair, UiAppValidator } from '../ports/UiAppValidator.js';
import { tokenReach } from '../tokenReach.js';
import type { TokenReach } from '../tokenReach.js';
import type { AppWarning, WritePart } from './WritePart.js';
import { FACET_REASONS, isFacetKind, namedFacets, resolveTheme, shadowedTokens } from '@punyts/stateui-app/core';
import type { FacetKind, FacetedTheme, ShadowedToken } from '@punyts/stateui-app/core';
import type { TakeLibraryPart } from './TakeLibraryPart.js';

type ThemeBody = UiPartBodies['themes'];

/** The overlay kinds a theme may hold */
export type ThemeOverlayKind = 'mode' | 'brand' | 'motion';

/** A change to a theme: a token at the base or in one overlay, or a whole overlay */
export type ThemeOperation =
    | { readonly op: 'set'; readonly path: string; readonly value: JsonValue; readonly overlay?: string }
    | { readonly op: 'remove'; readonly path: string; readonly overlay?: string }
    | { readonly op: 'add-overlay'; readonly overlay: string; readonly kind: ThemeOverlayKind }
    | { readonly op: 'remove-overlay'; readonly overlay: string }
    /** Names the facet of a kind the theme applies under its own tokens */
    | { readonly op: 'set-facet'; readonly facet: FacetKind; readonly name: string }
    | { readonly op: 'remove-facet'; readonly facet: FacetKind }
    /**
     * A presentation default (docs/design/theme-presentation.md): a property of every component that declares it, or of one
     * `component`; `narrow` for the default while the app is narrow
     */
    | { readonly op: 'set-default'; readonly property: string; readonly value: JsonValue; readonly component?: string; readonly narrow?: boolean }
    | { readonly op: 'remove-default'; readonly property: string; readonly component?: string; readonly narrow?: boolean };

/** What a theme write reports beside its revision */
export interface ThemeReport {
    readonly revision: number;
    /** The apps the write breaks, at most `MAX_WARNED_APPS` */
    readonly warnings: readonly AppWarning[];
    readonly moreApps: number;
    readonly contrast: readonly ContrastPair[];
    /** The components each written token reaches */
    readonly reaches: readonly TokenReach[];
    /** The base tokens written that the theme's own light (or other starting) overlay also sets, so they do not show until written there */
    readonly shadowed: readonly ShadowedToken[];
}

export type CreateThemeResult =
    | ({ readonly kind: 'created'; readonly overlays: Readonly<Record<string, string>> } & ThemeReport)
    | { readonly kind: 'invalid-name'; readonly reason: string }
    | { readonly kind: 'duplicate-name' }
    /** `from` names no theme of the owner */
    | { readonly kind: 'not-found'; readonly nearest: readonly string[] }
    | { readonly kind: 'unknown-preset'; readonly preset: string }
    /** A facet named by a theme org address could not be linked */
    | { readonly kind: 'facet-not-taken'; readonly facet: FacetKind; readonly reason: string }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

export type WriteThemeResult =
    | ({ readonly kind: 'written'; readonly created: boolean } & ThemeReport)
    | { readonly kind: 'not-found'; readonly nearest: readonly string[] }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'invalid-name'; readonly reason: string }
    | { readonly kind: 'invalid-operation'; readonly index: number; readonly error: UiBuildError }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

/** The theme as its contrast is measured: with its facets applied, read from the owner's parts */
async function resolved(parts: UiPartRepository, body: ThemeBody): Promise<ThemeBody> {
    const names = Object.values(namedFacets(body as FacetedTheme));
    if (names.length === 0) return body;
    const facets: Record<string, FacetedTheme> = {};
    for (const name of names) {
        const found = await parts.findByName('themes', name);
        if (found !== undefined) facets[name] = found.body as FacetedTheme;
    }
    return resolveTheme('', body as FacetedTheme, facets, '$').theme as unknown as ThemeBody;
}

async function report(
    written: { revision: number; warnings: readonly AppWarning[]; moreApps: number },
    body: ThemeBody,
    parts: UiPartRepository,
    validator: UiAppValidator,
    reaches: readonly TokenReach[],
    shadowed: readonly ShadowedToken[] = []
): Promise<ThemeReport> {
    return { revision: written.revision, warnings: written.warnings, moreApps: written.moreApps, contrast: validator.themeContrast(await resolved(parts, body)), reaches, shadowed };
}

/** True for a facet given as a theme org address (`themes.theme.universal.palette.nord@^1.0.0`) rather than a part name here */
function isAddress(value: string): boolean {
    return value.includes('@') || value.startsWith('themes.');
}

/** What `CreateTheme` starts from: a theme of the owner, a theme org preset, or facets by kind */
export type CreateThemeInput =
    | { readonly name: string; readonly from: string }
    | { readonly name: string; readonly preset: string }
    | { readonly name: string; readonly facets: Readonly<Partial<Record<FacetKind, string>>> };

/**
 * Creates a theme as a copy of another theme of the owner (`from`) or of a theme org preset, the base tokens and overlays
 * copied whole, or as a theme of no tokens of its own over the facets named by kind (`facets`). A facet given as a theme
 * org address is linked first (`TakeLibraryPart`), under its org name, and the theme names it so
 */
export class CreateTheme {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly writePart: WritePart,
        private readonly validator: UiAppValidator,
        private readonly presets: ThemePresets,
        private readonly log: UseCaseReport,
        private readonly take?: TakeLibraryPart
    ) {}

    async execute(input: CreateThemeInput): Promise<CreateThemeResult> {
        const result = await this.create(input);
        this.log.info('Theme create', { source: 'from' in input ? 'theme' : 'preset' in input ? 'preset' : 'facets', outcome: result.kind });
        return result;
    }

    private async create(input: CreateThemeInput): Promise<CreateThemeResult> {
        const problem = partNameProblem(input.name);
        if (problem !== undefined) return { kind: 'invalid-name', reason: problem };
        let body: ThemeBody;
        if ('facets' in input) {
            // Nothing is linked for a theme that cannot be written
            if ((await this.parts.findByName('themes', input.name)) !== undefined) return { kind: 'duplicate-name' };
            const facets: Partial<Record<FacetKind, string>> = {};
            for (const [kind, facet] of Object.entries(input.facets) as [FacetKind, string][]) {
                if (!isAddress(facet) || (await this.parts.findByName('themes', facet)) !== undefined) {
                    facets[kind] = facet;
                    continue;
                }
                if (this.take === undefined) return { kind: 'facet-not-taken', facet: kind, reason: 'This owner reads no theme org' };
                const taken = await this.take.execute({ take: 'link', from: facet, kind: 'themes' });
                if (taken.kind !== 'taken') return { kind: 'facet-not-taken', facet: kind, reason: 'reason' in taken ? taken.reason : taken.kind };
                facets[kind] = taken.parts[0]?.name ?? facet;
            }
            body = { facets, tokens: {} } as ThemeBody;
        } else if ('from' in input) {
            const source = await this.parts.findByName('themes', input.from);
            if (source === undefined) return { kind: 'not-found', nearest: nearestNames(input.from, (await this.parts.list('themes')).map((summary) => summary.name)) };
            body = structuredClone(source.body);
        } else {
            const preset = this.presets.preset(input.preset);
            if (preset === undefined) return { kind: 'unknown-preset', preset: input.preset };
            const { name: _name, summary: _summary, address: _address, presentation, ...part } = structuredClone(preset);
            body = part as ThemeBody;
            if (presentation !== undefined) {
                // A preset that names a presentation keeps it: the copy links the facet, as a theme made from facets does
                if ((await this.parts.findByName('themes', input.name)) !== undefined) return { kind: 'duplicate-name' };
                if (this.take === undefined) return { kind: 'facet-not-taken', facet: 'presentation', reason: 'This owner reads no theme org' };
                const taken = await this.take.execute({ take: 'link', from: presentation, kind: 'themes' });
                if (taken.kind !== 'taken') return { kind: 'facet-not-taken', facet: 'presentation', reason: 'reason' in taken ? taken.reason : taken.kind };
                body = { ...body, facets: { presentation: taken.parts[0]?.name ?? presentation } } as ThemeBody;
            }
        }
        const written = await this.writePart.execute({ kind: 'themes', name: input.name, body });
        switch (written.kind) {
            case 'written':
                return { kind: 'created', overlays: overlayKinds(body), ...(await report(written, body, this.parts, this.validator, [])) };
            case 'duplicate-name':
            case 'invalid':
                return written;
            default:
                return { kind: 'invalid', errors: [{ code: 'SUI-PART-SHAPE', message: `The theme could not be created (${written.kind})` }] };
        }
    }
}

function failure(index: number, code: string, message: string, statePath = '$'): WriteThemeResult {
    return { kind: 'invalid-operation', index, error: { code, message, statePath } };
}

/** The overlays of a theme by name, each with its kind (`dark` → `mode`) */
function overlayKinds(body: ThemeBody): Record<string, string> {
    const overlays = isJsonObject(body['overlays']) ? body['overlays'] : {};
    return Object.fromEntries(Object.entries(overlays).map(([name, overlay]) => [name, isJsonObject(overlay) && typeof overlay['kind'] === 'string' ? overlay['kind'] : '']));
}

/** The holder path of a token: `tokens...` at the base, `overlays.{name}.tokens...` in an overlay */
function tokenPrefix(overlay: string | undefined): string[] {
    return overlay === undefined ? ['tokens'] : ['overlays', overlay, 'tokens'];
}

/**
 * Writes a theme token by token: tokens set or removed at the base or in one overlay, overlays added with their kind or
 * removed, facets named by kind or dropped. A theme created with `facet` is a facet. The theme is checked on its own (token names and values, the groups each overlay kind may touch) and every
 * app that uses it is checked after; the result reports the contrast of the text tokens and the components each token reaches.
 * Without `expectedRevision` the write creates the theme, starting from no tokens, so a first theme needs no preset
 */
export interface WriteThemeInput {
    readonly theme: string;
    /** The revision the caller read; absent, the write creates the theme */
    readonly expectedRevision?: number;
    /** Creating only: the theme is a facet of this kind, which may set only its groups (`FACET_GROUPS`) */
    readonly facet?: FacetKind;
    readonly operations: readonly ThemeOperation[];
}

export class WriteTheme {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly writePart: WritePart,
        private readonly validator: UiAppValidator,
        private readonly catalog: ComponentCatalog,
        private readonly log: UseCaseReport
    ) {}

    async execute(input: WriteThemeInput): Promise<WriteThemeResult> {
        const result = await this.write(input);
        this.log.info('Theme write', {
            operationCount: input.operations.length,
            outcome: result.kind,
            ...(result.kind === 'written' && { revision: result.revision, brokenApps: result.warnings.length + result.moreApps })
        });
        return result;
    }

    private async write(input: WriteThemeInput): Promise<WriteThemeResult> {
        const { operations } = input;
        if (operations.length === 0) return { kind: 'invalid', errors: [{ code: 'SUI-DOC-OPERATION', message: 'A write needs at least one operation', statePath: '$' }] };
        const overLimit = checkOperationLimit(operations.length);
        if (overLimit !== undefined) return { kind: 'invalid', errors: [overLimit] };
        const theme = await this.parts.findByName('themes', input.theme);
        if (input.expectedRevision === undefined) {
            if (theme !== undefined) return { kind: 'conflict', currentRevision: theme.revision };
            const problem = partNameProblem(input.theme);
            if (problem !== undefined) return { kind: 'invalid-name', reason: problem };
        } else {
            if (theme === undefined) return { kind: 'not-found', nearest: nearestNames(input.theme, (await this.parts.list('themes')).map((summary) => summary.name)) };
            if (theme.revision !== input.expectedRevision) return { kind: 'conflict', currentRevision: theme.revision };
            if (input.facet !== undefined && input.facet !== theme.body.facet) {
                return { kind: 'invalid', errors: [{ code: 'SUI-DOC-OPERATION', message: "facet is given only when creating a theme; a theme's kind of facet does not change", statePath: '$.facet' }] };
            }
        }

        let body = (theme === undefined ? { ...(input.facet !== undefined && { facet: input.facet }), tokens: {} } : structuredClone(theme.body)) as unknown as JsonObject;
        const written: string[] = [];
        const baseWritten: string[] = [];
        /** A path the same call also wrote in an overlay is not shadowed: the agent already gave it there */
        const overlayWritten = new Set<string>();
        for (const [index, operation] of operations.entries()) {
            const applied = this.apply(body, operation, index);
            if ('kind' in applied) return applied;
            body = applied.body;
            if (operation.op === 'set' || operation.op === 'remove') written.push(operation.path);
            if (operation.op === 'set' && operation.overlay === undefined) baseWritten.push(operation.path);
            if (operation.op === 'set' && operation.overlay !== undefined) overlayWritten.add(operation.path);
        }
        const next = body as unknown as ThemeBody;
        const stored = await this.writePart.execute({
            kind: 'themes',
            name: input.theme,
            body: next,
            ...(input.expectedRevision !== undefined && { expectedRevision: input.expectedRevision })
        });
        switch (stored.kind) {
            case 'written':
                return {
                    kind: 'written',
                    created: theme === undefined,
                    ...(await report(stored, next, this.parts, this.validator, tokenReach(this.catalog, written), shadowedTokens(next as unknown as Parameters<typeof shadowedTokens>[0], baseWritten.filter((path) => !overlayWritten.has(path)))))
                };
            case 'conflict':
            case 'invalid':
                return stored;
            case 'not-found':
                return { kind: 'not-found', nearest: [] };
            case 'duplicate-name': {
                // Another write created the theme meanwhile
                const current = await this.parts.findByName('themes', input.theme);
                return { kind: 'conflict', currentRevision: current?.revision ?? 1 };
            }
        }
    }

    private apply(body: JsonObject, operation: ThemeOperation, index: number): { readonly body: JsonObject } | WriteThemeResult {
        const overlays = isJsonObject(body['overlays']) ? body['overlays'] : {};
        const overlay = 'overlay' in operation ? operation.overlay : undefined;
        if (overlay !== undefined && operation.op !== 'add-overlay' && !Object.hasOwn(overlays, overlay)) {
            const nearest = nearestNames(overlay, Object.keys(overlays));
            return failure(index, 'SUI-DOC-PATH', `The theme has no overlay "${overlay}"${nearest.length > 0 ? `; nearest: ${nearest.join(', ')}` : ''}`, `$.overlays.${overlay}`);
        }
        switch (operation.op) {
            case 'add-overlay': {
                if (Object.hasOwn(overlays, operation.overlay)) return failure(index, 'SUI-DOC-PATH', `The theme already has an overlay "${operation.overlay}"`, `$.overlays.${operation.overlay}`);
                return { body: { ...body, overlays: { ...overlays, [operation.overlay]: { kind: operation.kind, tokens: {} } } } };
            }
            case 'set-facet': {
                if (body['facet'] !== undefined) return failure(index, 'SUI-THEME-FACET', 'A facet names no facets of its own', '$.facets');
                if (!isFacetKind(operation.facet)) return failure(index, 'SUI-THEME-FACET', FACET_REASONS.kind, '$.facets');
                const facets = isJsonObject(body['facets']) ? body['facets'] : {};
                return { body: { ...body, facets: { ...facets, [operation.facet]: operation.name } } };
            }
            case 'remove-facet': {
                const facets = isJsonObject(body['facets']) ? body['facets'] : {};
                if (!Object.hasOwn(facets, operation.facet)) return failure(index, 'SUI-DOC-PATH', `The theme names no ${operation.facet} facet`, `$.facets.${operation.facet}`);
                const { [operation.facet]: _removed, ...rest } = facets;
                const { facets: _old, ...others } = body;
                return { body: Object.keys(rest).length > 0 ? { ...others, facets: rest } : others };
            }
            case 'set-default':
            case 'remove-default': {
                const path = [...(operation.narrow === true ? ['narrow'] : []), ...(operation.component === undefined ? ['shared'] : ['components', operation.component]), operation.property];
                const result = operation.op === 'set-default' ? setCreatingParents(body, path, operation.value) : removePruning(body, path, 0);
                if (!result.ok) return { kind: 'invalid-operation', index, error: result.error };
                return { body: 'tree' in result ? result.tree : result.document };
            }
            case 'remove-overlay': {
                const { [operation.overlay]: _removed, ...rest } = overlays;
                const { overlays: _old, ...others } = body;
                return { body: Object.keys(rest).length > 0 ? { ...others, overlays: rest } : others };
            }
            default: {
                const parsed = parseDocumentPath(operation.path);
                if (!parsed.ok || parsed.path.length === 0) return failure(index, 'SUI-DOC-PATH', `"${operation.path}" is not a token path such as "color.accent.base"`);
                const prefix = tokenPrefix(operation.overlay);
                const result =
                    operation.op === 'set' ? setCreatingParents(body, [...prefix, ...parsed.path], operation.value) : removePruning(body, [...prefix, ...parsed.path], prefix.length);
                if (!result.ok) return { kind: 'invalid-operation', index, error: result.error };
                return { body: 'tree' in result ? result.tree : result.document };
            }
        }
    }
}
