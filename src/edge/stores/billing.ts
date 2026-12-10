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

/** What an owner holds of a pack: `sale` once bought, `lease` while its subscription runs */
export type PackLicence = 'sale' | 'lease';

/**
 * The packs each owner bought or leases (`pack_licence`, docs/design/packs.md, "Sold and leased packs"), keyed by the
 * provider's checkout session, so the same news twice changes nothing. A lease ends when its subscription does
 */
export interface PackLicenceStore {
    /** Records a pack paid for an owner; false when the session was recorded before */
    granted(input: { readonly owner: string; readonly pack: string; readonly licence: PackLicence; readonly provider: string; readonly session: string; readonly subscription?: string; readonly paymentIntent?: string; readonly by: string }): Promise<boolean>;
    /**
     * Ends the lease of a subscription. The end is kept even when the lease is not recorded yet (the provider's news may
     * come out of order), so a lease recorded after it starts ended
     */
    ended(input: { readonly owner: string; readonly pack: string; readonly provider: string; readonly subscription: string }): Promise<void>;
    /** Ends the licence a payment bought, once any of it is refunded; false when no licence has the payment */
    refunded(input: { readonly provider: string; readonly paymentIntent: string }): Promise<boolean>;
    /** What an owner holds of a pack now: a sale, a lease that has not ended, or nothing */
    held(owner: string, pack: string): Promise<PackLicence | undefined>;
    /** Whether a checkout session has been recorded for an owner */
    hasSession(owner: string, session: string): Promise<boolean>;
}
