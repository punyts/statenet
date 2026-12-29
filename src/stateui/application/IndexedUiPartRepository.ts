import type { PartKind } from '../domain/partName.js';
import type { UiPart, UiPartBodies } from '../domain/UiPart.js';
import type {
    CreateUiPartInput,
    CreateUiPartResult,
    CreateUiPartsResult,
    UiPartDeleteResult,
    UiPartRenameResult,
    UiPartRepository,
    UiPartRewrite,
    UiPartSummary,
    UiPartWriteAllResult,
    UiPartWriteInput,
    UiPartWriteResult
} from './ports/UiPartRepository.js';
import { UsageIndex } from './UsageIndex.js';
import type { Seed, SeedInstall } from '../../index.js';
import type { SeedInstallOptions } from '../domain/starterId.js';

/** A part that was created, written, renamed (its new name) or deleted, after the usage index took the change */
export type PartChangeListener = (kind: PartKind, name: string) => void;

/**
 * A part repository that keeps a `UsageIndex` in step: the index is built from the stored parts at the first call, and
 * every create, write, rename and delete that succeeds updates it, then tells the listeners (`onChange`). Every change
 * of parts goes through this wrapper
 */
export class IndexedUiPartRepository implements UiPartRepository {
    private building: Promise<UsageIndex> | undefined;
    private readonly listeners = new Set<PartChangeListener>();
    private readonly resyncListeners = new Set<() => void>();

    constructor(
        private readonly inner: UiPartRepository,
        /** What the index reads parts from, when reading them through `inner` costs more (a dataset's records); default `inner` */
        private readonly indexed: UiPartRepository = inner
    ) {}

    get ownerId(): string | undefined {
        return this.inner.ownerId;
    }

    /** The usage index, built from the stored parts at the first call */
    usage(): Promise<UsageIndex> {
        this.building ??= UsageIndex.build(this.indexed).catch((error: unknown) => {
            this.building = undefined;
            throw error;
        });
        return this.building;
    }

    /** Calls `listener` after every change that succeeds; returns the function that stops it. A listener that throws is ignored */
    onChange(listener: PartChangeListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * A change another server made to a part (it shares the storage): the index reads the part again, then the listeners
     * are told, as for a change made here. A part that is gone (deleted, or the old name of a rename) leaves the index
     */
    async changedElsewhere(kind: PartKind, name: string): Promise<void> {
        if (this.building !== undefined) {
            const index = await this.usage();
            const part = await this.indexed.findByName(kind, name);
            if (part === undefined) index.remove(kind, name);
            else index.set(kind, name, part.body);
        }
        this.changed(kind, name);
    }

    /**
     * Installs a seed through the inner storage, which must install seeds (`StatenetPartRepository`); the usage index is
     * built again from what landed
     */
    async installSeed(load: () => Promise<Seed>, options: SeedInstallOptions = {}): Promise<SeedInstall> {
        const inner = this.inner as UiPartRepository & { installSeed?: (load: () => Promise<Seed>, options?: SeedInstallOptions) => Promise<SeedInstall> };
        if (inner.installSeed === undefined) throw new Error('This part storage installs no seeds');
        const installed = await inner.installSeed(load, options);
        if (installed.result !== 'present') this.resync();
        return installed;
    }

    /**
     * Changes made elsewhere may have been missed (or a seed installed parts): the index is built again from storage on
     * its next use, and the listeners of `onResync` are told
     */
    resync(): void {
        this.building = undefined;
        for (const listener of [...this.resyncListeners]) {
            try {
                listener();
            } catch {
                // a listener's failure is its own
            }
        }
    }

    /** Calls `listener` at every resync (`resync`), when any part may have changed; returns the function that stops it */
    onResync(listener: () => void): () => void {
        this.resyncListeners.add(listener);
        return () => this.resyncListeners.delete(listener);
    }

    private changed(kind: PartKind, name: string): void {
        for (const listener of [...this.listeners]) {
            try {
                listener(kind, name);
            } catch {
                // a listener's failure is its own; the change is stored
            }
        }
    }

    async create<K extends PartKind>(input: CreateUiPartInput<K>): Promise<CreateUiPartResult<K>> {
        const index = await this.usage();
        const result = await this.inner.create(input);
        if (result.kind === 'created') {
            index.set(input.kind, input.name, result.part.body);
            this.changed(input.kind, input.name);
        }
        return result;
    }

    async createAll(inputs: readonly CreateUiPartInput<PartKind>[]): Promise<CreateUiPartsResult> {
        const index = await this.usage();
        const result = await this.inner.createAll(inputs);
        if (result.kind === 'created') {
            for (const part of result.parts) index.set(part.kind, part.name, part.body);
            for (const part of result.parts) this.changed(part.kind, part.name);
        }
        return result;
    }

    findByName<K extends PartKind>(kind: K, name: string): Promise<UiPart<K> | undefined> {
        return this.inner.findByName(kind, name);
    }

    findById<K extends PartKind>(kind: K, id: string): Promise<UiPart<K> | undefined> {
        return this.inner.findById(kind, id);
    }

    list(kind: PartKind): Promise<readonly UiPartSummary[]> {
        return this.inner.list(kind);
    }

    readEach<K extends PartKind>(kind: K, visit: (name: string, body: UiPartBodies[K]) => void): Promise<void> {
        return this.inner.readEach(kind, visit);
    }

    released<K extends PartKind>(kind: K, id: string, version: string): Promise<UiPartBodies[K] | undefined> {
        return this.inner.released(kind, id, version);
    }

    async write<K extends PartKind>(kind: K, name: string, body: UiPartBodies[K], expectedRevision: number): Promise<UiPartWriteResult> {
        const index = await this.usage();
        const result = await this.inner.write(kind, name, body, expectedRevision);
        if (result.kind === 'written') {
            index.set(kind, name, body);
            this.changed(kind, name);
        }
        return result;
    }

    async writeAll(inputs: readonly UiPartWriteInput[]): Promise<UiPartWriteAllResult> {
        const index = await this.usage();
        const result = await this.inner.writeAll(inputs);
        if (result.kind === 'written') {
            for (const input of inputs) index.set(input.kind, input.name, input.body);
            for (const input of inputs) this.changed(input.kind, input.name);
        }
        return result;
    }

    async delete(kind: PartKind, name: string, expectedRevision: number): Promise<UiPartDeleteResult> {
        const index = await this.usage();
        const result = await this.inner.delete(kind, name, expectedRevision);
        if (result.kind === 'deleted') {
            index.remove(kind, name);
            this.changed(kind, name);
        }
        return result;
    }

    async rename(kind: PartKind, from: string, to: string, rewrites: readonly UiPartRewrite[] = []): Promise<UiPartRenameResult> {
        const index = await this.usage();
        const result = await this.inner.rename(kind, from, to, rewrites);
        if (result.kind !== 'renamed') return result;
        index.rename(kind, from, to);
        for (const rewrite of rewrites) {
            const self = rewrite.kind === kind && rewrite.name === from;
            index.set(rewrite.kind, self ? to : rewrite.name, rewrite.body as UiPartBodies[PartKind]);
        }
        this.changed(kind, to);
        for (const { kind: of, name } of result.rewritten) this.changed(of, name);
        return result;
    }
}
