import type { BudgetStore, CreditStore, PackLicenceStore } from '../stores/index.js';
import type { BundleTerms } from '@punyts/stateui-app/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { report } from '@punyts/core';
import type { User } from '../accounts/identity.js';
import { PaymentError } from '../billing/Stripe.js';
import type { Stripe } from '../billing/Stripe.js';
import type { BillingSaid } from '../http/billingText.js';
import { usd } from '../http/money.js';
import type { PageLook } from '../http/pages.js';
import { BILLING_PAGE, billingData, billingTitle, BUY_PACK_PATH, CHECKOUT_PATH } from '../settings/BillingApp.js';
import type { BillingView, PackOnOffer } from '../settings/BillingApp.js';
import type { SendSeedPage } from '../settings/SettingsPages.js';

export { BUY_PACK_PATH } from '../settings/BillingApp.js';

/** The largest webhook body read: Stripe's events are a few kilobytes */
const MAX_EVENT_BYTES = 256 * 1024;

export interface BillingRouteContext {
    readonly budgets: BudgetStore;
    readonly credits: CreditStore;
    readonly packLicences: PackLicenceStore;
    /** The workspaces a person manages, which they may buy packs for */
    readonly managed: (user: User) => Promise<readonly { readonly id: string }[]>;
    /** A library pack by its address as a workspace reads it: its licence key, title and terms */
    readonly packOf: (workspaceId: string, address: string) => Promise<{ readonly key: string; readonly title: string; readonly terms?: BundleTerms } | undefined>;
    /** Absent: this server takes no payments, and the page only shows the balance */
    readonly stripe?: Stripe;
    /** The amounts offered, in dollars: a setting, read at each request */
    readonly topUps: () => readonly number[];
    /** The packs for sale or lease in the library a workspace reads */
    readonly packsOnOffer: (workspaceId: string) => Promise<readonly (Omit<PackOnOffer, 'held'> & { readonly key: string })[]>;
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
    const { budgets, credits, stripe, packLicences } = context;
    const topUps = (): readonly number[] => (stripe === undefined ? [] : context.topUps());

