import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the Logic view's page, in every workspace that has it */
export const LOGIC_APP = 'magnetic-logic';

/** The groups of a logic module's units and the kind of unit each holds, in the order New offers them */
export const UNIT_GROUPS = { machines: 'machine', rules: 'rule', tables: 'table', computes: 'compute', effects: 'effect' } as const;

/** The groups of a logic module's units */
export const LOGIC_GROUPS: readonly string[] = Object.keys(UNIT_GROUPS);

/** Where a unit runs: the lanes, in the order they show */
export const LANES = ['server', 'browser'] as const;

/** What the page script hears of the Logic view: only Back, to Statenet; the page reads and writes through its own logic */
export const LOGIC_HEARING: Hearing = {
    'back.press': { name: 'back' }
};

/** The Logic view's contract with `views.ts` */
export const LOGIC: PageContract = contractOf(LOGIC_APP, 'Logic', hearingIds(LOGIC_HEARING));
