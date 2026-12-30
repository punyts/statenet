import { applyLens, buildError, bundlePartProblems, checkRecord, readBundle, resolveModel, VERSION_KEY } from '@punyts/stateui-app/core';
import type { BundledKind, JsonValue as LibraryJsonValue, LensPart, ModelPart } from '@punyts/stateui-app/core';
import { LINKED_PART_PROBLEM, partWriteError } from '../../domain/partLink.js';
import { isBlockingError, isValid } from '../../domain/UiBuildError.js';
import { loadPartSource } from '../partSource.js';
import { partReferences } from '../../domain/partReferences.js';
import type { PartKind } from '../../domain/partName.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPartBodies } from '../../domain/UiPart.js';
import { memberNameProblem } from '../../domain/UiPart.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UsageSource } from '../UsageIndex.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import type { UiAppValidator } from '../ports/UiAppValidator.js';

/** At most this many dependent apps are named in `warnings`; `moreApps` counts the rest */
export const MAX_WARNED_APPS = 20;
/** The most records a lens write warns of (`SUI-LENS-SAMPLE`) */
export const MAX_LENS_SAMPLE_WARNINGS = 20;
/** At most this many invalid record keys are named per dataset */
export const MAX_WARNED_RECORDS = 10;

export interface WritePartInput<K extends PartKind> {
    readonly kind: K;
    readonly name: string;
    readonly body: UiPartBodies[K];
    /** Absent: the first write, which creates the part. Present: the revision the caller read */
    readonly expectedRevision?: number;
    /** Set by a release only (`ReleasePart`): the body's `@version` is written as given */
    readonly release?: boolean;
}

/** A dependent app that the write leaves with errors */
export interface AppWarning {
    readonly app: string;
    readonly errors: readonly UiBuildError[];
}

/** A dataset whose records no longer fit the model just written */
export interface DatasetWarning {
    readonly dataset: string;
    /** The first invalid record keys, in record order */
    readonly keys: readonly string[];
    readonly invalidCount: number;
}

export type WritePartResult =
    | {
          readonly kind: 'written';
          readonly revision: number;
          /** The apps the write breaks, by name, at most `MAX_WARNED_APPS` */
          readonly warnings: readonly AppWarning[];
          /** How many more apps it breaks */
          readonly moreApps: number;
          /** With a model write: the datasets of that model whose records no longer fit */
          readonly datasetWarnings: readonly DatasetWarning[];
          /** The part's own warnings: parts it names that the owner has none of, an extension without its lens */
          readonly partWarnings: readonly UiBuildError[];
      }
    /** The part's own errors; nothing was written */
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'not-found' }
    | { readonly kind: 'duplicate-name' };

/** The outcome of several writes made together (`executeAll`): every part written, or none, and the first that stopped them */
export type WritePartsResult =
    | { readonly kind: 'written'; readonly results: readonly Extract<WritePartResult, { kind: 'written' }>[] }
    | { readonly kind: 'refused'; readonly index: number; readonly result: Exclude<WritePartResult, { kind: 'written' }> };

/** A part checked and ready to store, with its own non-blocking warnings */
interface CheckedPart {
    readonly input: WritePartInput<PartKind>;
    readonly errors: readonly UiBuildError[];
}

/**
 * Whether a part's body may name the owner's assets its check reads: an app, a component, a pattern, and a shape or a
 * prop asset. A file asset (a model, a texture, a source) names none, and reading the owner's assets for each one made
 * a large org's load slow
 */
function namesAssets(kind: PartKind, body: unknown): boolean {
    if (kind === 'apps' || kind === 'components' || kind === 'patterns') return true;
    const type = kind === 'assets' && typeof body === 'object' && body !== null ? (body as { type?: unknown }).type : undefined;
    return type === 'shape' || type === 'prop';
}

/** The app a part is assembled for, as `loadPartSource` scopes components: an app itself, a component's own app (none for an owner's), none for a pattern */
function scopeOf(kind: PartKind, name: string, body: unknown): string | null | undefined {
    if (kind === 'apps') return name;
    if (kind === 'patterns') return null;
    if (kind !== 'components') return undefined;
    const app = (body as { app?: unknown }).app;
    return typeof app === 'string' ? app : null;
}

function recordKey(error: UiBuildError): string | undefined {
    const match = /^\$\.records\.([^.]+)/.exec(error.statePath ?? '');
    return match?.[1];
}

