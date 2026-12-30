import { randomUUID } from 'node:crypto';
import { isReported, report } from '@punyts/core';
import type { Change, JsonValue as SyncValue } from '@punyts/state-sync';
import type { Authority, WriteOutcome } from '@punyts/state-sync/authority';
import { partContent, partHash, VERSION_KEY, versionProblems } from '@punyts/stateui-app/core';
import type { JsonObject as LibraryJsonObject } from '@punyts/stateui-app/core';
import { installSeed, seedNamespaceProblem, SeedReleaseError } from '../../../index.js';
import type { Seed, SeedInstall, SeedNamespace, SeedTarget } from '../../../index.js';
import type { PartNode } from '../../application/ports/PartNode.js';
import { PART_ID_PROBLEM, PART_ID_TAKEN, PartsUnavailableError } from '../../application/ports/UiPartRepository.js';
import type {
    CreateUiPartInput,
    CreateUiPartResult,
    CreateUiPartsResult,
    UiPartDeleteResult,
    UiPartRenameResult,
    UiPartRepository,
    UiPartRewrite,
    UiPartRewritten,
    UiPartSummary,
    UiPartWriteAllResult,
    UiPartWriteInput,
    UiPartWriteResult
} from '../../application/ports/UiPartRepository.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import { PART_KEY, PART_KEY_PROBLEM, partBodyOf, partHeaderOf, partState } from '../../domain/PartNamespace.js';
import type { PartHeader, PartIndexEntry } from '../../domain/PartNamespace.js';
import type { PartKind } from '../../domain/partName.js';
import { OWNER_IDS, PART_KEYS, partStateAddress } from '../../domain/StateAddress.js';
import type { OwnerNames } from '../../domain/StateAddress.js';
import { SeedPartError, starterId } from '../../domain/starterId.js';
import type { SeedInstallOptions } from '../../domain/starterId.js';
import { LINKED_PART_PROBLEM, partLinkOf } from '../../domain/partLink.js';
import { releasedBodyOf } from '../../domain/releasedBody.js';
import { nestedNameProblem, partInputProblem } from '../../domain/UiPart.js';
import type { LinkedReleases, PackLicences, ReleasedBodies } from '../../application/ports/ReleasedBodies.js';
import type { UiPart, UiPartBodies } from '../../domain/UiPart.js';
import type { PartNamespaces } from './PartNamespaces.js';
import { STALE_PART } from './PartNamespaces.js';

/** The category of the part store's reports: a part read, created, written, deleted or renamed, by kind, id and revision */
const STORAGE_CATEGORY = 'statenet.storage';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Why a seeded part's release stamp is refused, or undefined: statenet's `checkRelease` for an install. A seed keeps
 * `@version` without its revision (the install stamps the revision it lands at), so it is checked at a revision, and
 * its hash must name the content the seed holds, or the release would name another body
 */
export function seedReleaseProblem(namespace: SeedNamespace): string | undefined {
    const header = partHeaderOf(namespace.state);
    if (header === undefined) return 'is not a part';
    const kind = header.kind;
    const body = partBodyOf(kind, namespace.state as JsonObject);
    const stamp = body[VERSION_KEY];
    if (stamp === undefined) return undefined;
    if (!isJsonObject(stamp)) return `has a ${VERSION_KEY} that is not a release's`;
    const installed = { ...body, [VERSION_KEY]: { ...stamp, revision: 1 } } as unknown as LibraryJsonObject;
    const problems = versionProblems(installed, kind);
    if (problems.length > 0) return `has a release that is not valid: ${problems.map((problem) => problem.message).join('; ')}`;
    const base = typeof stamp['base'] === 'string' ? stamp['base'] : undefined;
    if (partHash(kind, partContent(installed), base) !== stamp['hash']) return 'has a release whose hash is not that of its content';
    return undefined;
}

/** What a part change refused as held elsewhere tells the caller: no address, since an address names an owner */
const HELD_ELSEWHERE = 'The part is held elsewhere (by a device or another server); try again';

export interface StatenetPartRepositoryOptions {
    readonly newId: () => string;
    readonly now: () => Date;
    readonly owners?: OwnerNames;
    /**
     * The models datasets are checked with (`DatasetModels`): each model a dataset write names is read before the write
     * is ordered, since the dataset's authority checks synchronously and refuses a model it has not read
     */
    readonly models?: ModelReads;
    /** Where the owner's released bodies are kept, read by `released` */
    readonly releases?: ReleasedBodies;
    /** Reads the library release a linked part follows; without it a link reads as its stored body */
    readonly links?: LinkedReleases;
    /** The packs the owner holds: a link taken through a leased pack resolves only while it is held */
    readonly licences?: PackLicences;
}

