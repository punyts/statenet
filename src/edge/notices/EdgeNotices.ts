import type { Report } from '@punyts/core';
import { nextCronText } from '@punyts/stateui-app/core';
import type { LogicBadge, LogicNotice } from '@punyts/stateui-app/core';
import type { AppNotices, NoticeInstance } from '../../stateui/application/ports/AppNotices.js';
import type { ClaimedJob, JobInstance, JobStore } from '../../stateui/application/ports/JobStore.js';
import type { Mailer, NoticeMailItem } from '../mail/Mailer.js';
import type { Language } from '../person/settings.js';
import type { PartyStore } from '../stores/parties.js';
import { type AppBadge, MAX_NOTICES_PER_PERSON, type NoticePreferences, type NoticeStore, type PushSubscriptionRecord, type StoredNotice } from './NoticeStore.js';
import type { PushSender } from './webPush.js';

/** The app id of the digest jobs in the job store: no app has it, so the job runner hands them to `EdgeNotices.digest` */
export const DIGEST_APP = '~notices';
/** The digest job's id, one per person */
export const DIGEST_JOB = 'digest';
/** When the daily digest goes, a UTC cron schedule */
export const DIGEST_EVERY = '0 8 * * *';
/** The most notices one app sends in a minute, across its workspace */
export const NOTICES_PER_MINUTE = 120;

/** What delivery needs to know of a person */
export interface NoticePerson {
    readonly email?: string;
    readonly language: Language;
}

export interface EdgeNoticesOptions {
    readonly store: NoticeStore;
    readonly parties: Pick<PartyStore, 'userOf'>;
    /** Whether a person is a member of a workspace now (their own, or an org's) */
    readonly isMember: (workspaceId: string, userId: string) => Promise<boolean>;
    readonly person: (userId: string) => Promise<NoticePerson | undefined>;
    /** The app's name as notices show it */
    readonly appName: (workspaceId: string, appId: string) => Promise<string | undefined>;
    /** The origin links in mail point at */
    readonly origin: string;
    readonly mailer?: Mailer;
    readonly push?: PushSender;
    /** Where daily digests are kept as jobs; without it no digest goes and email comes per notice */
    readonly jobs?: JobStore;
    /** Writes values under `$.app` into the person's instance of the app, as opening a notice does */
    readonly open?: (instance: NoticeInstance, values: Readonly<Record<string, unknown>>) => Promise<void>;
    readonly report: Pick<Report, 'info'>;
    readonly now?: () => number;
}

/** A notice as Your apps and the service worker show it */
export interface NoticeView {
    readonly id: string;
    readonly app: string;
    readonly title: string;
    readonly body: string;
    readonly href: string;
    readonly read: boolean;
    readonly createdAt: string;
}

const SCREEN_IN_PATH = /^[a-z][a-z0-9-]*$/;

/** The page a notice opens: its app, on its screen when that is one a path can name */
export function noticeHref(notice: Pick<StoredNotice, 'appId' | 'screen'>): string {
    const app = `/apps/${encodeURIComponent(notice.appId)}`;
    return notice.screen !== undefined && SCREEN_IN_PATH.test(notice.screen) ? `${app}/screens/${notice.screen}` : app;
}

/**
 * Notices (docs/design/stateui-hard-ip-gaps.md, G5). The apps' `notice` commands reach only members of the app's
 * workspace, named by party: a party no member holds now is dropped, and an app sends at most `NOTICES_PER_MINUTE`.
 * Each notice is kept for the person and delivered by their preferences: by email at once (or in the daily digest,
 * a job of the job store) and by a Web Push to each browser they subscribed. Titles, bodies and addresses are never
 * reported
 */
export class EdgeNotices implements AppNotices {
    /** By `<workspace>/<app>`: when its notices of the last minute were sent */
    private readonly sent = new Map<string, number[]>();
    private readonly now: () => number;

    constructor(private readonly options: EdgeNoticesOptions) {
        this.now = options.now ?? Date.now;
    }

    notice(instance: NoticeInstance, notice: LogicNotice): void {
        void this.send(instance, notice).catch((error: unknown) => this.options.report.info('Notices were not sent', { app: instance.appId, reason: reasonOf(error) }));
    }

    badge(instance: NoticeInstance, badge: LogicBadge): void {
        void this.setBadge(instance, badge).catch((error: unknown) => this.options.report.info('A badge was not set', { app: instance.appId, reason: reasonOf(error) }));
    }

