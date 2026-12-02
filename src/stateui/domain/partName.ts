/**
 * Part names are one to four dotted segments (`order-form`, `common.party.person`); screen names one slug. The rules
 * live in `@punyts/stateui-app/core`, so the server and the converter check names the same way
 */
export { PART_KINDS, isPartName, isScreenName, slugifyName } from '@punyts/stateui-app/core';
export type { PartKind } from '@punyts/stateui-app/core';