/** What the part store needs of the datasets' models */
export interface ModelReads {
    /** Reads a model, or takes `body` as it, when the same step writes it */
    prepare(model: string, body?: unknown): Promise<void>;
    /** Drops a model taken from a step that did not land */
    forget(model: string): void;
    /** Reads a model from the stored parts again, for records its fields as read before refuse */
    refresh(model: string): Promise<void>;
    /** Why a dataset's body leaves its records invalid against its model, read by `prepare` */
    recordsProblem(dataset: string, body: unknown): string | undefined;
    /**
     * A dataset's body with the time stamps its new records lack (those not in `before`), by the model `prepare` read:
     * the dataset's authority never adjusts the part store's write, so it stamps what it adds
     */
    stampAdded?(body: unknown, before: unknown): unknown;
}

/** A part a step writes, for the models its datasets name */
interface Written {
    readonly kind: PartKind;
    readonly name: string;
    readonly body: unknown;
}

/** One namespace of a step over several: the revision it was read at, and the state it is replaced with */
interface BatchStep {
    readonly address: string;
    readonly read: number;
    /** The namespace must still hold no part: a part is made there */
    readonly empty?: boolean;
    readonly state: JsonObject;
}

/**
 * The owner's parts as state (docs/design/statenet-patterns.md, "Where parts are kept"; statenet-write-token.md): each
 * part is the namespace at `<owner>/<key>/<name>`, whose state is `@part` and the body, and its revision is the
 * namespace's. A create, write or delete is one change to the owner's authority, a replace of the namespace's state
 * made from the revision the caller read (a delete replaces it with nothing), saved before it returns, so what reads
 * the stored parts (a read model) sees it; a change applied but not saved throws `PartsUnavailableError`. A rename, and
 * parts made together (`createAll`), take a write token over the owner's namespaces the step touches, check each is
 * still at the revision it was read at, order a replace of each and return the token, so the step lands as one batch.
 * Lists and ids are read from the index the node derives (`<owner>/system/parts`)
 */
export class StatenetPartRepository implements UiPartRepository {
    private readonly owners: OwnerNames;

    constructor(
        private readonly node: PartNode,
        private readonly namespaces: PartNamespaces,
        readonly ownerId: string,
        private readonly options: StatenetPartRepositoryOptions
    ) {
        this.owners = options.owners ?? OWNER_IDS;
    }

    async create<K extends PartKind>(input: CreateUiPartInput<K>): Promise<CreateUiPartResult<K>> {
        const problem = partInputProblem(input.kind, input.name, input.body) ?? keyProblem(input.body);
        if (problem !== undefined) return { kind: 'invalid', reason: problem };
        if (input.id !== undefined) {
            if (!UUID.test(input.id)) return { kind: 'invalid', reason: PART_ID_PROBLEM };
            if ((await this.index()).has(input.id)) return { kind: 'invalid', reason: PART_ID_TAKEN };
        }
        const address = this.address(input.kind, input.name);
        const authority = await this.node.authority(address);
        if (partHeaderOf(authority.state()) !== undefined) return { kind: 'duplicate-name' };
        const nested = await this.nestingProblem(input.kind, input.name);
        if (nested !== undefined) return { kind: 'invalid', reason: nested };
        const now = this.options.now();
        const header: PartHeader = { id: input.id ?? this.options.newId(), kind: input.kind, createdAt: now.toISOString() };
        const prepared = await this.prepareModels([input]);
        if (prepared.problem !== undefined) return { kind: 'invalid', reason: prepared.problem };
        const outcome = await this.replace(address, partState(header, input.body), authority.revision());
        if (outcome.result === 'rejected') return outcome.reason === STALE_PART ? { kind: 'duplicate-name' } : { kind: 'invalid', reason: outcome.reason };
        const revision = revisionOf(outcome, authority);
        await this.saved(authority, revision);
        report(STORAGE_CATEGORY, 'Part created', { kind: input.kind, id: header.id, revision });
        return { kind: 'created', part: await this.withLink({ id: header.id, kind: input.kind, name: input.name, revision, body: input.body, createdAt: now, updatedAt: now }) };
    }

