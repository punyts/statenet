import { stripeSignatureOf, stripeSignatureProblem } from './stripeSignature.js';

const at = new Date('2026-12-29T10:00:00Z');
const body = '{"id":"evt_1","type":"checkout.session.completed"}';

describe('stripeSignature', () => {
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
});
