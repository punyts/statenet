import { ANY_ARCHETYPE, VERSION_KEY, applyDefaults, nameFits, applyLensToRecords, composeRecords, createSearchIndex, localPartName, planRelease, resolveModel } from '@punyts/stateui-app/core';
import type { ArchetypeScope, JsonObject as LibraryJsonObject, ModelPart, ReferencePart, ReleasePlan, SearchEntry, VersionChange } from '@punyts/stateui-app/core';
import { isJsonObject } from '../../domain/JsonValue.js';
import { nearestNames } from '../../domain/nearestNames.js';
import { partNameProblem } from '../../domain/UiPart.js';
import { partReferences } from '../../domain/partReferences.js';
import { releasedBodyOf } from '../../domain/releasedBody.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import type { LibraryReleases } from '../LibraryReleases.js';
import { PART_KINDS } from '../../domain/partName.js';
import type { PartKind } from '../../domain/partName.js';
import type { ReleasedBody } from '../ports/ReleasedBodies.js';
import type { CatalogMeanings } from '../ports/CatalogMeanings.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPartBodies } from '../../domain/UiPart.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import type { WritePart, WritePartResult } from './WritePart.js';

/**
 * The kinds `ui_parts_search` reads: the owner's models, reference sets, lenses and bundles by default; the public
 * owners' (the library, the orgs) every kind but datasets unless `data` is asked for; the images org's images are assets
 */
export const LIBRARY_KINDS = ['models', 'references', 'lenses', 'logic', 'patterns', 'components', 'themes', 'assets', 'bundles', 'data'] as const;

/** The kinds an owner's own search reads by default */
const OWN_KINDS: readonly LibraryKind[] = ['models', 'references', 'lenses', 'bundles'];

export type LibraryKind = (typeof LIBRARY_KINDS)[number];

type NotFound = { readonly kind: 'not-found'; readonly what: string; readonly nearest: readonly string[] };

async function notFound(parts: UiPartRepository, kind: PartKind, name: string, what: string): Promise<NotFound> {
    return { kind: 'not-found', what, nearest: nearestNames(name, (await parts.list(kind)).map((summary) => summary.name)) };
}

/** Every reference set of the owner by name, which code and unit checks and conversions look up */
async function allReferences(parts: UiPartRepository): Promise<Record<string, ReferencePart>> {
    const sets: Record<string, ReferencePart> = {};
    for (const summary of await parts.list('references')) {
        const part = await parts.findByName('references', summary.name);
        if (part !== undefined) sets[summary.name] = part.body;
    }
    return sets;
}

export interface WriteLibraryPartInput {
    readonly kind: 'references' | 'lenses' | 'bundles' | 'prompts';
    readonly name: string;
    readonly body: JsonObject;
    /** Absent: the first write, which creates the part */
    readonly expectedRevision?: number;
}

export type WriteLibraryPartResult = WritePartResult | { readonly kind: 'invalid-name'; readonly reason: string };

/**
 * Writes a reference set, a lens or a bundle whole. The library's reader checks it (`readReference`, `readLens`, `readBundle`) through
 * `WritePart`, which keeps the stored `@version` for a body without one, so a release is not lost by an edit
 */
export class WriteLibraryPart {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly writePart: WritePart,
        private readonly log: UseCaseReport
    ) {}

    async execute(input: WriteLibraryPartInput): Promise<WriteLibraryPartResult> {
        const problem = partNameProblem(input.name);
        if (problem !== undefined) return { kind: 'invalid-name', reason: problem };
        const body: JsonObject = input.body;
        const result = await this.writePart.execute({
            kind: input.kind,
            name: input.name,
            body: body as unknown as UiPartBodies[typeof input.kind],
            ...(input.expectedRevision !== undefined && { expectedRevision: input.expectedRevision })
        });
        this.log.info('Library part write', { kind: input.kind, outcome: result.kind });
        return result;
    }
}

export interface ApplyLensInput {
    readonly lens: string;
    /** The dataset whose records the lens maps; or `records` */
    readonly dataset?: string;
    readonly records?: Readonly<Record<string, JsonObject>>;
}

