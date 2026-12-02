import { usd } from '../http/billingPage.js';
import type { PageStatus } from '../pages/SeedPages.js';
import type { SettingsRecord } from '../settings/Settings.js';
import type { FeedbackFilter, FeedbackRow, Overview, PersonRow } from '../stores/admin.js';

/** The system seed's admin app (stateui-mcp's `scripts/system/admin.mjs`), served at `/admin` and its sections */
export const ADMIN_PAGE = 'magnetic-admin';

/** The admin pages' tabs, each served at its own path (`/admin` is the overview) */
export type AdminSection = 'overview' | 'feedback' | 'people' | 'pages' | 'settings';

/** The allowance as the admin pages show it: who gets it */
export interface AllowanceInfo {
    /** Dollars once per person; undefined when agent use has no limit per person */
    readonly dollars?: number;
    /** Only the first this many people get it; undefined for everyone */
    readonly people?: number;
    /** The server's agent budget per UTC month */
    readonly monthly: number;
    /** The beta org's slug: the allowance goes by places in it, not by sign-in */
    readonly betaOrg?: string;
}

/** The beta as the overview shows it */
export interface BetaInfo {
    readonly slug: string;
    readonly taken: number;
    readonly places?: number;
    /** The link to hand out */
    readonly link: string;
}

/** Everything the admin app shows: every tab's data, so switching tabs needs no page load */
export interface AdminPageData {
    readonly section: AdminSection;
    readonly overview: Overview;
    readonly allowance: AllowanceInfo;
    readonly beta?: BetaInfo;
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

/** The line under the numbers: who gets free agent use and how many places are left */
function freeLine(overview: Overview, allowance: AllowanceInfo, beta: BetaInfo | undefined): string {
    const who = beta === undefined ? 'people' : 'people to join the beta';
    const given = allowance.dollars === undefined ? 'No limit per person' : `${usd(allowance.dollars)} once, ${allowance.people === undefined ? (beta === undefined ? 'to everyone' : 'to everyone who joins the beta') : `to the first ${allowance.people} ${who}`}`;
    const left = allowance.people === undefined ? undefined : Math.max(0, allowance.people - (beta === undefined ? overview.people : beta.taken));
    const places = left === undefined ? '' : ` ${left === 0 ? 'No places are left' : `${left} ${left === 1 ? 'place is' : 'places are'} left`}.`;
    return `Free agent use: ${given}.${places} The month's budget counts only free use; what people paid for is not held to it.`;
}

function betaLine(beta: BetaInfo): string {
    const taken = beta.places === undefined ? `${beta.taken} joined` : `${beta.taken} of ${beta.places} places taken`;
    return `${taken}. Hand out this link: people sign in, join the beta org (${beta.slug}) as builders when they open it signed in, and get the free agent use${beta.places === undefined ? '' : ' while places are left; after that they are told the beta is full'}.`;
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

/** People in sign-in order as the table's records, keyed by id, with what they may still use */
function peopleRecords(people: readonly PersonRow[], allowance: AllowanceInfo): Record<string, Record<string, string>> {
    const first = (place: number | null): boolean => place !== null && (allowance.people === undefined || place <= allowance.people);
    const free = (row: PersonRow): number => (allowance.dollars === undefined ? 0 : allowance.betaOrg !== undefined ? (first(row.betaPlace) ? allowance.dollars : 0) : first(row.place) ? allowance.dollars : 0);
    return Object.fromEntries(
        people.map((row) => {
            const left = allowance.dollars === undefined ? undefined : Math.max(0, free(row) + row.paid + row.given - row.spent);
            const email = row.email === null ? '' : `${row.email}${row.emailVerified ? '' : ' (not verified)'}`;
            return [
                row.id,
                {
                    id: row.id,
                    place: row.betaPlace === null ? String(row.place) : `${row.place} (beta ${row.betaPlace})`,
                    name: row.name,
                    email,
                    joined: day(row.createdAt),
                    free: usd(free(row)),
                    paid: usd(row.paid),
                    given: usd(row.given),
                    used: usd(row.spent),
                    left: left === undefined ? '–' : usd(left)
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
        sitePlaces: String(record.places),
        siteTopUps: record.topUps,
        siteBetaOrg: record.betaOrgName,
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
    const { overview, allowance, beta, filter } = data;
    const status = filter.status ?? 'all';
    const kind = filter.kind ?? 'all';
    return {
        '$.data.feedback': feedbackRecords(data.feedback),
        '$.data.people': peopleRecords(data.people, allowance),
        '$.data.pages': pageRecords(data.pages, data.publishers),
        '$.data.admin': {
            section: data.section,
            notice: data.notice ?? '',
            error: data.error ?? '',
            people: String(overview.people),
            peopleThisWeek: String(overview.peopleThisWeek),
            openFeedback: String(overview.openFeedback),
            agentToday: usd(overview.agentToday),
            agentThisMonth: `${usd(overview.agentThisMonth)} of ${usd(allowance.monthly)}`,
            paid: usd(overview.paid),
            given: usd(overview.given),
            freeLine: freeLine(overview, allowance, beta),
            betaLine: beta === undefined ? '' : betaLine(beta),
            betaLink: beta?.link ?? '',
            status,
            statusNow: status,
            kind,
            kindNow: kind,
            back: feedbackPath(filter),
            ...settingsFields(data.settings),
            peopleLine: `In the order they first signed in. ${allowance.betaOrg === undefined ? 'That is the order free agent use goes by.' : 'Free agent use goes by place in the beta org, in the order people joined it.'}`
        }
    };
}
