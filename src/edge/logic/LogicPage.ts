import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';

/** The app name of the Logic view's page, in every workspace that has it */
export const LOGIC_APP = 'magnetic-logic';

/** The groups of a logic module's units and the kind of unit each holds, in the order New offers them */
export const UNIT_GROUPS = { machines: 'machine', rules: 'rule', tables: 'table', computes: 'compute', effects: 'effect' } as const;

/** The groups of a logic module's units */
export const LOGIC_GROUPS: readonly string[] = Object.keys(UNIT_GROUPS);

/** Where a unit runs: the lanes, in the order they show */
export const LANES = ['server', 'browser'] as const;

/** The Logic view's contract: what a published copy keeps */
export const LOGIC: PageContract = contractOf(LOGIC_APP, 'Logic', []);