    async createAll(inputs: readonly CreateUiPartInput<PartKind>[]): Promise<CreateUiPartsResult> {
        const index = await this.index();
        const ids = new Set<string>();
        const addresses = new Set<string>();
        for (const input of inputs) {
            const problem = partInputProblem(input.kind, input.name, input.body) ?? keyProblem(input.body);
            if (problem !== undefined) return { kind: 'invalid', reason: problem };
            if (input.id !== undefined && !UUID.test(input.id)) return { kind: 'invalid', reason: PART_ID_PROBLEM };
            if (input.id !== undefined && (index.has(input.id) || ids.has(input.id))) return { kind: 'invalid', reason: PART_ID_TAKEN };
            if (input.id !== undefined) ids.add(input.id);
            const address = this.address(input.kind, input.name);
            if (addresses.has(address)) return { kind: 'duplicate-name', part: { kind: input.kind, name: input.name } };
            addresses.add(address);
        }
        for (const input of inputs) {
            const others = inputs.filter((other) => PART_KEYS[other.kind] === PART_KEYS[input.kind]).map((other) => other.name);
            const nested = await this.nestingProblem(input.kind, input.name, others);
            if (nested !== undefined) return { kind: 'invalid', reason: nested };
        }
        if (inputs.length === 0) return { kind: 'created', parts: [] };
        const now = this.options.now();
        const steps: BatchStep[] = [];
        const made: Array<{ input: CreateUiPartInput<PartKind>; header: PartHeader; address: string }> = [];
        for (const input of inputs) {
            const address = this.address(input.kind, input.name);
            const authority = await this.node.authority(address);
            if (partHeaderOf(authority.state()) !== undefined) return { kind: 'duplicate-name', part: { kind: input.kind, name: input.name } };
            const header: PartHeader = { id: input.id ?? this.options.newId(), kind: input.kind, createdAt: now.toISOString() };
            steps.push({ address, read: authority.revision(), empty: true, state: partState(header, input.body) });
            made.push({ input, header, address });
        }
        const { forget, problem: invalid } = await this.prepareModels(inputs);
        if (invalid !== undefined) {
            forget();
            return { kind: 'invalid', reason: invalid };
        }
        const moved = await this.batch(steps).catch((error: unknown) => {
            forget();
            throw error;
        });
        if (moved !== undefined) {
            forget();
            const input = (made.find((entry) => entry.address === moved.address) as (typeof made)[number]).input;
            return { kind: 'duplicate-name', part: { kind: input.kind, name: input.name } };
        }
        const parts: UiPart[] = [];
        for (const { input, header, address } of made) {
            const revision = (await this.node.authority(address)).revision();
            parts.push(await this.withLink({ id: header.id, kind: input.kind, name: input.name, revision, body: input.body, createdAt: now, updatedAt: now } as UiPart));
        }
        report(STORAGE_CATEGORY, 'Parts created together', { count: parts.length });
        return { kind: 'created', parts };
    }

    async findByName<K extends PartKind>(kind: K, name: string): Promise<UiPart<K> | undefined> {
        if (partInputProblem(kind, name, {}) !== undefined) return undefined;
        const authority = await this.node.authority(this.address(kind, name));
        return this.partOf(kind, name, authority);
    }

    async released<K extends PartKind>(kind: K, id: string, version: string): Promise<UiPartBodies[K] | undefined> {
        const releases = this.options.releases;
        if (releases === undefined) return undefined;
        // the node may still be keeping a release that just landed
        await this.namespaces.settled();
        const [found] = await releases.bodies(this.ownerId, [{ kind, id, version }]);
        return found === undefined ? undefined : (found.body as unknown as UiPartBodies[K]);
    }

    /**
     * Reads each part of a kind from the state open here, or else as stored, without opening it: a linked part reads as
     * `findByName` reads it. Sixteen at a time
     */
    async readEach<K extends PartKind>(kind: K, visit: (name: string, body: UiPartBodies[K]) => void): Promise<void> {
        const names = [...(await this.index()).values()].filter((entry) => entry.kind === kind).map((entry) => entry.name);
        const next = async (): Promise<void> => {
            for (let name = names.pop(); name !== undefined; name = names.pop()) {
                const state = await this.namespaces.peek(this.address(kind, name));
                if (partHeaderOf(state)?.kind !== kind) continue;
                const body = partBodyOf(kind, state as JsonObject) as unknown as UiPartBodies[K];
                if (partLinkOf(body) === undefined) {
                    visit(name, body);
                    continue;
                }
                const linked = await this.findByName(kind, name);
                if (linked !== undefined) visit(name, linked.body);
            }
        };
        await Promise.all(Array.from({ length: 16 }, next));
    }

