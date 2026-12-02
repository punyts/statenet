import type { BetaStore, BudgetStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { User } from '../accounts/identity.js';
import { betaPage } from '../http/betaPage.js';
import type { BetaView } from '../http/betaPage.js';
import type { PageLook } from '../http/pages.js';

export interface BetaRouteContext {
    readonly beta: BetaStore;
    readonly budgets: BudgetStore;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    readonly lookOf: (request: IncomingMessage, userId: string) => Promise<PageLook>;
    readonly sendPage: (response: ServerResponse, html: string, status?: number) => void;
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
        context.sendPage(response, betaPage(await context.lookOf(request, who.user.id), await viewOf(who.user.id)));
        return true;
    };
}
