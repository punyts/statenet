import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { ClaimPolicy, generateGrantKey } from '@punyts/state-sync/authority';
import type { Authority, NamespaceHost, OwnershipStore } from '@punyts/state-sync/authority';
import { meshDirectory, meshOwnership } from '../mesh/Coordinator.js';
import type { Coordinate, Coordinator } from '../mesh/Coordinator.js';
import { MESH_PROTOCOL } from '../mesh/protocol.js';
import type { DirectoryView } from '../mesh/protocol.js';
import type { KeyPair } from '../mesh/certificates.js';
import { startOwnerMesh } from '../mesh/OwnerMesh.js';
import type { OwnerMesh } from '../mesh/OwnerMesh.js';
import { CERTIFICATE_MS } from './StatenetAuthority.js';
import type { StatenetAuthority } from './StatenetAuthority.js';
import type { InstancePlacement } from '../stateui/application/ports/InstancePlacement.js';
import type { NamespaceWorkspaces, PartChangeFeed } from './stores.js';

/** How a server takes part in the statenet with the others on its storage */
export interface StatenetOptions {
    /** This server's node id; default its host name and a random suffix */
    readonly nodeId?: string;
    /** The address the mesh listens on; default the server's own host */
    readonly meshHost?: string;
    /** The port of the mesh; 0 for any free one */
    readonly meshPort: number;
    /** The URL the other servers and relays link to, as they reach this one (`ws://node-2:4310`); default the one it listens on */
    readonly meshUrl?: string;
    readonly region?: string;
    /** The servers that run together and link to each other directly (docs/design/statenet-network.md, "Groups"); default the host's name */
    readonly group?: string;
    /** The relays this server links up to, in order; through them it reaches the aggregate and the other groups */
    readonly relays?: readonly string[];
    /** How long a server's ownership of a namespace lasts without renewal; 10 seconds by default */
    readonly leaseMs?: number;
    /** How often the server heartbeats and reads the directory again; 2 seconds by default */
    readonly heartbeatMs?: number;
}

/** What the node needs of one workspace's services: hosting its namespaces and hearing of part changes made elsewhere */
export interface HostedWorkspace {
    hostInstance(address: string, epoch: number): Promise<Authority | undefined>;
    releaseInstance(address: string): Promise<void>;
    partChangedElsewhere(kind: string, name: string): Promise<void>;
    resyncParts(): void;
}

/** What the node needs of the server: its workspaces, opened on first use */
export interface StatenetWorkspaces {
    get(workspaceId: string): Promise<HostedWorkspace>;
    /** The workspace's services if it is open now; undefined otherwise */
    peek(workspaceId: string): Promise<HostedWorkspace> | undefined;
    /** Every workspace open now */
    open(): Array<Promise<HostedWorkspace>>;
}

/** Owners a server may not have met yet, read when an address names one by number */
export interface OwnerLearning {
    learn(name: string): Promise<void>;
}

/**
 * Namespaces the server hosts itself rather than in a workspace's services: a person's settings
 * (docs/design/person-settings.md). Each is still saved through the aggregate in a workspace
 */
export interface ServerNamespaces {
    holds(address: string): boolean;
    hosted(address: string, epoch: number): Promise<Authority>;
    release(address: string): Promise<void>;
}

/**
 * The namespaces a server's owner node orders, started in the workspace `NamespaceWorkspaces` names for each address:
 * an instance, a part, the part index or a dataset, under the epoch the node took it under; or by the server itself
 * (`own`)
 */
export function namespaceHost(workspaces: StatenetWorkspaces, namespaces: Pick<NamespaceWorkspaces, 'of'>, owners?: OwnerLearning, taken?: (address: string, workspaceId: string) => void, own?: ServerNamespaces): NamespaceHost {
    return {
        authority: async (address, epoch): Promise<Authority> => {
            if (own?.holds(address) === true) {
                await owners?.learn(address.split('/')[0] ?? '');
                return own.hosted(address, epoch);
            }
            const workspaceId = await namespaces.of(address);
            if (workspaceId === undefined) throw new Error(`No workspace is known for ${address}`);
            taken?.(address, workspaceId);
            // the address names its owner by number, which this server may not have met yet
            await owners?.learn(address.split('/')[0] ?? '');
            const authority = await (await workspaces.get(workspaceId)).hostInstance(address, epoch);
            if (authority === undefined) throw new Error(`No namespace at ${address}`);
            return authority;
        },
        release: async (address) => {
            if (own?.holds(address) === true) return own.release(address);
            const workspaceId = await namespaces.of(address);
            const services = workspaceId === undefined ? undefined : await workspaces.peek(workspaceId)?.catch(() => undefined);
            await services?.releaseInstance(address);
        }
    };
}

