import { randomUUID } from 'node:crypto';
import { DEFAULT_NOTICE_PREFERENCES, MAX_NOTICES_PER_PERSON, MAX_PUSH_SUBSCRIPTIONS } from './NoticeStore.js';
import type { AppBadge, NewNotice, NoticePreferences, NoticeStore, PushSubscriptionRecord, StoredNotice } from './NoticeStore.js';

/** Notices kept in memory: for tests and a server without Postgres. Lost at a restart */
export class MemoryNoticeStore implements NoticeStore {
    private readonly notices = new Map<string, StoredNotice[]>();
    private readonly badgeMap = new Map<string, Map<string, AppBadge>>();
    private readonly prefs = new Map<string, NoticePreferences>();
    private readonly subs = new Map<string, PushSubscriptionRecord[]>();

    private of(userId: string): StoredNotice[] {
        const key = userId.toLowerCase();
        let list = this.notices.get(key);
        if (list === undefined) {
            list = [];
            this.notices.set(key, list);
        }
        return list;
    }

    private change(userId: string, ids: ReadonlySet<string> | undefined, update: (notice: StoredNotice) => StoredNotice | undefined): number {
        const list = this.of(userId);
        let changed = 0;
        list.forEach((notice, index) => {
            if (ids !== undefined && !ids.has(notice.id)) return;
            const next = update(notice);
            if (next === undefined) return;
            list[index] = next;
            changed += 1;
        });
        return changed;
    }

    async add(notices: readonly NewNotice[]): Promise<StoredNotice[]> {
        const now = new Date();
        return notices.map((notice) => {
            const stored: StoredNotice = { ...notice, id: randomUUID(), read: false, mailed: false, createdAt: now };
            const list = this.of(notice.userId);
            list.push(stored);
            if (list.length > MAX_NOTICES_PER_PERSON) list.splice(0, list.length - MAX_NOTICES_PER_PERSON);
            return stored;
        });
    }

    async list(userId: string, limit: number): Promise<StoredNotice[]> {
        return [...this.of(userId)].reverse().slice(0, limit);
    }

    async get(userId: string, id: string): Promise<StoredNotice | undefined> {
        return this.of(userId).find((notice) => notice.id === id);
    }

    async unread(userId: string): Promise<number> {
        return this.of(userId).filter((notice) => !notice.read).length;
    }

    async markRead(userId: string, ids?: readonly string[]): Promise<number> {
        return this.change(userId, ids === undefined ? undefined : new Set(ids), (notice) => (notice.read ? undefined : { ...notice, read: true }));
    }

    async unmailed(userId: string): Promise<StoredNotice[]> {
        return this.of(userId).filter((notice) => !notice.read && !notice.mailed);
    }

    async markMailed(userId: string, ids: readonly string[]): Promise<void> {
        this.change(userId, new Set(ids), (notice) => (notice.mailed ? undefined : { ...notice, mailed: true }));
    }

    async setBadge(userId: string, workspaceId: string, appId: string, count: number): Promise<void> {
        const key = userId.toLowerCase();
        const badges = this.badgeMap.get(key) ?? new Map<string, AppBadge>();
        this.badgeMap.set(key, badges);
        if (count <= 0) badges.delete(`${workspaceId}/${appId}`);
        else badges.set(`${workspaceId}/${appId}`, { workspaceId, appId, count });
    }

    async badges(userId: string): Promise<AppBadge[]> {
        return [...(this.badgeMap.get(userId.toLowerCase())?.values() ?? [])];
    }

    async preferences(userId: string): Promise<NoticePreferences> {
        return this.prefs.get(userId.toLowerCase()) ?? DEFAULT_NOTICE_PREFERENCES;
    }

    async setPreferences(userId: string, preferences: NoticePreferences): Promise<void> {
        this.prefs.set(userId.toLowerCase(), { ...preferences });
    }

    async subscribe(userId: string, subscription: PushSubscriptionRecord): Promise<void> {
        const key = userId.toLowerCase();
        const list = (this.subs.get(key) ?? []).filter((kept) => kept.endpoint !== subscription.endpoint);
        list.push({ ...subscription });
        if (list.length > MAX_PUSH_SUBSCRIPTIONS) list.splice(0, list.length - MAX_PUSH_SUBSCRIPTIONS);
        this.subs.set(key, list);
    }

    async unsubscribe(userId: string, endpoint: string): Promise<void> {
        const key = userId.toLowerCase();
        this.subs.set(key, (this.subs.get(key) ?? []).filter((kept) => kept.endpoint !== endpoint));
    }

    async subscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
        return [...(this.subs.get(userId.toLowerCase()) ?? [])];
    }
}
