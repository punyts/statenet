import { collectStreams, STREAM_INDEX_KEY, STREAM_PARTIAL_MS, streamReferencesIn } from '../../../index.js';
import type { StreamIndex, StreamStore } from '../../../index.js';
import type { EpochStorage } from '@punyts/state-sync/authority';
import type { UseCaseReport } from '../../application/ports/UseCaseReport.js';

/** Where the collection finds the stream records of the owner's state */
export interface StreamStates {
    /**
     * Every stored state of the owner's storage that can hold a stream record: parts, datasets and the instances of
     * every person of the owner's apps. Undefined when the storage cannot list them all: then nothing is removed
     */
    states(): Promise<readonly unknown[] | undefined>;
}

/** How long after an upload the collection sweeps, so a burst of uploads makes one sweep */
const SWEEP_DELAY_MS = 2000;

/**
 * The owner's stream collection (docs/design/statenet-media.md, "Collection"): derives `<owner>/system/streams` (each
 * stored stream's size, type and references) from the records in the owner's stored state, and removes a stream no
 * record held for the grace, unless it was stored again since the sweep listed it. Only the owner's node runs it, and a
 * store shared by several servers runs one sweep at a time (`StreamStore.exclusive`); no authority serves the index, so
 * nothing else writes it. A sweep also removes the bytes of puts cut short long ago (`cleanUp`). Reports counts, never a
 * hash
 */
export class StreamCollection {
    private running: Promise<void> | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private closed = false;

    constructor(
        private readonly store: StreamStore,
        private readonly owner: string,
        private readonly storage: EpochStorage & { epochOf?(address: string): Promise<number> },
        private readonly sources: StreamStates,
        private readonly report: UseCaseReport,
        private readonly now: () => number = Date.now
    ) {}

    /** The address of the owner's stream index */
    get indexAddress(): string {
        return `${this.owner}/system/streams`;
    }

    /** The index as last written */
    async index(): Promise<StreamIndex> {
        const stored = await this.storage.load(this.indexAddress);
        const index = stored?.state[STREAM_INDEX_KEY];
        return index !== null && typeof index === 'object' && !Array.isArray(index) ? (index as unknown as StreamIndex) : {};
    }

    /** Sweeps soon: after an upload, or at start */
    schedule(): void {
        if (this.closed || this.timer !== undefined) return;
        this.timer = setTimeout(() => {
            this.timer = undefined;
            void this.sweep().catch((error: unknown) => this.report.info('Stream collection failed', { reason: error instanceof Error ? error.name : 'unknown' }));
        }, SWEEP_DELAY_MS);
        this.timer.unref?.();
    }

    /** Derives the index and removes what the grace let go; one sweep at a time */
    sweep(): Promise<void> {
        this.running ??= this.collect().finally(() => (this.running = undefined));
        return this.running;
    }

    /** Stops sweeping and waits for a sweep that is running, so nothing writes once the storage closes */
    async close(): Promise<void> {
        this.closed = true;
        if (this.timer !== undefined) clearTimeout(this.timer);
        this.timer = undefined;
        await this.running?.catch(() => undefined);
    }

    private async collect(): Promise<void> {
        if (this.closed) return;
        const work = (): Promise<void> => this.collectNow();
        if (this.store.exclusive === undefined) return work();
        // another server sweeping the same store: its sweep covers this one
        await this.store.exclusive(this.owner, work);
    }

    private async collectNow(): Promise<void> {
        const previous = await this.index();
        const states = await this.sources.states();
        const stored = await this.store.list(this.owner);
        const collected = collectStreams({ previous, references: streamReferencesIn(...(states ?? [])), stored, now: this.now() });
        // a storage that cannot list every state cannot tell a stream is unreferenced: it removes nothing
        const remove = states === undefined ? [] : collected.remove;
        // without the states, a stream keeps its references as last collected
        const index = states === undefined ? Object.fromEntries(Object.entries(collected.index).map(([hash, entry]) => [hash, previous[hash] ?? entry])) : collected.index;
        const before = await this.storage.load(this.indexAddress);
        const epoch = (await this.storage.epochOf?.(this.indexAddress)) ?? 0;
        await this.storage.save(this.indexAddress, { state: { [STREAM_INDEX_KEY]: index as never }, revision: (before?.revision ?? 0) + 1, log: [], applied: [] }, epoch);
        const storedAt = new Map(stored.map((stream) => [stream.hash, stream.storedAt]));
        let removed = 0;
        for (const hash of remove) if (await this.store.remove(this.owner, hash, storedAt.get(hash))) removed++;
        const partial = await this.store.cleanUp(this.owner, this.now() - STREAM_PARTIAL_MS);
        this.report.info('Streams collected', { streams: Object.keys(index).length, removed, partial, usage: collected.usage, listed: states !== undefined });
    }
}
