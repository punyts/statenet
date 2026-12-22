import { appPattern } from '../../../stores/permissions.js';
import type { PermissionStore } from '../../../stores/permissions.js';
import type { ShareAnswer, ShareAnswerStore } from '../../../stores/sharing.js';
import { textKey } from '../../layout.js';
import { collection, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';

/** A person's answer to an app shared with them, in their records (`shareAnswers.<textKey(appId)>`) */
export interface ShareAnswerRecord {
    readonly appId: string;
    readonly answer: ShareAnswer;
    readonly answeredAt: string;
}

/**
 * Each person's answers to the apps shared with them, in their own records (docs/design/magnetic-home.md). Accepting
 * puts the app among theirs on Your apps; rejecting takes it off, and revokes their openings of its links (by them, so
 * they are no longer among who opened them), so the app opens for them again only through a link opened anew
 */
export class ShareAnswers implements ShareAnswerStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly permissions: Pick<PermissionStore, 'revokeAll'>,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** The person's answers, by app id */
    async of(userId: string): Promise<Map<string, ShareAnswer>> {
        const answers = Object.values(collection(await this.records.read(userId), 'shareAnswers')) as unknown as ShareAnswerRecord[];
        return new Map(answers.map((record) => [record.appId, record.answer]));
    }

    /** Keeps an app shared with the person among their apps */
    async accept(userId: string, appId: string): Promise<void> {
        await this.answer(userId, appId, 'accepted');
    }

    /** Takes an app shared with the person off their apps, and them off its links */
    async reject(userId: string, appId: string): Promise<void> {
        await this.permissions.revokeAll({ kinds: ['opened'], madeBy: userId, pattern: appPattern(appId) }, userId);
        await this.answer(userId, appId, 'rejected');
    }

    private async answer(userId: string, appId: string, answer: ShareAnswer): Promise<void> {
        const record: ShareAnswerRecord = { appId, answer, answeredAt: this.now().toISOString() };
        await this.records.change(userId, () => ({ writes: [set({ ...record }, 'shareAnswers', textKey(appId))], result: undefined }));
    }
}
