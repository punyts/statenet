import { generateGrantKey } from '@punyts/state-sync/authority';
import type { EpochStorage, GrantKey } from '@punyts/state-sync/authority';
import { createCoordinator } from '../mesh/Coordinator.js';
import type { Coordinator } from '../mesh/Coordinator.js';
import { startAggregateNode } from '../mesh/Aggregate.js';
import type { AggregateNode, ListedRelay, RelayListing } from '../mesh/Aggregate.js';
import { MESH_PROTOCOL } from '../mesh/protocol.js';
import type { DirectoryView } from '../mesh/protocol.js';
import type { StatenetAuthority } from './StatenetAuthority.js';

export interface StatenetAggregateOptions {
    readonly nodeId: string;
    readonly authority: StatenetAuthority;
    /**
     * Where people's state is saved, loaded and removed (`@punyts/statenet-pg`'s `recordWriter`: the record, each
     * namespace in its workspace's folder), and the epoch each was last saved under, which a node takes it above
     */
    readonly storage: EpochStorage & { remove?(address: string, epoch?: number): Promise<void>; epochOf(address: string): Promise<number>; flush?(): Promise<void>; holds?(address: string): boolean };
    /** The owners' grant-signing keys the directory gives every node */
    readonly grantKeys?: () => Promise<Readonly<Record<string, GrantKey>>>;
    /** How long after start it learns the leases from the nodes' renewals and gives none out (`CoordinatorOptions.recoverMs`) */
    readonly recoverMs?: number;
    /** The address the relays' links come in on; default loopback */
    readonly host?: string;
    /** The port of the relays' links; 0 for any free one */
    readonly port: number;
    readonly region?: string;
    /** How often it reads the directory again; 2 seconds by default */
    readonly rereadMs?: number;
    /** How long a node that misses its heartbeats stays listed; 10 seconds by default */
    readonly staleMs?: number;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

export interface StatenetAggregate {
    readonly nodeId: string;
    readonly url: string;
    readonly node: AggregateNode;
    /** The directory and ownership the nodes reach over their links */
    readonly coordinator: Coordinator;
    close(): Promise<void>;
}

/** Half a node certificate's life: the aggregate signs its own again by then */
const RENEW_MS = 3.5 * 24 * 3_600_000;

/**
 * The statenet's aggregate (docs/design/statenet-network.md, S11): the one process that writes people's state. Relays
 * link up to it; it saves, loads and removes the namespaces their servers send, through `storage`. It signs its own
 * certificate with the statenet's authority, renews the relays' over their links and gives them the directory. It
 * lists the relays linked to it in the directory while their links are up (docs/design/statenet-relay-directory.md),
 * from their certificates. It is not listed itself: the relays find it by the URL they are given
 */
export async function startStatenetAggregate(options: StatenetAggregateOptions): Promise<StatenetAggregate> {
    const { authority } = options;
    // the directory and the leases live here, in memory (docs/design/statenet-persistence.md, "Decisions")
    const coordinator = createCoordinator({ epochOf: (address) => options.storage.epochOf(address), ...(options.grantKeys !== undefined && { keys: options.grantKeys }), ...(options.recoverMs !== undefined && { recoverMs: options.recoverMs }), ...(options.storage.holds !== undefined && { holds: (address: string) => (options.storage.holds as (address: string) => boolean)(address) }) });
    const { directory } = coordinator;
    const keys = generateGrantKey();
    const region = options.region ?? '';
    let certificate = (await authority.issue(options.nodeId, 'aggregate', keys.publicKey, region)).certificate;
    let certifiedAt = Date.now();
    const authorityPublicKey = await authority.publicKey();
    let view: DirectoryView = await directory.view();
    let node: AggregateNode | undefined;
    /** Reads the directory and tells the relays when it changed */
    const reread = async (): Promise<void> => {
        const before = JSON.stringify(view);
        view = await directory.view();
        if (JSON.stringify(view) !== before) node?.mesh.directoryChanged();
    };
    const listRelay = (relay: ListedRelay): Promise<void> =>
        directory.register({ id: relay.id, role: 'relay', region: relay.region, group: relay.group, endpoint: relay.endpoint, publicKey: relay.publicKey, parent: relay.parent, protocol: MESH_PROTOCOL });
    const relays: RelayListing = {
        list: async (relay) => {
            await listRelay(relay);
            await reread();
        },
        unlist: async (nodeId) => {
            await directory.remove(nodeId);
            await reread();
        }
    };
    node = await startAggregateNode({
        nodeId: options.nodeId,
        keys,
        certificate: () => certificate,
        authorityPublicKey,
        storage: options.storage,
        directory: () => view,
        // a relay's next certificate, signed here: only for a relay, whose first one the statenet's authority made
        certify: async (presented, claims) => (claims.role === 'relay' ? authority.renew(presented) : undefined),
        relays,
        coordinator,
        ...(options.host === undefined ? {} : { host: options.host }),
        port: options.port
    });
    const running = node;
    const rereadMs = options.rereadMs ?? 2_000;
    const beat = setInterval(() => {
        void (async () => {
            // the relays linked here stay listed while their links are up; servers that missed their heartbeats go
            for (const relay of running.relays()) if (!(await directory.heartbeat(relay.id))) await listRelay(relay);
            await directory.sweep(options.staleMs ?? 10_000);
            await reread();
            if (Date.now() - certifiedAt > RENEW_MS) {
                certificate = (await authority.issue(options.nodeId, 'aggregate', keys.publicKey, region)).certificate;
                certifiedAt = Date.now();
            }
        })().catch((error: unknown) => options.report('The aggregate could not read the directory', { node: options.nodeId, error: error instanceof Error ? error.message : String(error) }));
    }, rereadMs);
    beat.unref();
    options.report('Statenet aggregate started', { node: options.nodeId, mesh: running.url });
    let closed = false;
    return {
        nodeId: options.nodeId,
        url: running.url,
        node: running,
        coordinator,
        close: async () => {
            if (closed) return;
            closed = true;
            clearInterval(beat);
            await running.close();
            // what it holds in memory reaches the record before it goes
            await options.storage.flush?.();
        }
    };
}
