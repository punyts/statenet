/** One row of a person's ledger: a payment (+dollars), a payment's refunds (-dollars), or agent use an admin gave (+dollars) */
export interface Credit {
    readonly id: string;
    readonly kind: 'payment' | 'refund' | 'gift';
    readonly dollars: number;
    readonly at: Date;
}

/** What each person bought of agent use, keyed so the same news from the provider twice adds nothing */
export interface CreditStore {
    /** Adds a paid checkout session; false when it was added before or the person is unknown */
    paid(input: { readonly userId: string; readonly dollars: number; readonly provider: string; readonly session: string; readonly paymentIntent?: string }): Promise<boolean>;
    /** Sets the refunded total of a payment, found by its payment intent; false when no payment has that intent */
    refunded(input: { readonly provider: string; readonly paymentIntent: string; readonly dollars: number }): Promise<boolean>;
    /** The dollars of a checkout session once it has been paid and added */
    hasSession(userId: string, session: string): Promise<number | undefined>;
    /** A person's ledger, the latest first */
    of(userId: string): Promise<Credit[]>;
}
