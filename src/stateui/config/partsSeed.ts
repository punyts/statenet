import type { Seed } from '../../index.js';
import { createStatenetParts } from './statenetParts.js';
import { partStateAddress } from '../domain/StateAddress.js';
import type { CreateUiPartInput } from '../application/ports/UiPartRepository.js';
import type { PartKind } from '../domain/partName.js';

/**
 * The seed of a set of parts: each made through the owner's parts as one step (`createAll`, the tools' own storage), at
 * a fixed time, so the same parts always give the same seed; then each part's namespace as it landed. For a seed built
 * from parts a script makes (the component showcase), which is then written with `writeSeed`
 */
export async function partsSeed(inputs: readonly CreateUiPartInput<PartKind>[], createdAt: string): Promise<Seed> {
    const owner = 'seed';
    const parts = createStatenetParts({ ownerId: owner, now: () => new Date(createdAt) });
    try {
        const created = await parts.parts.createAll(inputs);
        if (created.kind !== 'created') throw new Error(`The parts were not made: ${created.kind === 'invalid' ? created.reason : `${created.kind} ${created.part.kind}/${created.part.name}`}`);
        const seed = [];
        for (const input of inputs) {
            const address = partStateAddress(owner, input.kind, input.name);
            const stored = await parts.storage.load(address);
            if (stored === undefined) throw new Error(`The part ${input.kind}/${input.name} was not saved`);
            seed.push({ path: address.slice(owner.length + 1), state: stored.state });
        }
        return seed.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    } finally {
        await parts.close();
    }
}
