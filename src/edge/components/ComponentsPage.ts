import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the Components view's page, in every workspace that has it (docs/design/components-view.md) */
export const COMPONENTS_APP = 'magnetic-components';

/** What the page script hears of the Components view: nothing; the page reads and writes through its own logic */
export const COMPONENTS_HEARING: Hearing = {};

/** The Components view's contract with `views.ts`: its canvas, keyed `canvas`, is what the editor's zoom drives */
export const COMPONENTS: PageContract = contractOf(COMPONENTS_APP, 'Components', hearingIds(COMPONENTS_HEARING), ['canvas']);
