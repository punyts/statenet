import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';

/** The app name of the screens board's page, in every workspace that has it */
export const SCREENS_APP = 'magnetic-screens';

/**
 * The node the page finds by its key wherever it is: the viewport, whose commands the editor's zoom runs. Its `content`
 * is the board, whose `theme` the page writes with the tile size
 */
export const SCREENS_KEYS = { canvas: 'canvas' } as const;

/** The screens board's contract: what a published copy keeps */
export const SCREENS: PageContract = contractOf(SCREENS_APP, 'Screens', [], [SCREENS_KEYS.canvas]);
