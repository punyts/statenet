import type { Hook } from '../stores/connections.js';
import { deliveredRecords, passes } from './hooks.js';
import type { HookVerifier, InboundRequest } from './hooks.js';
import { stripeSignatureOf, stripeSignatureProblem, stripeVerifier } from './stripeVerifier.js';
import { CONNECTION_TEMPLATES } from './templates.js';

const at = new Date('2026-12-29T10:00:00Z');
const body = '{"id":"evt_1","type":"checkout.session.completed"}';
const request = (signature: string | undefined): InboundRequest => ({
    method: 'POST',
    url: '/hooks/h1',
    headers: signature === undefined ? {} : { 'stripe-signature': signature },
    body: Buffer.from(body)
});

function paymentsHook(): Hook {
    const input = CONNECTION_TEMPLATES.find((template) => template.name === 'stripe')?.hooks?.find((hook) => hook.name === 'payments');
    if (input === undefined) throw new Error('no payments hook');
    return { ...input, id: 'h1', secretSet: true } as Hook;
}

const event = (type: string, object: Record<string, unknown>) => ({ id: 'evt_1', type, data: { object } });

describe('stripeVerifier', () => {
    it('should accept a body Stripe signed and say why another is refused', () => {
        // Arrange
        const signed = stripeSignatureOf(body, 'whsec_a', at);

        // Act
        const good = stripeSignatureProblem(body, signed, 'whsec_a', at);
        const rotated = stripeSignatureProblem(body, `${signed},v1=${'0'.repeat(64)}`, 'whsec_a', at);
        const wrongSecret = stripeSignatureProblem(body, signed, 'whsec_b', at);
        const old = stripeSignatureProblem(body, signed, 'whsec_a', new Date(at.getTime() + 301_000));
        const unsigned = stripeSignatureProblem(body, undefined, 'whsec_a', at);
        const noVersion = stripeSignatureProblem(body, 't=1', 'whsec_a', at);

        // Assert
        expect(good).toBeUndefined();
        expect(rotated).toBeUndefined();
        expect(wrongSecret).toBe('mismatch');
        expect(old).toBe('old');
        expect(unsigned).toBe('unsigned');
        expect(noVersion).toBe('unsigned');
    });

    it('should pass a hook checked by the adapter stripe only with its signing secret', async () => {
        // Arrange
        const verifier = stripeVerifier(() => at);
        const adapters = new Map<string, HookVerifier>([[verifier.name, verifier]]);
        const check = { kind: 'adapter', adapter: 'stripe' } as const;
        const signed = stripeSignatureOf(body, 'whsec_a', at);

        // Act
        const good = await passes(check, request(signed), 'whsec_a', adapters);
        const noSecret = await passes(check, request(signed), undefined, adapters);
        const unsigned = await passes(check, request(undefined), 'whsec_a', adapters);

        // Assert
        expect(verifier.name).toBe('stripe');
        expect(good).toBe(true);
        expect(noSecret).toBe(false);
        expect(unsigned).toBe(false);
    });

    it("should deliver the stripe template's events into the payment record of their key and ignore the others", () => {
        // Arrange
        const hook = paymentsHook();
        const session = { id: 'cs_1', amount_total: 1250, currency: 'eur', payment_status: 'paid', metadata: { payment: 'p1', for: 'orders.o7' } };

        // Act
        const paid = deliveredRecords(hook, '1', event('checkout.session.completed', session));
        const waiting = deliveredRecords(hook, '2', event('checkout.session.completed', { ...session, payment_status: 'unpaid' }));
        const expired = deliveredRecords(hook, '3', event('checkout.session.expired', { ...session, payment_status: 'unpaid' }));
        const refunded = deliveredRecords(hook, '4', event('charge.refunded', { id: 'ch_1', amount: 1250, currency: 'eur', metadata: { payment: 'p1', for: 'orders.o7' } }));
        const other = deliveredRecords(hook, '5', event('customer.created', { id: 'cus_1', metadata: { payment: 'p1' } }));
        const notOurs = deliveredRecords(hook, '6', event('checkout.session.completed', { ...session, metadata: {} }));

        // Assert
        expect(paid).toEqual({ p1: { state: 'paid', providerId: 'cs_1', amount: 12.5, currency: 'eur', for: 'orders.o7', paidAt: expect.any(String) } });
        expect(waiting).toEqual({ p1: { state: 'pending', providerId: 'cs_1', amount: 12.5, currency: 'eur', for: 'orders.o7' } });
        expect(expired['p1']).toMatchObject({ state: 'failed' });
        expect(refunded).toEqual({ p1: { state: 'refunded', currency: 'eur', for: 'orders.o7' } });
        expect(other).toEqual({});
        expect(notOurs).toEqual({});
    });
});
