import type { BudgetStore, CreditStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { report } from '@punyts/core';
import type { User } from '../accounts/identity.js';
import { PaymentError } from '../billing/Stripe.js';
import type { Stripe } from '../billing/Stripe.js';
import type { BillingSaid } from '../http/billingText.js';
import { usd } from '../http/money.js';
import type { PageLook } from '../http/pages.js';
import { BILLING_PAGE, billingData, billingTitle, CHECKOUT_PATH } from '../settings/BillingApp.js';
import type { BillingView } from '../settings/BillingApp.js';
import type { SendSeedPage } from '../settings/SettingsPages.js';

/** The largest webhook body read: Stripe's events are a few kilobytes */
const MAX_EVENT_BYTES = 256 * 1024;

export interface BillingRouteContext {
    readonly budgets: BudgetStore;
    readonly credits: CreditStore;
    /** Absent: this server takes no payments, and the page only shows the balance */
    readonly stripe?: Stripe;
    /** The amounts offered, in dollars: a setting, read at each request */
    readonly topUps: () => readonly number[];
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    readonly lookOf: (request: IncomingMessage, userId: string) => Promise<PageLook>;
    readonly sendSeedPage: SendSeedPage;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly redirect: (response: ServerResponse, location: string) => void;
    /** The origin people reach the server at, for the provider's way back */
    readonly origin: () => string;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

async function readText(request: IncomingMessage, limit: number): Promise<string> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        size += buffer.length;
        if (size > limit) throw new PaymentError(413, 'The event is too large.');
        chunks.push(buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
}

/**
 * `GET /settings/billing`: the Agent use app, what a person has of agent use and the amounts to add through Stripe
 * Checkout (`GET /settings/billing/pay`); and `POST /billing/stripe`, the webhook that adds what was paid and takes off what was refunded
 * (docs/design/magnetic-payments.md). Answers true when it handled the request
 */
export function billingRoutes(context: BillingRouteContext) {
    const { budgets, credits, stripe } = context;
    const topUps = (): readonly number[] => (stripe === undefined ? [] : context.topUps());

    async function show(request: IncomingMessage, response: ServerResponse, user: User, extra: Pick<BillingView, 'notice' | 'error' | 'pending'> = {}): Promise<void> {
        const spent = await budgets.spent(user.id);
        const allowance = await budgets.allowanceOf(user.id);
        const full = budgets.limits.perUserTotal;
        const first = budgets.limits.allowanceUsers;
        const look = await context.lookOf(request, user.id);
        await context.sendSeedPage(
            request,
            response,
            look,
            BILLING_PAGE,
            billingTitle(look),
            billingData({ look, ...(allowance !== undefined && { allowance }), ...(allowance === 0 && full !== undefined && { firstOnly: { allowance: full, people: first, full: await budgets.allowanceFull() } }), bought: spent.bought, spent: spent.total, credits: await credits.of(user.id), topUps: topUps(), ...extra })
        );
    }

    async function webhook(request: IncomingMessage, response: ServerResponse): Promise<void> {
        if (stripe === undefined) {
            context.sendJson(response, 404, { message: 'This server takes no payments.' });
            return;
        }
        try {
            const signature = request.headers['stripe-signature'];
            const event = stripe.event(await readText(request, MAX_EVENT_BYTES), Array.isArray(signature) ? signature[0] : signature);
            if (event.kind === 'paid') {
                const added = await credits.paid({ userId: event.userId, dollars: event.dollars, provider: 'stripe', session: event.session, ...(event.paymentIntent !== undefined && { paymentIntent: event.paymentIntent }) });
                context.report(added ? 'Agent use paid' : 'Agent use payment seen before or for no one', { user: event.userId, dollars: event.dollars });
                report('statenet.edge.billing', 'Stripe event', { kind: event.kind, outcome: added ? 'credited' : 'seen-before' });
            } else if (event.kind === 'refunded') {
                const found = await credits.refunded({ provider: 'stripe', paymentIntent: event.paymentIntent, dollars: event.dollars });
                context.report(found ? 'Agent use refunded' : 'A refund of no payment here', { dollars: event.dollars });
                report('statenet.edge.billing', 'Stripe event', { kind: event.kind, outcome: found ? 'refunded' : 'no-payment' });
            } else {
                report('statenet.edge.billing', 'Stripe event', { kind: event.kind, type: event.type, outcome: 'ignored' });
            }
            context.sendJson(response, 200, { received: true });
        } catch (error) {
            if (!(error instanceof PaymentError)) throw error;
            context.report('Payment event refused', { reason: error.message });
            // Never the payload: only that it was refused, and the status
            report('statenet.edge.billing', 'Stripe event', { outcome: 'refused', status: error.status });
            context.sendJson(response, error.status, { message: error.message });
        }
    }

    /**
     * `GET /settings/billing/pay?amount=`: starts a checkout of a top-up and sends the person on to Stripe. The page's
     * amounts leave for it, as a page may only leave for its own origin; a request from another site is refused, so a
     * link elsewhere cannot start one
     */
    async function checkout(request: IncomingMessage, response: ServerResponse, user: User, amount: number): Promise<void> {
        const site = request.headers['sec-fetch-site'];
        if ((site !== 'same-origin' && site !== 'none') || stripe === undefined || !topUps().includes(amount)) {
            context.redirect(response, '/settings/billing?error=badAmount');
            return;
        }
        const back = `${context.origin()}/settings/billing`;
        try {
            const started = await stripe.checkout({
                userId: user.id,
                ...(user.email !== undefined && { email: user.email }),
                dollars: amount,
                productName: `Magnetic agent use (${usd(amount)})`,
                success: `${back}?paid={CHECKOUT_SESSION_ID}`,
                cancel: `${back}?cancelled=1`
            });
            context.report('Agent use checkout started', { user: user.id, dollars: amount });
            context.redirect(response, started.url);
        } catch (error) {
            if (!(error instanceof PaymentError)) throw error;
            context.report('Agent use checkout failed', { reason: error.message });
            context.redirect(response, '/settings/billing?error=failed');
        }
    }

    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string, query: URLSearchParams): Promise<boolean> => {
        if (path === '/billing/stripe' && method === 'POST') {
            await webhook(request, response);
            return true;
        }
        if (path !== '/settings/billing' && path !== CHECKOUT_PATH) return false;
        if (method !== 'GET') return false;
        const who = await context.signedIn(request);
        if (who === undefined) {
            context.redirect(response, `/signin?next=${encodeURIComponent('/settings/billing')}`);
            return true;
        }
        if (path === CHECKOUT_PATH) {
            await checkout(request, response, who.user, Number(query.get('amount') ?? ''));
            return true;
        }
        const session = query.get('paid');
        const error = query.get('error');
        if (session !== null && session !== '') {
            const dollars = await credits.hasSession(who.user.id, session);
            const notice: BillingSaid = dollars === undefined ? { key: 'billing.pending' } : { key: 'billing.paid', values: { amount: usd(dollars) } };
            await show(request, response, who.user, { notice, ...(dollars === undefined && { pending: session }) });
        } else if (query.get('cancelled') !== null) await show(request, response, who.user, { notice: { key: 'billing.cancelled' } });
        else if (error === 'badAmount' || error === 'failed') await show(request, response, who.user, { error: { key: `billing.${error}` } });
        else await show(request, response, who.user);
        return true;
    };
}
