import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of Statenet's page, in every workspace that has it */
export const STATENET_APP = 'magnetic-statenet';

/** The node the page finds by its key wherever it is: the viewport, whose commands the editor's zoom runs */
export const STATENET_KEYS = { canvas: 'canvas' } as const;

/** What the page script hears of Statenet's page: nothing; the page reads, draws and asks through its own logic */
export const STATENET_HEARING: Hearing = {};

/** The Statenet view's contract with `views.ts` */
export const STATENET: PageContract = contractOf(STATENET_APP, 'Statenet', hearingIds(STATENET_HEARING), [STATENET_KEYS.canvas]);
