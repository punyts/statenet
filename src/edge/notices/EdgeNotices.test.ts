import { MemoryJobStore, memoryDelivery } from '@punyts/stateui-app/core';
import { ServerMail } from '../hardip/mail/serverMail.js';
import { DIGEST_JOB, EdgeNotices, digestInstance, noticeHref } from './EdgeNotices.js';
import type { EdgeNoticesOptions } from './EdgeNotices.js';
import { MemoryNoticeStore } from './MemoryNoticeStore.js';
import type { PushSubscriptionRecord } from './NoticeStore.js';
import { preferencesOf } from './noticeRoutes.js';

const instance = { workspaceId: 'org-1', appId: 'chat', person: 'ann' };
const parties: Record<string, string> = { pAnn: 'ann', pBob: 'bob', pGone: 'gone' };

function setUp(overrides: Partial<EdgeNoticesOptions> = {}) {
    const store = new MemoryNoticeStore();
    const delivery = memoryDelivery();
    const mailer = new ServerMail({ delivery, from: 'noreply@magnetic.test', service: 'Magnetic' });
    const jobs = new MemoryJobStore();
    const opened: Array<{ readonly person: string; readonly values: Readonly<Record<string, unknown>> }> = [];
    const notices = new EdgeNotices({
        store,
        parties: { userOf: async (_workspaceId, party) => parties[party] },
        isMember: async (_workspaceId, userId) => userId !== 'gone',
        person: async (userId) => ({ email: `${userId}@example.test`, language: 'en' }),
        appName: async () => 'Chat',
        origin: 'https://magnetic.test',
        mailer,
        jobs,
        open: async (target, values) => {
            opened.push({ person: target.person, values });
        },
        report: { info: () => undefined },
        ...overrides
    });
    return { store, sent: delivery.sent, jobs, opened, notices };
}

