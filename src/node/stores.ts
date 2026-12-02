import type { KeyPair } from '../mesh/certificates.js';
import type { DirectoryView } from '../mesh/protocol.js';

/** A node of the statenet as the directory lists it */
export interface DirectoryNode {
    readonly id: string;
    readonly role: 'owner' | 'relay' | 'aggregate';
    readonly region?: string;
    readonly endpoint?: string;
    readonly publicKey?: string;
    readonly parent?: string;
    /** The nodes that run together (docs/design/statenet-network.md, "Groups"); '' or none for a node with none */
    readonly group?: string;
    readonly capacity?: number;
    readonly protocol?: number;
}

/**
 * The directory of the statenet as a node keeps itself in it (docs/design/statenet-relays.md, "The directory"): a node
 * registers when it starts and heartbeats every few seconds; `sweep` takes out the ones that missed their heartbeats.
 * `@punyts/statenet-pg` stores it in Postgres
 */
export interface NodeDirectory {
    register(node: DirectoryNode): Promise<void>;
    /** False when the node is no longer in the directory (it was swept out): it must register again */
    heartbeat(nodeId: string): Promise<boolean>;
    /** Takes a node out of the directory at once (a relay whose link to the aggregate closed) */
    remove(nodeId: string): Promise<void>;
    /** Takes out the nodes whose last heartbeat is older than `staleMs` */
    sweep(staleMs: number): Promise<unknown>;
    /** Every node with its role, region, endpoint, key, group and parent, and every owner's grant-signing key */
    view(): Promise<DirectoryView>;
    /** Frees what a stopping node ordered at once, rather than when its leases run out, and takes it out of the directory */
    release(nodeId: string): Promise<void>;
}

/** The key pair of the statenet's certificate authority, made once by the first that asks, the same for every process after */
export interface AuthorityKeys {
    keys(): Promise<KeyPair>;
}

/** An owner as the statenet numbers it: a person's, an org's or a system owner's, and the workspace that is its tree */
export interface OwnerRow {
    readonly number: string;
    readonly kind: 'user' | 'org' | 'system';
    readonly id: string;
    readonly workspaceId?: string;
}

/** Where the owners' numbers are read from (`statenet_owner` in `@punyts/statenet-pg`) */
export interface OwnerStore {
    all(): Promise<readonly OwnerRow[]>;
    /** The owners whose id or workspace is one of these */
    byIds(ids: readonly string[]): Promise<readonly OwnerRow[]>;
    byNumber(number: string): Promise<readonly OwnerRow[]>;
}

/**
 * Which workspace each statenet address is in (docs/design/statenet-network.md, S11): the workspace whose row-level
 * security holds a person's state of an app. A node records it before it sends anything for an address, and the
 * aggregate reads it at each load, save and removal
 */
export interface NamespaceWorkspaces {
    /**
     * Records the workspace of an address that has none. An address already recorded keeps its workspace: only `place`
     * changes it, so the last save of an instance still open where its app was cannot take it back
     */
    record(address: string, workspaceId: string): Promise<void>;
    /** Puts an address in a workspace, whichever it was in: a move */
    place(address: string, workspaceId: string): Promise<void>;
    /** The workspace of an address, if one is recorded */
    of(address: string): Promise<string | undefined>;
    /** The epoch an address's head holds now, read in its workspace; 0 for none */
    epochOf(address: string, workspaceId: string): Promise<number>;
}

/** A part another server changed, as it announced it */
export interface PartNotice {
    readonly workspaceId: string;
    readonly kind: string;
    readonly name: string;
}

/**
 * Listens for the part changes other servers on the same storage announce, skipping this node's own (`source`);
 * `onResync` is called when notices may have been missed
 */
export type PartChangeFeed = (source: string, listener: (notice: PartNotice) => void, onResync: () => void) => Promise<{ close(): Promise<void> }>;
