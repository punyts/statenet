import { report } from '@punyts/core';
import type { Change } from '@punyts/state-sync';
import type { Access, OwnerNode, WriteOutcome } from '@punyts/state-sync/authority';

/** The category a namespace that stays held elsewhere is reported under */
export const PATIENT_CATEGORY = 'statenet.claims';
/** How long a node's lease runs */
const LEASE_MS = 10_000;
/** What a node waits beyond a lease for a namespace another holds */
const MARGIN_MS = 5_000;
const RETRY_MS = 50;

/**
 * A node whose claims and writes wait, up to `waitMs` (a lease plus a margin by default), for a namespace that is held
 * elsewhere or moving (another server holds it, or hands it over right now) instead of failing at once
 */
export function patientNode(
    node: Pick<OwnerNode, 'id' | 'claim' | 'authorityOf' | 'write'>,
    options: { readonly waitMs?: number; readonly closed?: () => boolean } = {}
): Pick<OwnerNode, 'claim' | 'authorityOf' | 'write'> {
    const waitMs = options.waitMs ?? LEASE_MS + MARGIN_MS;
    const closed = options.closed ?? ((): boolean => false);
    const pause = (): Promise<void> => new Promise((done) => setTimeout(done, RETRY_MS));
    return {
        claim: async (address) => {
            const until = Date.now() + waitMs;
            for (;;) {
                if (await node.claim(address)) return true;
                if (closed() || Date.now() > until) {
                    report(PATIENT_CATEGORY, 'Namespace still held by another server', { node: node.id, address, waitedMs: waitMs });
                    return false;
                }
                await pause();
            }
        },
        authorityOf: (address) => node.authorityOf(address),
        write: async (address: string, change: Change, via?: string, access?: Access): Promise<WriteOutcome> => {
            const until = Date.now() + waitMs;
            for (;;) {
                const outcome = await node.write(address, change, via, access);
                if (outcome.result !== 'rejected' || outcome.code !== 'unavailable' || closed() || Date.now() > until) return outcome;
                await pause();
            }
        }
    };
}
