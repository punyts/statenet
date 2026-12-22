import { Credits } from './Credits.js';
import { PackLicences } from './PackLicences.js';
import { accessFixture, type AccessFixture } from './testing.js';

describe('Credits', () => {
    let fixture: AccessFixture;
    let now: Date;
    let credits: Credits;
    let ann: string;

    beforeEach(async () => {
        now = new Date('2026-12-01T10:00:00Z');
        fixture = accessFixture(() => now);
        credits = new Credits(fixture.records, () => now);
        ann = await fixture.person('Ann');
    });

    it('should add a paid checkout session once, and not for a person who is not there', async () => {
        // Arrange
        const payment = { userId: ann, dollars: 10.004, provider: 'stripe', session: 'cs_1', paymentIntent: 'pi_1' };
        const bob = await fixture.person('Bob');

        // Act
        const first = await credits.paid(payment);
        const again = await credits.paid(payment);
        const elsewhere = await credits.paid({ ...payment, userId: bob });
        const nobody = await credits.paid({ ...payment, userId: '00000000-0000-4000-8000-000000000999', session: 'cs_2' });

        // Assert
        expect([first, again, elsewhere, nobody]).toEqual([true, false, false, false]);
        expect(await credits.hasSession(ann, 'cs_1')).toBe(10);
        expect(await credits.hasSession(bob, 'cs_1')).toBeUndefined();
        expect(await credits.of(bob)).toEqual([]);
    });

    it("should keep a payment's refunded total as one entry, never more than the payment, the latest first", async () => {
        // Arrange
        await credits.paid({ userId: ann, dollars: 10, provider: 'stripe', session: 'cs_1', paymentIntent: 'pi_1' });

        // Act
        now = new Date('2026-12-02T10:00:00Z');
        const part = await credits.refunded({ provider: 'stripe', paymentIntent: 'pi_1', dollars: 4 });
        now = new Date('2026-12-03T10:00:00Z');
        await credits.refunded({ provider: 'stripe', paymentIntent: 'pi_1', dollars: 40 });
        const unknown = await credits.refunded({ provider: 'stripe', paymentIntent: 'pi_9', dollars: 1 });
        const ledger = await credits.of(ann);

        // Assert
        expect([part, unknown]).toEqual([true, false]);
        expect(ledger.map((credit) => [credit.kind, credit.dollars, credit.at.toISOString()])).toEqual([
            ['refund', -10, '2026-12-03T10:00:00.000Z'],
            ['payment', 10, '2026-12-01T10:00:00.000Z']
        ]);
    });
});

describe('PackLicences', () => {
    let fixture: AccessFixture;
    let now: Date;
    let licences: PackLicences;
    let ann: string;

    beforeEach(async () => {
        now = new Date('2026-12-01T10:00:00Z');
        fixture = accessFixture(() => now);
        licences = new PackLicences(fixture.records, () => now);
        ann = await fixture.person('Ann');
    });

    const sale = { pack: 'p/1', licence: 'sale' as const, provider: 'stripe', session: 'cs_1', paymentIntent: 'pi_1', by: '' };

    it('should record a pack bought once, and end it when its payment is refunded', async () => {
        // Arrange
        const org = await fixture.org();

        // Act
        const first = await licences.granted({ ...sale, owner: ann, by: ann });
        const again = await licences.granted({ ...sale, owner: org.workspaceId });
        const held = await licences.held(ann, 'p/1');
        const refunded = await licences.refunded({ provider: 'stripe', paymentIntent: 'pi_1' });
        const unknown = await licences.refunded({ provider: 'stripe', paymentIntent: 'pi_9' });

        // Assert
        expect([first, again, refunded, unknown]).toEqual([true, false, true, false]);
        expect(held).toBe('sale');
        expect(await licences.held(ann, 'p/1')).toBeUndefined();
        expect(await licences.hasSession(ann, 'cs_1')).toBe(true);
        expect(await licences.hasSession(org.workspaceId, 'cs_1')).toBe(false);
    });

    it('should end a lease with its subscription, and record a lease whose end came first as ended', async () => {
        // Arrange
        const lease = { owner: ann, pack: 'p/2', licence: 'lease' as const, provider: 'stripe', session: 'cs_2', subscription: 'sub_2', by: ann };
        await licences.granted(lease);
        const before = await licences.held(ann, 'p/2');

        // Act
        await licences.ended({ owner: ann, pack: 'p/2', provider: 'stripe', subscription: 'sub_2' });
        const after = await licences.held(ann, 'p/2');
        await licences.ended({ owner: ann, pack: 'p/3', provider: 'stripe', subscription: 'sub_3' });
        const late = await licences.granted({ ...lease, pack: 'p/3', session: 'cs_3', subscription: 'sub_3' });

        // Assert
        expect([before, after]).toEqual(['lease', undefined]);
        expect(late).toBe(true);
        expect(await licences.held(ann, 'p/3')).toBeUndefined();
    });
});