    async findById<K extends PartKind>(kind: K, id: string): Promise<UiPart<K> | undefined> {
        const entry = (await this.index()).get(id);
        if (entry === undefined || entry.kind !== kind) return undefined;
        const part = await this.findByName(kind, entry.name);
        return part?.id === id ? part : undefined;
    }

    async list(kind: PartKind): Promise<readonly UiPartSummary[]> {
        const summaries: UiPartSummary[] = [];
        for (const [id, entry] of await this.index()) {
            if (entry.kind === kind) summaries.push({ id, kind, name: entry.name, revision: entry.revision, updatedAt: new Date(entry.updatedAt) });
        }
        return summaries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }

    async write<K extends PartKind>(kind: K, name: string, body: UiPartBodies[K], expectedRevision: number): Promise<UiPartWriteResult> {
        const problem = partInputProblem(kind, name, body) ?? keyProblem(body);
        if (problem !== undefined) return { kind: 'invalid', reason: problem };
        const address = this.address(kind, name);
        const authority = await this.node.authority(address);
        const header = partHeaderOf(authority.state());
        if (header === undefined || header.kind !== kind) return { kind: 'not-found' };
        if (authority.revision() !== expectedRevision) {
            report(STORAGE_CATEGORY, 'Part write refused: an older revision', { kind, id: header.id, revision: authority.revision(), expectedRevision });
            return { kind: 'conflict', currentRevision: authority.revision() };
        }
        const prepared = await this.prepareModels([{ kind, name, body }]);
        if (prepared.problem !== undefined) return { kind: 'invalid', reason: prepared.problem };
        const outcome = await this.replace(address, partState(header, body), expectedRevision);
        if (outcome.result === 'rejected') {
            return outcome.reason === STALE_PART ? { kind: 'conflict', currentRevision: authority.revision() } : { kind: 'invalid', reason: outcome.reason };
        }
        const revision = revisionOf(outcome, authority);
        await this.saved(authority, revision);
        report(STORAGE_CATEGORY, 'Part written', { kind, id: header.id, revision });
        return { kind: 'written', revision };
    }

    async writeAll(inputs: readonly UiPartWriteInput[]): Promise<UiPartWriteAllResult> {
        const addresses = new Set<string>();
        for (const input of inputs) {
            const problem = partInputProblem(input.kind, input.name, input.body) ?? keyProblem(input.body);
            if (problem !== undefined) return { kind: 'invalid', reason: problem };
            const address = this.address(input.kind, input.name);
            if (addresses.has(address)) return { kind: 'duplicate-name', part: { kind: input.kind, name: input.name } };
            addresses.add(address);
        }
        if (inputs.length === 0) return { kind: 'written', revisions: [] };
        // one part is one change, whose refusal keeps its reason (a quota); a batch refused loses it
        if (inputs.length === 1) return this.writeOne(inputs[0] as UiPartWriteInput);
        const now = this.options.now();
        const steps: BatchStep[] = [];
        for (const input of inputs) {
            const part = { kind: input.kind, name: input.name };
            const address = this.address(input.kind, input.name);
            const authority = await this.node.authority(address);
            const found = partHeaderOf(authority.state());
            if (input.expectedRevision === undefined) {
                if (found !== undefined) return { kind: 'duplicate-name', part };
                const others = inputs.filter((other) => other !== input && other.expectedRevision === undefined && PART_KEYS[other.kind] === PART_KEYS[input.kind]).map((other) => other.name);
                const nested = await this.nestingProblem(input.kind, input.name, others);
                if (nested !== undefined) return { kind: 'invalid', reason: nested };
            } else {
                if (found === undefined || found.kind !== input.kind) return { kind: 'not-found', part };
                if (authority.revision() !== input.expectedRevision) return { kind: 'conflict', part, currentRevision: authority.revision() };
            }
            const header: PartHeader = found ?? { id: this.options.newId(), kind: input.kind, createdAt: now.toISOString() };
            steps.push({ address, read: authority.revision(), empty: input.expectedRevision === undefined, state: partState(header, input.body) });
        }
        const { forget, problem: invalid } = await this.prepareModels(inputs);
        if (invalid !== undefined) {
            forget();
            return { kind: 'invalid', reason: invalid };
        }
        const moved = await this.batch(steps).catch((error: unknown) => {
            forget();
            throw error;
        });
        if (moved !== undefined) {
            forget();
            const input = inputs[steps.findIndex((step) => step.address === moved.address)] as UiPartWriteInput;
            const part = { kind: input.kind, name: input.name };
            return input.expectedRevision === undefined ? { kind: 'duplicate-name', part } : { kind: 'conflict', part, currentRevision: moved.revision };
        }
        const revisions: number[] = [];
        for (const step of steps) revisions.push((await this.node.authority(step.address)).revision());
        report(STORAGE_CATEGORY, 'Parts written together', { count: steps.length });
        return { kind: 'written', revisions };
    }