    /** The packs on offer to the person's own workspace, with how it holds each; none without payments */
    async function packsFor(workspaceId: string): Promise<readonly PackOnOffer[]> {
        if (stripe === undefined) return [];
        const offered = await context.packsOnOffer(workspaceId);
        return Promise.all(offered.map(async ({ key, ...pack }) => {
            const held = await packLicences.held(workspaceId, key);
            return { ...pack, ...(held !== undefined && { held }) };
        }));
    }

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
            billingData({ look, ...(allowance !== undefined && { allowance }), ...(allowance === 0 && full !== undefined && { firstOnly: { allowance: full, people: first, full: await budgets.allowanceFull() } }), bought: spent.bought, spent: spent.total, credits: await credits.of(user.id), topUps: topUps(), packs: await packsFor(user.id), workspace: user.id, ...extra })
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
            } else if (event.kind === 'pack') {
                const added = await packLicences.granted({ owner: event.owner, pack: event.pack, licence: event.licence, provider: 'stripe', session: event.session, by: event.by, ...(event.subscription !== undefined && { subscription: event.subscription }), ...(event.paymentIntent !== undefined && { paymentIntent: event.paymentIntent }) });
                context.report(added ? 'Pack bought' : 'Pack payment seen before', { owner: event.owner, licence: event.licence });
                report('statenet.edge.billing', 'Stripe event', { kind: event.kind, outcome: added ? 'granted' : 'seen-before' });
            } else if (event.kind === 'lease-ended') {
                await packLicences.ended({ owner: event.owner, pack: event.pack, provider: 'stripe', subscription: event.subscription });
                context.report('Pack lease ended', { owner: event.owner });
                report('statenet.edge.billing', 'Stripe event', { kind: event.kind, outcome: 'ended' });
            } else if (event.kind === 'refunded') {
                // a refunded pack is no longer held; a refund of agent use takes the dollars off
                if (await packLicences.refunded({ provider: 'stripe', paymentIntent: event.paymentIntent })) {
                    context.report('Pack refunded');
                    report('statenet.edge.billing', 'Stripe event', { kind: event.kind, outcome: 'pack-ended' });
                    context.sendJson(response, 200, { received: true });
                    return;
                }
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

    /**
     * `GET /library/buy?pack=<address>&w=<workspace>`: starts a checkout of a pack for sale or lease for a workspace the
     * person manages (docs/design/packs.md, "Sold and leased packs"), at the pack's own price; back on the Agent use
     * page. Only from this site, as a top-up is
     */
    async function buyPack(request: IncomingMessage, response: ServerResponse, user: User, query: URLSearchParams): Promise<void> {
        const site = request.headers['sec-fetch-site'];
        const workspaceId = query.get('w') ?? user.id;
        const address = query.get('pack') ?? '';
        const refuse = (): void => context.redirect(response, '/settings/billing?error=badPack');
        if ((site !== 'same-origin' && site !== 'none') || stripe === undefined || !(await context.managed(user)).some((each) => each.id === workspaceId)) return refuse();
        const pack = await context.packOf(workspaceId, address);
        const terms = pack?.terms;
        if (pack === undefined || terms === undefined || terms.price === undefined || (terms.licence !== 'sale' && terms.licence !== 'lease')) return refuse();
        if ((await packLicences.held(workspaceId, pack.key)) !== undefined) return refuse();
        const back = `${context.origin()}/settings/billing`;
        try {
            const started = await stripe.packCheckout({
                owner: workspaceId,
                pack: pack.key,
                by: user.id,
                ...(user.email !== undefined && { email: user.email }),
                licence: terms.licence,
                amount: terms.price.amount,
                currency: terms.price.currency,
                ...(terms.price.period !== undefined && { period: terms.price.period }),
                productName: pack.title,
                success: `${back}?pack={CHECKOUT_SESSION_ID}&w=${encodeURIComponent(workspaceId)}`,
                cancel: `${back}?cancelled=1`
            });
            context.report('Pack checkout started', { user: user.id, licence: terms.licence });
            context.redirect(response, started.url);
        } catch (error) {
            if (!(error instanceof PaymentError)) throw error;
            context.report('Pack checkout failed', { reason: error.message });
            context.redirect(response, '/settings/billing?error=failed');
        }
    }

    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string, query: URLSearchParams): Promise<boolean> => {
        if (path === '/billing/stripe' && method === 'POST') {
            await webhook(request, response);
            return true;
        }
        if (path !== '/settings/billing' && path !== CHECKOUT_PATH && path !== BUY_PACK_PATH) return false;
        if (method !== 'GET') return false;
        const who = await context.signedIn(request);
        if (who === undefined) {
            context.redirect(response, `/signin?next=${encodeURIComponent('/settings/billing')}`);
            return true;
        }
        if (path === BUY_PACK_PATH) {
            await buyPack(request, response, who.user, query);
            return true;
        }
        if (path === CHECKOUT_PATH) {
            await checkout(request, response, who.user, Number(query.get('amount') ?? ''));
            return true;
        }
        const packSession = query.get('pack');
        if (packSession !== null && packSession !== '') {
            const done = await packLicences.hasSession(query.get('w') ?? who.user.id, packSession);
            await show(request, response, who.user, { notice: { key: done ? 'billing.packPaid' : 'billing.pending' } });
            return true;
        }
        const session = query.get('paid');
        const error = query.get('error');
        if (session !== null && session !== '') {
            const dollars = await credits.hasSession(who.user.id, session);
            const notice: BillingSaid = dollars === undefined ? { key: 'billing.pending' } : { key: 'billing.paid', values: { amount: usd(dollars) } };
            await show(request, response, who.user, { notice, ...(dollars === undefined && { pending: session }) });
        } else if (query.get('cancelled') !== null) await show(request, response, who.user, { notice: { key: 'billing.cancelled' } });
        else if (error === 'badAmount' || error === 'failed' || error === 'badPack') await show(request, response, who.user, { error: { key: `billing.${error}` } });
        else await show(request, response, who.user);
        return true;
    };
}