/** What a server's statenet node is made of: its storage and its workspaces */
export interface StatenetNodeOptions {
    readonly authority: StatenetAuthority;
    /**
     * The coordinator of a server with no relays, which runs its aggregate in its process. A server with relays reaches
     * the directory and ownership over its link up, at the aggregate (docs/design/statenet-persistence.md)
     */
    readonly coordinator?: Coordinator;
    readonly workspaces: StatenetWorkspaces;
    readonly namespaces: NamespaceWorkspaces;
    /** The part changes the other servers announce; absent, none are heard */
    readonly partChanges?: PartChangeFeed;
    readonly owners?: OwnerLearning;
    /** The namespaces the server hosts itself (a person's settings) */
    readonly own?: ServerNamespaces;
    readonly options: StatenetOptions;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

export interface StatenetNode {
    readonly nodeId: string;
    /** The node's own keys: its certificate's, and the write tokens' it signs */
    readonly keys: KeyPair;
    readonly mesh: OwnerMesh;
    /** What each workspace's services place their instances with */
    readonly placement: InstancePlacement;
    /** The name the server's part changes are announced under (`announceAs`) */
    readonly announceAs: string;
    /** Who orders each namespace, as the coordinator keeps it */
    readonly ownership: OwnershipStore;
    /** Reads the directory again now */
    refresh(): Promise<void>;
    stop(): Promise<void>;
}

/**
 * Starts a server's node of the statenet (docs/design/statenet-relays.md, "Topology, in steps", 2 and 3): it registers
 * in the directory and heartbeats, signs its own node certificate, runs an owner node of its instances with the mesh
 * the other servers and relays link to, and hears the part changes the other servers make. The instance of a namespace
 * this server takes over is started in the workspace `namespaces` names
 */
export async function startStatenetNode(made: StatenetNodeOptions): Promise<StatenetNode> {
    const { authority, workspaces, namespaces, options, report, owners, own } = made;
    const nodeId = options.nodeId ?? `${hostname().toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-${randomUUID().slice(0, 8)}`;
    const region = options.region ?? '';
    const group = options.group ?? hostname().toLowerCase().replace(/[^a-z0-9.-]+/g, '-');
    const heartbeatMs = options.heartbeatMs ?? 2_000;
    const keys: KeyPair = generateGrantKey();
    const issued = await authority.issue(nodeId, 'owner', keys.publicKey, region, group);
    const authorityPublicKey = issued.authorityPublicKey;
    let certificate = issued.certificate;
    let certifiedAt = Date.now();
    let view: DirectoryView = { nodes: [], owners: {}, keys: {} };
    const record = (address: string, workspaceId: string): Promise<void> => namespaces.record(address, workspaceId);
    /** The workspaces of the namespaces this server took over, so it keeps them open */
    const recorded = new Map<string, string>();
    const host = namespaceHost(workspaces, namespaces, owners, (address, workspaceId) => recorded.set(address, workspaceId), own);

    const readDirectory = async (): Promise<void> => {
        const before = JSON.stringify(view.nodes);
        view = await directory.view();
        if (JSON.stringify(view.nodes) !== before) mesh?.directoryChanged();
    };

    let mesh: OwnerMesh | undefined;
    /** Who orders each namespace, and the directory: the aggregate's, over the link up, or the server's own */
    const coordinate: Coordinate = async (ask) => {
        const uplink = mesh?.uplink;
        if (uplink !== undefined) return uplink.coordinate(ask);
        if (made.coordinator !== undefined) return made.coordinator.answer(ask, nodeId);
        return { ok: false, reason: `${nodeId} has no link up to the aggregate` };
    };
    const directory = meshDirectory(coordinate);
    const ownership = meshOwnership(coordinate);
    /** The relay this server's uplink is linked to, once it has linked */
    let parent: string | undefined;
    const register = (): Promise<void> =>
        directory.register({ id: nodeId, role: 'owner', region, group, endpoint: options.meshUrl ?? (mesh as OwnerMesh).url, publicKey: keys.publicKey, protocol: MESH_PROTOCOL, ...(parent === undefined ? {} : { parent }) });
    mesh = await startOwnerMesh({
        nodeId,
        region,
        group,
        ...(options.relays === undefined || options.relays.length === 0 ? {} : { relays: options.relays }),
        keys,
        certificate: () => certificate,
        authorityPublicKey,
        // another server links only while the directory lists it with the key it shows; a relay that dials a server
        // (the relays of statenet-relays.md) is let in by its certificate
        requireListed: ['owner'],
        reread: () => readDirectory(),
        certify: async (presented, claims) => {
            if (claims.role === 'owner' && !view.nodes.some((node) => node.id === claims.nodeId && node.publicKey === claims.publicKey)) return undefined;
            return authority.renew(presented);
        },
        ownership,
        host,
        directory: () => view,
        // what it owned is saved first (ending its leases before would fence its last saves), then it leaves while its
        // link up, the way to the coordinator, is still open
        leaving: () => directory.release(nodeId),
        policy: new ClaimPolicy(),
        ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
        ...(options.meshHost === undefined ? {} : { listenHost: options.meshHost }),
        port: options.meshPort,
        // the relay the uplink reached is this server's parent in the directory, the way to it from other groups
        onUplinked: (relayId) => {
            parent = relayId;
            if (mesh !== undefined) void register().then(readDirectory).catch((error: unknown) => report('The statenet node could not list its relay', { node: nodeId, error: error instanceof Error ? error.name : 'error' }));
        }
    });
    const running = mesh;
    await register();
    await readDirectory();

    const beat = setInterval(() => {
        void (async () => {
            if (!(await directory.heartbeat(nodeId))) await register();
            // a server with no relays coordinates itself, and sweeps its own directory
            await made.coordinator?.directory.sweep(heartbeatMs * 5);
            await readDirectory();
            // the server's own certificate, signed again well before it ends
            if (Date.now() - certifiedAt > CERTIFICATE_MS / 2) {
                certificate = (await authority.issue(nodeId, 'owner', keys.publicKey, region, group)).certificate;
                certifiedAt = Date.now();
            }
            // a workspace whose instances this server owns stays open while they are owned, though their views are at other servers
            for (const address of running.node.owned()) {
                const workspaceId = recorded.get(address);
                if (workspaceId !== undefined && workspaces.peek(workspaceId) !== undefined) void workspaces.get(workspaceId).catch(() => undefined);
            }
        })().catch((error: unknown) => report('The statenet heartbeat failed', { node: nodeId, error: error instanceof Error ? error.message : String(error) }));
    }, heartbeatMs);
    beat.unref();

    /** Where a namespace is: placed again after the directory is read once more, when its owner was not known yet */
    const placed = async <T>(work: () => Promise<T>): Promise<T> => {
        try {
            return await work();
        } catch (error) {
            await readDirectory();
            return work().catch(() => {
                throw error;
            });
        }
    };

    /**
     * Takes a namespace, waiting while it is refused: just after the servers restart, its owner of record may not be
     * linked yet, or no longer host it, and its lease holds it until it runs out. So the claim is tried again, with the
     * directory read afresh, until a little past one lease
     */
    const claimWaiting = async (address: string): Promise<boolean> => {
        const until = Date.now() + (options.leaseMs ?? 10_000) + 2_000;
        for (let wait = 200; ; wait = Math.min(wait * 2, 1_000)) {
            if (await placed(() => running.node.claim(address))) return true;
            if (Date.now() + wait > until) return false;
            await new Promise((resolve) => setTimeout(resolve, wait));
            await readDirectory();
        }
    };

    const placement: InstancePlacement = {
        claim: async (address, workspaceId) => {
            await record(address, workspaceId);
            return claimWaiting(address);
        },
        epochOf: (address) => running.node.epochOf(address),
        connect: async (address, workspaceId, connection, access, here) => {
            await record(address, workspaceId);
            return placed(() => running.connect(address, connection, access, here));
        },
        upstream: running.relay
    };

    const changes = await made.partChanges?.(
        nodeId,
        (notice) => {
            void workspaces
                .peek(notice.workspaceId)
                ?.then((services) => services.partChangedElsewhere(notice.kind, notice.name))
                .catch((error: unknown) => report('A part change from another server was not taken', { node: nodeId, error: error instanceof Error ? error.message : String(error) }));
        },
        () => {
            for (const open of workspaces.open()) void open.then((services) => services.resyncParts()).catch(() => undefined);
        }
    );

    report('Statenet node started', { node: nodeId, mesh: options.meshUrl ?? running.url });
    let stopped = false;
    return {
        nodeId,
        keys,
        mesh: running,
        placement,
        announceAs: nodeId,
        ownership,
        refresh: readDirectory,
        stop: async () => {
            if (stopped) return;
            stopped = true;
            clearInterval(beat);
            await changes?.close();
            // the mesh saves what it owned, then leaves (`leaving`), then closes its links
            await running.close();
        }
    };
}
