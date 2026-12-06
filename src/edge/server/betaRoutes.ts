import type { BetaStore, BudgetStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { User } from '../accounts/identity.js';
import { usd } from '../http/money.js';
import type { PageLook } from '../http/pages.js';
import type { Language } from '../person/settings.js';

/** The beta page's title, in each language Magnetic speaks; its own words are the system seed's `magnetic-beta` */
const TITLES: Readonly<Record<Language, string>> = { en: 'The Magnetic beta', de: 'Die Magnetic-Beta', fr: 'La bêta de Magnetic', es: 'La beta de Magnetic' };

/** What the beta link shows a signed-in person: in the beta (with the free agent use, in dollars), running it, or full */
type BetaView = { readonly state: 'in'; readonly amount?: number } | { readonly state: 'runs' } | { readonly state: 'full'; readonly places: number };

/** The page's data (`$.data.beta`): the state and the values its texts fill in */
function betaData(view: BetaView): Record<string, unknown> {
    if (view.state === 'in') return { state: 'in', values: view.amount === undefined || view.amount === 0 ? {} : { amount: usd(view.amount) } };
    if (view.state === 'full') return { state: 'full', values: { places: String(view.places) } };
    return { state: 'runs', values: {} };
}

export interface BetaRouteContext {
    readonly beta: BetaStore;
    readonly budgets: BudgetStore;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    readonly lookOf: (request: IncomingMessage, userId: string) => Promise<PageLook>;
    /** Sends the seeded page `magnetic-beta` with its title and data */
    readonly sendBetaPage: (request: IncomingMessage, response: ServerResponse, look: PageLook, title: string, data: Record<string, unknown>) => Promise<void>;
    readonly redirect: (response: ServerResponse, location: string) => void;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

/**
 * The beta link (docs/design/magnetic-beta.md), `/beta/<code>`: a signed-in person joins the beta org while a place is
 * left, and is told the beta is full after. A wrong code, or no beta org yet, is no page at all. Answers true when it
 * handled the request
 */
export function betaRoutes(context: BetaRouteContext) {
    const { beta, budgets } = context;

    /** What the page shows the person now */
    async function viewOf(userId: string): Promise<BetaView> {
        const role = await beta.roleOf(userId);
        if (role === 'owner' || role === 'admin') return { state: 'runs' };
        if (role !== undefined) {
            const amount = await budgets.allowanceOf(userId);
            return { state: 'in', ...(amount !== undefined && { amount }) };
        }
        return { state: 'full', places: beta.places ?? (await beta.status()).taken };
    }

    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        const match = /^\/beta\/([A-Za-z0-9_-]{1,64})$/.exec(path);
        if (match === null || !beta.isCode(match[1] as string)) return false;
        if ((await beta.status()).org === undefined) return false;
        const who = await context.signedIn(request);
        if (who === undefined) {
            if (method === 'GET') context.redirect(response, `/signin?next=${encodeURIComponent(path)}`);
            else context.redirect(response, '/signin');
            return true;
        }
        if (method !== 'GET') return false;
        // Opening the link signed in joins: the link is the invitation (docs/design/magnetic-orgs-and-invites.md)
        const joined = await beta.join(who.user.id);
        if (joined === 'joined') context.report('Joined the beta', { userId: who.user.id });
        // An invite to the org waits for them: Your apps shows it, to accept for its role
        if (joined === 'invited') {
            context.redirect(response, '/');
            return true;
        }
        const look = await context.lookOf(request, who.user.id);
        await context.sendBetaPage(request, response, look, `${TITLES[look.language] ?? TITLES.en} · Magnetic`, { '$.data.beta': betaData(await viewOf(who.user.id)) });
        return true;
    };
}
