import { createDeviceKey, createTokenDevice } from '@punyts/state-sync';
import type { TokenDevice } from '@punyts/state-sync';
import { createMemoryOwnershipStore, OwnerNode } from '@punyts/state-sync/authority';
import type { EpochStorage, GrantContext, NamespaceHost, OwnershipRecord, OwnershipStore } from '@punyts/state-sync/authority';
import type { JsonValue } from '@punyts/state-sync';
import { createAggregate } from './Aggregate.js';
import type { AggregateLink, AggregateStorageBackend } from './Aggregate.js';
import { generateKeyPair } from './certificates.js';
import type { KeyPair } from './certificates.js';
import { createWriteTokens } from './WriteTokens.js';
import type { WriteTokenPolicy, WriteTokens } from './WriteTokens.js';

/**
 * Ownership for the one node of a process: leases in memory, and the first epoch the node takes an address under is one
 * above the newest its storage saved it under, so a restarted node is never fenced by its own earlier saves. It does not
 * keep two processes apart; one process orders a data folder
 */
export function createLocalOwnershipStore(epochOf: (address: string) => Promise<number>, now: () => number = Date.now, adopting: () => boolean = () => false): OwnershipStore {
    const records = new Map<string, OwnershipRecord>();
    /** The leases taken over from their holders' renewals while `adopting`, which a renewal at a higher epoch replaces */
    const adopted = new Set<string>();
    return {
        get: async (address) => records.get(address),
        take: async (address, node, leaseMs, fromEpoch) => {
            const stored = records.has(address) ? 0 : await epochOf(address);
            const current = records.get(address);
            const free = current === undefined || current.leaseUntil <= now() || current.node === node || (fromEpoch !== undefined && current.epoch === fromEpoch);
            if (!free) return undefined;
            const next: OwnershipRecord = { address, node, epoch: Math.max(current?.epoch ?? 0, stored) + 1, leaseUntil: now() + leaseMs };
            records.set(address, next);
            return next;
        },
        renew: async (node, leases, leaseMs) => leases.flatMap(({ address, epoch }) => {
            const current = records.get(address);
            // after a restart a holder's renewal is how its lease is known again; of two, the higher epoch holds it
            if (adopting() && (current === undefined || (adopted.has(address) && epoch > current.epoch))) {
                records.set(address, { address, node, epoch, leaseUntil: now() + leaseMs });
                adopted.add(address);
                return [address];
            }
            if (current === undefined || current.node !== node || current.epoch !== epoch) return [];
            records.set(address, { ...current, leaseUntil: now() + leaseMs });
            return [address];
        })
    };
}

export interface LocalNodeOptions {
    /** The node's id; `local` by default */
    readonly id?: string;
    /** Where namespaces and a token's batches are saved */
    readonly storage: AggregateStorageBackend;
    /** The authorities of the namespaces it orders; plain authorities over `storage` without it */
    readonly host?: NamespaceHost;
    /** Ownership of its namespaces; in memory by default (`createLocalOwnershipStore` over a storage that knows epochs) */
    readonly ownership?: OwnershipStore;
    /** The state of a namespace nothing is stored for (plain authorities) */
    readonly initial?: (address: string) => { [key: string]: JsonValue };
    /** Checks each write to a plain authority against its access */
    readonly access?: (address: string) => GrantContext;
    /** The grant keys and revocations a take is checked with; without it only an owner takes a token over their own state */
    readonly context?: () => GrantContext;
    readonly policy?: (owner: string) => WriteTokenPolicy | undefined | Promise<WriteTokenPolicy | undefined>;
}

/** Token devices of a node's own steps, connected to its write tokens in the same process: one per subject and agent */
export interface InProcessDevices {
    /** The device of `subject` (and of `agent` acting for it, the actor of its changes), made at its first use */
    device(subject: string, agent?: string): Promise<TokenDevice>;
    close(): void;
}

/** The token devices of a server's own steps (a part step over several namespaces), each a session of `tokens` in this process */
export function inProcessDevices(tokens: WriteTokens): InProcessDevices {
    const devices = new Map<string, Promise<TokenDevice>>();
    return {
        device: (subject, agent) => {
            const key = agent === undefined ? subject : `${subject}\n${agent}`;
            let found = devices.get(key);
            if (found === undefined) {
                found = createDeviceKey().then((deviceKey) => {
                    const device = createTokenDevice({ key: deviceKey, subject });
                    const session = tokens.session((message) => queueMicrotask(() => device.receive(message)), subject, agent);
                    device.connect((message) => void session.receive(message));
                    return device;
                });
                devices.set(key, found);
            }
            return found;
        },
        close: () => {
            for (const device of devices.values()) void device.then((made) => made.close()).catch(() => undefined);
            devices.clear();
        }
    };
}

/** One owner node with its write tokens, in one process: no mesh, no other node */
export interface LocalNode {
    readonly node: OwnerNode;
    readonly tokens: WriteTokens;
    readonly keys: KeyPair;
    /** Where the tokens' batches are saved */
    readonly aggregate: Pick<AggregateLink, 'persistBatch'>;
    /** A token device of `subject` (and `agent` acting for it) connected to the tokens in this process, made once per pair */
    device(subject: string, agent?: string): Promise<TokenDevice>;
    stop(): Promise<void>;
}

/** The addresses of people's instances of apps and of an org's team defaults: `<owner>/instance/<app>`, `<owner>/defaults/<app>` */
const INSTANCE_ADDRESS = /^[^/]+\/(instance|defaults)\/[^/]+$/;

/**
 * How many changes a namespace the node starts without a host keeps to undo: an instance's window
 * (docs/design/instance-layers-and-history.md), none for any other namespace
 */
export function instanceHistory(address: string): number | undefined {
    return INSTANCE_ADDRESS.test(address) ? 100 : undefined;
}

/**
 * An owner node and its write tokens in one process (docs/design/statenet-write-token.md): what a server without a mesh
 * orders its namespaces with, so a write goes the same way as on a mesh node, and a step over several namespaces takes
 * a token over them and lands as one batch
 */
export function createLocalNode(options: LocalNodeOptions): LocalNode {
    const id = options.id ?? 'local';
    const keys = generateKeyPair();
    const node = new OwnerNode({
        id,
        ownership: options.ownership ?? createMemoryOwnershipStore(),
        storage: options.storage as EpochStorage,
        ...(options.host !== undefined && { host: options.host }),
        link: () => undefined,
        history: instanceHistory,
        ...(options.initial !== undefined && { initial: options.initial }),
        ...(options.access !== undefined && { access: options.access })
    });
    const aggregate = createAggregate(options.storage);
    const tokens = createWriteTokens({
        nodeId: id,
        keys,
        node,
        aggregate,
        ...(options.context !== undefined && { context: options.context }),
        ...(options.policy !== undefined && { policy: options.policy })
    });
    const devices = inProcessDevices(tokens);
    return {
        node,
        tokens,
        keys,
        aggregate,
        device: (subject, agent) => devices.device(subject, agent),
        stop: async () => {
            devices.close();
            tokens.close();
            await node.stop();
        }
    };
}
