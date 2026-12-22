import { SYSTEM_RECORDS, dayKey, textKey } from '../../layout.js';
import { MemoryEdgeRecords, collection, set } from '../../records.js';
import { Accounts } from './Accounts.js';
import { Admin } from './Admin.js';
import { AdminList } from './AdminList.js';
import { Feedback } from './Feedback.js';

describe('AdminList', () => {
    it('should take a verified email in the server list or among the system owner admins, never an unverified one', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const accounts = new Accounts(records);
        const listed = await accounts.signInByEmail('Boss@Example.com');
        const stored = await accounts.signInByEmail('ops@example.com');
        const unverified = await accounts.signIn({ provider: 'dev', subject: 'x' }, { name: 'X', email: 'boss@example.com', emailVerified: false });
        await records.change(SYSTEM_RECORDS, () => ({ writes: [set({ email: 'ops@example.com' }, 'admins', textKey('ops@example.com'))], result: undefined }));
        const admins = new AdminList(records, [' boss@example.com ', '']);

        // Act
        const answers = await Promise.all([listed.id, stored.id, unverified.id, 'nobody'].map((id) => admins.is(id)));

        // Assert
        expect(admins.any).toBe(true);
        expect(new AdminList(records, []).any).toBe(false);
        expect(answers).toEqual([true, true, false, false]);
    });
});

describe('Admin', () => {
    it('should count people, agent spend, credits and open feedback on the overview', async () => {
        // Arrange
        let now = new Date('2026-12-01T12:00:00.000Z');
        const records = new MemoryEdgeRecords(() => now);
        const accounts = new Accounts(records, () => now);
        const old = await accounts.signIn({ provider: 'dev', subject: 'old' }, { name: 'Old' });
        now = new Date('2026-12-20T12:00:00.000Z');
        const fresh = await accounts.signIn({ provider: 'dev', subject: 'new' }, { name: 'New' });
        await records.change(old.id, () => ({
            writes: [
                set({ dollars: 2 }, 'spend', dayKey(new Date('2026-11-30T00:00:00.000Z'))),
                set({ dollars: 3 }, 'spend', dayKey(new Date('2026-12-05T00:00:00.000Z'))),
                set({ dollars: 1.5 }, 'spend', dayKey(now)),
                set({ kind: 'payment', dollars: 10, provider: 'stripe', providerRef: 'p1', at: now.toISOString() }, 'credits', 'c-one'),
                set({ kind: 'refund', dollars: -4, provider: 'stripe', providerRef: 'r1', at: now.toISOString() }, 'credits', 'c-two')
            ],
            result: undefined
        }));
        const admin = new Admin(records, () => now);
        await admin.give({ userId: fresh.id, dollars: 5, note: 'welcome', by: old.id });
        const feedback = new Feedback(records, () => now);
        const done = await feedback.add({ userId: fresh.id, kind: 'bug', text: 'a' });
        await feedback.add({ userId: fresh.id, kind: 'comment', text: 'b' });
        await admin.setFeedbackStatus(done, 'done', old.id);

        // Act
        const overview = await admin.overview();

        // Assert
        expect(overview).toEqual({ people: 2, peopleThisWeek: 1, agentThisMonth: 4.5, agentToday: 1.5, paid: 6, given: 5, openFeedback: 1 });
    });

    it('should list people in the order they signed in, with their own apps spend, credits and last agent use', async () => {
        // Arrange
        let now = new Date('2026-12-01T12:00:00.000Z');
        const records = new MemoryEdgeRecords(() => now);
        const accounts = new Accounts(records, () => now);
        const first = await accounts.signInByEmail('first@example.com', 'First');
        now = new Date('2026-12-02T12:00:00.000Z');
        const second = await accounts.signIn({ provider: 'dev', subject: 'two' }, { name: 'Second' });
        const day = dayKey(now);
        await records.change(first.id, () => ({
            writes: [
                set({ userId: first.id, appId: 'a1', requests: 1, dollars: 2, inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, webSearches: 0 }, 'usage', day, textKey(`${first.id}\na1`)),
                set({ userId: second.id, requests: 1, dollars: 7, inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, webSearches: 0 }, 'usage', day, textKey(`${second.id}\n`)),
                set({ dollars: 2 }, 'spend', day)
            ],
            result: undefined
        }));
        const admin = new Admin(records, () => now);
        await admin.give({ userId: second.id, dollars: 3, note: 'thanks', by: first.id });

        // Act
        const people = await admin.people();

        // Assert
        expect(people.map((person) => [person.place, person.name, person.email, person.emailVerified])).toEqual([
            [1, 'First', 'first@example.com', true],
            [2, 'Second', null, false]
        ]);
        expect(people[0]).toMatchObject({ spent: 2, paid: 0, given: 0, lastAgentUse: new Date('2026-12-02T00:00:00.000Z') });
        expect(people[1]).toMatchObject({ spent: 0, given: 3, lastAgentUse: null });
        expect(await admin.personName(second.id)).toBe('Second');
        expect(await admin.personName('nobody')).toBeUndefined();
    });

    it('should list feedback newest first by status and kind, and mark it done and open again', async () => {
        // Arrange
        let now = new Date('2026-12-01T12:00:00.000Z');
        const records = new MemoryEdgeRecords(() => now);
        const user = await new Accounts(records).signInByEmail('fay@example.com', 'Fay');
        const feedback = new Feedback(records, () => now);
        const admin = new Admin(records, () => now);
        const bug = await feedback.add({ userId: user.id, kind: 'bug', text: 'broken', appId: 'a1', appName: 'Notes', context: { screen: 'home' }, userAgent: 'x'.repeat(500) });
        now = new Date('2026-12-01T13:00:00.000Z');
        const idea = await feedback.add({ userId: user.id, kind: 'feature', text: 'more' });

        // Act
        const marked = await admin.setFeedbackStatus(bug, 'done', user.id);
        const missing = await admin.setFeedbackStatus('nope', 'done', user.id);
        const doneBugs = await admin.feedback({ status: 'done', kind: 'bug' });
        const reopened = await admin.setFeedbackStatus(bug, 'open', user.id);

        // Assert
        expect(marked).toBe(true);
        expect(missing).toBe(false);
        expect(reopened).toBe(true);
        expect(doneBugs).toEqual([
            { id: bug, kind: 'bug', text: 'broken', status: 'done', userId: user.id, userName: 'Fay', email: 'fay@example.com', appId: 'a1', appName: 'Notes', context: { screen: 'home' }, userAgent: 'x'.repeat(400), at: new Date('2026-12-01T12:00:00.000Z'), handledAt: now }
        ]);
        expect((await admin.feedback()).map((row) => [row.id, row.status, row.handledAt])).toEqual([
            [idea, 'open', null],
            [bug, 'open', null]
        ]);
    });
});

