import { randomUUID } from 'node:crypto';
import { PART_BODY_PROBLEM, createUiPart, nestedNameProblem, isPartBody, partInputProblem, partNameProblem, renameUiPart, reviseUiPart } from '../domain/UiPart.js';
import { PART_ID_PROBLEM, PART_ID_TAKEN } from '../application/ports/UiPartRepository.js';
import { isJsonObject } from '../domain/JsonValue.js';
import { isRevisionCurrent } from '../domain/revision.js';
import { releasedBodyOf } from '../domain/releasedBody.js';
import type { CreateUiPartInput, CreateUiPartResult, CreateUiPartsResult, UiPartDeleteResult, UiPartRenameResult, UiPartRepository, UiPartRewrite, UiPartSummary, UiPartWriteAllResult, UiPartWriteInput, UiPartWriteResult } from '../application/ports/UiPartRepository.js';
import type { PartKind } from '../domain/partName.js';
import type { UiPart, UiPartBodies } from '../domain/UiPart.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface InMemoryUiPartRepositoryOptions {
    readonly newId?: () => string;
    readonly now?: () => Date;
    /** The owner's workspace id, as a stored owner's repository has it */
    readonly ownerId?: string;
}

/**
 * `UiPartRepository` in memory, for use-case tests. Bodies are copied in and out (`structuredClone`, which keeps key
 * order), so a caller cannot change a stored part. Its results match the file adapter's (`partRepository.contract.test.ts`)
 */
export class InMemoryUiPartRepository implements UiPartRepository {
    private readonly parts = new Map<string, UiPart>();
    private readonly names = new Map<PartKind, Map<string, string>>();
    /** The content of every version a part was released at, by `<kind>/<id>/<version>` */
    private readonly releases = new Map<string, unknown>();
    private readonly newId: () => string;
    private readonly now: () => Date;
    readonly ownerId: string | undefined;

    constructor(options: InMemoryUiPartRepositoryOptions = {}) {
        this.newId = options.newId ?? randomUUID;
        this.now = options.now ?? (() => new Date());
        this.ownerId = options.ownerId;
    }

    async create<K extends PartKind>(input: CreateUiPartInput<K>): Promise<CreateUiPartResult<K>> {
        const problem = partInputProblem(input.kind, input.name, input.body);
        if (problem !== undefined) return { kind: 'invalid', reason: problem };
        const names = this.namesOf(input.kind);
        if (names.has(input.name)) return { kind: 'duplicate-name' };
        const nested = nestedNameProblem(input.name, names.keys());
        if (nested !== undefined) return { kind: 'invalid', reason: nested };
        if (input.id !== undefined && !UUID.test(input.id)) return { kind: 'invalid', reason: PART_ID_PROBLEM };
        if (input.id !== undefined && this.parts.has(input.id.toLowerCase())) return { kind: 'invalid', reason: PART_ID_TAKEN };
        const part = createUiPart({ id: input.id?.toLowerCase() ?? this.newId(), kind: input.kind, name: input.name, body: structuredClone(input.body), now: this.now() });
        this.keep(part as UiPart);
        names.set(part.name, part.id);
        return { kind: 'created', part: structuredClone(part) };
    }

    async createAll(inputs: readonly CreateUiPartInput<PartKind>[]): Promise<CreateUiPartsResult> {
        const names = new Set<string>();
        for (const input of inputs) {
            const problem = partInputProblem(input.kind, input.name, input.body);
            if (problem !== undefined) return { kind: 'invalid', reason: problem };
            if (this.namesOf(input.kind).has(input.name) || names.has(`${input.kind}/${input.name}`)) return { kind: 'duplicate-name', part: { kind: input.kind, name: input.name } };
            if (input.id !== undefined && (!UUID.test(input.id) || this.parts.has(input.id.toLowerCase()))) return { kind: 'invalid', reason: UUID.test(input.id) ? PART_ID_TAKEN : PART_ID_PROBLEM };
            names.add(`${input.kind}/${input.name}`);
        }
        const parts: UiPart[] = [];
        for (const input of inputs) {
            const created = await this.create(input);
            if (created.kind === 'created') parts.push(created.part);
        }
        return { kind: 'created', parts };
    }

    async findByName<K extends PartKind>(kind: K, name: string): Promise<UiPart<K> | undefined> {
        const part = this.byName(kind, name);
        return part === undefined ? undefined : (structuredClone(part) as UiPart<K>);
    }

    async readEach<K extends PartKind>(kind: K, visit: (name: string, body: UiPartBodies[K]) => void): Promise<void> {
        for (const { name } of await this.list(kind)) {
            const part = await this.findByName(kind, name);
            if (part !== undefined) visit(name, part.body);
        }
    }

    async released<K extends PartKind>(kind: K, id: string, version: string): Promise<UiPartBodies[K] | undefined> {
        const body = this.releases.get(`${kind}/${id}/${version}`);
        return body === undefined ? undefined : (structuredClone(body) as UiPartBodies[K]);
    }

    async findById<K extends PartKind>(kind: K, id: string): Promise<UiPart<K> | undefined> {
        const part = this.parts.get(id);
        return part === undefined || part.kind !== kind ? undefined : (structuredClone(part) as UiPart<K>);
    }

    async list(kind: PartKind): Promise<readonly UiPartSummary[]> {
        return [...this.namesOf(kind).keys()]
            .sort()
            .map((name) => this.byName(kind, name) as UiPart)
            .map(({ id, name, revision, updatedAt }) => ({ id, kind, name, revision, updatedAt }));
    }