export type ApplyLensResult =
    | { readonly kind: 'applied'; readonly records: Readonly<Record<string, JsonObject>>; readonly errors: readonly UiBuildError[] }
    | NotFound
    | { readonly kind: 'invalid'; readonly reason: string };

/** Maps records through a lens, read only: nothing is written. A record a step fails on is left out with its error */
export class ApplyLens {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly log: UseCaseReport
    ) {}

    async execute(input: ApplyLensInput): Promise<ApplyLensResult> {
        const lens = await this.parts.findByName('lenses', input.lens);
        if (lens === undefined) return notFound(this.parts, 'lenses', input.lens, 'lens');
        let records: Readonly<Record<string, JsonObject>>;
        if (input.dataset !== undefined) {
            const dataset = await this.parts.findByName('data', input.dataset);
            if (dataset === undefined) return notFound(this.parts, 'data', input.dataset, 'dataset');
            records = dataset.body.records as unknown as Record<string, JsonObject>;
        } else if (input.records !== undefined) records = input.records;
        else return { kind: 'invalid', reason: 'Pass a dataset or records' };
        const applied = applyLensToRecords(lens.body, records as unknown as Record<string, LibraryJsonObject>, { references: await allReferences(this.parts) });
        this.log.info('Lens applied', { recordCount: Object.keys(records).length, errorCount: applied.errors.length });
        return { kind: 'applied', records: applied.records as unknown as Record<string, JsonObject>, errors: applied.errors };
    }
}

export interface ReleasePartInput {
    readonly kind: PartKind;
    readonly name: string;
    /** False: plan only; true: write the part with its new `@version` */
    readonly publish: boolean;
    /** A derived part's base, `<reference>@<exact version>` */
    readonly base?: string;
    /** The owner a derived version names */
    readonly owner?: string;
    /** With publish: the revision the caller read */
    readonly expectedRevision?: number;
}

export type ReleasePartResult =
    | {
          readonly kind: 'planned' | 'released';
          readonly version: string;
          readonly hash: string;
          /** Absent for a first release */
          readonly bump?: string;
          readonly first?: true;
          readonly unchanged: boolean;
          readonly changes: readonly VersionChange[];
          readonly previous?: { readonly version: string; readonly hash: string };
          readonly revision: number;
      }
    | NotFound
    | { readonly kind: 'invalid'; readonly reason: string; readonly argument: 'base' | 'owner' }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'invalid-part'; readonly errors: readonly UiBuildError[] }
    | { readonly kind: 'missing-targets'; readonly missing: readonly { readonly kind: PartKind; readonly name: string }[] };

/** The kinds whose parts a release must find: what a released part names has to exist where it is read; a bundle's parts all do */
const RELEASE_TARGET_KINDS: readonly PartKind[] = ['models', 'references', 'data'];

function releaseTargetKinds(kind: PartKind): readonly PartKind[] {
    return kind === 'bundles' ? PART_KINDS : RELEASE_TARGET_KINDS;
}

/**
 * Plans or publishes a release of a part of any kind (`planRelease`): its content hash, the version it gets and the
 * changes since the last release, by what each does to data written against it. Publishing writes the part with the new
 * `@version` through `WritePart`; an unchanged part is not written, and a part that names a model, reference set or
 * dataset the owner lacks (a bundle: any part) is not released (writing it only warns). The next release diffs against the body kept at the
 * last release, by the part's id and version (`released`, docs/design/statenet-library.md, "Released bodies"); a
 * release whose body was never kept and has changed since makes the next release a major one
 */
