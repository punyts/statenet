import type { AdminListStore } from '../../../stores/admin.js';
import { SYSTEM_RECORDS, textKey } from '../../layout.js';
import { recordAt } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { accountOf } from './Accounts.js';

/**
 * Who may open the admin pages: people whose verified email is in the server's list (`EDGE_ADMIN_EMAILS`) or among the
 * system owner's admins (`admins.<textKey(email)>`, the email lower case)
 */
export class AdminList implements AdminListStore {
    private readonly emails: ReadonlySet<string>;

    constructor(
        private readonly records: EdgeRecords,
        emails: readonly string[]
    ) {
        this.emails = new Set(emails.map((email) => email.trim().toLowerCase()).filter((email) => email !== ''));
    }

    /** Whether the server's list names anyone; the system owner's admins are read only by `is` */
    get any(): boolean {
        return this.emails.size > 0;
    }

    /** Whether the person is an admin: their email is verified and in the server's list or the system owner's */
    async is(userId: string): Promise<boolean> {
        const account = accountOf(await this.records.read(userId));
        if (account === undefined || !account.emailVerified || account.email === undefined) return false;
        const email = account.email.toLowerCase();
        if (this.emails.has(email)) return true;
        return recordAt(await this.records.read(SYSTEM_RECORDS), 'admins', textKey(email)) !== undefined;
    }
}
