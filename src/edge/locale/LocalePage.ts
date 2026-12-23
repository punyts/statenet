import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the Locale view's page, in every workspace that has it */
export const LOCALE_APP = 'magnetic-locale';

/** What the page script hears of the Locale view: only Back, to Statenet; the page reads and writes through its own logic */
export const LOCALE_HEARING: Hearing = {
    'back.press': { name: 'back' }
};

/** The Locale view's contract with `views.ts` */
export const LOCALE: PageContract = contractOf(LOCALE_APP, 'Locale', hearingIds(LOCALE_HEARING));
