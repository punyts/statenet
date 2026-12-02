import type { PendingRequestStore } from '../stores/state.js';
import { datasetOf } from '../grants/StateGrants.js';

/** A pending request on a workspace's dataset, as the index lists it: no values */
export interface PendingRequest {
    readonly workspaceId: string;
    readonly dataset: string;
    readonly id: string;
    /** Who asked, by the name the access went by (an owner number, or `org:<number>`) */
    readonly subject: string;
    readonly at: Date;
    readonly until: Date;
}

/** The most requests a list shows */
const LIMIT = 500;

/**
 * The pending requests on the datasets of workspaces, read from statenet-pg's `pending_request`, which each dataset's
 * namespace keeps as it saves (docs/design/statenet-requests.md, R3c). It holds no values: a page asks the dataset's
 * authority for those. The store reads it scoped to the workspaces, as its row-level security asks
 */
export class PendingRequests {
    constructor(private readonly store: PendingRequestStore) {}

    /** The pending requests on the datasets of these workspaces that still wait, oldest first */
    async of(workspaceIds: readonly string[], now: Date = new Date()): Promise<PendingRequest[]> {
        if (workspaceIds.length === 0) return [];
        return (await this.store.of(workspaceIds, now, LIMIT)).flatMap((row) => {
            const data = datasetOf(row.address);
            return data === undefined ? [] : [{ workspaceId: row.workspaceId, dataset: data.dataset, id: row.id, subject: row.subject, at: row.at, until: row.until }];
        });
    }

    /** How many requests wait on the datasets of these workspaces */
    async count(workspaceIds: readonly string[], now: Date = new Date()): Promise<number> {
        if (workspaceIds.length === 0) return 0;
        return this.store.count(workspaceIds, now);
    }
}