    private async writeOne(input: UiPartWriteInput): Promise<UiPartWriteAllResult> {
        const part = { kind: input.kind, name: input.name };
        if (input.expectedRevision === undefined) {
            const created = await this.create({ kind: input.kind, name: input.name, body: input.body });
            return created.kind === 'created' ? { kind: 'written', revisions: [created.part.revision] } : created.kind === 'invalid' ? created : { kind: 'duplicate-name', part };
        }
        const written = await this.write(input.kind, input.name, input.body, input.expectedRevision);
        if (written.kind === 'written') return { kind: 'written', revisions: [written.revision] };
        return written.kind === 'invalid' ? written : written.kind === 'conflict' ? { kind: 'conflict', part, currentRevision: written.currentRevision } : { kind: 'not-found', part };
    }

    /**
     * Installs a seed (docs/design/statenet-seed.md, "Seeds") when the owner has no part at all. An owner that holds a
     * part is answered `present` before the seed is read (`load`), so a seed costs nothing once installed, unless
     * `update` says the owner is the seed's own: then the seed is read on every call and the namespaces that differ from
     * it are replaced. Every namespace must be a part whose `@part` names the kind its key keeps, with the starter id of
     * its kind and name (`starterId`) and a body the part rules take; the models of its datasets are read first and their
     * records checked; then statenet's install checks each release (`checkRelease`: `seedReleaseProblem`) and orders it
     * through the owner's node as one batch. The index is derived from what lands. A seed that is not valid throws
     * `SeedPartError` and installs nothing
     */
    async installSeed(load: () => Promise<Seed>, options: SeedInstallOptions = {}): Promise<SeedInstall> {
        if (options.update !== true && options.alongside !== true && (await this.index()).size > 0) return { result: 'present' };
        const seed = await load();
        const written: Written[] = [];
        for (const namespace of seed) {
            const seedProblem = seedNamespaceProblem(namespace);
            if (seedProblem !== undefined) throw new SeedPartError(`The seed namespace ${seedProblem}`);
            const [key, name, ...rest] = namespace.path.split('/');
            const header = partHeaderOf(namespace.state);
            if (header === undefined || rest.length > 0 || name === undefined || PART_KEYS[header.kind] !== key) throw new SeedPartError(`The seed namespace ${namespace.path} is not a part`);
            if (header.id !== starterId(`${header.kind}/${name}`)) throw new SeedPartError(`The seed part ${namespace.path} does not have the starter id of its kind and name`);
            const body = partBodyOf(header.kind, namespace.state as JsonObject);
            const problem = partInputProblem(header.kind, name, body);
            if (problem !== undefined) throw new SeedPartError(`The seed part ${namespace.path} is not valid: ${problem}`);
            written.push({ kind: header.kind, name, body });
        }
        const { forget, problem } = await this.prepareModels(written);
        if (problem !== undefined) {
            forget();
            throw new SeedPartError(`The seed holds records its models refuse: ${problem}`);
        }
        // statenet's install checks each release (`seedReleaseProblem`), and again, under its write token, that none of
        // the seed's namespaces was ever written, unless the owner is the seed's own (update)
        // a seed owner's own seed (update) also empties the parts it no longer holds
        const target: SeedTarget = { owner: this.owners.of(this.ownerId), take: (scope) => this.node.take(scope), ...(options.update === true && { partAddresses: () => this.namespaces.partAddresses() }) };
        const installed = await installSeed(seed, target, { checkRelease: seedReleaseProblem, update: options.update === true }).catch((error: unknown) => {
            forget();
            throw error instanceof SeedReleaseError ? new SeedPartError(error.message) : error;
        });
        if (installed.result === 'present') forget();
        // every release of the seed is kept, those that landed before the store kept releases too
        await this.namespaces.keepReleases(seed.flatMap((namespace) => {
            const header = partHeaderOf(namespace.state) as PartHeader;
            const released = releasedBodyOf(header.kind, header.id, namespace.path.split('/')[1] as string, partBodyOf(header.kind, namespace.state as JsonObject));
            return released === undefined ? [] : [released];
        }));
        await this.namespaces.settled();
        return installed;
    }

