import { randomUUID } from 'node:crypto';
import type { Credit, CreditStore } from '../../../stores/billing.js';
import type { CreditRecord } from '../../layout.js';
import { LookupTaken, type JsonObject } from '../../lookups.js';
import { collection, recordAt, set, type EdgeRecords } from '../../records.js';
import { asJson, roundTo } from './shared.js';

/** Whether a person's records have an account */
const hasAccount = (records: JsonObject): boolean => {
    const account = recordAt(records, 'account');
    return typeof account === 'object' && account !== null && !Array.isArray(account);
};

/** A person's ledger entries, by key */
const creditsOf = (records: JsonObject): Array<[string, CreditRecord]> => Object.entries(collection(records, 'credits')) as unknown as Array<[string, CreditRecord]>;

/** Cents, as the ledger kept them */
const cents = (dollars: number): number => roundTo(dollars, 2);

/**
 * What each person bought of agent use (docs/design/magnetic-payments.md), as a ledger in their records
 * (`credits.<uuid>`): payments keyed by their checkout session and refunds by their payment intent, through the unique
 * `credit-ref` lookup, so the same news from the provider twice adds nothing. A refund is found by the payment's intent
 * (`credit-intent`)
 */
export class Credits implements CreditStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    async paid(input: { readonly userId: string; readonly dollars: number; readonly provider: string; readonly session: string; readonly paymentIntent?: string }): Promise<boolean> {
        if (!hasAccount(await this.records.read(input.userId))) return false;
        if ((await this.records.find('credit-ref', input.session)).length > 0) return false;
        const at = this.now().toISOString();
        try {
            return await this.records.change(input.userId, (records) => {
                if (!hasAccount(records) || creditsOf(records).some(([, credit]) => credit.providerRef === input.session)) return { writes: [], result: false };
                const credit: CreditRecord = { kind: 'payment', dollars: cents(input.dollars), provider: input.provider, providerRef: input.session, ...(input.paymentIntent !== undefined && { paymentIntent: input.paymentIntent }), at };
                return { writes: [set(asJson(credit), 'credits', randomUUID())], result: true };
            });
        } catch (error) {
            if (error instanceof LookupTaken) return false;
            throw error;
        }
    }

    /**
     * Sets the refunded total of a payment, found by its payment intent: the refund entry says minus that total, kept
     * under `refund:<intent>` and changed in place. False when no payment has that intent
     */
    async refunded(input: { readonly provider: string; readonly paymentIntent: string; readonly dollars: number }): Promise<boolean> {
        const hit = (await this.records.find('credit-intent', input.paymentIntent)).find((each) => each.value['kind'] === 'payment');
        if (hit === undefined) return false;
        const ref = `refund:${input.paymentIntent}`;
        const at = this.now().toISOString();
        return this.records.change(hit.owner, (records) => {
            const credits = creditsOf(records);
            const payment = credits.find(([, credit]) => credit.kind === 'payment' && credit.paymentIntent === input.paymentIntent)?.[1];
            if (payment === undefined) return { writes: [], result: false };
            const refunded = Math.min(payment.dollars, Math.max(0, input.dollars));
            const key = credits.find(([, credit]) => credit.providerRef === ref)?.[0] ?? randomUUID();
            const refund: CreditRecord = { kind: 'refund', dollars: cents(-refunded), provider: input.provider, providerRef: ref, paymentIntent: input.paymentIntent, at };
            return { writes: [set(asJson(refund), 'credits', key)], result: true };
        });
    }

    async hasSession(userId: string, session: string): Promise<number | undefined> {
        const found = creditsOf(await this.records.read(userId)).find(([, credit]) => credit.kind === 'payment' && credit.providerRef === session)?.[1];
        return found?.dollars;
    }

    async of(userId: string): Promise<Credit[]> {
        return creditsOf(await this.records.read(userId))
            .map(([id, credit]) => ({ id, kind: credit.kind, dollars: credit.dollars, at: new Date(credit.at) }))
            .sort((a, b) => b.at.getTime() - a.at.getTime() || a.kind.localeCompare(b.kind));
    }
}
