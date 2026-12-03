import { TokenRefusedError } from '@punyts/state-sync';
import type { Change, TokenDevice } from '@punyts/state-sync';
import type { Access, OwnerNode } from '@punyts/state-sync/authority';
import type { PartNode } from '../../application/ports/PartNode.js';
import { PartsUnavailableError } from '../../application/ports/UiPartRepository.js';

/** What a part held by another server past the claim's wait tells the caller: no address, since it names an owner */
const BUSY = 'The part is busy on another server; try again';

/** How often a take is tried again when a namespace it covers moved to another server between the claim and the take */
const TAKE_TRIES = 3;

/**
 * How long a claim is tried again while another server holds the namespace: it lets it go within a handoff, or once a
 * device returns the write token it holds over it (another server's part change in flight)
 */
export const PART_CLAIM_WAIT_MS = 5_000;

export interface PartNodeOptions {
    /** Default `PART_CLAIM_WAIT_MS` */
    readonly claimWaitMs?: number;
    /** For tests */
    readonly now?: () => number;
    readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * The part storage's way into an owner node: its authorities, claimed here before they are read; writes as `owner`
 * (the owner's name in addresses); and tokens taken by a device of the owner connected to the node's write tokens,
 * each namespace of the scope claimed here first. A claim another server refuses (it is handing the namespace over, or
 * a device holds its write token) is tried again, waiting a little longer each time, for up to `claimWaitMs`; a
 * namespace still held elsewhere then throws `PartsUnavailableError`.
 *
 * `agentOf` names the agent acting at the moment of a write or take, read each time: its changes carry the agent's id
 * as their actor (docs/design/statenet-write-token.md, "As built: the actor"), the owner's otherwise
 */
export function partNodeOf(
    node: Pick<OwnerNode, 'claim' | 'authorityOf' | 'write'>,
    device: (agent: string | undefined) => Promise<TokenDevice>,
    owner: string,
    agentOf: () => string | undefined = () => undefined,
    options: PartNodeOptions = {}
): PartNode {
    const now = options.now ?? Date.now;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const accessOf = (agent: string | undefined): Access => (agent === undefined ? { subject: owner } : { subject: owner, agent });
    const authority: PartNode['authority'] = async (address) => {
        const until = now() + (options.claimWaitMs ?? PART_CLAIM_WAIT_MS);
        for (let wait = 50; ; wait = Math.min(wait * 2, 1_000)) {
            // a namespace let go between the claim and the read (another server asked for it) is claimed again
            if (await node.claim(address)) {
                const found = await node.authorityOf(address);
                if (found !== undefined) return found;
            }
            if (now() + wait > until) break;
            await sleep(wait);
        }
        throw new PartsUnavailableError(BUSY);
    };
    return {
        authority,
        write: (address: string, change: Change) => node.write(address, change, undefined, accessOf(agentOf())),
        take: async (scope) => {
            const addresses = scope.flatMap((entry) => ('addresses' in entry ? [...entry.addresses] : [entry.address]));
            for (let attempt = 1; ; attempt++) {
                for (const address of addresses) await authority(address);
                try {
                    return await (await device(agentOf())).take({ scope: [...scope] });
                } catch (error) {
                    if (!(error instanceof TokenRefusedError) || error.code !== 'elsewhere' || attempt >= TAKE_TRIES) throw error;
                }
            }
        }
    };
}