    /** Keeps and delivers a notice; answers how many people it reached and how many parties were dropped */
    async send(instance: NoticeInstance, notice: LogicNotice): Promise<{ readonly sent: number; readonly dropped: number }> {
        if (!this.allowed(instance, notice.to.length)) {
            this.options.report.info('Notices over the limit were dropped', { app: instance.appId, limit: NOTICES_PER_MINUTE });
            return { sent: 0, dropped: notice.to.length };
        }
        const users = new Set<string>();
        for (const party of notice.to) {
            const userId = await this.options.parties.userOf(instance.workspaceId, party);
            if (userId !== undefined && (await this.options.isMember(instance.workspaceId, userId))) users.add(userId.toLowerCase());
        }
        const dropped = notice.to.length - users.size;
        if (dropped > 0) this.options.report.info('Notices to parties that are not members were dropped', { app: instance.appId, dropped });
        if (users.size === 0) return { sent: 0, dropped };
        const stored = await this.options.store.add(
            [...users].map((userId) => ({
                userId,
                workspaceId: instance.workspaceId,
                appId: instance.appId,
                title: notice.title,
                ...(notice.body !== undefined && { body: notice.body }),
                ...(notice.screen !== undefined && { screen: notice.screen }),
                ...(notice.state !== undefined && { state: notice.state })
            }))
        );
        const app = (await this.options.appName(instance.workspaceId, instance.appId)) ?? '';
        await Promise.all(stored.map((kept) => this.deliver(kept, app).catch((error: unknown) => this.options.report.info('A notice was not delivered', { app: instance.appId, reason: reasonOf(error) }))));
        return { sent: stored.length, dropped };
    }

    private allowed(instance: NoticeInstance, count: number): boolean {
        const key = `${instance.workspaceId}/${instance.appId}`;
        const now = this.now();
        const times = (this.sent.get(key) ?? []).filter((at) => at > now - 60_000);
        if (times.length + count > NOTICES_PER_MINUTE) {
            this.sent.set(key, times);
            return false;
        }
        for (let index = 0; index < count; index += 1) times.push(now);
        this.sent.set(key, times);
        return true;
    }

    private async deliver(notice: StoredNotice, app: string): Promise<void> {
        const preferences = await this.options.store.preferences(notice.userId);
        if (preferences.emailNotices && !(preferences.dailyDigest && this.options.jobs !== undefined) && this.options.mailer?.notice !== undefined) {
            const person = await this.options.person(notice.userId);
            if (person?.email !== undefined && person.email !== '') {
                await this.options.mailer.notice({ to: person.email, digest: false, language: person.language, notices: [this.mailItem(notice, app)] });
                await this.options.store.markMailed(notice.userId, [notice.id]);
            }
        }
        if (preferences.pushNotices && this.options.push !== undefined) await this.pushTo(notice.userId);
    }

    private mailItem(notice: StoredNotice, app: string): NoticeMailItem {
        return { app, title: notice.title, ...(notice.body !== undefined && { body: notice.body }), link: `${this.options.origin}/notices/${encodeURIComponent(notice.id)}` };
    }

    /** Pushes to each browser the person subscribed; a subscription the push service no longer knows is dropped */
    private async pushTo(userId: string): Promise<void> {
        const push = this.options.push as PushSender;
        const subscriptions = await this.options.store.subscriptions(userId);
        await Promise.all(
            subscriptions.map(async (subscription: PushSubscriptionRecord) => {
                const outcome = await push(subscription);
                if (outcome === 'gone') await this.options.store.unsubscribe(userId, subscription.endpoint);
                else if (outcome === 'failed') this.options.report.info('A push was not sent', {});
            })
        );
    }

    private async setBadge(instance: NoticeInstance, badge: LogicBadge): Promise<void> {
        const userId = badge.to === undefined ? instance.person : await this.options.parties.userOf(instance.workspaceId, badge.to);
        if (userId === undefined || !(await this.options.isMember(instance.workspaceId, userId))) return;
        await this.options.store.setBadge(userId.toLowerCase(), instance.workspaceId, instance.appId, badge.count);
    }

    /** Whether the person is still a member of a workspace, asked once per workspace */
    private memberOf(userId: string): (workspaceId: string) => Promise<boolean> {
        const known = new Map<string, Promise<boolean>>();
        return (workspaceId) => {
            let answer = known.get(workspaceId);
            if (answer === undefined) {
                answer = this.options.isMember(workspaceId, userId);
                known.set(workspaceId, answer);
            }
            return answer;
        };
    }

    /** The person's notices from workspaces they are still a member of, newest first: a notice of an org they left is not theirs to see */
    private async kept(userId: string): Promise<StoredNotice[]> {
        const member = this.memberOf(userId);
        const kept: StoredNotice[] = [];
        for (const notice of await this.options.store.list(userId, MAX_NOTICES_PER_PERSON)) if (await member(notice.workspaceId)) kept.push(notice);
        return kept;
    }

    /** A person's newest notices, as Your apps shows them */
    async list(userId: string, limit = 50): Promise<NoticeView[]> {
        const notices = (await this.kept(userId)).slice(0, limit);
        const names = new Map<string, string>();
        const views: NoticeView[] = [];
        for (const notice of notices) {
            const key = `${notice.workspaceId}/${notice.appId}`;
            if (!names.has(key)) names.set(key, (await this.options.appName(notice.workspaceId, notice.appId)) ?? '');
            views.push({ id: notice.id, app: names.get(key) ?? '', title: notice.title, body: notice.body ?? '', href: `/notices/${encodeURIComponent(notice.id)}`, read: notice.read, createdAt: notice.createdAt.toISOString() });
        }
        return views;
    }

