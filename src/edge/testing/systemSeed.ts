import { fileURLToPath } from 'node:url';

/** A system seed for statenet's own tests: the settings dataset and `personSettings` model of a product's (`systemSeed/`) */
export const TEST_SYSTEM_SEED = fileURLToPath(new URL('../../../src/edge/testing/systemSeed', import.meta.url));