export class ReleasePart {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly writePart: WritePart,
        private readonly log: UseCaseReport
    ) {}

    async execute(input: ReleasePartInput): Promise<ReleasePartResult> {
        const prepared = await this.prepare(input);
        if (!('body' in prepared)) return prepared;
        const written = await this.writePart.execute({ kind: input.kind, name: input.name, body: prepared.body, expectedRevision: prepared.revision, release: true });
        return this.published(input, prepared, written);
    }

    /**
     * Publishes releases of several parts together: each is planned as `execute` plans it, and those that changed are
     * written in one step (`WritePart.executeAll`), all or none; the results are in the order given
     */
    async executeAll(inputs: readonly Omit<ReleasePartInput, 'publish'>[]): Promise<readonly ReleasePartResult[]> {
        const results: Array<ReleasePartResult | undefined> = [];
        const writes: Array<{ index: number; input: ReleasePartInput; prepared: PreparedRelease }> = [];
        for (const [index, given] of inputs.entries()) {
            const input = { ...given, publish: true };
            const prepared = await this.prepare(input);
            if ('body' in prepared) writes.push({ index, input, prepared });
            results.push('body' in prepared ? undefined : prepared);
        }
        if (writes.length > 0) {
            const written = await this.writePart.executeAll(writes.map(({ input, prepared }) => ({ kind: input.kind, name: input.name, body: prepared.body, expectedRevision: prepared.revision, release: true })));
            for (const [at, { index, input, prepared }] of writes.entries()) {
                const result: WritePartResult = written.kind === 'written' ? (written.results[at] as WritePartResult) : at === written.index ? written.result : { kind: 'conflict', currentRevision: prepared.revision };
                results[index] = await this.published(input, prepared, result);
            }
        }
        return results as ReleasePartResult[];
    }

    /** The result of a release whose write landed or not */
    private async published(input: ReleasePartInput, prepared: PreparedRelease, written: WritePartResult): Promise<ReleasePartResult> {
        this.log.info('Release published', { kind: input.kind, bump: prepared.bump, outcome: written.kind });
        switch (written.kind) {
            case 'written':
                return { kind: 'released', ...prepared.outcome, revision: written.revision };
            case 'conflict':
                return written;
            case 'invalid':
                return { kind: 'invalid-part', errors: written.errors };
            default:
                return notFound(this.parts, input.kind, input.name, input.kind);
        }
    }

    /** The body to write with the new `@version`, or the result when there is nothing to write */
    private async prepare(input: ReleasePartInput): Promise<ReleasePartResult | PreparedRelease> {
        const part = await this.parts.findByName(input.kind, input.name);
        if (part === undefined) return notFound(this.parts, input.kind, input.name, input.kind);
        if (input.expectedRevision !== undefined && part.revision !== input.expectedRevision) return { kind: 'conflict', currentRevision: part.revision };
        let plan: ReleasePlan;
        try {
            const last = (part.body as unknown as JsonObject)[VERSION_KEY];
            const version = isJsonObject(last) && typeof last['version'] === 'string' ? last['version'] : undefined;
            // the body kept at the last release; a part released before bodies were kept is its own when unchanged
            const kept = version === undefined ? undefined : await this.parts.released(input.kind, part.id, version);
            const unchanged = version !== undefined && releasedBodyOf(input.kind, part.id, part.name, part.body as unknown as JsonObject) !== undefined;
            const released = kept ?? (unchanged ? part.body : undefined);
            plan = planRelease(input.kind, part.body as unknown as LibraryJsonObject, {
                revision: part.revision,
                ...(released !== undefined && { released: released as unknown as LibraryJsonObject }),
                ...(input.base !== undefined && { base: input.base }),
                ...(input.owner !== undefined && { owner: input.owner })
            });
        } catch (error) {
            const reason = error instanceof RangeError ? error.message : 'The release could not be planned';
            return { kind: 'invalid', reason, argument: reason.includes('owner') ? 'owner' : 'base' };
        }
        const outcome = {
            version: plan.version,
            hash: plan.hash,
            ...(plan.bump !== undefined && { bump: plan.bump }),
            ...(plan.first === true && { first: true as const }),
            unchanged: plan.unchanged,
            changes: plan.changes,
            ...(plan.previous !== undefined && { previous: plan.previous })
        };
        if (!input.publish || plan.unchanged) {
            this.log.info('Release planned', { kind: input.kind, bump: plan.bump, changeCount: plan.changes.length });
            return { kind: 'planned', ...outcome, revision: part.revision };
        }
        const missing: { kind: PartKind; name: string }[] = [];
        for (const ref of partReferences(input.kind, part.body)) {
            if (releaseTargetKinds(input.kind).includes(ref.kind as PartKind) && (await this.parts.findByName(ref.kind as PartKind, ref.name)) === undefined) missing.push({ kind: ref.kind as PartKind, name: ref.name });
        }
        if (missing.length > 0) {
            this.log.info('Release refused', { kind: input.kind, missingCount: missing.length });
            return { kind: 'missing-targets', missing };
        }
        const body = { ...(part.body as unknown as JsonObject), [VERSION_KEY]: plan.next as unknown as JsonValue };
        return { body: body as unknown as UiPartBodies[PartKind], revision: part.revision, outcome, ...(plan.bump !== undefined && { bump: plan.bump }) };
    }
}