    /** The person's newest unread notice, which the service worker shows on a push */
    async latest(userId: string): Promise<NoticeView | undefined> {
        return (await this.list(userId, 20)).find((notice) => !notice.read);
    }

    async unread(userId: string): Promise<number> {
        return (await this.kept(userId)).filter((notice) => !notice.read).length;
    }

    /** The person's badges from apps of workspaces they are still a member of */
    async badges(userId: string): ReturnType<NoticeStore['badges']> {
        const member = this.memberOf(userId);
        const badges: AppBadge[] = [];
        for (const badge of await this.options.store.badges(userId)) if (await member(badge.workspaceId)) badges.push(badge);
        return badges;
    }

    markRead(userId: string, ids?: readonly string[]): Promise<number> {
        return this.options.store.markRead(userId, ids);
    }

    /**
     * Opens a notice: marks it read, writes its state into the person's instance of the app when they may still use
     * it, and answers the page to go to; undefined when the person has no such notice
     */
    async open(userId: string, id: string): Promise<string | undefined> {
        const notice = await this.options.store.get(userId, id);
        if (notice === undefined || !(await this.options.isMember(notice.workspaceId, userId))) return undefined;
        await this.options.store.markRead(userId, [id]);
        if (notice.state !== undefined && this.options.open !== undefined) {
            await this.options.open({ workspaceId: notice.workspaceId, appId: notice.appId, person: userId.toLowerCase() }, notice.state).catch((error: unknown) =>
                this.options.report.info('A notice\'s state was not written', { app: notice.appId, reason: reasonOf(error) })
            );
        }
        return noticeHref(notice);
    }

    preferences(userId: string): Promise<NoticePreferences> {
        return this.options.store.preferences(userId);
    }

    /** Keeps the person's preferences and keeps their digest job to them: there while they want a digest by email */
    async setPreferences(userId: string, preferences: NoticePreferences): Promise<void> {
        await this.options.store.setPreferences(userId, preferences);
        const jobs = this.options.jobs;
        if (jobs === undefined) return;
        const instance = digestInstance(userId);
        if (preferences.emailNotices && preferences.dailyDigest) {
            const due = nextCronText(DIGEST_EVERY, this.now());
            if (typeof due === 'number') await jobs.set(instance, { id: DIGEST_JOB, kind: 'every', every: DIGEST_EVERY, due, spec: `digest:${DIGEST_EVERY}` });
        } else await jobs.drop(instance, DIGEST_JOB);
    }

    subscribe(userId: string, subscription: PushSubscriptionRecord): Promise<void> {
        return this.options.store.subscribe(userId, subscription);
    }

    unsubscribe(userId: string, endpoint: string): Promise<void> {
        return this.options.store.unsubscribe(userId, endpoint);
    }

    /**
     * A daily digest job (the job runner's handler for `DIGEST_APP`): the person's unread notices not yet mailed, in one
     * email. `skipped` when there are none or the person no longer wants it; `failed` lets the runner retry
     */
    async digest(job: Pick<ClaimedJob, 'instance'>): Promise<'fired' | 'skipped' | 'failed'> {
        const userId = job.instance.person;
        const preferences = await this.options.store.preferences(userId);
        if (!preferences.emailNotices || !preferences.dailyDigest || this.options.mailer?.notice === undefined) return 'skipped';
        const member = this.memberOf(userId);
        const unmailed = await this.options.store.unmailed(userId);
        const notices: StoredNotice[] = [];
        const gone: string[] = [];
        for (const notice of unmailed) {
            if (await member(notice.workspaceId)) notices.push(notice);
            else gone.push(notice.id);
        }
        // notices of a workspace the person left are never mailed
        if (gone.length > 0) await this.options.store.markMailed(userId, gone);
        if (notices.length === 0) return 'skipped';
        const person = await this.options.person(userId);
        if (person?.email === undefined || person.email === '') return 'skipped';
        const names = new Map<string, string>();
        const items: NoticeMailItem[] = [];
        const sending = notices.slice(-50);
        for (const notice of sending) {
            const key = `${notice.workspaceId}/${notice.appId}`;
            if (!names.has(key)) names.set(key, (await this.options.appName(notice.workspaceId, notice.appId)) ?? '');
            items.push(this.mailItem(notice, names.get(key) ?? ''));
        }
        try {
            await this.options.mailer.notice({ to: person.email, digest: true, language: person.language, notices: items });
        } catch (error) {
            this.options.report.info('A digest was not mailed', { reason: reasonOf(error) });
            return 'failed';
        }
        await this.options.store.markMailed(userId, sending.map((notice) => notice.id));
        return 'fired';
    }
}

/** The job-store instance of a person's digest */
export function digestInstance(userId: string): JobInstance {
    const id = userId.toLowerCase();
    return { workspaceId: id, appId: DIGEST_APP, person: id };
}

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
