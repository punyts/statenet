import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';

/** The app name of the Locale view's page, in every workspace that has it */
export const LOCALE_APP = 'magnetic-locale';

/** The Locale view's contract: what a published copy keeps */
export const LOCALE: PageContract = contractOf(LOCALE_APP, 'Locale', []);