    async write<K extends PartKind>(kind: K, name: string, body: UiPartBodies[K], expectedRevision: number): Promise<UiPartWriteResult> {
        if (!isPartBody(body)) return { kind: 'invalid', reason: PART_BODY_PROBLEM };
        const part = this.byName(kind, name);
        if (part === undefined) return { kind: 'not-found' };
        if (!isRevisionCurrent(part.revision, expectedRevision)) return { kind: 'conflict', currentRevision: part.revision };
        const written = reviseUiPart(part, structuredClone(body), this.now());
        this.keep(written as UiPart);
        return { kind: 'written', revision: written.revision };
    }

    async writeAll(inputs: readonly UiPartWriteInput[]): Promise<UiPartWriteAllResult> {
        const names = new Set<string>();
        for (const input of inputs) {
            const part = { kind: input.kind, name: input.name };
            const problem = partInputProblem(input.kind, input.name, input.body);
            if (problem !== undefined) return { kind: 'invalid', reason: problem };
            if (names.has(`${input.kind}/${input.name}`)) return { kind: 'duplicate-name', part };
            names.add(`${input.kind}/${input.name}`);
            const found = this.byName(input.kind, input.name);
            if (input.expectedRevision === undefined && found !== undefined) return { kind: 'duplicate-name', part };
            if (input.expectedRevision !== undefined && found === undefined) return { kind: 'not-found', part };
            if (input.expectedRevision !== undefined && found !== undefined && !isRevisionCurrent(found.revision, input.expectedRevision)) return { kind: 'conflict', part, currentRevision: found.revision };
        }
        const revisions: number[] = [];
        for (const input of inputs) {
            if (input.expectedRevision === undefined) {
                const created = await this.create({ kind: input.kind, name: input.name, body: input.body });
                if (created.kind !== 'created') return created.kind === 'invalid' ? created : { kind: 'duplicate-name', part: { kind: input.kind, name: input.name } };
                revisions.push(created.part.revision);
            } else {
                const written = await this.write(input.kind, input.name, input.body, input.expectedRevision);
                if (written.kind !== 'written') return written.kind === 'invalid' ? written : written.kind === 'conflict' ? { ...written, part: { kind: input.kind, name: input.name } } : { kind: 'not-found', part: { kind: input.kind, name: input.name } };
                revisions.push(written.revision);
            }
        }
        return { kind: 'written', revisions };
    }

    async delete(kind: PartKind, name: string, expectedRevision: number): Promise<UiPartDeleteResult> {
        const part = this.byName(kind, name);
        if (part === undefined) return { kind: 'not-found' };
        if (!isRevisionCurrent(part.revision, expectedRevision)) return { kind: 'conflict', currentRevision: part.revision };
        this.parts.delete(part.id);
        this.namesOf(kind).delete(name);
        return { kind: 'deleted' };
    }

    async rename(kind: PartKind, from: string, to: string, rewrites: readonly UiPartRewrite[] = []): Promise<UiPartRenameResult> {
        const problem = partNameProblem(to);
        if (problem !== undefined) return { kind: 'invalid', reason: problem };
        if (rewrites.some((rewrite) => !isPartBody(rewrite.body))) return { kind: 'invalid', reason: PART_BODY_PROBLEM };
        const part = this.byName(kind, from);
        if (part === undefined) return { kind: 'not-found' };
        const names = this.namesOf(kind);
        if (names.has(to)) return { kind: 'duplicate-name' };
        const nested = nestedNameProblem(to, [...names.keys()].filter((name) => name !== from));
        if (nested !== undefined) return { kind: 'invalid', reason: nested };
        const now = this.now();
        let body = part.body;
        const revised: UiPart[] = [];
        for (const rewrite of rewrites) {
            const self = rewrite.kind === kind && rewrite.name === from;
            const current = this.byName(rewrite.kind, rewrite.name);
            if (current === undefined || !isRevisionCurrent(current.revision, rewrite.expectedRevision)) {
                return { kind: 'conflict', part: { kind: rewrite.kind, name: rewrite.name }, currentRevision: current?.revision ?? 0 };
            }
            if (self) body = structuredClone(rewrite.body) as UiPart['body'];
            else revised.push(reviseUiPart(current, structuredClone(rewrite.body) as UiPart['body'], now));
        }
        const renamed = renameUiPart({ ...part, body }, to, now);
        for (const written of [renamed, ...revised]) this.keep(written);
        names.delete(from);
        names.set(to, renamed.id);
        return { kind: 'renamed', revision: renamed.revision, rewritten: revised.map(({ kind: of, name, revision }) => ({ kind: of, name, revision })) };
    }

    private namesOf(kind: PartKind): Map<string, string> {
        let names = this.names.get(kind);
        if (names === undefined) {
            names = new Map();
            this.names.set(kind, names);
        }
        return names;
    }

    private byName(kind: PartKind, name: string): UiPart | undefined {
        const id = this.namesOf(kind).get(name);
        return id === undefined ? undefined : this.parts.get(id);
    }

    private keep(part: UiPart): void {
        this.parts.set(part.id, part);
        const released = isJsonObject(part.body) ? releasedBodyOf(part.kind, part.id, part.name, part.body) : undefined;
        const key = released === undefined ? undefined : `${part.kind}/${part.id}/${released.version}`;
        if (released !== undefined && key !== undefined && !this.releases.has(key)) this.releases.set(key, structuredClone(released.body));
    }
}
