import { billingTextsOf } from '../http/billingText.js';
import type { BillingSaid } from '../http/billingText.js';
import { usd } from '../http/money.js';
import type { PageLook } from '../http/pages.js';
import { fill } from '../http/text.js';
import type { Credit } from '../stores/billing.js';
import type { BundleTerms, PackPrice } from '@punyts/stateui-app/core';
import { recordKey } from './SettingsPages.js';

/** The system seed's Agent use app (magnetic's `scripts/system/billing.mjs`), served at `/settings/billing` */
export const BILLING_PAGE = 'magnetic-billing';

/** The page that starts a checkout of a pack for sale or lease (billingRoutes' `buyPack`) */
export const BUY_PACK_PATH = '/library/buy';

/** A pack for sale or lease, as the Agent use page offers it to the person's own workspace */
export interface PackOnOffer {
    /** Its dotted library address, which the buy page takes */
    readonly address: string;
    readonly title: string;
    readonly terms: BundleTerms;
    /** How the person's workspace holds it, if it does */
    readonly held?: 'sale' | 'lease';
}

/** The page that starts a checkout of an amount and sends the person on to the provider */
export const CHECKOUT_PATH = '/settings/billing/pay';

/** What `GET /settings/billing` shows */
export interface BillingView {
    readonly look: PageLook;
    /** What they bought or were given, less refunds */
    readonly bought: number;
    /** What their own apps' agent turns cost; their orgs pay for turns in theirs */
    readonly spent: number;
    readonly credits: readonly Credit[];
    /** The amounts on offer; empty when this server takes no payments */
    readonly topUps: readonly number[];
    readonly notice?: BillingSaid;
    readonly error?: BillingSaid;
    /** A payment returned from and not yet confirmed: the page offers to check again */
    readonly pending?: string;
    /** The packs for sale or lease, for the workspace `workspace`; none when this server takes no payments */
    readonly packs?: readonly PackOnOffer[];
    readonly workspace?: string;
}

/** A price in its currency's minor units (as Stripe takes it), in the person's language */
export function priceOf(price: PackPrice, language: string): string {
    try {
        const format = new Intl.NumberFormat(language, { style: 'currency', currency: price.currency });
        return format.format(price.amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
    } catch {
        return `${price.amount} ${price.currency}`;
    }
}

/** The page's title in the person's language */
export const billingTitle = (look: PageLook): string => billingTextsOf(look.language)['billing.pageTitle'];

/**
 * What the Agent use page writes into its app once it is ready, by state path: the balance, the amounts to add (each
 * with the checkout page it leaves for), the payments, and what was just done or refused, in the person's language
 */
export function billingData(view: BillingView): Record<string, unknown> {
    const t = billingTextsOf(view.look.language);
    const said = (what: BillingSaid | undefined): string => (what === undefined ? '' : fill(t[what.key], { ...what.values }));
    const left = Math.max(0, view.bought - view.spent);
    const packs = view.packs ?? [];
    return {
        '$.data.packs': Object.fromEntries(
            packs.map((pack, index) => {
                const price = pack.terms.price === undefined ? '' : priceOf(pack.terms.price, view.look.language);
                const lease = pack.terms.licence === 'lease';
                const period = t[pack.terms.price?.period === 'year' ? 'billing.year' : 'billing.month'];
                return [
                    recordKey(index),
                    {
                        id: recordKey(index),
                        title: pack.title,
                        price: lease ? `${price} / ${period}` : price,
                        status: pack.held === 'sale' ? t['billing.owned'] : pack.held === 'lease' ? t['billing.leased'] : t[lease ? 'billing.forLease' : 'billing.forSale']
                    }
                ];
            })
        ),
        // the packs not held, each with the buy page it leaves for
        '$.data.packOffers': Object.fromEntries(
            packs
                .filter((pack) => pack.held === undefined && pack.terms.price !== undefined)
                .map((pack, index) => {
                    const price = priceOf(pack.terms.price as PackPrice, view.look.language);
                    const label = pack.terms.licence === 'lease' ? fill(t['billing.leasePack'], { title: pack.title, price, period: t[pack.terms.price?.period === 'year' ? 'billing.year' : 'billing.month'] }) : fill(t['billing.buyPack'], { title: pack.title, price });
                    const href = `${BUY_PACK_PATH}?pack=${encodeURIComponent(pack.address)}${view.workspace === undefined ? '' : `&w=${encodeURIComponent(view.workspace)}`}`;
                    return [recordKey(index), { id: recordKey(index), label, href }];
                })
        ),
        '$.data.topUps': Object.fromEntries(
            view.topUps.map((amount, index) => [recordKey(index), { id: recordKey(index), label: fill(t['billing.addOf'], { amount: usd(amount) }), href: `${CHECKOUT_PATH}?amount=${encodeURIComponent(String(amount))}` }])
        ),
        '$.data.payments': Object.fromEntries(
            view.credits.map((credit, index) => [
                recordKey(index),
                {
                    id: recordKey(index),
                    date: credit.at.toISOString().slice(0, 10),
                    what: credit.kind === 'payment' ? t['billing.payment'] : credit.kind === 'gift' ? t['billing.gift'] : t['billing.refund'],
                    amount: credit.dollars < 0 ? `−${usd(-credit.dollars)}` : usd(credit.dollars)
                }
            ])
        ),
        '$.data.billing': {
            notice: said(view.notice),
            error: said(view.error),
            pending: view.pending === undefined ? '' : `/settings/billing?paid=${encodeURIComponent(view.pending)}`,
            canAdd: view.topUps.length > 0,
            unavailable: view.topUps.length === 0,
            added: usd(view.bought),
            used: usd(view.spent),
            left: usd(left),
            hasPacks: packs.length > 0
        }
    };
}