    async delete(kind: PartKind, name: string, expectedRevision: number): Promise<UiPartDeleteResult> {
        if (partInputProblem(kind, name, {}) !== undefined) return { kind: 'not-found' };
        const address = this.address(kind, name);
        const authority = await this.node.authority(address);
        const header = partHeaderOf(authority.state());
        if (header === undefined || header.kind !== kind) return { kind: 'not-found' };
        if (authority.revision() !== expectedRevision) return { kind: 'conflict', currentRevision: authority.revision() };
        const outcome = await this.replace(address, {}, expectedRevision);
        if (outcome.result === 'rejected') return { kind: 'conflict', currentRevision: authority.revision() };
        await this.saved(authority, revisionOf(outcome, authority));
        report(STORAGE_CATEGORY, 'Part deleted', { kind, id: header.id, revision: expectedRevision });
        return { kind: 'deleted' };
    }

    async rename(kind: PartKind, from: string, to: string, rewrites: readonly UiPartRewrite[] = []): Promise<UiPartRenameResult> {
        const problem = partInputProblem(kind, to, {});
        if (problem !== undefined) return { kind: 'invalid', reason: problem };
        for (const rewrite of rewrites) {
            const invalid = partInputProblem(rewrite.kind, rewrite.name, rewrite.body) ?? keyProblem(rewrite.body);
            if (invalid !== undefined) return { kind: 'invalid', reason: invalid };
        }
        const source = this.address(kind, from);
        const target = this.address(kind, to);
        const renamed = await this.node.authority(source);
        const header = partHeaderOf(renamed.state());
        if (header === undefined || header.kind !== kind) return { kind: 'not-found' };
        const targetAuthority = source === target ? renamed : await this.node.authority(target);
        if (source !== target && partHeaderOf(targetAuthority.state()) !== undefined) return { kind: 'duplicate-name' };
        const nested = await this.nestingProblem(kind, to, [], from);
        if (nested !== undefined) return { kind: 'invalid', reason: nested };
        // each rewritten part as read now; one that moved since the rename read it is a conflict, and nothing is written
        const read: Array<{ rewrite: UiPartRewrite; address: string; header: PartHeader; revision: number }> = [];
        for (const rewrite of rewrites) {
            const address = this.address(rewrite.kind, rewrite.name);
            const authority = await this.node.authority(address);
            const found = partHeaderOf(authority.state());
            if (found === undefined || found.kind !== rewrite.kind) return { kind: 'conflict', part: { kind: rewrite.kind, name: rewrite.name }, currentRevision: 0 };
            if (authority.revision() !== rewrite.expectedRevision) return { kind: 'conflict', part: { kind: rewrite.kind, name: rewrite.name }, currentRevision: authority.revision() };
            // a linked part's stored body is its link: a rewrite would write the release over it
            if (partLinkOf(partBodyOf(found.kind, authority.state() as JsonObject)) !== undefined) return { kind: 'invalid', reason: LINKED_PART_PROBLEM };
            read.push({ rewrite, address, header: found, revision: authority.revision() });
        }
        const own = read.find((entry) => entry.address === source);
        // the body keeps its `@version`: its released bodies are kept by the part's id, which the rename keeps
        const moved = own === undefined ? partBodyOf(kind, renamed.state() as JsonObject) : (own.rewrite.body as JsonObject);
        // every change is built before any is ordered: the target first and the emptied source last
        const steps: BatchStep[] = [{ address: target, read: targetAuthority.revision(), empty: source !== target, state: partState(header, moved) }];
        for (const entry of read) {
            if (entry.address !== source) steps.push({ address: entry.address, read: entry.revision, state: partState(entry.header, entry.rewrite.body) });
        }
        if (source !== target) steps.push({ address: source, read: renamed.revision(), state: {} });
        const { forget, problem: invalid } = await this.prepareModels([{ kind, name: to, body: moved }, ...read.filter((entry) => entry.address !== source).map((entry) => entry.rewrite)]);
        if (invalid !== undefined) {
            forget();
            return { kind: 'invalid', reason: invalid };
        }
        const changed = await this.batch(steps).catch((error: unknown) => {
            forget();
            throw error;
        });
        if (changed !== undefined) {
            forget();
            if (changed.address === target && source !== target) return { kind: 'duplicate-name' };
            const entry = read.find((candidate) => candidate.address === changed.address);
            return { kind: 'conflict', part: entry === undefined ? { kind, name: from } : { kind: entry.rewrite.kind, name: entry.rewrite.name }, currentRevision: changed.revision };
        }
        const rewritten: UiPartRewritten[] = [];
        for (const entry of read) {
            if (entry.address === source) continue;
            rewritten.push({ kind: entry.rewrite.kind, name: entry.rewrite.name, revision: (await this.node.authority(entry.address)).revision() });
        }
        const revision = (await this.node.authority(target)).revision();
        report(STORAGE_CATEGORY, 'Part renamed', { kind, id: header.id, revision, rewritten: rewritten.length });
        return { kind: 'renamed', revision, rewritten };
    }