/**
 * Writes one part: checks it on its own (the reader of its kind) and refuses it with its errors; writes it with
 * `expectedRevision`, or creates it when there is none; then checks every app that reaches it (`appsUsing`) and returns
 * the ones it breaks as warnings. A model write also checks the records of each dataset of that model; a bundle write
 * that every part it names is the owner's
 */
export class WritePart {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly usage: UsageSource,
        private readonly validator: UiAppValidator,
        private readonly report: UseCaseReport
    ) {}

    async execute<K extends PartKind>(given: WritePartInput<K>): Promise<WritePartResult> {
        const checked = await this.check(given);
        if (!('input' in checked)) return checked;
        const written = await this.store(checked.input);
        if (written.kind !== 'written') {
            this.report.info('Part write', { kind: given.kind, name: given.name, outcome: written.kind });
            return written;
        }
        return this.after(checked, written.revision);
    }

    /**
     * Writes several parts together, all or none: each is checked as `execute` checks it, against the parts as stored
     * before any of them (so none may need another of the same call), then they are stored in one step
     * (`UiPartRepository.writeAll`), and the warnings of each are worked out as `execute` does
     */
    async executeAll(given: readonly WritePartInput<PartKind>[]): Promise<WritePartsResult> {
        const checked: CheckedPart[] = [];
        for (const [index, each] of given.entries()) {
            const part = await this.check(each);
            if (!('input' in part)) return { kind: 'refused', index, result: part as Exclude<WritePartResult, { kind: 'written' }> };
            checked.push(part);
        }
        const stored = await this.parts.writeAll(checked.map(({ input }) => ({ kind: input.kind, name: input.name, body: input.body, ...(input.expectedRevision !== undefined && { expectedRevision: input.expectedRevision }) })));
        if (stored.kind !== 'written') {
            const index = stored.kind === 'invalid' ? 0 : Math.max(0, given.findIndex((each) => each.kind === stored.part.kind && each.name === stored.part.name));
            const result: Exclude<WritePartResult, { kind: 'written' }> =
                stored.kind === 'invalid' ? { kind: 'invalid', errors: [partWriteError(stored.reason)] } : stored.kind === 'conflict' ? { kind: 'conflict', currentRevision: stored.currentRevision } : { kind: stored.kind };
            this.report.info('Parts write', { count: given.length, outcome: stored.kind });
            return { kind: 'refused', index, result };
        }
        const results: Extract<WritePartResult, { kind: 'written' }>[] = [];
        for (const [index, part] of checked.entries()) results.push(await this.after(part, stored.revisions[index] as number));
        return { kind: 'written', results };
    }

    /** The input as it is stored, with its own warnings, or why it is refused */
    private async check<K extends PartKind>(given: WritePartInput<K>): Promise<CheckedPart | Exclude<WritePartResult, { kind: 'written' }>> {
        // a linked part is the library's release: only taking it again (a copy) replaces it
        if (given.expectedRevision !== undefined && (await this.parts.findByName(given.kind, given.name))?.link !== undefined) {
            this.report.info('Part write', { kind: given.kind, name: given.name, outcome: 'linked' });
            return { kind: 'invalid', errors: [partWriteError(LINKED_PART_PROBLEM)] };
        }
        const versioned = given.release === true ? given : await this.withStoredVersion(given);
        if ('errors' in versioned) {
            this.report.info('Part write', { kind: given.kind, name: given.name, outcome: 'invalid', errorCount: 1 });
            return versioned;
        }
        const input = versioned as WritePartInput<K>;
        const { kind, name, body } = input;
        // a writer never makes or replaces a member of a dataset family: the hub makes it, and the authority keeps its records
        const member = memberNameProblem(kind, name);
        if (member !== undefined) {
            this.report.info('Part write', { kind, name, outcome: 'invalid', errorCount: 1 });
            return { kind: 'invalid', errors: [partWriteError(member)] };
        }
        const scoped = await this.scopeProblem(kind, name, body);
        if (scoped !== undefined) {
            this.report.info('Part write', { kind, name, outcome: 'invalid', errorCount: 1 });
            return { kind: 'invalid', errors: [partWriteError(scoped)] };
        }
        // an extension's check looks for a lens from it to its base, which its body cannot name
        const lenses = kind === 'models' && (body as UiPartBodies['models']).extends !== undefined ? (await this.parts.list('lenses')).map((lens) => ({ kind: 'lenses' as const, name: lens.name })) : [];
        // A component that belongs to an app is checked with that app's bindings and the parts they name, so it may link its data
        const owning = await this.owningApp(kind, body);
        const own = await loadPartSource(this.parts, [...partReferences(kind, body), ...lenses, ...(owning === undefined ? [] : partReferences('apps', owning))], namesAssets(kind, body) ? body : undefined, scopeOf(kind, name, body));
        const errors = [...this.validator.validatePart(kind, name, body, own, owning?.uses), ...(kind === 'bundles' ? await this.bundleErrors(body as UiPartBodies['bundles']) : [])];
        if (!isValid(errors)) {
            this.report.info('Part write', { kind, name, outcome: 'invalid', errorCount: errors.filter(isBlockingError).length });
            return { kind: 'invalid', errors };
        }
        return { input: input as WritePartInput<PartKind>, errors };
    }

    /** The apps and datasets a stored part breaks, and its own warnings */
    private async after(checked: CheckedPart, revision: number): Promise<Extract<WritePartResult, { kind: 'written' }>> {
        const { input, errors } = checked;
        const { kind, name, body } = input;
        const written = { revision };
        const index = await this.usage.usage();
        const broken: AppWarning[] = [];
        for (const app of index.appsUsing(kind, name)) {
            const appErrors = await this.appErrors(app);
            if (appErrors.length > 0) broken.push({ app, errors: appErrors });
        }
        const datasetWarnings = kind === 'models' ? await this.datasetWarnings(name, index.usedBy('models', name)) : [];
        const warnings = broken.slice(0, MAX_WARNED_APPS);
        this.report.info('Part write', {
            kind,
            name,
            outcome: 'written',
            revision: written.revision,
            brokenApps: broken.length,
            brokenDatasets: datasetWarnings.length
        });
        const partWarnings = [...errors.filter((error) => !isBlockingError(error)), ...(kind === 'lenses' ? await this.lensSamples(name, body as LensPart) : [])];
        return { kind: 'written', revision: written.revision, warnings, moreApps: broken.length - warnings.length, datasetWarnings, partWarnings };
    }

    /** `SUI-BUNDLE-PART` for each part a bundle names that the owner has none of; nothing for a bundle that does not read */
    private async bundleErrors(body: UiPartBodies['bundles']): Promise<UiBuildError[]> {
        const bundle = readBundle(body as unknown as LibraryJsonValue).bundle;
        if (bundle === undefined) return [];
        const names = new Map<BundledKind, ReadonlySet<string>>();
        for (const kind of Object.keys(bundle.parts) as BundledKind[]) names.set(kind, new Set((await this.parts.list(kind)).map((summary) => summary.name)));
        return bundlePartProblems(bundle, (kind, name) => names.get(kind)?.has(name) === true);
    }

    /**
     * The input with the stored part's `@version`: only a release sets it, so a body without one keeps the stored one,
     * and a body whose `@version` differs from it (a forged version or hash) is refused
     */
    private async withStoredVersion<K extends PartKind>(input: WritePartInput<K>): Promise<WritePartInput<K> | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] }> {
        const body = input.body as unknown as Record<string, unknown>;
        const stored = input.expectedRevision === undefined ? undefined : await this.parts.findByName(input.kind, input.name);
        const kept = stored === undefined ? undefined : (stored.body as unknown as Record<string, unknown>)[VERSION_KEY];
        if (body[VERSION_KEY] === undefined) return kept === undefined ? input : { ...input, body: { ...body, [VERSION_KEY]: kept } as unknown as UiPartBodies[K] };
        if (JSON.stringify(body[VERSION_KEY]) === JSON.stringify(kept)) return input;
        return { kind: 'invalid', errors: [buildError('SUI-VERSION-SHAPE', { path: `$.${VERSION_KEY}`, reason: 'only a release sets it (ui_version with publish); leave it out to keep the stored one' }) as UiBuildError] };
    }

    private async store<K extends PartKind>(input: WritePartInput<K>): Promise<WritePartResult | { readonly kind: 'written'; readonly revision: number }> {
        if (input.expectedRevision === undefined) {
            const created = await this.parts.create({ kind: input.kind, name: input.name, body: input.body });
            if (created.kind === 'created') return { kind: 'written', revision: created.part.revision };
            return created.kind === 'invalid' ? { kind: 'invalid', errors: [partWriteError(created.reason)] } : created;
        }
        const result = await this.parts.write(input.kind, input.name, input.body, input.expectedRevision);
        return result.kind === 'invalid' ? { kind: 'invalid', errors: [partWriteError(result.reason)] } : result;
    }

    /** The body of the app a component belongs to (its `app`), when the owner has it */
    private async owningApp(kind: PartKind, body: unknown): Promise<UiPartBodies['apps'] | undefined> {
        const app = kind === 'components' ? (body as { app?: unknown }).app : undefined;
        return typeof app === 'string' ? (await this.parts.findByName('apps', app))?.body : undefined;
    }

    /**
     * Why a component may not be scoped to the app its body names (docs/design/components-view.md): the owner has no app
     * of that name, or other apps use the component; undefined for a part with no app
     */
    private async scopeProblem(kind: PartKind, name: string, body: unknown): Promise<string | undefined> {
        const app = kind === 'components' ? (body as { app?: unknown }).app : undefined;
        if (typeof app !== 'string') return undefined;
        if ((await this.parts.findByName('apps', app)) === undefined) return `The owner has no app "${app}" for the component to belong to`;
        const others = (await this.usage.usage()).appsUsing('components', name).filter((user) => user !== app);
        return others.length === 0 ? undefined : `The component is used by ${others.join(', ')}: it can belong to "${app}" only once no other app uses it`;
    }

    /** The blocking errors of one stored app, assembled with what it reaches now */
    private async appErrors(app: string): Promise<readonly UiBuildError[]> {
        const part = await this.parts.findByName('apps', app);
        if (part === undefined) return [];
        const source = await loadPartSource(this.parts, partReferences('apps', part.body), part.body, app);
        return this.validator.validateAssembled(part.body, source, app).filter(isBlockingError);
    }

    /**
     * Runs a lens over the records of every dataset of its source model and checks each result against its target model
     * (resolved along its `extends`): a warning per record the target refuses or a step cannot apply to, at most
     * `MAX_LENS_SAMPLE_WARNINGS`. Nothing is checked while either model is missing
     */
    private async lensSamples(name: string, lens: LensPart): Promise<UiBuildError[]> {
        const fromName = lens.from.split('@')[0] ?? lens.from;
        const toName = lens.to.split('@')[0] ?? lens.to;
        const models = new Map<string, ModelPart>();
        const model = async (target: string): Promise<ModelPart | undefined> => {
            const local = target.split('@')[0] ?? target;
            if (!models.has(local)) {
                const found = await this.parts.findByName('models', local);
                if (found !== undefined) models.set(local, found.body as ModelPart);
            }
            return models.get(local);
        };
        // the target and every base along its extends, each once
        const seen = new Set<string>();
        for (let current = await model(toName); current?.extends !== undefined && !seen.has(current.extends); current = await model(current.extends)) seen.add(current.extends);
        const target = models.get(toName);
        if (target === undefined) return [];
        const resolved = resolveModel(target, (next) => models.get(next.split('@')[0] ?? next)).model;
        if (resolved === undefined) return [];
        const referenceNames = [...partReferences('lenses', lens), ...partReferences('models', resolved)].filter((ref) => ref.kind === 'references');
        const references = (await loadPartSource(this.parts, referenceNames)).references ?? {};
        const warnings: UiBuildError[] = [];
        const index = await this.usage.usage();
        for (const user of index.usedBy('models', fromName)) {
            if (user.kind !== 'data') continue;
            const dataset = await this.parts.findByName('data', user.name);
            if (dataset === undefined || dataset.body.model !== fromName) continue;
            for (const [key, record] of Object.entries(dataset.body.records ?? {})) {
                const out = applyLens(lens, record as never, key, { references });
                const problems = out.record ? checkRecord(resolved, out.record, key, { references }) : out.errors;
                for (const problem of problems) {
                    if (warnings.length >= MAX_LENS_SAMPLE_WARNINGS) return warnings;
                    warnings.push(buildError('SUI-LENS-SAMPLE', { name, key, target: user.name, reason: problem.message, path: `$.records.${key}` }));
                }
            }
        }
        return warnings;
    }

    private async datasetWarnings(model: string, users: ReadonlyArray<{ readonly kind: PartKind; readonly name: string }>): Promise<DatasetWarning[]> {
        const warnings: DatasetWarning[] = [];
        for (const user of users) {
            if (user.kind !== 'data') continue;
            const dataset = await this.parts.findByName('data', user.name);
            if (dataset === undefined || dataset.body.model !== model) continue;
            const source = await loadPartSource(this.parts, [{ kind: 'models', name: model }]);
            const keys = [...new Set(this.validator.validatePart('data', user.name, dataset.body, source).filter(isBlockingError).flatMap((error) => recordKey(error) ?? []))];
            if (keys.length > 0) warnings.push({ dataset: user.name, keys: keys.slice(0, MAX_WARNED_RECORDS), invalidCount: keys.length });
        }
        return warnings;
    }
}
