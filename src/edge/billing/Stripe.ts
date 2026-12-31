import type { HttpTransport } from '@punyts/stateui-app/core';
import { pinnedTransport } from '../hardip/http/transport.js';
import { stripeSignatureProblem } from './stripeSignature.js';

/** How Magnetic reaches Stripe: the keys come from the environment, never a page or a document */
export interface StripeOptions {
    /** The secret key (sk_live_… or sk_test_…) */
    readonly secretKey: string;
    /** The signing secret of the webhook endpoint (whsec_…) */
    readonly webhookSecret: string;
    /** Default https://api.stripe.com; a stand-in for tests, which may be http on a loopback address */
    readonly api?: string;
    /** How calls go out (the http primitive); default the pinned transport, a stand-in for tests */
    readonly transport?: HttpTransport;
}

/** A checkout started: where to send the person */
export interface Checkout {
    readonly id: string;
    readonly url: string;
}

/** What a signed webhook said that Magnetic acts on */
export type PaymentEvent =
    | { readonly kind: 'paid'; readonly session: string; readonly userId: string; readonly dollars: number; readonly paymentIntent?: string }
    | { readonly kind: 'refunded'; readonly paymentIntent: string; readonly dollars: number }
    /** A pack bought (`sale`) or a lease started (`lease`, with its subscription) for an owner, by a person */
    | { readonly kind: 'pack'; readonly session: string; readonly owner: string; readonly pack: string; readonly licence: 'sale' | 'lease'; readonly by: string; readonly subscription?: string; readonly paymentIntent?: string }
    /** A lease's subscription ended: unpaid, or cancelled; it names its owner and pack, as it may come before the checkout */
    | { readonly kind: 'lease-ended'; readonly subscription: string; readonly owner: string; readonly pack: string }
    | { readonly kind: 'ignored'; readonly type: string };

export class PaymentError extends Error {
    constructor(
        readonly status: number,
        message: string
    ) {
        super(message);
    }
}

/**
 * Stripe Checkout in payment mode (docs/design/magnetic-payments.md): a hosted page per purchase, and a signed webhook
 * that says it was paid or refunded. Called through the http primitive, form-encoded, as Stripe's API takes it
 */
