import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';

/** The app name of the side panel's page, in every workspace that has it */
export const SIDE_APP = 'magnetic-side';

/** The side panel's contract: what a published copy keeps */
export const SIDE: PageContract = contractOf(SIDE_APP, 'Side panel', []);
