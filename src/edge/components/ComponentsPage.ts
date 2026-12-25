import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';

/** The app name of the Components view's page, in every workspace that has it (docs/design/components-view.md) */
export const COMPONENTS_APP = 'magnetic-components';

/** The Components view's contract: what a published copy keeps: its canvas, keyed `canvas`, is what the editor's zoom drives */
export const COMPONENTS: PageContract = contractOf(COMPONENTS_APP, 'Components', [], ['canvas']);
