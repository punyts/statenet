import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';

/** The app name of Statenet's page, in every workspace that has it */
export const STATENET_APP = 'magnetic-statenet';

/** The node the page finds by its key wherever it is: the viewport, whose commands the editor's zoom runs */
export const STATENET_KEYS = { canvas: 'canvas' } as const;

/** The Statenet view's contract: what a published copy keeps */
export const STATENET: PageContract = contractOf(STATENET_APP, 'Statenet', [], [STATENET_KEYS.canvas]);
