import { report } from '@punyts/core';
import type { GrantKey, Lease, OwnershipRecord, OwnershipStore } from '@punyts/state-sync/authority';
import type { DirectoryNode, NodeDirectory } from '../node/stores.js';
import { createLocalOwnershipStore } from './LocalNode.js';
import type { DirectoryView } from './protocol.js';

const CATEGORY = 'statenet.coordination';

/**
 * What a node asks the aggregate that coordinates the statenet (docs/design/statenet-persistence.md, "Decisions"):
 * ownership of namespaces, and its place in the directory. The node asks for itself; the aggregate takes who asks from
 * the link (a relay names the node it passes the ask on for)
 */
export type CoordinationAsk =
    | { readonly op: 'own-get'; readonly address: string }
    | { readonly op: 'own-take'; readonly address: string; readonly leaseMs: number; readonly fromEpoch?: number }
    | { readonly op: 'own-renew'; readonly leases: readonly Lease[]; readonly leaseMs: number }
    | { readonly op: 'node-register'; readonly node: DirectoryNode }
    | { readonly op: 'node-heartbeat' }
    | { readonly op: 'node-release' }
    | { readonly op: 'node-view' }
    /** Which of these namespaces the aggregate holds saves of that are not in the record yet */
    | { readonly op: 'held'; readonly addresses: readonly string[] };

/** An aggregate's answer to a coordination ask: its value, or why not */
export type CoordinationOutcome = { readonly ok: true; readonly value?: unknown } | { readonly ok: false; readonly reason: string };

export interface CoordinatorOptions {
    /** The epoch the record last saved a namespace under: a node takes it under one above */
    readonly epochOf: (address: string) => Promise<number>;
    /** The owners' grant-signing keys the directory gives every node */
    readonly keys?: () => Promise<Readonly<Record<string, GrantKey>>>;
    readonly now?: () => number;
    /** Whether the aggregate holds a save of a namespace that is not in the record yet; none by default */
    readonly holds?: (address: string) => boolean;
    /**
     * How long after start the coordinator learns the leases from their holders' renewals and gives no namespace no
     * holder renewed: longer than a lease, for an aggregate that restarts beside running nodes. None by default
     */
    readonly recoverMs?: number;
}

/** The coordinator of the statenet: the directory and ownership, in the aggregate's memory */
export interface Coordinator {
    readonly directory: NodeDirectory;
    readonly ownership: OwnershipStore;
    /** Answers a node's ask, `node` being the node that asked */
    answer(ask: CoordinationAsk, node: string): Promise<CoordinationOutcome>;
}

/**
 * Liveness in memory (docs/design/statenet-persistence.md, "Decisions"): the directory's heartbeats and the namespaces'
 * leases change every few seconds and need no record, so the aggregate keeps them, and the nodes reach them over their
 * links. A restarted aggregate starts empty: the nodes register again at their next heartbeat (it answers false). For
 * `recoverMs` it adopts each lease a node renews (the higher epoch where two do) and takes none, so a namespace whose
 * saves are not in the record yet is not given to a second node under the same epoch; then a namespace no one renewed is
 * taken under an epoch above the record's
 */
