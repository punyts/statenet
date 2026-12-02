import type { AdminListStore, AdminStore, BetaStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { FEEDBACK_KINDS } from '../stores/feedback.js';
import { type FeedbackFilter } from '../stores/admin.js';
import { type User } from '../accounts/identity.js';
import { ADMIN_PAGE, adminData } from '../admin/AdminApp.js';
import type { AdminSection, AllowanceInfo, BetaInfo } from '../admin/AdminApp.js';
import { usd } from '../http/billingPage.js';
import type { SeedPages } from '../pages/SeedPages.js';
import { type Settings, SettingsError, type SettingsRecord } from '../settings/Settings.js';

/** The most an admin may give at once, in dollars: a typo of a few zeros stays small */
export const MAX_GIFT = 500;

export interface AdminRouteContext {
    readonly admin: AdminStore;
    readonly admins: AdminListStore;
    /** The pages of the system seed, which admins edit in drafts and publish over the seed */
    readonly seeded: SeedPages;
    /** Who gets free agent use now: the places are a setting */
    readonly allowance: () => AllowanceInfo;
    /** Magnetic's settings, which the Settings tab edits */
    readonly settings: Settings;
    /** The beta, when the server runs one (`--beta-org`) */
    readonly beta?: BetaStore;
    /** The origin people reach the server at, for the beta link */
    readonly origin: () => string;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    readonly readForm: (request: IncomingMessage) => Promise<URLSearchParams>;
    /** Sends the system seed's app `name` as the page, with the data it writes into the app once it is ready */
    readonly sendSeedPage: (request: IncomingMessage, response: ServerResponse, name: string, title: string, data: Record<string, unknown>, status?: number) => Promise<void>;
    readonly wantsJson: (request: IncomingMessage) => boolean;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly redirect: (response: ServerResponse, location: string) => void;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

/** The admin app's tabs, by the path each is served at */
const SECTIONS: ReadonlyMap<string, AdminSection> = new Map([
    ['/admin', 'overview'],
    ['/admin/feedback', 'feedback'],
    ['/admin/people', 'people'],
    ['/admin/pages', 'pages'],
    ['/admin/settings', 'settings']
]);

const filterOf = (query: URLSearchParams): FeedbackFilter => {
    const status = query.get('status') ?? 'open';
    const kind = FEEDBACK_KINDS.find((item) => item === query.get('kind'));
    return { ...((status === 'open' || status === 'done') && { status }), ...(kind !== undefined && { kind }) };
};

/** Only a path on the admin Feedback page, so a request cannot send an admin elsewhere */
const backTo = (value: string | null): string => (value !== null && /^\/admin\/feedback(\?[\w=&%.-]*)?$/.test(value) ? value : '/admin/feedback');

/**
 * The operator's admin pages (docs/design/magnetic-admin.md): `/admin` (the numbers), `/admin/feedback` (what people
 * sent from the editor, with Done and Reopen), `/admin/people` (everyone in sign-in order, with Give), `/admin/pages`
 * (Magnetic's own pages, with Edit, Publish and Reset) and `/admin/settings` (Magnetic's settings, the system owner's
 * dataset `settings`, with Save), as one app of the system seed (`magnetic-admin`) over five tabs, each path opening
 * its tab. The app's request effects get JSON (`{ next }`, `{ message }`); a form post gets a redirect or the page
 * with the error. Only people whose verified email is in `EDGE_ADMIN_EMAILS` reach them; to anyone else there are no
 * such pages. Answers true when it handled the request
 */
export function adminRoutes(context: AdminRouteContext) {
    const { admin, admins, beta, seeded } = context;

    async function betaInfo(): Promise<BetaInfo | undefined> {
        if (beta === undefined) return undefined;
        const status = await beta.status();
        return { slug: status.slug, taken: status.taken, ...(status.places !== undefined && { places: status.places }), link: `${context.origin()}/beta/${beta.code}` };
    }

    /** The admin app on `section`, with every tab's data and what was just done or refused */
    async function send(request: IncomingMessage, response: ServerResponse, section: AdminSection, filter: FeedbackFilter, said: { readonly notice?: string; readonly error?: string } = {}, status = 200, settings: SettingsRecord = context.settings.record): Promise<void> {
        const statuses = await seeded.status();
        const publishers = new Map<string, string>();
        for (const page of statuses) if (page.published !== undefined) publishers.set(page.published.by, (await admin.personName(page.published.by)) ?? 'an admin');
        const betaNow = await betaInfo();
        const data = adminData({
            section,
            overview: await admin.overview(),
            allowance: context.allowance(),
            ...(betaNow !== undefined && { beta: betaNow }),
            feedback: await admin.feedback(filter),
            filter,
            people: await admin.people(beta?.slug),
            pages: statuses,
            publishers,
            settings,
            ...said
        });
        await context.sendSeedPage(request, response, ADMIN_PAGE, 'Magnetic admin', data, status);
    }

    /** A refusal: `{ message }` to a request effect, the page with the error to a form */
    async function refuse(request: IncomingMessage, response: ServerResponse, section: AdminSection, message: string, settings?: SettingsRecord): Promise<void> {
        if (context.wantsJson(request)) context.sendJson(response, 400, { message });
        else await send(request, response, section, { status: 'open' }, { error: message }, 400, settings);
    }

    /** What was just done, from the query of the address a request effect answered with */
    async function noticeOf(section: AdminSection, query: URLSearchParams): Promise<string | undefined> {
        const done = query.get('done');
        if (section === 'feedback' && done !== null) return done === 'open' ? 'Opened again.' : 'Marked done.';
        if (section === 'pages' && done === 'published') return 'Published: every visitor gets it now.';
        if (section === 'pages' && done === 'reset') return "Back to Magnetic's own.";
        if (section === 'settings' && done === 'saved') return 'Saved: every page uses them now.';
        const gave = query.get('gave');
        if (section !== 'people' || gave === null) return undefined;
        const name = await admin.personName(gave);
        const amount = Number(query.get('dollars'));
        return name === undefined || !(amount > 0) ? undefined : `Gave ${name} ${usd(amount)} of agent use.`;
    }

    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string, query: URLSearchParams): Promise<boolean> => {
        if (path !== '/admin' && !path.startsWith('/admin/')) return false;
        const who = await context.signedIn(request);
        if (who === undefined) {
            context.redirect(response, `/signin?next=${encodeURIComponent(path)}`);
            return true;
        }
        // Not an admin: the pages are not there for them, as for anyone else
        if (!(await admins.is(who.user.id))) return false;

        const section = SECTIONS.get(path);
        if (method === 'GET' && section !== undefined) {
            const notice = await noticeOf(section, query);
            await send(request, response, section, section === 'feedback' ? filterOf(query) : { status: 'open' }, notice === undefined ? {} : { notice });
            return true;
        }
        const feedback = /^\/admin\/feedback\/([0-9a-f-]{36})$/.exec(path);
        if (method === 'POST' && feedback !== null) {
            const form = await context.readForm(request);
            const status = form.get('status') === 'open' ? 'open' : 'done';
            const back = backTo(form.get('back'));
            if (!(await admin.setFeedbackStatus(feedback[1] as string, status, who.user.id))) return false;
            context.redirect(response, `${back}${back.includes('?') ? '&' : '?'}done=${status}`);
            return true;
        }
        const give = /^\/admin\/people\/([0-9a-f-]{36})\/give$/.exec(path);
        if (method === 'POST' && give !== null) {
            const userId = give[1] as string;
            const form = await context.readForm(request);
            const dollars = Number((form.get('dollars') ?? '').replace(/^\$/, '').trim());
            const note = (form.get('note') ?? '').trim().slice(0, 200);
            const name = await admin.personName(userId);
            if (name === undefined) return false;
            if (!Number.isFinite(dollars) || dollars <= 0 || dollars > MAX_GIFT || Math.round(dollars * 100) !== dollars * 100) {
                await refuse(request, response, 'people', `Give between $0.01 and ${usd(MAX_GIFT)}, in cents at most.`);
                return true;
            }
            await admin.give({ userId, dollars, note, by: who.user.id });
            context.report('Agent use given', { user: userId, dollars, by: who.user.id });
            context.redirect(response, `/admin/people?gave=${userId}&dollars=${dollars}`);
            return true;
        }
        if (method === 'POST' && path === '/admin/settings') {
            const form = await context.readForm(request);
            const text = (name: string): string => (form.get(name) ?? '').trim();
            const places = text('sitePlaces');
            const record: SettingsRecord = {
                name: text('siteName'),
                places: /^\d{1,9}$/.test(places) ? Number(places) : -1,
                topUps: text('siteTopUps'),
                betaOrgName: text('siteBetaOrg'),
                companyOrgName: text('siteCompanyOrg'),
                operator: text('siteOperator'),
                contactEmail: text('siteContact')
            };
            try {
                await context.settings.save(record);
            } catch (error) {
                if (!(error instanceof SettingsError)) throw error;
                await refuse(request, response, 'settings', `Not saved: ${Object.values(error.problems).join(' ')}`, record);
                return true;
            }
            context.report('Settings saved', { by: who.user.id });
            context.redirect(response, '/admin/settings?done=saved');
            return true;
        }
        const page = /^\/admin\/pages\/([a-z0-9-]{1,63})\/(edit|publish|reset)$/.exec(path);
        const seededPage = page === null ? undefined : seeded.page(page[1] as string);
        if (method === 'POST' && page !== null && seededPage !== undefined) {
            const what = page[2] as 'edit' | 'publish' | 'reset';
            if (what === 'edit') {
                context.redirect(response, `/edit/${encodeURIComponent(await seeded.draft(seededPage))}`);
                return true;
            }
            if (what === 'reset') {
                await seeded.reset(seededPage);
                context.report("Page reset to Magnetic's", { page: seededPage.name, by: who.user.id });
                context.redirect(response, '/admin/pages?done=reset');
                return true;
            }
            const published = await seeded.publish(seededPage, who.user.id);
            if ('refused' in published) {
                await refuse(request, response, 'pages', `${seededPage.title} was not published: ${published.refused.join(' ')}`);
                return true;
            }
            context.report('Page published', { page: seededPage.name, by: who.user.id });
            context.redirect(response, '/admin/pages?done=published');
            return true;
        }
        return false;
    };
}