/** A release ready to write: the body with its new `@version`, the revision it was planned at, and what it reports */
interface PreparedRelease {
    readonly body: UiPartBodies[PartKind];
    readonly revision: number;
    readonly outcome: Omit<Extract<ReleasePartResult, { kind: 'planned' | 'released' }>, 'kind' | 'revision'>;
    readonly bump?: string;
}

export interface PartHit {
    readonly kind: LibraryKind;
    readonly name: string;
    readonly summary?: string;
    readonly score: number;
    readonly matched: readonly string[];
    /** A library hit: what `ui_version` takes it from, its address (or name) at its newest version */
    readonly from?: string;
    readonly version?: string;
    /** A pack: its terms (licence, credit, price) */
    readonly terms?: JsonObject;
    /** An image found by the meaning of the need, not its words */
    readonly byMeaning?: true;
    /** True when the part belongs to another archetype than the one searched for */
    readonly outside?: true;
}

/** How many images the meaning of a need ranks, the most a search returns */
const IMAGE_MEANING_LIMIT = 20;

/** The text an image is embedded by: its title, alt text, purposes and tags */
export function imageMeaningText(body: JsonObject): string | undefined {
    const record = recordsOf(body)[0];
    if (body['type'] !== 'image' || record === undefined) return undefined;
    const lines = [record['title'], record['alt'], strings(record['purposes']).join('; '), strings(record['tags']).join(', ')].filter((line): line is string => typeof line === 'string' && line !== '');
    return lines.length > 0 ? lines.join('\n') : undefined;
}

function strings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** The records of a dataset's body (`records`, or `data.records` as a namespace holds them), or none */
function recordsOf(body: JsonObject): JsonObject[] {
    const data = body['data'];
    const records = isJsonObject(body['records']) ? body['records'] : isJsonObject(data) ? data['records'] : undefined;
    return isJsonObject(records) ? Object.values(records).filter(isJsonObject) : [];
}

/** The summary of a part: its `summary`, or for an image asset its record's title and alt text */
function summaryOf(body: JsonObject): string | undefined {
    if (typeof body['summary'] === 'string') return body['summary'];
    const record = recordsOf(body)[0];
    if (body['type'] !== 'image' || record === undefined) return undefined;
    const text = [record['title'], record['alt']].filter((item): item is string => typeof item === 'string' && item !== '');
    return text.length > 0 ? text.join(': ') : undefined;
}

/**
 * The search texts of one part: its purposes, name (and a bundle's title), summary, and field names, codes and labels; a
 * bundle's sources and the names of its parts; an image asset's title, alt text, tags and
 * purposes; an asset's tags, type and taxonomy steps
 */
function entryOf(kind: LibraryKind, name: string, body: JsonObject): SearchEntry {
    const properties: string[] = [];
    const purposes = strings(body['purposes']);
    const names = typeof body['title'] === 'string' ? [name, body['title']] : [name];
    const summaries = typeof body['summary'] === 'string' ? [body['summary']] : [];
    if (kind === 'assets' && body['type'] === 'image') {
        for (const record of recordsOf(body)) {
            if (typeof record['title'] === 'string') names.push(record['title']);
            if (typeof record['alt'] === 'string') summaries.push(record['alt']);
            purposes.push(...strings(record['purposes']));
            properties.push(...strings(record['tags']));
        }
    }
    const words = (holder: unknown): void => {
        if (!isJsonObject(holder as JsonValue)) return;
        for (const [key, value] of Object.entries(holder as JsonObject)) {
            properties.push(key);
            if (isJsonObject(value) && typeof value['label'] === 'string') properties.push(value['label']);
        }
    };
    words(body['fields']);
    words(body['values']);
    for (const subtype of Object.entries(isJsonObject(body['subtypes']) ? body['subtypes'] : {})) {
        properties.push(subtype[0]);
        if (isJsonObject(subtype[1])) words(subtype[1]['fields']);
    }
    for (const key of ['from', 'to', 'roleOf', 'extends']) if (typeof body[key] === 'string') properties.push(body[key] as string);
    properties.push(...strings(body['sources']), ...strings(body['tags']));
    if (typeof body['category'] === 'string') properties.push(body['category']);
    // an asset is found by its type and the steps of its taxonomy (docs/design/assets.md)
    if (typeof body['taxonomy'] === 'string') properties.push(...body['taxonomy'].split('.'));
    if (kind === 'assets' && typeof body['type'] === 'string') properties.push(body['type']);
    for (const names of Object.values(isJsonObject(body['parts']) ? body['parts'] : {})) properties.push(...strings(names));
    return {
        id: `${kind}/${name}`,
        fields: { purposes, name: names, summary: summaries, properties }
    };
}