    /**
     * Reads each model the datasets of a step name before the step is ordered, taking a model the step itself writes
     * from its body; answers what drops those taken from the step, for a step that does not land, and the first dataset
     * whose records the models refuse. A model read before that refuses the records is read again first: another
     * server may have changed it a moment ago (`DatasetModels.refresh`)
     */
    private async prepareModels(parts: readonly Written[]): Promise<{ readonly forget: () => void; readonly problem?: string }> {
        const models = this.options.models;
        if (models === undefined) return { forget: () => undefined };
        const written = new Map(parts.filter((part) => part.kind === 'models').map((part) => [part.name, part.body]));
        const modelOf = (body: unknown): string | undefined => {
            const model = typeof body === 'object' && body !== null ? (body as { model?: unknown }).model : undefined;
            return typeof model === 'string' ? model : undefined;
        };
        const named = new Set(parts.filter((part) => part.kind === 'data').flatMap((part) => modelOf(part.body) ?? []));
        const taken: string[] = [];
        for (const model of named) {
            if (written.has(model)) {
                await models.prepare(model, written.get(model));
                taken.push(model);
            } else {
                await models.prepare(model);
            }
        }
        const forget = (): void => {
            for (const model of taken) models.forget(model);
        };
        for (const part of parts) {
            if (part.kind !== 'data') continue;
            let problem = models.recordsProblem(part.name, part.body);
            const model = modelOf(part.body);
            if (problem !== undefined && model !== undefined && !written.has(model)) {
                await models.refresh(model);
                problem = models.recordsProblem(part.name, part.body);
            }
            if (problem !== undefined) return { forget, problem };
        }
        return { forget };
    }

    private address(kind: PartKind, name: string): string {
        return partStateAddress(this.ownerId, kind, name, this.owners);
    }

    /**
     * Why `name` would lie inside or around another part of its key, or differ from one only in case (`nestedNameProblem`),
     * among the parts the index has, but `except`, and `others`
     */
    private async nestingProblem(kind: PartKind, name: string, others: readonly string[] = [], except?: string): Promise<string | undefined> {
        const key = PART_KEYS[kind];
        const names = [...(await this.index()).values()].filter((entry) => PART_KEYS[entry.kind] === key && entry.name !== except).map((entry) => entry.name);
        return nestedNameProblem(name, [...names, ...others]);
    }

    private async index(): Promise<ReadonlyMap<string, PartIndexEntry>> {
        await this.namespaces.settled();
        return this.namespaces.index();
    }

    /** A part's state with the stamps a dataset's new records lack (docs/design/stateui-hard-ip-gaps.md, G1) */
    private stamped(state: JsonObject, before: unknown): JsonObject {
        const header = partHeaderOf(state);
        const stamp = this.options.models?.stampAdded;
        if (header?.kind !== 'data' || stamp === undefined) return state;
        const previous = partHeaderOf(before)?.kind === 'data' ? partBodyOf('data', before as JsonObject) : undefined;
        return partState(header, stamp.call(this.options.models, partBodyOf('data', state), previous) as UiPartBodies['data']);
    }

    private async replace(address: string, written: JsonObject, base: number): Promise<WriteOutcome> {
        const state = this.stamped(written, (await this.node.authority(address)).state());
        const change: Change = { id: randomUUID(), path: '$', op: 'replace', value: state as SyncValue, base };
        const outcome = await this.node.write(address, change);
        if (outcome.result === 'rejected' && outcome.code === 'unavailable') {
            report(STORAGE_CATEGORY, 'Part change refused: held elsewhere', {});
            throw new PartsUnavailableError(HELD_ELSEWHERE);
        }
        return outcome;
    }

