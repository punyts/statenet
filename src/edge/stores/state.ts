/** A namespace's head: its address, revision and last save */
export interface StateHead {
    readonly address: string;
    readonly revision: number;
    readonly updatedAt: Date;
    /** The node that orders it now (its lease not run out) and its epoch, when one does */
    readonly authority?: { readonly node: string; readonly epoch: number };
}

/** A pending request on a workspace's dataset, as the index keeps it: no values */
export interface PendingRequestRow {
    readonly address: string;
    readonly id: string;
    readonly workspaceId: string;
    /** Who asked, by the name the access went by */
    readonly subject: string;
    readonly at: Date;
    readonly until: Date;
}

/** The heads of the namespaces each workspace holds, read under its row-level security */
export interface StateHeadStore {
    /** The addresses of every namespace of a workspace */
    addresses(workspaceId: string): Promise<string[]>;
    /** The addresses of people's state of an app (`<owner>/instance/<app>`) in a workspace */
    appAddresses(workspaceId: string, appId: string): Promise<string[]>;
    /** The heads under each address prefix, without test runs' (`….test`), by address, with their authority */
    heads(workspaceId: string, prefixes: readonly string[]): Promise<StateHead[]>;
    /** The heads under an address prefix, without test runs', the latest saved first */
    recent(workspaceId: string, prefix: string): Promise<StateHead[]>;
    /** The org's members with their own state of an app in its workspace, the latest saved first */
    users(workspaceId: string, appId: string, orgId: string): Promise<Array<{ readonly userId: string; readonly name: string; readonly updatedAt: Date }>>;
    /** A namespace's value and last save, read together; `undefined` when it has none */
    read(workspaceId: string, address: string): Promise<{ readonly updatedAt: Date; readonly value: Record<string, unknown> } | undefined>;
    /** Lets go at once of what a node orders, for the next server on the database */
    releaseLeases(nodeId: string): Promise<void>;
}

/** The requests waiting on the datasets of workspaces (`pending_request`) */
export interface PendingRequestStore {
    /** Those that still wait at `now`, oldest first, at most `limit` */
    of(workspaceIds: readonly string[], now: Date, limit: number): Promise<PendingRequestRow[]>;
    count(workspaceIds: readonly string[], now: Date): Promise<number>;
}
