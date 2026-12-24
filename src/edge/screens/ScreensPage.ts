import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the screens board's page, in every workspace that has it */
export const SCREENS_APP = 'magnetic-screens';

/**
 * The node the page finds by its key wherever it is: the viewport, whose commands the editor's zoom runs. Its `content`
 * is the board, whose `theme` the page writes with the tile size
 */
export const SCREENS_KEYS = { canvas: 'canvas' } as const;

/** What the page script hears of the screens board: nothing; the page folds what its nodes raise in its own logic */
export const SCREENS_HEARING: Hearing = {};

/** The screens board's contract with `screens.ts` */
export const SCREENS: PageContract = contractOf(SCREENS_APP, 'Screens', hearingIds(SCREENS_HEARING), [SCREENS_KEYS.canvas]);
