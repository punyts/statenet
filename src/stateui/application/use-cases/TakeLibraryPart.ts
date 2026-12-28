import { buildError, mayTake, mergeDerived, parsePartReference, VERSION_KEY } from '@punyts/stateui-app/core';
import type { BundleTerms, JsonObject as LibraryJsonObject } from '@punyts/stateui-app/core';
import { isJsonObject } from '../../domain/JsonValue.js';
import { parseLibraryTarget } from '../LibraryReleases.js';
import { linkBody } from '../../domain/partLink.js';
import { partNameProblem } from '../../domain/UiPart.js';
import { partReferences } from '../../domain/partReferences.js';
import type { CreateUiPartInput, UiPartRepository } from '../ports/UiPartRepository.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import type { LibraryReleases } from '../LibraryReleases.js';
import type { PartKind } from '../../domain/partName.js';
import type { PackLicences, ReleasedBody } from '../ports/ReleasedBodies.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiPart, UiPartBodies } from '../../domain/UiPart.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import type { ReleasePart } from './LibraryParts.js';
import type { WritePart } from './WritePart.js';

/** Where the public owners (the library, the theme org) are read from, for an owner that is none of them */
export interface LibraryAccess {
    readonly releases: LibraryReleases;
    /** The packs the owner holds; without it only free packs and bundles without terms are taken */
    readonly licences?: PackLicences;
    /** The name of the owner taking parts, which its derived versions carry (`<base>+<owner>.<n>`) */
    readonly ownerName: string;
}

export interface TakeLibraryPartInput {
    readonly take: 'link' | 'copy';
    /** The library part and an optional range: `library.model.common.party.person@^1.0.0` */
    readonly from: string;
    /** The kind, when the address leaves it open (a component may be a pattern or a composed component) */
    readonly kind?: PartKind;
    /** The name the part gets here; the library's name by default */
    readonly name?: string;
}

/** One part a take wrote or kept */
export interface TakenPart {
    readonly kind: PartKind;
    readonly name: string;
    readonly take: 'link' | 'copy';
    /** The library release read */
    readonly from: string;
    readonly version: string;
    /** True for a part that was there already, the same link or a copy of the same library part */
    readonly kept?: true;
}

export type TakeLibraryPartResult =
    | {
          readonly kind: 'taken';
          /** The part asked for first, then what it needs */
          readonly parts: readonly TakenPart[];
          /** The version the copy was released at, a link's the version it reads */
          readonly version: string;
          /** A copy taken again: the paths where both sides changed and the copy's edit was kept */
          readonly conflicts: readonly UiBuildError[];
          /** Why a copy was not released, when it was not */
          readonly warnings: readonly string[];
          /** A pack taken: the attribution its terms ask for, to show where its parts are used */
          readonly credit?: string;
      }
    | { readonly kind: 'refused'; readonly errors: readonly UiBuildError[] }
    | { readonly kind: 'invalid'; readonly reason: string; readonly argument: 'from' | 'name' | 'kind' | 'take' }
    | { readonly kind: 'not-found'; readonly reason: string }
    | { readonly kind: 'name-taken'; readonly part: { readonly kind: PartKind; readonly name: string } }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'invalid-part'; readonly errors: readonly UiBuildError[] };

/** One part a take plans: the library release and what it becomes here */
interface Planned {
    readonly release: ReleasedBody;
    readonly take: 'link' | 'copy';
    readonly name: string;
    readonly range: string;
    readonly existing?: UiPart;
}

/**
 * Takes a library part into the owner's parts (docs/design/statenet-library.md, "Library reading across owners"): a link
 * that reads the newest library release in a range, or a copy released as a version derived from the release. What the
 * part names that the library has is linked too (a dataset copied), under its library name. A copy taken again from a
 * newer release is merged three ways. A name in use by anything but the same library part refuses the take, and
 * nothing is written
 */
