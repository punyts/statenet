import { randomUUID } from 'node:crypto';
import type { AdminStore, FeedbackFilter, FeedbackRow, Overview, PersonRow } from '../../../stores/admin.js';
import { dayKey, SYSTEM_RECORDS } from '../../layout.js';
import type { AccountRecord, CreditRecord, UsageRecord } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { collection, recordAt, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { accountOf } from './Accounts.js';
import { feedbackOf, sendersOf } from './Feedback.js';
import { asJson } from './shared.js';

/** The most feedback messages the admin page lists */
const FEEDBACK_LIMIT = 200;

/** A person's records as the admin pages read them */
interface Person {
    readonly id: string;
    readonly account: AccountRecord;
    readonly records: JsonObject;
}

/** The dollars of a record, or 0 */
const dollarsOf = (record: JsonObject | undefined): number => (typeof record?.['dollars'] === 'number' ? record['dollars'] : 0);

/** A person's credits */
const creditsOf = (records: JsonObject): CreditRecord[] => Object.values(collection(records, 'credits')) as unknown as CreditRecord[];

/** The sum of the credits of kinds */
const creditSum = (credits: readonly CreditRecord[], kinds: readonly CreditRecord['kind'][]): number => credits.filter((credit) => kinds.includes(credit.kind)).reduce((sum, credit) => sum + credit.dollars, 0);

/**
 * What the admin pages read and change, across every person: every registered person's records (`account`,
 * `credits`, `spend`, their own workspace's `usage`) and the system owner's feedback
 */
export class Admin implements AdminStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    async overview(): Promise<Overview> {
        const now = this.now();
        const month = dayKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
        const today = dayKey(now);
        const week = new Date(now.getTime() - 7 * 86_400_000).toISOString();
        const people = await this.everyone();
        let agentThisMonth = 0;
        let agentToday = 0;
        let paid = 0;
        let given = 0;
        for (const person of people) {
            for (const [day, spend] of Object.entries(collection(person.records, 'spend'))) {
                if (day >= month) agentThisMonth += dollarsOf(spend);
                if (day >= today) agentToday += dollarsOf(spend);
            }
            const credits = creditsOf(person.records);
            paid += creditSum(credits, ['payment', 'refund']);
            given += creditSum(credits, ['gift']);
        }
        const openFeedback = feedbackOf(await this.records.read(SYSTEM_RECORDS)).filter(([, record]) => record.status === 'open').length;
        return { people: people.length, peopleThisWeek: people.filter((person) => person.account.createdAt >= week).length, agentThisMonth, agentToday, paid, given, openFeedback };
    }

    /** Everyone, in the order they first signed in, with what their own apps' agent turns cost */
    async people(): Promise<PersonRow[]> {
        return (await this.everyone()).map((person, index) => {
            const credits = creditsOf(person.records);
            let spent = 0;
            for (const day of Object.values(collection(person.records, 'usage')) as unknown as Array<Record<string, UsageRecord>>) {
                for (const usage of Object.values(day)) if (usage.userId === person.id) spent += usage.dollars;
            }
            const days = Object.keys(collection(person.records, 'spend')).sort();
            const last = days[days.length - 1];
            return {
                place: index + 1,
                id: person.id,
                name: person.account.name,
                email: person.account.email ?? null,
                emailVerified: person.account.emailVerified,
                createdAt: new Date(person.account.createdAt),
                spent,
                paid: Math.max(0, creditSum(credits, ['payment', 'refund'])),
                given: creditSum(credits, ['gift']),
                lastAgentUse: last === undefined ? null : new Date(`${last.slice(1)}T00:00:00.000Z`)
            };
        });
    }

    /** Whether a person exists */
    async personName(userId: string): Promise<string | undefined> {
        return accountOf(await this.records.read(userId))?.name;
    }

    /** Gives a person agent use, with a note of why: a gift on their ledger */
    async give(input: { readonly userId: string; readonly dollars: number; readonly note: string; readonly by: string }): Promise<void> {
        const id = randomUUID();
        const credit: CreditRecord = { kind: 'gift', dollars: input.dollars, provider: 'admin', providerRef: `gift:${id}`, at: this.now().toISOString(), note: input.note, givenBy: input.by };
        await this.records.change(input.userId, () => ({ writes: [set(asJson(credit), 'credits', id)], result: undefined }));
    }

    /** The feedback, the newest first, up to 200 */
    async feedback(filter: FeedbackFilter = {}): Promise<FeedbackRow[]> {
        const messages = feedbackOf(await this.records.read(SYSTEM_RECORDS)).filter(([, record]) => (filter.status === undefined || record.status === filter.status) && (filter.kind === undefined || record.kind === filter.kind));
        const senders = await sendersOf(this.records, messages.map(([, record]) => record.userId));
        const rows: FeedbackRow[] = [];
        for (const [id, record] of messages) {
            const sender = senders.get(record.userId);
            if (sender === undefined) continue;
            rows.push({
                id,
                kind: record.kind,
                text: record.text,
                status: record.status,
                userId: record.userId,
                userName: sender.name,
                email: sender.email,
                appId: record.appId ?? null,
                appName: record.appName ?? null,
                context: record.context,
                userAgent: record.userAgent ?? null,
                at: new Date(record.at),
                handledAt: record.handledAt === undefined ? null : new Date(record.handledAt)
            });
            if (rows.length >= FEEDBACK_LIMIT) break;
        }
        return rows;
    }

    /** Marks a message done or open again; false when there is no such message */
    async setFeedbackStatus(id: string, status: 'open' | 'done', by: string): Promise<boolean> {
        return this.records.change(SYSTEM_RECORDS, (records) => {
            const record = recordAt(records, 'feedback', id);
            if (typeof record !== 'object' || record === null || Array.isArray(record)) return { writes: [], result: false };
            const { handledBy: _by, handledAt: _at, ...rest } = record as JsonObject;
            const next = status === 'done' ? { ...rest, status, handledBy: by, handledAt: this.now().toISOString() } : { ...rest, status };
            return { writes: [set(asJson(next), 'feedback', id)], result: true };
        });
    }

    /** Every registered person who has an account, in the order they first signed in (then by id) */
    private async everyone(): Promise<Person[]> {
        const ids = await this.records.owners('user');
        const people = await Promise.all(
            ids.map(async (id) => {
                const records = await this.records.read(id);
                const account = accountOf(records);
                return account === undefined ? undefined : { id, account, records };
            })
        );
        return people.filter((person): person is Person => person !== undefined).sort((a, b) => a.account.createdAt.localeCompare(b.account.createdAt) || a.id.localeCompare(b.id));
    }
}