export function createCoordinator(options: CoordinatorOptions): Coordinator {
    const now = options.now ?? Date.now;
    const nodes = new Map<string, { node: DirectoryNode; beat: number }>();
    const records = new Map<string, OwnershipRecord>();
    const recoverUntil = now() + (options.recoverMs ?? 0);
    const recovering = (): boolean => now() < recoverUntil;
    const local = createLocalOwnershipStore(options.epochOf, now, recovering);
    const ownership: OwnershipStore = {
        get: async (address) => {
            const found = await local.get(address);
            return found === undefined || found.leaseUntil <= now() ? undefined : found;
        },
        take: async (address, node, leaseMs, fromEpoch) => {
            if (recovering() && (await local.get(address)) === undefined) return undefined;
            const taken = await local.take(address, node, leaseMs, fromEpoch);
            if (taken !== undefined) records.set(address, taken);
            return taken;
        },
        renew: async (node, leases, leaseMs) => {
            const renewed = await local.renew(node, leases, leaseMs);
            for (const address of renewed) {
                const found = await local.get(address);
                if (found !== undefined) records.set(address, found);
            }
            return renewed;
        }
    };
    /** Ends at once the leases a node holds, so the others take its namespaces */
    const endLeases = async (nodeId: string): Promise<void> => {
        const held = [...records.values()].filter((record) => record.node === nodeId);
        for (const record of held) {
            const current = await local.get(record.address);
            if (current !== undefined && current.node === nodeId) {
                // renewed to a lease that has run out
                await local.renew(nodeId, [{ address: record.address, epoch: current.epoch }], -1);
            }
            records.delete(record.address);
        }
    };
    const directory: NodeDirectory = {
        register: async (node) => {
            nodes.set(node.id, { node, beat: now() });
        },
        heartbeat: async (nodeId) => {
            const found = nodes.get(nodeId);
            if (found === undefined) return false;
            found.beat = now();
            return true;
        },
        remove: async (nodeId) => {
            nodes.delete(nodeId);
        },
        sweep: async (staleMs) => {
            const gone = [...nodes.values()].filter((entry) => now() - entry.beat > staleMs).map((entry) => entry.node.id);
            for (const id of gone) nodes.delete(id);
            if (gone.length > 0) report(CATEGORY, 'Swept %s nodes that missed their heartbeats', [gone.length]);
            return gone;
        },
        view: async (): Promise<DirectoryView> => ({
            nodes: [...nodes.values()]
                .map(({ node }) => ({
                    id: node.id,
                    role: node.role,
                    region: node.region ?? '',
                    endpoint: node.endpoint ?? '',
                    ...(node.publicKey === undefined || node.publicKey === '' ? {} : { publicKey: node.publicKey }),
                    ...(node.group === undefined || node.group === '' ? {} : { group: node.group }),
                    ...(node.parent === undefined ? {} : { parent: node.parent })
                }))
                .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
            owners: {},
            keys: (await options.keys?.()) ?? {}
        }),
        release: async (nodeId) => {
            try {
                await endLeases(nodeId);
            } finally {
                nodes.delete(nodeId);
            }
        }
    };
    const answer = async (ask: CoordinationAsk, node: string): Promise<CoordinationOutcome> => {
        switch (ask.op) {
            case 'own-get':
                return { ok: true, value: await ownership.get(ask.address) };
            case 'own-take':
                return { ok: true, value: await ownership.take(ask.address, node, ask.leaseMs, ask.fromEpoch) };
            case 'own-renew':
                return { ok: true, value: await ownership.renew(node, ask.leases, ask.leaseMs) };
            case 'node-register':
                // a node lists itself only
                if (ask.node.id !== node) return { ok: false, reason: `${node} cannot list ${ask.node.id}` };
                await directory.register(ask.node);
                return { ok: true };
            case 'node-heartbeat':
                return { ok: true, value: await directory.heartbeat(node) };
            case 'node-release':
                await directory.release(node);
                return { ok: true };
            case 'node-view':
                return { ok: true, value: await directory.view() };
            case 'held':
                return { ok: true, value: ask.addresses.filter((address) => options.holds?.(address) === true) };
        }
    };
    return { directory, ownership, answer };
}

/** How a node asks the coordinator: over its link up the mesh (`MeshUpstream.coordinate`) */
export type Coordinate = (ask: CoordinationAsk) => Promise<CoordinationOutcome>;

const valueOf = async <T>(coordinate: Coordinate, ask: CoordinationAsk): Promise<T> => {
    const outcome = await coordinate(ask);
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.value as T;
};

/** Ownership as a node reaches it over the mesh; `node` must be the node that asks */
export function meshOwnership(coordinate: Coordinate): OwnershipStore {
    return {
        get: (address) => valueOf<OwnershipRecord | undefined>(coordinate, { op: 'own-get', address }),
        take: (address, _node, leaseMs, fromEpoch) => valueOf<OwnershipRecord | undefined>(coordinate, { op: 'own-take', address, leaseMs, ...(fromEpoch !== undefined && { fromEpoch }) }),
        renew: async (_node, leases, leaseMs) => (await valueOf<string[] | undefined>(coordinate, { op: 'own-renew', leases, leaseMs })) ?? []
    };
}

/** The directory as a node reaches it over the mesh: it lists, heartbeats and releases itself only; sweeping is the aggregate's */
export function meshDirectory(coordinate: Coordinate): NodeDirectory {
    return {
        register: async (node) => void (await valueOf(coordinate, { op: 'node-register', node })),
        heartbeat: async () => (await valueOf<boolean | undefined>(coordinate, { op: 'node-heartbeat' })) === true,
        remove: async () => undefined,
        sweep: async () => [],
        view: () => valueOf<DirectoryView>(coordinate, { op: 'node-view' }),
        release: async () => void (await valueOf(coordinate, { op: 'node-release' }))
    };
}