export class TakeLibraryPart {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly writePart: WritePart,
        private readonly releasePart: ReleasePart,
        private readonly library: LibraryAccess | undefined,
        private readonly log: UseCaseReport
    ) {}

    async execute(input: TakeLibraryPartInput): Promise<TakeLibraryPartResult> {
        const library = this.library;
        if (library === undefined) return { kind: 'invalid', reason: 'This owner is the library or reads none', argument: 'take' };
        await library.releases.refresh();
        const target = parseLibraryTarget(input.from, library.releases.owners);
        if (typeof target === 'string') return { kind: 'invalid', reason: target, argument: 'from' };
        const kinds = input.kind === undefined ? target.kinds : target.kinds.filter((kind) => kind === input.kind);
        if (kinds.length === 0) return { kind: 'invalid', reason: `The address names no ${String(input.kind)}`, argument: 'kind' };
        const entry = await library.releases.named(kinds, target.name, target.owner);
        if (entry === undefined) return { kind: 'not-found', reason: `The library has no released part named "${target.name}"` };
        if (entry.kind === 'data' && input.take === 'link') return { kind: 'invalid', reason: 'A dataset is copied, never linked', argument: 'take' };
        const release = await library.releases.newest(entry.kind, entry.id, target.range);
        if (release === undefined) return { kind: 'not-found', reason: `The library part "${target.name}" has no release in ${target.range}` };
        const name = input.name ?? release.name;
        const problem = partNameProblem(name);
        if (problem !== undefined) return { kind: 'invalid', reason: problem, argument: 'name' };

        const top: Planned = { release, take: release.kind === 'data' ? 'copy' : input.take, name, range: target.range, ...(await this.existing(release.kind, name)) };
        const plan = [top, ...(await this.needs(release, name))];
        // each part is taken on the terms of the sold or leased pack it is or that names it, never as a free part
        for (const planned of plan) {
            const pack = await library.releases.pricedPackOf(planned.release);
            const held = pack === undefined ? undefined : await library.licences?.held(pack.key);
            if (!mayTake(pack?.terms, planned.take, held)) {
                this.log.info('Pack take refused', { licence: pack?.terms.licence, held: held ?? 'none' });
                return { kind: 'refused', errors: [buildError('SUI-BUNDLE-TERMS', { name: pack?.name ?? planned.release.name, other: pack?.terms.licence ?? '' }) as UiBuildError] };
            }
        }
        for (const planned of plan) {
            const refused = this.refusal(planned, planned === top);
            if (refused !== undefined) return { kind: 'name-taken', part: { kind: planned.release.kind, name: planned.name } };
        }

        const creates: CreateUiPartInput<PartKind>[] = plan.filter((planned) => planned.existing === undefined).map((planned) => ({ kind: planned.release.kind, name: planned.name, body: this.bodyOf(planned) as unknown as UiPartBodies[PartKind] }));
        if (creates.length > 0) {
            const created = await this.parts.createAll(creates);
            if (created.kind === 'duplicate-name') return { kind: 'name-taken', part: created.part };
            if (created.kind === 'invalid') return { kind: 'invalid', reason: created.reason, argument: 'name' };
        }
        const done = await this.finishTop(top, library);
        if (done.kind !== 'done') return done;
        const parts: TakenPart[] = plan.map((planned) => ({
            kind: planned.release.kind,
            name: planned.name,
            take: planned.take,
            from: library.releases.fromOf(planned.release),
            version: planned.release.version,
            ...(planned !== top && planned.existing !== undefined && { kept: true as const })
        }));
        this.log.info('Library part taken', { kind: release.kind, take: top.take, partCount: parts.length, conflictCount: done.conflicts.length });
        const credit = release.kind === 'bundles' ? (release.body['terms'] as BundleTerms | undefined)?.credit : undefined;
        return { kind: 'taken', parts, version: done.version, conflicts: done.conflicts, warnings: done.warnings, ...(credit !== undefined && { credit }) };
    }

    /** The part of a kind and name here, if any */
    private async existing(kind: PartKind, name: string): Promise<{ existing?: UiPart }> {
        const found = await this.parts.findByName(kind, name);
        return found === undefined ? {} : { existing: found };
    }

    /**
     * What a release names that the library has, linked under its library name with `^<newest>` (a dataset copied),
     * and what those name in turn; once each
     */
    private async needs(release: ReleasedBody, name: string): Promise<Planned[]> {
        const library = this.library as LibraryAccess;
        const seen = new Set<string>([`${release.kind}/${name}`]);
        const planned: Planned[] = [];
        const queue: ReleasedBody[] = [release];
        while (queue.length > 0) {
            const from = queue.shift() as ReleasedBody;
            for (const ref of partReferences(from.kind, from.body as unknown as UiPartBodies[PartKind])) {
                const kind = ref.kind as PartKind;
                if (seen.has(`${kind}/${ref.name}`)) continue;
                seen.add(`${kind}/${ref.name}`);
                const entry = await library.releases.named([kind], ref.name);
                const needed = entry === undefined ? undefined : await library.releases.newest(entry.kind, entry.id);
                if (needed === undefined) continue;
                planned.push({ release: needed, take: kind === 'data' ? 'copy' : 'link', name: ref.name, range: `^${needed.version}`, ...(await this.existing(kind, ref.name)) });
                queue.push(needed);
            }
        }
        return planned;
    }

    /** Why a planned part cannot be written over what is here: a name used by anything but the same library part */
    private refusal(planned: Planned, top: boolean): string | undefined {
        const existing = planned.existing;
        if (existing === undefined) return undefined;
        // a dataset a part needs is the owner's once copied: one of that name is kept (a copy names no base)
        if (!top && planned.release.kind === 'data') return undefined;
        const libraryName = planned.release.name;
        if (existing.link !== undefined) return existing.link.name === libraryName ? undefined : 'another link';
        const library = this.library as LibraryAccess;
        if (copiedFrom(existing) === library.releases.addressOf(planned.release) && copiedFrom(existing) !== undefined) return top && planned.take === 'link' ? 'a copy' : undefined;
        return 'another part';
    }

    /** The stored body of a part made by the take: a link, or the release's content (a copy, released after) */
    private bodyOf(planned: Planned): JsonObject {
        const library = this.library as LibraryAccess;
        if (planned.take === 'link') return linkBody({ owner: library.releases.ownerIdOf(planned.release) as string, id: planned.release.id, name: planned.release.name, range: planned.range });
        return planned.release.body;
    }

    /**
     * Finishes the part asked for: a link here already gets the new range; a copy over a link replaces it; a copy is
     * released as derived from the release, after a three-way merge when it was a copy of an older one
     */
    private async finishTop(
        top: Planned,
        library: LibraryAccess
    ): Promise<{ kind: 'done'; version: string; conflicts: readonly UiBuildError[]; warnings: readonly string[] } | Exclude<TakeLibraryPartResult, { kind: 'taken' }>> {
        const { release, existing } = top;
        if (top.take === 'link') {
            if (existing !== undefined && existing.link !== undefined && existing.link.range !== top.range) {
                const written = await this.parts.write(release.kind, top.name, this.bodyOf(top) as unknown as UiPartBodies[PartKind], existing.revision);
                if (written.kind === 'conflict') return written;
            }
            return { kind: 'done', version: release.version, conflicts: [], warnings: [] };
        }
        let conflicts: readonly UiBuildError[] = [];
        let expectedRevision: number | undefined;
        if (existing !== undefined && existing.link !== undefined) {
            const written = await this.parts.write(release.kind, top.name, release.body as unknown as UiPartBodies[PartKind], existing.revision);
            if (written.kind === 'conflict') return written;
            if (written.kind !== 'written') return { kind: 'invalid', reason: 'The link could not be replaced', argument: 'name' };
            expectedRevision = written.revision;
        } else if (existing !== undefined) {
            const merged = await this.merge(top, existing, library);
            if (merged.kind !== 'merged') return merged;
            if (merged.unchanged) return { kind: 'done', version: merged.version, conflicts: [], warnings: [] };
            conflicts = merged.conflicts;
            expectedRevision = merged.revision;
        }
        const address = library.releases.addressOf(release);
        if (release.kind === 'data') return { kind: 'done', version: release.version, conflicts, warnings: [] };
        const released = await this.releasePart.execute({
            kind: release.kind,
            name: top.name,
            publish: true,
            ...(address !== undefined && { base: `${address}@${release.version}`, owner: library.ownerName }),
            ...(expectedRevision !== undefined && { expectedRevision })
        });
        if (released.kind === 'released' || released.kind === 'planned') return { kind: 'done', version: released.version, conflicts, warnings: [] };
        if (released.kind === 'missing-targets') return { kind: 'done', version: release.version, conflicts, warnings: [`The copy was not released: it names parts the owner lacks (${released.missing.map((ref) => `${ref.kind} ${ref.name}`).join(', ')})`] };
        if (released.kind === 'conflict' || released.kind === 'invalid-part') return released;
        return { kind: 'done', version: release.version, conflicts, warnings: ['The copy was not released'] };
    }

    /** A copy taken again: its edits merged over the newer release, against the release it was taken from */
    private async merge(
        top: Planned,
        copy: UiPart,
        library: LibraryAccess
    ): Promise<{ kind: 'merged'; unchanged: boolean; version: string; revision: number; conflicts: readonly UiBuildError[] } | Exclude<TakeLibraryPartResult, { kind: 'taken' }>> {
        const stamp = (copy.body as unknown as JsonObject)[VERSION_KEY];
        const baseVersion = parsePartReference(isJsonObject(stamp) ? stamp['base'] : undefined)?.range;
        const version = isJsonObject(stamp) && typeof stamp['version'] === 'string' ? stamp['version'] : top.release.version;
        if (baseVersion === top.release.version) return { kind: 'merged', unchanged: true, version, revision: copy.revision, conflicts: [] };
        const base = baseVersion === undefined ? undefined : await library.releases.at(top.release.kind, top.release.id, baseVersion);
        if (base === undefined) return { kind: 'not-found', reason: `The library no longer has the release the copy was taken from (${String(baseVersion)})` };
        const { merged, conflicts } = mergeDerived(base.body as unknown as LibraryJsonObject, top.release.body as unknown as LibraryJsonObject, copy.body as unknown as LibraryJsonObject);
        const written = await this.writePart.execute({ kind: top.release.kind, name: top.name, body: merged as unknown as UiPartBodies[PartKind], expectedRevision: copy.revision });
        if (written.kind === 'written') return { kind: 'merged', unchanged: false, version, revision: written.revision, conflicts: conflicts as unknown as UiBuildError[] };
        if (written.kind === 'conflict') return written;
        if (written.kind === 'invalid') return { kind: 'invalid-part', errors: written.errors };
        return { kind: 'not-found', reason: 'The copy is gone' };
    }
}

/** The library address a copy's release was derived from, without its version */
function copiedFrom(part: UiPart): string | undefined {
    const stamp = (part.body as unknown as JsonObject)[VERSION_KEY];
    const reference = parsePartReference(isJsonObject(stamp) ? stamp['base'] : undefined);
    return reference?.address === undefined ? undefined : reference.target;
}
