import type { Authority } from '@punyts/state-sync/authority';
import type { TokenDevice } from '@punyts/state-sync';
import { PartsUnavailableError } from '../../application/ports/UiPartRepository.js';
import { partNodeOf } from './partNode.js';

/** A node whose claim another server refuses `refusals` times, and a clock that moves only when the code sleeps */
function heldElsewhere(refusals: number): { node: Parameters<typeof partNodeOf>[0]; claims: () => number; clock: { now: () => number; sleep: (ms: number) => Promise<void> } } {
    let claims = 0;
    let time = 0;
    const authority = {} as Authority;
    return {
        node: {
            claim: async () => ++claims > refusals,
            authorityOf: async () => authority,
            write: async () => ({ result: 'applied' as const, revision: 1, epoch: 1 })
        },
        claims: () => claims,
        clock: {
            now: () => time,
            sleep: async (ms) => {
                time += ms;
            }
        }
    };
}

const noDevice = async (): Promise<TokenDevice> => {
    throw new Error('no device');
};

describe('partNodeOf', () => {
    it('should wait for another server to let a part go instead of answering busy at once', async () => {
        // Arrange
        const held = heldElsewhere(3);
        const parts = partNodeOf(held.node, noDevice, 'o1', undefined, held.clock);

        // Act
        const found = await parts.authority('o1/parts/apps/home');

        // Assert
        expect(found).toBeDefined();
        expect(held.claims()).toBe(4);
        expect(held.clock.now()).toBe(50 + 100 + 200);
    });

    it('should answer busy once the claim is refused past its wait', async () => {
        // Arrange
        const held = heldElsewhere(Number.POSITIVE_INFINITY);
        const parts = partNodeOf(held.node, noDevice, 'o1', undefined, { ...held.clock, claimWaitMs: 2_000 });

        // Act
        const outcome = parts.authority('o1/parts/apps/home');

        // Assert
        await expect(outcome).rejects.toThrow(PartsUnavailableError);
        await expect(outcome).rejects.toThrow('The part is busy on another server; try again');
        expect(held.clock.now()).toBeLessThanOrEqual(2_000);
        expect(held.claims()).toBeGreaterThan(3);
    });
});
