import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the side panel's page, in every workspace that has it */
export const SIDE_APP = 'magnetic-side';

/** What the page script hears of the side panel: nothing; the page reads, shows and writes through its own logic */
export const SIDE_HEARING: Hearing = {};

/** The side panel's contract with the shell */
export const SIDE: PageContract = contractOf(SIDE_APP, 'Side panel', hearingIds(SIDE_HEARING));
