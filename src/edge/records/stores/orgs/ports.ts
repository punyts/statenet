/**
 * What the org stores need of the rows that stay in Postgres (docs/design/edge-state.md, "What stays a table"): a
 * workspace's streams, chats, StateUI tables and people's state. statenet-server fills them
 */

/** An org workspace's rows, for exporting and deleting an org */
export interface WorkspaceRows {
    /**
     * The workspace's rows, as the org's export shows them: the StateUI tables' exports by key, `states` (each person's
     * state of each app, by statenet address: `{ address, revision, updatedAt, state, meta }`, in address order) and
     * `streams` (`{ owner, hash, size, stored_at }`, no bytes)
     */
    export(workspaceId: string): Promise<Record<string, unknown>>;
    /** Deletes every row of the workspace: its StateUI tables', streams, chats and stamps */
    remove(workspaceId: string): Promise<void>;
}

/** What an org's retention sweep removes from the rows of its workspace */
export interface RetentionRows {
    /**
     * Deletes the workspace's chat entries from before `before`, and answers how many went, with the instance addresses
     * of the workspace not changed since `before` whose owner is none of `memberIds` (people no longer in the org, and the
     * workspace's own preview state), for the caller to remove through the aggregate
     */
    sweep(workspaceId: string, before: Date, memberIds: readonly string[]): Promise<{ readonly chats: number; readonly addresses: readonly string[] }>;
}
