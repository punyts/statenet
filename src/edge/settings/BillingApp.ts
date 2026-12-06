import { billingTextsOf } from '../http/billingText.js';
import type { BillingSaid } from '../http/billingText.js';
import { usd } from '../http/money.js';
import type { PageLook } from '../http/pages.js';
import { fill } from '../http/text.js';
import type { Credit } from '../stores/billing.js';
import { recordKey } from './SettingsPages.js';

/** The system seed's Agent use app (stateui-mcp's `scripts/system/billing.mjs`), served at `/settings/billing` */
export const BILLING_PAGE = 'magnetic-billing';

/** The page that starts a checkout of an amount and sends the person on to the provider */
export const CHECKOUT_PATH = '/settings/billing/pay';

/** What `GET /settings/billing` shows */
export interface BillingView {
    readonly look: PageLook;
    /** The one-time allowance; undefined when agent use has no limit per person */
    readonly allowance?: number;
    /**
     * The person has no allowance of `allowance` dollars: only the first `people` get one, and either those places are
     * `full`, or (in a beta with places left) it comes with the beta's invite link
     */
    readonly firstOnly?: { readonly allowance: number; readonly people: number | undefined; readonly full: boolean };
    readonly bought: number;
    readonly spent: number;
    readonly credits: readonly Credit[];
    /** The amounts on offer; empty when this server takes no payments */
    readonly topUps: readonly number[];
    readonly notice?: BillingSaid;
    readonly error?: BillingSaid;
    /** A payment returned from and not yet confirmed: the page offers to check again */
    readonly pending?: string;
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
    const limited = view.allowance !== undefined;
    const left = view.allowance === undefined ? 0 : Math.max(0, view.allowance + view.bought - view.spent);
    return {
        '$.data.topUps': Object.fromEntries(
            (limited ? view.topUps : []).map((amount, index) => [recordKey(index), { id: recordKey(index), label: fill(t['billing.addOf'], { amount: usd(amount) }), href: `${CHECKOUT_PATH}?amount=${encodeURIComponent(String(amount))}` }])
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
            firstOnly: view.firstOnly === undefined ? '' : fill(t[view.firstOnly.full ? 'billing.firstOnly' : 'billing.betaLink'], { amount: usd(view.firstOnly.allowance), people: String(view.firstOnly.people ?? '') }),
            limited,
            noLimit: !limited,
            canAdd: limited && view.topUps.length > 0,
            unavailable: limited && view.topUps.length === 0,
            included: usd(view.allowance ?? 0),
            added: usd(view.bought),
            used: usd(view.spent),
            left: usd(left)
        }
    };
}
