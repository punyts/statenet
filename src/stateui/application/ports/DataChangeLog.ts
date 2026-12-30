/** What happened to a record or one of its fields, or to the log itself: started (turned on) or stopped (turned off) */
export type DataChangeKind = 'added' | 'changed' | 'deleted' | 'started' | 'stopped';

/** The kinds of a change, in the order the log names them */
export const DATA_CHANGE_KINDS: readonly DataChangeKind[] = ['added', 'changed', 'deleted', 'started', 'stopped'];

/**
 * One entry of a dataset's change log (docs/design/stateui-hard-ip-gaps.md, G8): who, when, which record and field,
 * and what happened. It never holds a value
 */
export interface DataChange {
    readonly dataset: string;
    /** The record's key; empty for the log's own entries (started, stopped) */
    readonly key: string;
    /** The field that changed; absent when the record was added or deleted */
    readonly field?: string;
    readonly kind: DataChangeKind;
    /** The writer's owner number; absent for the server's own logic */
    readonly actor?: string;
    /** The writer's party in the workspace (G1); null when they have none, or for the server's own logic */
    readonly party: string | null;
    /** ISO 8601 */
    readonly at: string;
}

/** An entry as the log returns it: with its place in the log, newest highest */
export interface LoggedDataChange extends DataChange {
    readonly seq: number;
}

/** What a read of a dataset's log asks for: every filter given must hold. Newest first */
export interface DataChangeQuery {
    readonly dataset: string;
    /** One record's history */
    readonly key?: string;
    /** One person's changes, by party */
    readonly party?: string;
    /** ISO 8601, inclusive */
    readonly from?: string;
    /** ISO 8601, exclusive */
    readonly to?: string;
    /** Entries older than this `seq` only: the next page */
    readonly before?: number;
    readonly limit: number;
}

/** How long a workspace keeps its change log when it set nothing */
export const DEFAULT_RETENTION_DAYS = 365;
/** The shortest and longest retention a workspace may set */
export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 3650;

/** True when `days` is a retention a workspace may set */
export function isRetentionDays(days: unknown): days is number {
    return typeof days === 'number' && Number.isInteger(days) && days >= MIN_RETENTION_DAYS && days <= MAX_RETENTION_DAYS;
}

/**
 * Where the change logs of the workspaces' datasets are kept (docs/design/stateui-hard-ip-gaps.md, G8): written by the
 * datasets' authorities for the datasets that turn it on, read by apps through `$.functions.host.history`, and purged
 * after each workspace's retention
 */
export interface DataChangeLog {
    append(workspaceId: string, changes: readonly DataChange[]): Promise<void>;
    read(workspaceId: string, query: DataChangeQuery): Promise<LoggedDataChange[]>;
    /** The days a workspace keeps its entries */
    retention(workspaceId: string): Promise<number>;
    setRetention(workspaceId: string, days: number): Promise<void>;
    /** Removes every entry older than its workspace's retention at `now`; answers how many */
    purge(now: Date): Promise<number>;
}