    /**
     * Lands replaces of several of the owner's namespaces as one batch: takes a write token over them, checks each is at
     * the revision it was read at (and still holds no part where one is made), orders each in turn, and returns the
     * token. The first namespace that moved since it was read is returned, with the token given back and nothing
     * ordered; a change that throws while they are ordered is undone in the same token, so nothing lands
     */
    private async batch(steps: readonly BatchStep[]): Promise<{ readonly address: string; readonly revision: number } | undefined> {
        const owner = this.owners.of(this.ownerId);
        const held = await this.node.take([{ prefix: `${owner}/`, pattern: '$', addresses: steps.map((step) => step.address) }]);
        const giveBack = async (): Promise<void> => {
            const end = await held.return();
            if (end.result !== 'returned') {
                report(STORAGE_CATEGORY, 'Part step not saved', { result: end.result, count: steps.length });
                throw new PartsUnavailableError('The part change was not saved; read the parts again and retry');
            }
        };
        for (const step of steps) {
            const revision = held.revision(step.address) ?? -1;
            if (revision !== step.read || (step.empty === true && partHeaderOf(held.state(step.address)) !== undefined)) {
                report(STORAGE_CATEGORY, 'Part step refused: a part moved since it was read', { read: step.read, revision });
                await giveBack();
                return { address: step.address, revision };
            }
        }
        const undo: Array<{ address: string; before: JsonObject }> = [];
        try {
            for (const step of steps) {
                const before = (held.state(step.address) ?? {}) as JsonObject;
                held.order(step.address, { id: randomUUID(), path: '$', op: 'replace', value: this.stamped(step.state, before) as SyncValue });
                undo.unshift({ address: step.address, before });
            }
        } catch (error) {
            for (const { address, before } of undo) held.order(address, { id: randomUUID(), path: '$', op: 'replace', value: before as SyncValue });
            await giveBack();
            throw error;
        }
        await giveBack();
        await this.namespaces.settled();
        return undefined;
    }

    /**
     * Waits for the authority's save of a change at `revision`. A failed save is tried again with the next change, so a
     * change whose save failed is applied but not durable: the caller is told so rather than that it was saved
     */
    private async saved(authority: Authority, revision: number): Promise<void> {
        await authority.flush();
        if (authority.durable() < revision) {
            report(STORAGE_CATEGORY, 'Part change not saved', { revision, durable: authority.durable() });
            throw new PartsUnavailableError('The part change was applied but not saved; read the part again before you retry');
        }
        await this.namespaces.settled();
    }

    private async partOf<K extends PartKind>(kind: K, name: string, authority: Authority): Promise<UiPart<K> | undefined> {
        const state = authority.state() as JsonObject;
        const header = partHeaderOf(state);
        if (header === undefined || header.kind !== kind) return undefined;
        const createdAt = new Date(header.createdAt);
        const entry = (await this.namespaces.index()).get(header.id);
        const updatedAt = entry === undefined ? createdAt : new Date(entry.updatedAt);
        if (isReported(STORAGE_CATEGORY)) report(STORAGE_CATEGORY, 'Part read', { kind, id: header.id, revision: authority.revision() });
        return this.withLink({ id: header.id, kind, name, revision: authority.revision(), body: partBodyOf(kind, state) as unknown as UiPartBodies[K], createdAt, updatedAt });
    }

    /**
     * A part as readers see it: a linked part's body is the library release it reads now, with that release's
     * `@version` at the link's own revision, so assembly, checks and search read an ordinary part; a link with no
     * release in its range keeps its stored body
     */
    private async withLink<K extends PartKind>(part: UiPart<K>): Promise<UiPart<K>> {
        const link = partLinkOf(part.body);
        if (link === undefined) return part;
        const resolved = await this.options.links?.resolve(part.kind, link);
        // a part of a sold or leased pack is read only while the owner holds the pack: a lease that ended reads nothing
        const pack = resolved === undefined ? undefined : await this.options.links?.pricedPackOf?.(resolved);
        const found = pack === undefined || (await this.options.licences?.held(pack.key)) !== undefined ? resolved : undefined;
        const storedLink = part.body as unknown as JsonObject;
        if (found === undefined) return { ...part, link: { name: link.name, range: link.range }, storedLink };
        const stamp: JsonObject = { version: found.version, hash: found.hash, ...(found.base !== undefined && { base: found.base }), revision: part.revision };
        return { ...part, body: { ...found.body, [VERSION_KEY]: stamp } as unknown as UiPartBodies[K], link: { name: link.name, range: link.range, version: found.version }, storedLink };
    }
}

/** The revision a write landed at: the outcome's, or the authority's for one kept as a request */
function revisionOf(outcome: WriteOutcome, authority: Authority): number {
    return outcome.result === 'applied' || outcome.result === 'adjusted' ? outcome.revision : authority.revision();
}

/** The reserved key in a body, which only the namespace's own header may use */
function keyProblem(body: unknown): string | undefined {
    return typeof body === 'object' && body !== null && PART_KEY in body ? PART_KEY_PROBLEM : undefined;
}
