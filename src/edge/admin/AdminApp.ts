import { usd } from '../http/money.js';
import type { PageStatus } from '../pages/SeedPages.js';
import type { SettingsRecord } from '../settings/Settings.js';
import type { FeedbackFilter, FeedbackRow, Overview, PersonRow } from '../stores/admin.js';

/** The system seed's admin app (magnetic's `scripts/system/admin.mjs`), served at `/admin` and its sections */
export const ADMIN_PAGE = 'magnetic-admin';

/** The admin pages' tabs, each served at its own path (`/admin` is the overview) */
export type AdminSection = 'overview' | 'feedback' | 'people' | 'pages' | 'settings';

/** Everything the admin app shows: every tab's data, so switching tabs needs no page load */
export interface AdminPageData {
    readonly section: AdminSection;
    readonly overview: Overview;
    /** The server's agent budget per UTC month */
    readonly monthly: number;
    readonly feedback: readonly FeedbackRow[];
    readonly filter: FeedbackFilter;
    readonly people: readonly PersonRow[];
    readonly pages: readonly PageStatus[];
    /** The names of the admins who published a page, by user id */
    readonly publishers: ReadonlyMap<string, string>;
    /** Magnetic's settings, for the Settings tab: as stored, or as an admin gave them when they were refused */
    readonly settings: SettingsRecord;
    readonly notice?: string;
    readonly error?: string;
}

const KIND_WORDS = { bug: 'Bug', comment: 'Comment', feature: 'Feature request' } as const;
const day = (at: Date): string => at.toISOString().slice(0, 10);
const time = (at: Date): string => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The Feedback page's address for a filter, which Done and Reopen come back to */
export function feedbackPath(filter: FeedbackFilter): string {
    const params = new URLSearchParams({ status: filter.status ?? 'all', ...(filter.kind !== undefined && { kind: filter.kind }) });
    return `/admin/feedback?${params.toString()}`;
}

/** Feedback as the list's records, keyed by id in their order */
function feedbackRecords(rows: readonly FeedbackRow[]): Record<string, Record<string, unknown>> {
    return Object.fromEntries(
        rows.map((row) => {
            const where = [row.appName === null ? undefined : `in ${row.appName}`, row.context['size'], row.context['language']].filter((part) => part !== undefined && part !== '').join(' · ');
            const note = [time(row.at), where, row.email ?? '', row.userAgent ?? ''].filter((part) => part !== '').join(' · ');
            const open = row.status === 'open';
            return [row.id, { id: row.id, title: `${KIND_WORDS[row.kind]} · ${row.userName}`, note, text: row.text, open, closed: !open, handled: open || row.handledAt === null ? '' : `Done ${day(row.handledAt)}` }];
        })
    );
}

/** People in sign-in order as the table's records, keyed by id, with what they may still use in their own apps */
function peopleRecords(people: readonly PersonRow[]): Record<string, Record<string, string>> {
    return Object.fromEntries(
        people.map((row) => {
            const left = Math.max(0, row.paid + row.given - row.spent);
            const email = row.email === null ? '' : `${row.email}${row.emailVerified ? '' : ' (not verified)'}`;
            return [
                row.id,
                {
                    id: row.id,
                    place: String(row.place),
                    name: row.name,
                    email,
                    joined: day(row.createdAt),
                    paid: usd(row.paid),
                    given: usd(row.given),
                    used: usd(row.spent),
                    left: usd(left)
                }
            ];
        })
    );
}

/** Magnetic's editable pages as the list's records, keyed by name */
function pageRecords(pages: readonly PageStatus[], publishers: ReadonlyMap<string, string>): Record<string, Record<string, unknown>> {
    return Object.fromEntries(
        pages.map((page) => {
            const served = page.published === undefined ? "Magnetic's own" : `Published by ${publishers.get(page.published.by) ?? 'an admin'}, ${time(page.published.at)}`;
            const notes = [page.unpublished ? 'The draft has changes not published.' : '', page.newer ? "Magnetic shipped a newer version since this one's draft was made: Reset takes it." : ''].filter((note) => note !== '').join(' ');
            return [page.name, { id: page.name, title: page.title, served, notes, noDraft: page.draftId === undefined }];
        })
    );
}

/** The Settings tab's fields, each as the text its field edits */
function settingsFields(record: SettingsRecord): Record<string, string> {
    return {
        siteName: record.name,
        siteTopUps: record.topUps,
        siteCompanyOrg: record.companyOrgName,
        siteOperator: record.operator,
        siteContact: record.contactEmail
    };
}

/**
 * What the admin page writes into its app once it is ready, by state path (src/http/appPage.ts): every tab's data, the
 * tab of the address, and `statusNow` and `kindNow`, which let the page's logic tell a filter chosen from the server's own
 */
export function adminData(data: AdminPageData): Record<string, unknown> {
    const { overview, filter } = data;
    const status = filter.status ?? 'all';
    const kind = filter.kind ?? 'all';
    return {
        '$.data.feedback': feedbackRecords(data.feedback),
        '$.data.people': peopleRecords(data.people),
        '$.data.pages': pageRecords(data.pages, data.publishers),
        '$.data.admin': {
            opensOn: data.section,
            notice: data.notice ?? '',
            error: data.error ?? '',
            people: String(overview.people),
            peopleThisWeek: String(overview.peopleThisWeek),
            openFeedback: String(overview.openFeedback),
            agentToday: usd(overview.agentToday),
            agentThisMonth: `${usd(overview.agentThisMonth)} of ${usd(data.monthly)}`,
            paid: usd(overview.paid),
            given: usd(overview.given),
            status,
            statusNow: status,
            kind,
            kindNow: kind,
            back: feedbackPath(filter),
            ...settingsFields(data.settings),
            peopleLine: 'In the order they first signed in. Used is what they spent in their own apps; their orgs pay for the rest.'
        }
    };
}
