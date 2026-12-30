import { createHmac, timingSafeEqual } from 'node:crypto';
import type { HookVerifier, InboundRequest } from './hooks.js';

/** Five minutes either way, as Stripe's own libraries allow */
export const STRIPE_TOLERANCE_SECONDS = 300;

/** The `Stripe-Signature` header a body gets with a secret at a time: what Stripe sends, and what tests send */
export function stripeSignatureOf(body: string, secret: string, at: Date = new Date()): string {
    const t = Math.floor(at.getTime() / 1000);
    return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/**
 * Why a `Stripe-Signature` header does not sign a body with a secret, or undefined when it does: an HMAC-SHA256 of
 * `<t>.<body>` in hex, any of its `v1` signatures (a rotated secret), `t` within `STRIPE_TOLERANCE_SECONDS` of now.
 * Magnetic's own billing (`Stripe`) and the hook verifier `stripe` both check with it
 */
export function stripeSignatureProblem(body: string | Buffer, header: string | undefined, secret: string, now: Date = new Date()): 'unsigned' | 'old' | 'mismatch' | undefined {
    if (header === undefined || header === '') return 'unsigned';
    const parts = header.split(',').map((part) => part.trim().split('='));
    const t = Number(parts.find(([key]) => key === 't')?.[1]);
    const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value ?? '');
    if (!Number.isFinite(t) || signatures.length === 0) return 'unsigned';
    if (Math.abs(now.getTime() / 1000 - t) > STRIPE_TOLERANCE_SECONDS) return 'old';
    const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex'));
    const matches = signatures.some((signature) => {
        const given = Buffer.from(signature);
        return given.length === expected.length && timingSafeEqual(given, expected);
    });
    return matches ? undefined : 'mismatch';
}

/**
 * The hook verifier `stripe` (a hook's `check: { kind: 'adapter', adapter: 'stripe' }`): the request's
 * `Stripe-Signature` over its raw body with the hook's secret, the endpoint's signing secret (`whsec_…`). Every edge
 * registers it
 */
export function stripeVerifier(now: () => Date = () => new Date()): HookVerifier {
    return {
        name: 'stripe',
        verify: (request: InboundRequest, secret: string | undefined) => secret !== undefined && stripeSignatureProblem(request.body, request.headers['stripe-signature'], secret, now()) === undefined
    };
}
