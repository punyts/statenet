import { addByteHashes } from '@punyts/state-sync';
import { BYTES_PARTIAL_MS, isTiered } from '@punyts/state-sync/authority';
import type { ByteStore, ByteTier } from '@punyts/state-sync/authority';
import { collectBytes } from '../../../index.js';
import type { UseCaseReport } from '../../application/ports/UseCaseReport.js';

/** Where the collection finds the byte references of the owner's state */
export interface ByteStates {
    /**
     * Every stored state of the owner's storage that can hold a byte reference: parts, datasets and the instances of
     * every person of the owner's apps, with their logs, history and pending requests. Undefined when the storage cannot
     * list them all: then nothing is removed
     */
    states(): Promise<readonly unknown[] | undefined>;
    /** False where another process sweeps this storage (a host task beside the servers): `schedule` then does nothing */
    readonly sweeps?: false;
}

/** How long after an upload the collection sweeps, so a burst of uploads makes one sweep */
const SWEEP_DELAY_MS = 2000;

/**
 * The owner's byte collection (docs/design/statenet-media.md, "Collection"): removes bytes no reference in the owner's
 * stored state, history or pending requests held for the grace, unless they were stored again since the sweep listed
 * them, and forgets them in the hot tier. When the collection first saw bytes unreferenced is kept in memory, so a
 * restart starts their grace over. A store shared by several servers runs one sweep at a time (`ByteStore.exclusive`).
 * A sweep also removes the bytes of puts cut short long ago (`cleanUp`), and moves bytes unread for long to the cold
 * tier when the store has one (`TieredByteStore`). Reports counts, never a hash
 */
export class ByteCollection {
    private running: Promise<void> | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private closed = false;
    private unreferencedSince = new Map<string, number>();

    constructor(
        private readonly store: ByteStore,
        private readonly tier: ByteTier,
        private readonly owner: string,
        private readonly sources: ByteStates,
        private readonly report: UseCaseReport,
        private readonly now: () => number = Date.now
    ) {}

    /** Sweeps soon: after an upload, or at start */
    schedule(): void {
        if (this.closed || this.timer !== undefined || this.sources.sweeps === false) return;
        this.timer = setTimeout(() => {
            this.timer = undefined;
            void this.sweep().catch((error: unknown) => this.report.info('Byte collection failed', { reason: error instanceof Error ? error.name : 'unknown' }));
        }, SWEEP_DELAY_MS);
        this.timer.unref?.();
    }

    /** Removes what the grace let go; one sweep at a time */
    sweep(): Promise<void> {
        this.running ??= this.collect().finally(() => (this.running = undefined));
        return this.running;
    }

    /** Stops sweeping and waits for a sweep that is running */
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
        const states = await this.sources.states();
        const stored = await this.store.list(this.owner);
        const referenced = new Map<string, number>();
        for (const state of states ?? []) addByteHashes(state, referenced);
        const collected = collectBytes({ unreferencedSince: this.unreferencedSince, referenced: new Set(referenced.keys()), stored, now: this.now() });
        // a storage that cannot list every state cannot tell bytes are unreferenced: it removes nothing
        const remove = states === undefined ? [] : collected.remove;
        if (states !== undefined) this.unreferencedSince = collected.unreferencedSince;
        const storedAt = new Map(stored.map((bytes) => [bytes.hash, bytes.storedAt]));
        let removed = 0;
        for (const hash of remove) {
            if (!(await this.store.remove(this.owner, hash, storedAt.get(hash)))) continue;
            this.tier.forget(this.owner, hash);
            removed++;
        }
        const partial = await this.store.cleanUp(this.owner, this.now() - BYTES_PARTIAL_MS);
        // bytes no one read for long move to the cold tier, when the store has one
        const cold = isTiered(this.store) ? await this.store.settle(this.owner) : 0;
        this.report.info('Bytes collected', { stored: stored.length, removed, partial, cold, usage: collected.usage, listed: states !== undefined });
    }
}
