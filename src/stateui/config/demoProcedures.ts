import { randomUUID } from 'node:crypto';
import { isJsonObject } from '../domain/JsonValue.js';
import type { AppProcedure } from '../infrastructure/sync/AppCalls.js';

/** The procedure Tide & Timber's checkout calls to take a payment */
export const PAYMENT_PROCEDURE = 'payment.charge';

/**
 * A payment that charges nothing: accepted with a made-up reference for any amount above zero. It reads only the
 * amount, never a card or a person's details, keeps nothing and reports nothing
 */
const mockCharge: AppProcedure = (payload) => {
    const amount = isJsonObject(payload) ? payload['amount'] : undefined;
    if (typeof amount !== 'number' || !(amount > 0)) return { status: 'rejected', reason: 'There is nothing to pay for' };
    return { status: 'accepted', value: { ref: `demo-${randomUUID()}`, mode: 'mock' } };
};

/**
 * The server procedures the demo seed's apps call (docs/design/statenet-seed.md), which every server registers under
 * its own (`createServices`), so a seeded app runs wherever it is installed: `payment.charge`, Tide & Timber's checkout,
 * answered by a mock
 */
export const DEMO_PROCEDURES: Readonly<Record<string, AppProcedure>> = Object.freeze({ [PAYMENT_PROCEDURE]: mockCharge });
