import { randomUUID } from 'node:crypto';
import { createMemoryEpochStorage, createMemoryOwnershipStore } from '@punyts/state-sync/authority';
import type { Authority, EpochStorage, GrantContext, OwnershipStore, RequestOptions } from '@punyts/state-sync/authority';
import { createLocalNode } from '../../index.js';
import type { LocalNode } from '../../index.js';
import type { PartNode } from '../application/ports/PartNode.js';
import { OWNER_IDS } from '../domain/StateAddress.js';
import type { OwnerNames } from '../domain/StateAddress.js';
import { PartNamespaces } from '../infrastructure/statenet/PartNamespaces.js';
import { partNodeOf } from '../infrastructure/statenet/partNode.js';
import { StatenetPartRepository } from '../infrastructure/statenet/StatenetPartRepository.js';
import { DatasetModels } from '../infrastructure/sync/DatasetModels.js';
import { DatasetNamespaces } from '../infrastructure/sync/DatasetNamespaces.js';
import { MemoryReleasedBodies } from '../infrastructure/storage/releasedBodyStores.js';
import type { ReleasedBodies } from '../application/ports/ReleasedBodies.js';

export interface StatenetPartsOptions {
    readonly ownerId?: string;
    readonly owners?: OwnerNames;
    /** Where the namespaces are saved; in memory by default */
    readonly storage?: EpochStorage;
    /** Who holds which namespace under which epoch; in memory by default */
    readonly ownership?: OwnershipStore;
    readonly newId?: () => string;
    readonly now?: () => Date;
    /** Checks the datasets' sessions */
    readonly context?: () => GrantContext;
    readonly requests?: RequestOptions;
    /** The agent acting at the moment, the actor of the part writes; the owner acts while it answers undefined */
    readonly agent?: () => string | undefined;
    /** Where the owner's released bodies are kept; in memory by default */
    readonly releases?: ReleasedBodies;
}

/**
 * The part storage of an owner on a node of its own: what `createServices` builds without a statenet, for tests, seed
 * builds and the install of a seed owner beside the server's own owner
 */
export interface StatenetParts {
    readonly parts: StatenetPartRepository;
    readonly namespaces: PartNamespaces;
    readonly datasets: DatasetNamespaces;
    readonly models: DatasetModels;
    readonly node: PartNode;
    readonly local: LocalNode;
    readonly storage: EpochStorage;
    close(): Promise<void>;
}

export function createStatenetParts(options: StatenetPartsOptions = {}): StatenetParts {
    const ownerId = options.ownerId ?? 'owner';
    const owners = options.owners ?? OWNER_IDS;
    const storage = options.storage ?? createMemoryEpochStorage();
    const now = options.now ?? (() => new Date());
    const releases = options.releases ?? new MemoryReleasedBodies();
    const namespaces = new PartNamespaces(storage, ownerId, owners, now, releases);
    let parts: StatenetPartRepository | undefined;
    const models = new DatasetModels({ findByName: (kind, name) => (parts as StatenetPartRepository).findByName(kind, name) });
    const datasets = new DatasetNamespaces(storage, ownerId, {
        owners,
        models,
        parts: namespaces,
        ...(options.context !== undefined && { context: options.context }),
        ...(options.requests !== undefined && { requests: options.requests })
    });
    const host = async (address: string, epoch: number): Promise<Authority> => {
        const found = datasets.datasetAt(address) !== undefined ? await datasets.hosted(address, epoch) : await namespaces.hosted(address, epoch);
        if (found === undefined) throw new Error('No such namespace here');
        return found;
    };
    const local = createLocalNode({
        storage,
        ownership: options.ownership ?? createMemoryOwnershipStore(),
        host: { authority: host, release: (address) => (datasets.datasetAt(address) !== undefined ? datasets.release(address) : namespaces.release(address)) }
    });
    const owner = owners.of(ownerId);
    const node = partNodeOf(local.node, (agent) => local.device(owner, agent), owner, options.agent);
    namespaces.use(node);
    datasets.use(node);
    parts = new StatenetPartRepository(node, namespaces, ownerId, { newId: options.newId ?? randomUUID, now, owners, models, releases });
    return {
        parts,
        namespaces,
        datasets,
        models,
        node,
        local,
        storage,
        close: async () => {
            await namespaces.settled();
            await local.stop();
            await datasets.close();
            await namespaces.close();
        }
    };
}
