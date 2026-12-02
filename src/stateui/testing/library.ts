import { createRequire } from 'node:module';
import * as components from '@punyts/stateui-components';
import { readStateUiLibrary } from '../infrastructure/stateUiLibrary.js';
import type { CatalogFile, StateUiLibrary } from '../infrastructure/stateUiLibrary.js';

const requireJson = createRequire(import.meta.url);
let library: StateUiLibrary | undefined;

/** `@punyts/stateui-components` for statenet's own tests (a dev dependency: statenet does not depend on the library) */
export function testLibrary(): StateUiLibrary {
    library ??= readStateUiLibrary(components, (file) => requireJson(`@punyts/stateui-components/${file}`));
    return library;
}

/** The library's `catalog.json`, for tests */
export function testCatalog(): CatalogFile {
    return testLibrary().catalog;
}
