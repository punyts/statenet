import { BYTES_GRACE_MS } from '@punyts/state-sync/authority';
import type { StoredBytes } from '@punyts/state-sync/authority';

export interface CollectBytesInput {
    /** By hash: when the collection first saw the bytes held by nothing (ms since the epoch), as it last left them */
    readonly unreferencedSince: ReadonlyMap<string, number>;
    /** The hashes held across the owner's stored state, history and pending requests */
    readonly referenced: ReadonlySet<string>;
    /** What the warm tier holds */
    readonly stored: readonly StoredBytes[];
    readonly now: number;
    readonly graceMs?: number;
}

export interface CollectedBytes {
    /** The next `unreferencedSince`: the stored bytes nothing holds, each with when it was first seen so */
    readonly unreferencedSince: Map<string, number>;
    /** The hashes to remove: held by nothing for the grace, and stored before it */
    readonly remove: readonly string[];
    /** The bytes that stay, for the owner's quota */
    readonly usage: number;
}

/**
 * What the collection removes (docs/design/statenet-media.md, "Collection"): bytes no byte reference in the owner's
 * state, history or pending requests names, once both when that was first seen and when they were stored are older
 * than the grace
 */
export const collectBytes = (input: CollectBytesInput): CollectedBytes => {
    const grace = input.graceMs ?? BYTES_GRACE_MS;
    const unreferencedSince = new Map<string, number>();
    const remove: string[] = [];
    let usage = 0;
    for (const bytes of input.stored) {
        if (input.referenced.has(bytes.hash)) {
            usage += bytes.size;
            continue;
        }
        const since = input.unreferencedSince.get(bytes.hash) ?? input.now;
        if (input.now - since >= grace && input.now - bytes.storedAt >= grace) {
            remove.push(bytes.hash);
            continue;
        }
        unreferencedSince.set(bytes.hash, since);
        usage += bytes.size;
    }
    return { unreferencedSince, remove, usage };
};
