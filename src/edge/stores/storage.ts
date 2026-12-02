/**
 * Runs `work` while no other holder of the same key runs it, on any server of the database: for the check-then-make of
 * Magnetic's own apps (the page apps, the editors, the home apps), which two servers starting at once would otherwise
 * both make, the second failing on the first's revision
 */
export type Exclusive = <T>(key: string, work: () => Promise<T>) => Promise<T>;

/** The lock of the apps Magnetic makes in its system workspace, which share its theme */
export const SYSTEM_APPS_LOCK = 'system-apps';

/** The lock of the apps Magnetic makes in a person's workspace */
export const userAppsLock = (userId: string): string => `user-apps:${userId}`;

/** No other server: `work` runs at once */
export const alone: Exclusive = (_key, work) => work();

/** What Magnetic last made of each of its own apps in a workspace: a small JSON object per name */
export interface StampStore {
    get<T extends object>(workspaceId: string, name: string): Promise<T | undefined>;
    set(workspaceId: string, name: string, value: object): Promise<void>;
}