/**
 * Searches the owner's models, reference sets, lenses and bundles by need in plain words (BM25 over purposes, names, summaries
 * and fields); with `library`, the newest releases of the library's parts instead. Undefined when there is no library
 * to search
 */
/** What `ui_parts_search` asks */
export interface SearchPartsInput {
    readonly need: string;
    readonly kinds?: readonly LibraryKind[];
    readonly limit?: number;
    readonly library?: boolean;
    readonly archetype?: ArchetypeScope;
}

/** The most hits a parts search returns */
export const MAX_PARTS_LIMIT = 50;

export class SearchParts {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly library?: LibraryReleases,
        private readonly meanings?: CatalogMeanings
    ) {}

    /**
     * With `archetype`, the parts of another archetype (by name, `nameFits`) rank lower and are marked outside; none is
     * left out for it
     */
    async execute(input: SearchPartsInput): Promise<readonly PartHit[] | undefined> {
        const { archetype } = input;
        if (archetype === undefined || archetype === ANY_ARCHETYPE) return this.search(input);
        const hits = await this.search({ ...input, limit: MAX_PARTS_LIMIT });
        if (hits === undefined) return undefined;
        const fits = (hit: PartHit): boolean => nameFits(archetype, hit.name);
        return [...hits.filter(fits), ...hits.filter((hit) => !fits(hit)).map((hit) => ({ ...hit, outside: true as const }))].slice(0, input.limit ?? 10);
    }

    private async search(input: SearchPartsInput): Promise<readonly PartHit[] | undefined> {
        if (input.library === true) return this.searchLibrary(input);
        const entries: SearchEntry[] = [];
        const summaries = new Map<string, string | undefined>();
        const termsOf = new Map<string, JsonObject>();
        for (const kind of input.kinds ?? OWN_KINDS) {
            for (const summary of await this.parts.list(kind)) {
                const part = await this.parts.findByName(kind, summary.name);
                if (part === undefined) continue;
                const body = part.body as unknown as JsonObject;
                entries.push(entryOf(kind, summary.name, body));
                summaries.set(`${kind}/${summary.name}`, summaryOf(body));
                if (isJsonObject(body['terms'])) termsOf.set(`${kind}/${summary.name}`, body['terms']);
            }
        }
        return createSearchIndex(entries)
            .search(input.need, input.limit ?? 10)
            .map((hit) => {
                const [kind, name] = hit.id.split('/') as [LibraryKind, string];
                const summary = summaries.get(hit.id);
                const terms = termsOf.get(hit.id);
                return { kind, name, ...(summary !== undefined && { summary }), score: Math.round(hit.score * 1000) / 1000, matched: hit.matched, ...(terms !== undefined && { terms }) };
            });
    }

    private async searchLibrary(input: { readonly need: string; readonly kinds?: readonly LibraryKind[]; readonly limit?: number }): Promise<readonly PartHit[] | undefined> {
        if (this.library === undefined) return undefined;
        const releases = new Map<string, ReleasedBody>();
        for (const release of await this.library.latest(input.kinds ?? LIBRARY_KINDS)) {
            // without kinds, datasets are left out: the library's sample datasets are found through their bundles
            if (input.kinds === undefined && release.kind === 'data') continue;
            releases.set(`${release.kind}/${release.name}`, release);
        }
        const entries = [...releases.values()].map((release) => entryOf(release.kind as LibraryKind, release.name, release.body));
        const limit = input.limit ?? 10;
        const hitOf = (release: ReleasedBody, score: number, matched: readonly string[]): PartHit => {
            const summary = summaryOf(release.body);
            const terms = release.body['terms'];
            return { kind: release.kind as LibraryKind, name: release.name, ...(summary !== undefined && { summary }), score, matched, from: (this.library as LibraryReleases).fromOf(release), version: release.version, ...(isJsonObject(terms) && { terms }) };
        };
        const hits = createSearchIndex(entries)
            .search(input.need, limit)
            .flatMap((hit) => {
                const release = releases.get(hit.id);
                return release === undefined ? [] : [hitOf(release, Math.round(hit.score * 1000) / 1000, hit.matched)];
            });
        // the places the words leave are filled with the images closest in meaning to the need, which words often miss
        if (hits.length >= limit || this.meanings === undefined) return hits;
        const images = [...releases.values()].flatMap((release) => {
            const text = release.kind === 'assets' ? imageMeaningText(release.body) : undefined;
            return text === undefined ? [] : [{ name: `assets/${release.name}`, text }];
        });
        if (images.length === 0) return hits;
        const meaning = await this.meanings.rank('image', input.need, images, IMAGE_MEANING_LIMIT).catch(() => undefined);
        if (meaning === undefined) return hits;
        const found = new Set(hits.map((hit) => `${hit.kind}/${hit.name}`));
        const byMeaning = meaning.ranked.filter((name) => !found.has(name)).slice(0, limit - hits.length);
        return [...hits, ...byMeaning.flatMap((name) => { const release = releases.get(name); return release === undefined ? [] : [{ ...hitOf(release, 0, []), byMeaning: true as const }]; })];
    }
}