describe('EdgeNotices', () => {
    it('should keep a notice for each member a party names and mail it, dropping parties that are not members', async () => {
        // Arrange
        const { notices, sent } = setUp();

        // Act
        const result = await notices.send(instance, { to: ['pAnn', 'pBob', 'pGone', 'pNobody'], title: 'New message', body: 'From Bob' });

        // Assert
        expect(result).toEqual({ sent: 2, dropped: 2 });
        expect(await notices.unread('bob')).toBe(1);
        expect(await notices.unread('gone')).toBe(0);
        expect(sent.map((mail) => mail.to[0]).sort()).toEqual(['ann@example.test', 'bob@example.test']);
        expect(sent[0]).toMatchObject({ subject: 'Chat: New message', text: expect.stringContaining('From Bob') });
        expect(sent[0]?.text).toMatch(/https:\/\/magnetic\.test\/notices\//);
    });

    it('should mail nothing per notice to a person who wants a daily digest, then mail the unread ones in one digest', async () => {
        // Arrange
        const { notices, sent, jobs } = setUp();
        await notices.setPreferences('bob', { emailNotices: true, pushNotices: false, dailyDigest: true });
        await notices.send(instance, { to: ['pBob'], title: 'One' });
        await notices.send(instance, { to: ['pBob'], title: 'Two' });

        // Act
        const first = await notices.digest({ instance: digestInstance('bob') });
        const second = await notices.digest({ instance: digestInstance('bob') });

        // Assert
        expect((await jobs.list(digestInstance('bob'))).map((job) => job.id)).toEqual([DIGEST_JOB]);
        expect(first).toBe('fired');
        expect(second).toBe('skipped');
        expect(sent).toHaveLength(1);
        expect(sent[0]?.to).toEqual(['bob@example.test']);
        expect(sent[0]?.text).toMatch(/Chat: One[\s\S]*Chat: Two|Chat: Two[\s\S]*Chat: One/);
    });

    it('should drop the digest job when the person turns the digest off', async () => {
        // Arrange
        const { notices, jobs } = setUp();
        await notices.setPreferences('bob', { emailNotices: true, pushNotices: false, dailyDigest: true });

        // Act
        await notices.setPreferences('bob', { emailNotices: true, pushNotices: false, dailyDigest: false });

        // Assert
        expect(await jobs.list(digestInstance('bob'))).toEqual([]);
    });

    it('should push to each subscription of a person who wants push and drop one the push service no longer knows', async () => {
        // Arrange
        const pushed: string[] = [];
        const push = async (subscription: PushSubscriptionRecord) => {
            pushed.push(subscription.endpoint);
            return subscription.endpoint.endsWith('/gone') ? ('gone' as const) : ('sent' as const);
        };
        const { notices, store, sent } = setUp({ push });
        await notices.setPreferences('bob', { emailNotices: false, pushNotices: true, dailyDigest: false });
        await notices.subscribe('bob', { endpoint: 'https://push.example.test/live', p256dh: 'key-p256dh', auth: 'key-auth' });
        await notices.subscribe('bob', { endpoint: 'https://push.example.test/gone', p256dh: 'key-p256dh', auth: 'key-auth' });

        // Act
        await notices.send(instance, { to: ['pBob'], title: 'Ping' });

        // Assert
        expect(pushed.sort()).toEqual(['https://push.example.test/gone', 'https://push.example.test/live']);
        expect((await store.subscriptions('bob')).map((subscription) => subscription.endpoint)).toEqual(['https://push.example.test/live']);
        expect(sent).toEqual([]);
    });

    it('should set an app badge for the person the logic runs for, or the member a party names', async () => {
        // Arrange
        const { notices } = setUp();

        // Act
        notices.badge(instance, { count: 3 });
        notices.badge(instance, { count: 5, to: 'pBob' });
        notices.badge(instance, { count: 7, to: 'pGone' });
        await new Promise((resolve) => setTimeout(resolve, 0));

        // Assert
        expect(await notices.badges('ann')).toEqual([{ workspaceId: 'org-1', appId: 'chat', count: 3 }]);
        expect(await notices.badges('bob')).toEqual([{ workspaceId: 'org-1', appId: 'chat', count: 5 }]);
        expect(await notices.badges('gone')).toEqual([]);
    });

    it('should mark a notice read, write its state into the person\'s instance and answer its page when opened', async () => {
        // Arrange
        const { notices, opened } = setUp();
        await notices.send(instance, { to: ['pBob'], title: 'Reply', screen: 'thread', state: { '$.app.thread': 'm1' } });
        const [listed] = await notices.list('bob');

        // Act
        const href = await notices.open('bob', listed?.id as string);
        const missing = await notices.open('ann', listed?.id as string);

        // Assert
        expect(href).toBe('/apps/chat/screens/thread');
        expect(missing).toBeUndefined();
        expect(opened).toEqual([{ person: 'bob', values: { '$.app.thread': 'm1' } }]);
        expect(await notices.unread('bob')).toBe(0);
    });

    it('should hide notices and badges of a workspace the person left, refuse to open them and never mail them', async () => {
        // Arrange
        const left = new Set<string>();
        const { notices, sent, store } = setUp({ isMember: async (workspaceId, userId) => userId !== 'gone' && !left.has(`${workspaceId}/${userId}`) });
        await notices.setPreferences('bob', { emailNotices: true, pushNotices: false, dailyDigest: true });
        await notices.send(instance, { to: ['pBob'], title: 'Old org' });
        await notices.send({ ...instance, workspaceId: 'org-2' }, { to: ['pBob'], title: 'Still here' });
        notices.badge({ ...instance, person: 'bob' }, { count: 4 });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const oldNotice = (await store.list('bob', 10)).find((notice) => notice.title === 'Old org');

        // Act
        left.add('org-1/bob');
        const listed = await notices.list('bob');
        const unread = await notices.unread('bob');
        const badges = await notices.badges('bob');
        const opened = await notices.open('bob', oldNotice?.id ?? '');
        await notices.digest({ instance: digestInstance('bob') });

        // Assert
        expect(listed.map((notice) => notice.title)).toEqual(['Still here']);
        expect(unread).toBe(1);
        expect(badges).toEqual([]);
        expect(opened).toBeUndefined();
        expect(sent).toHaveLength(1);
        expect(sent[0]?.text).toContain('Still here');
        expect(sent[0]?.text).not.toContain('Old org');
    });

    it('should drop notices over the per-minute limit of an app', async () => {
        // Arrange
        const { notices } = setUp({ now: () => 1_000_000 });
        const many = Array.from({ length: 100 }, () => 'pBob');
        await notices.send(instance, { to: ['pBob'], title: 'First' });

        // Act
        const results = [];
        for (let index = 0; index < 2; index += 1) results.push(await notices.send(instance, { to: many, title: 'Flood' }));

        // Assert
        expect(results[1]).toEqual({ sent: 0, dropped: 100 });
    });
});

describe('noticeHref', () => {
    it('should open the app on the notice\'s screen when a path can name it, else the app', () => {
        // Arrange
        const named = { appId: 'chat', screen: 'thread-view' };
        const unnamed = { appId: 'chat', screen: 'Thread_View' };

        // Act
        const hrefs = [noticeHref(named), noticeHref(unnamed), noticeHref({ appId: 'chat' })];

        // Assert
        expect(hrefs).toEqual(['/apps/chat/screens/thread-view', '/apps/chat', '/apps/chat']);
    });
});

describe('preferencesOf', () => {
    it('should lay the named preferences over the current ones and refuse one that is not a boolean', () => {
        // Arrange
        const current = { emailNotices: true, pushNotices: false, dailyDigest: false };

        // Act
        const changed = preferencesOf({ pushNotices: true }, current);
        const refused = preferencesOf({ dailyDigest: 'yes' }, current);

        // Assert
        expect(changed).toEqual({ emailNotices: true, pushNotices: true, dailyDigest: false });
        expect(refused).toBeUndefined();
    });
});
