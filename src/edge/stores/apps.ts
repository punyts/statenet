/**
 * What people using a workspace's apps may do to one of its datasets (docs/design/statenet-requests.md, R3c): write it,
 * or request changes, which wait `requestDays` for a decision
 */
/**
 * What people using a workspace's apps may do to one of its datasets: change it (`write`), ask to (`request`), or
 * only read it and change what record and field rights give them (`read`, docs/design/statenet-record-field-rights.md)
 */
export interface DatasetSetting {
    readonly rights: 'write' | 'request' | 'read' | 'add';
    readonly requestDays: number;
}

/** A dataset nobody set: written, and requests would wait a week */
export const DEFAULT_DATASET_SETTING: DatasetSetting = Object.freeze({ rights: 'write', requestDays: 7 });

/** The apps workspaces hold, read under the workspaces' row-level security */
export interface WorkspaceAppStore {
    /** Which of these workspaces hold an app */
    holding(appId: string, workspaceIds: readonly string[]): Promise<string[]>;
    /** The ids of a workspace's apps */
    appIds(workspaceId: string): Promise<string[]>;
    hasApp(workspaceId: string, appId: string): Promise<boolean>;
    /** The names of the apps of these ids that the workspaces can read, by id */
    appNames(appIds: readonly string[], workspaceIds: readonly string[]): Promise<Map<string, string>>;
}

/** What people using each workspace's apps may do to its datasets */
export interface DatasetSettingStore {
    /** The id of a workspace's dataset by name */
    partId(workspaceId: string, dataset: string): Promise<string | undefined>;
    /** The settings that were set, by dataset name */
    settings(workspaceId: string): Promise<Map<string, DatasetSetting>>;
    set(workspaceId: string, partId: string, setting: DatasetSetting, at: Date, by: string | undefined): Promise<void>;
}

/** A move of an app into an org as its row keeps it */
export interface AppMoveRecord {
    readonly orgId: string;
    /** What the copy made, kept so a move tried again answers the same */
    readonly copied?: unknown;
    readonly moved: boolean;
}

/** What one move's transaction moves */
export interface AppMoveInput {
    readonly userId: string;
    readonly appId: string;
    readonly orgId: string;
    /** The person's workspace and the org's */
    readonly from: string;
    readonly into: string;
    readonly fromNumber: string;
    readonly intoNumber: string;
    /** The hashes of the streams the app's parts hold; those its instances hold are added */
    readonly partHashes: readonly string[];
    /** Written to the org's audit log */
    readonly detail: Record<string, unknown>;
}

/** Moves of apps from a person's workspace into an org's (`app_move`), each finished from its row when cut short */
export interface AppMoveStore {
    pending(userId: string, appId: string): Promise<AppMoveRecord | undefined>;
    start(userId: string, appId: string, orgId: string): Promise<void>;
    copied(userId: string, appId: string, copied: unknown): Promise<void>;
    /**
     * In one transaction: copies the streams to the org, moves the app's rows (its preview errors, chats), its links and
     * the entries of who opened them, makes the mover its creator, writes the audit log and marks the move done
     */
    move(input: AppMoveInput): Promise<void>;
    forget(userId: string, appId: string): Promise<void>;
}