export type ReadComposedResult =
    | { readonly kind: 'composed'; readonly records: Readonly<Record<string, JsonObject>>; readonly errors: readonly UiBuildError[] }
    | NotFound
    | { readonly kind: 'invalid'; readonly reason: string };

/**
 * The records of a composed model, computed on read from the datasets of its sources (`composeRecords`); nothing is
 * stored. Each source record has its model's defaults (an extension's resolved over its base) before it is composed
 */
export class ReadComposed {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly log: UseCaseReport
    ) {}

    async execute(input: { readonly model: string }): Promise<ReadComposedResult> {
        const part = await this.parts.findByName('models', input.model);
        if (part === undefined) return notFound(this.parts, 'models', input.model, 'model');
        const model: ModelPart = part.body;
        if (model.composes === undefined) return { kind: 'invalid', reason: `"${input.model}" composes nothing; read its datasets with ui_data_query` };
        const records: Record<string, Record<string, LibraryJsonObject>> = {};
        for (const [name, source] of Object.entries(model.composes)) {
            const dataset = await this.parts.findByName('data', source.dataset);
            if (dataset === undefined) return notFound(this.parts, 'data', source.dataset, 'dataset');
            const raw = dataset.body.records as unknown as Record<string, LibraryJsonObject>;
            const sourceModel = await this.model(source.model);
            records[name] = sourceModel === undefined ? raw : Object.fromEntries(Object.entries(raw).map(([key, record]) => [key, applyDefaults(sourceModel, record)]));
        }
        const composed = composeRecords(model, records);
        this.log.info('Composed read', { recordCount: Object.keys(composed.records).length, errorCount: composed.errors.length });
        return { kind: 'composed', records: composed.records as unknown as Record<string, JsonObject>, errors: composed.errors };
    }

    /** A source's model with its bases applied, or undefined when it is another owner's or not found */
    private async model(target: string): Promise<ModelPart | undefined> {
        const found: Record<string, ModelPart> = {};
        const load = async (reference: string | undefined): Promise<void> => {
            const name = localPartName(reference);
            if (name === undefined || Object.hasOwn(found, name)) return;
            const part = await this.parts.findByName('models', name);
            if (part === undefined) return;
            found[name] = part.body;
            await load(part.body.extends);
        };
        await load(target);
        const name = localPartName(target);
        const own = name === undefined ? undefined : found[name];
        return own === undefined ? undefined : resolveModel(own, (reference) => found[localPartName(reference) ?? '']).model;
    }
}

