import { randomUUID } from 'node:crypto';
import type { FeedbackEntry, FeedbackInput, FeedbackKind, FeedbackStore } from '../../../stores/feedback.js';
import { SYSTEM_RECORDS } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { collection, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { accountOf } from './Accounts.js';
import { asJson } from './shared.js';

/** One message in the system owner's records (`feedback.<uuid>`) */
export interface FeedbackRecord {
    readonly userId: string;
    readonly kind: FeedbackKind;
    readonly text: string;
    readonly workspaceId?: string;
    readonly appId?: string;
    readonly appName?: string;
    readonly context: Readonly<Record<string, string>>;
    readonly userAgent?: string;
    readonly at: string;
    readonly status: 'open' | 'done';
    readonly handledBy?: string;
    readonly handledAt?: string;
}

/** The messages of the system owner's records, by id, the newest first */
export function feedbackOf(records: JsonObject): Array<[string, FeedbackRecord]> {
    return (Object.entries(collection(records, 'feedback')) as unknown as Array<[string, FeedbackRecord]>).sort(([, a], [, b]) => b.at.localeCompare(a.at));
}

/** The people who sent messages, by id: their name and email, for those who still have an account */
export async function sendersOf(records: EdgeRecords, userIds: readonly string[]): Promise<Map<string, { readonly name: string; readonly email: string | null }>> {
    const found = await Promise.all([...new Set(userIds)].map(async (id) => [id, accountOf(await records.read(id))] as const));
    const senders = new Map<string, { readonly name: string; readonly email: string | null }>();
    for (const [id, account] of found) if (account !== undefined) senders.set(id, { name: account.name, email: account.email ?? null });
    return senders;
}

/** Bugs, comments and feature requests sent from the editor, in the system owner's records (docs/design/magnetic-feedback.md) */
export class Feedback implements FeedbackStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** How many the person sent in the last hour */
    async sentLastHour(userId: string): Promise<number> {
        const since = new Date(this.now().getTime() - 3_600_000).toISOString();
        return feedbackOf(await this.records.read(SYSTEM_RECORDS)).filter(([, record]) => record.userId === userId && record.at > since).length;
    }

    /** Keeps a message; its id */
    async add(input: FeedbackInput): Promise<string> {
        const id = randomUUID();
        const record: FeedbackRecord = {
            userId: input.userId,
            kind: input.kind,
            text: input.text,
            ...(input.workspaceId !== undefined && { workspaceId: input.workspaceId }),
            ...(input.appId !== undefined && { appId: input.appId }),
            ...(input.appName !== undefined && { appName: input.appName }),
            context: input.context ?? {},
            ...(input.userAgent !== undefined && { userAgent: input.userAgent.slice(0, 400) }),
            at: this.now().toISOString(),
            status: 'open'
        };
        await this.records.change(SYSTEM_RECORDS, () => ({ writes: [set(asJson(record), 'feedback', id)], result: undefined }));
        return id;
    }

    /** The latest messages, the newest first, with who sent them */
    async latest(limit = 50): Promise<FeedbackEntry[]> {
        const messages = feedbackOf(await this.records.read(SYSTEM_RECORDS));
        const senders = await sendersOf(this.records, messages.map(([, record]) => record.userId));
        const entries: FeedbackEntry[] = [];
        for (const [id, record] of messages) {
            const sender = senders.get(record.userId);
            if (sender === undefined) continue;
            entries.push({
                id,
                kind: record.kind,
                text: record.text,
                userId: record.userId,
                userName: sender.name,
                email: sender.email,
                appId: record.appId ?? null,
                appName: record.appName ?? null,
                context: record.context,
                userAgent: record.userAgent ?? null,
                at: new Date(record.at)
            });
            if (entries.length >= limit) break;
        }
        return entries;
    }
}
