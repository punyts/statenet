import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packageRoot } from './packageRoot.js';

/**
 * The compiled host script of a page that its own server serves (`startHttpServer`'s `/assets/host.js`): the live
 * view's host (`src/stateui/browser/hostPage.ts`) with `@punyts/state-sync`, bundled by `scripts/build-host.mjs`
 */
export function loadHostScript(): Buffer {
    const path = join(packageRoot(), 'dist', 'stateui', 'browser', 'host.js');
    if (!existsSync(path)) throw new Error('The browser host script of @punyts/statenet is not built. Run "npm run build" in statenet first');
    return readFileSync(path);
}

/**
 * The compiled editor reads of the edge (`/assets/reads.js`): `src/edge/browser/editorReads.ts` with the inspector's read
 * helpers, bundled by `scripts/build-host.mjs`
 */
export function loadReadsScript(): Buffer {
    const path = join(packageRoot(), 'dist', 'edge', 'browser', 'reads.js');
    if (!existsSync(path)) throw new Error('The editor reads script of @punyts/statenet is not built. Run "npm run build" in statenet first');
    return readFileSync(path);
}