describe('Feedback', () => {
    it('should count what a person sent in the last hour and list the latest with who sent them', async () => {
        // Arrange
        let now = new Date('2026-12-01T12:00:00.000Z');
        const records = new MemoryEdgeRecords(() => now);
        const accounts = new Accounts(records);
        const ana = await accounts.signIn({ provider: 'dev', subject: 'ana' }, { name: 'Ana' });
        const ben = await accounts.signIn({ provider: 'dev', subject: 'ben' }, { name: 'Ben' });
        const feedback = new Feedback(records, () => now);
        await feedback.add({ userId: ana.id, kind: 'bug', text: 'one' });
        now = new Date('2026-12-01T12:30:00.000Z');
        await feedback.add({ userId: ana.id, kind: 'comment', text: 'two' });
        now = new Date('2026-12-01T12:40:00.000Z');
        await feedback.add({ userId: ben.id, kind: 'feature', text: 'three' });
        await feedback.add({ userId: 'gone', kind: 'bug', text: 'nobody' });

        // Act
        now = new Date('2026-12-01T13:10:00.000Z');
        const sent = await feedback.sentLastHour(ana.id);
        const latest = await feedback.latest(2);

        // Assert
        expect(sent).toBe(1);
        expect(latest.map((entry) => [entry.text, entry.userName, entry.email, entry.appId])).toEqual([
            ['three', 'Ben', null, null],
            ['two', 'Ana', null, null]
        ]);
        expect(Object.keys(collection(await records.read(SYSTEM_RECORDS), 'feedback'))).toHaveLength(4);
    });
});
