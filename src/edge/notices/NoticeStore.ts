/**
 * Notices (docs/design/stateui-hard-ip-gaps.md, G5): what an app's server logic tells a member of its workspace
 * (`notice`), kept per person and shown on Your apps, and the counts apps keep on themselves for a person (`badge`).
 * A person's preferences say how notices reach them beyond Your apps: by email (one at a time, or a daily digest) and
 * by Web Push to the browsers they subscribed
 */

/** A notice as an app's logic gives it, for one person */
export interface NewNotice {
    readonly userId: string;
    readonly workspaceId: string;
    readonly appId: string;
    readonly title: string;
    readonly body?: string;
    /** The screen of the app opening the notice shows */
    readonly screen?: string;
    /** Values under `$.app` written when it is opened */
    readonly state?: Readonly<Record<string, unknown>>;
}

/** A notice as it is kept */
export interface StoredNotice extends NewNotice {
    readonly id: string;
    readonly read: boolean;
    /** Sent by email, alone or in a digest */
    readonly mailed: boolean;
    readonly createdAt: Date;
}

/** An app's own count for a person, shown on the app in Your apps */
export interface AppBadge {
    readonly workspaceId: string;
    readonly appId: string;
    readonly count: number;
}

/**
 * How notices reach a person beyond Your apps, after the library's `identity.preferences` (`emailNotices`): by email,
 * by Web Push, and with `dailyDigest` email comes once a day, the day's unread notices in one email
 */
export interface NoticePreferences {
    readonly emailNotices: boolean;
    readonly pushNotices: boolean;
    readonly dailyDigest: boolean;
}

export const DEFAULT_NOTICE_PREFERENCES: NoticePreferences = { emailNotices: true, pushNotices: false, dailyDigest: false };

/** A browser's Web Push subscription (`PushSubscription.toJSON()`) */
export interface PushSubscriptionRecord {
    readonly endpoint: string;
    readonly p256dh: string;
    readonly auth: string;
}

/** The most notices kept per person: adding more drops the oldest */
export const MAX_NOTICES_PER_PERSON = 500;
/** The most browsers one person subscribes */
export const MAX_PUSH_SUBSCRIPTIONS = 10;

export interface NoticeStore {
    /** Keeps the notices, each person's oldest dropped past `MAX_NOTICES_PER_PERSON` */
    add(notices: readonly NewNotice[]): Promise<StoredNotice[]>;
    /** A person's newest notices first */
    list(userId: string, limit: number): Promise<StoredNotice[]>;
    get(userId: string, id: string): Promise<StoredNotice | undefined>;
    /** How many of a person's notices are unread */
    unread(userId: string): Promise<number>;
    /** Marks the notices read, or all the person's with no ids; answers how many changed */
    markRead(userId: string, ids?: readonly string[]): Promise<number>;
    /** A person's unread notices not yet mailed, oldest first: what a digest sends */
    unmailed(userId: string): Promise<StoredNotice[]>;
    markMailed(userId: string, ids: readonly string[]): Promise<void>;
    /** Sets an app's count for a person; 0 removes it */
    setBadge(userId: string, workspaceId: string, appId: string, count: number): Promise<void>;
    badges(userId: string): Promise<AppBadge[]>;
    /** The person's preferences, the defaults when they set none */
    preferences(userId: string): Promise<NoticePreferences>;
    setPreferences(userId: string, preferences: NoticePreferences): Promise<void>;
    /** Keeps a browser's subscription (replacing one of the same endpoint), the oldest dropped past `MAX_PUSH_SUBSCRIPTIONS` */
    subscribe(userId: string, subscription: PushSubscriptionRecord): Promise<void>;
    unsubscribe(userId: string, endpoint: string): Promise<void>;
    subscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
}
