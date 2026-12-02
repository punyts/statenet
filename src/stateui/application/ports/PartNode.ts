import type { Change, HeldToken, TokenScopeEntry } from '@punyts/state-sync';
import type { Authority, WriteOutcome } from '@punyts/state-sync/authority';

/**
 * The owner's node as the part storage reaches it (docs/design/statenet-write-token.md): every part write is a change
 * to the owner's authority, and a step over several parts takes a write token over them and lands as one batch
 */
export interface PartNode {
    /** The authority of a namespace, ordered on this server: taken when nobody orders it, claimed when another server does */
    authority(address: string): Promise<Authority>;
    /** A change to a namespace, as the owner */
    write(address: string, change: Change): Promise<WriteOutcome>;
    /** A write token over namespaces of the owner, held by this server's device */
    take(scope: readonly TokenScopeEntry[]): Promise<HeldToken>;
}