/** True for an http address on this machine: a stand-in Stripe the operator configured for tests */
function loopbackStandIn(api: string): boolean {
    const url = new URL(api);
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

export class Stripe {
    private readonly api: string;
    private readonly transport: HttpTransport;

    constructor(private readonly options: StripeOptions) {
        this.api = (options.api ?? 'https://api.stripe.com').replace(/\/$/, '');
        this.transport = options.transport ?? pinnedTransport(loopbackStandIn(this.api) ? { allowHttp: true, allowPrivate: true } : {});
    }

    /** Where the hosted checkout pages are, which the Agent use page's form may go on to */
    get checkoutOrigin(): string {
        return this.options.api === undefined ? 'https://checkout.stripe.com' : new URL(this.api).origin;
    }

    /** A checkout session for `dollars` of agent use for a person; the person comes back to `back` either way */
    async checkout(input: { readonly userId: string; readonly email?: string; readonly dollars: number; readonly productName: string; readonly success: string; readonly cancel: string }): Promise<Checkout> {
        const form = new URLSearchParams({
            mode: 'payment',
            'line_items[0][quantity]': '1',
            'line_items[0][price_data][currency]': 'usd',
            'line_items[0][price_data][unit_amount]': String(Math.round(input.dollars * 100)),
            'line_items[0][price_data][product_data][name]': input.productName,
            client_reference_id: input.userId,
            'metadata[user_id]': input.userId,
            'payment_intent_data[metadata][user_id]': input.userId,
            success_url: input.success,
            cancel_url: input.cancel
        });
        if (input.email !== undefined) form.set('customer_email', input.email);
        return this.started(form);
    }

    private async started(form: URLSearchParams): Promise<Checkout> {
        const answer = await this.transport.send({
            method: 'POST',
            url: `${this.api}/v1/checkout/sessions`,
            headers: { Authorization: `Bearer ${this.options.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form.toString()
        });
        let body: { id?: unknown; url?: unknown; error?: { message?: unknown } } = {};
        try {
            body = JSON.parse(answer.body) as typeof body;
        } catch {
            // Not JSON: refused below
        }
        if (answer.status < 200 || answer.status >= 300 || typeof body.id !== 'string' || typeof body.url !== 'string') {
            throw new PaymentError(502, `The payment provider did not start a checkout${typeof body.error?.message === 'string' ? `: ${body.error.message}` : ''}.`);
        }
        return { id: body.id, url: body.url };
    }

    /**
     * A checkout of a pack (docs/design/packs.md, "Sold and leased packs"): a payment for a pack sold, a subscription
     * of a period for a pack leased. The price is the pack's, in its currency's minor unit. The owner, pack and buyer
     * ride in the metadata, the subscription's own too, so its end names the pack
     */
    async packCheckout(input: {
        readonly owner: string;
        readonly pack: string;
        readonly by: string;
        readonly email?: string;
        readonly licence: 'sale' | 'lease';
        readonly amount: number;
        readonly currency: string;
        readonly period?: 'month' | 'year';
        readonly productName: string;
        readonly success: string;
        readonly cancel: string;
    }): Promise<Checkout> {
        const lease = input.licence === 'lease';
        const form = new URLSearchParams({
            mode: lease ? 'subscription' : 'payment',
            'line_items[0][quantity]': '1',
            'line_items[0][price_data][currency]': input.currency.toLowerCase(),
            'line_items[0][price_data][unit_amount]': String(input.amount),
            'line_items[0][price_data][product_data][name]': input.productName,
            client_reference_id: input.by,
            'metadata[owner]': input.owner,
            'metadata[pack]': input.pack,
            'metadata[licence]': input.licence,
            'metadata[user_id]': input.by,
            success_url: input.success,
            cancel_url: input.cancel
        });
        if (lease) {
            form.set('line_items[0][price_data][recurring][interval]', input.period ?? 'month');
            form.set('subscription_data[metadata][owner]', input.owner);
            form.set('subscription_data[metadata][pack]', input.pack);
        }
        if (input.email !== undefined) form.set('customer_email', input.email);
        return this.started(form);
    }

    /** The event a webhook carries, once its signature is checked; throws PaymentError 400 when it does not hold */
    event(body: string, signature: string | undefined, now: Date = new Date()): PaymentEvent {
        verifySignature(body, signature, this.options.webhookSecret, now);
        let event: { type?: unknown; data?: { object?: Record<string, unknown> } };
        try {
            event = JSON.parse(body) as typeof event;
        } catch {
            throw new PaymentError(400, 'The event is not JSON.');
        }
        const type = typeof event.type === 'string' ? event.type : '';
        const object = event.data?.object ?? {};
        if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
            const metadata = (object['metadata'] ?? {}) as Record<string, unknown>;
            if (typeof metadata['pack'] === 'string') return packPaid(type, object, metadata);
            const userId = typeof metadata['user_id'] === 'string' ? metadata['user_id'] : object['client_reference_id'];
            if (object['payment_status'] !== 'paid' || object['currency'] !== 'usd' || typeof userId !== 'string' || typeof object['id'] !== 'string' || typeof object['amount_total'] !== 'number') return { kind: 'ignored', type };
            return {
                kind: 'paid',
                session: object['id'],
                userId,
                dollars: object['amount_total'] / 100,
                ...(typeof object['payment_intent'] === 'string' && { paymentIntent: object['payment_intent'] })
            };
        }
        if (type === 'charge.refunded') {
            if (typeof object['payment_intent'] !== 'string' || typeof object['amount_refunded'] !== 'number') return { kind: 'ignored', type };
            return { kind: 'refunded', paymentIntent: object['payment_intent'], dollars: object['amount_refunded'] / 100 };
        }
        if (type === 'customer.subscription.deleted') {
            const metadata = (object['metadata'] ?? {}) as Record<string, unknown>;
            if (typeof metadata['pack'] !== 'string' || typeof metadata['owner'] !== 'string' || typeof object['id'] !== 'string') return { kind: 'ignored', type };
            return { kind: 'lease-ended', subscription: object['id'], owner: metadata['owner'], pack: metadata['pack'] };
        }
        return { kind: 'ignored', type };
    }
}

/** A paid checkout of a pack: who it is for, which pack and licence, and a lease's subscription */
function packPaid(type: string, object: Record<string, unknown>, metadata: Record<string, unknown>): PaymentEvent {
    const { owner, pack, licence, user_id: by } = metadata;
    const subscription = object['subscription'];
    const paymentIntent = typeof object['payment_intent'] === 'string' ? { paymentIntent: object['payment_intent'] } : {};
    if (object['payment_status'] !== 'paid' || typeof object['id'] !== 'string' || typeof owner !== 'string' || typeof pack !== 'string' || typeof by !== 'string') return { kind: 'ignored', type };
    if (licence === 'sale') return { kind: 'pack', session: object['id'], owner, pack, licence, by, ...paymentIntent };
    if (licence === 'lease' && typeof subscription === 'string') return { kind: 'pack', session: object['id'], owner, pack, licence, by, subscription };
    return { kind: 'ignored', type };
}

const SIGNATURE_PROBLEMS = { unsigned: 'The event is not signed.', old: 'The event is too old.', mismatch: 'The event signature does not match.' } as const;

/** Throws PaymentError 400 when the header does not sign the body with the secret (`stripeSignatureProblem`) */
function verifySignature(body: string, header: string | undefined, secret: string, now: Date): void {
    const problem = stripeSignatureProblem(body, header, secret, now);
    if (problem !== undefined) throw new PaymentError(400, SIGNATURE_PROBLEMS[problem]);
}
