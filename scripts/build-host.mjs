// Bundles the browser code of the live views (src/stateui/browser) with @punyts/state-sync:
// - the embedded live view page's host script (hostPage.ts), one classic script a server serves as /assets/host.js
//   (`loadHostScript`);
// - the statenet view page (statenetView.ts), an ES module a page imports (`@punyts/statenet/stateui/view`), such as
//   stateui-mcp's Vite view page;
// - the editor's reads (src/edge/browser/editorReads.ts), one classic script the edge serves as /assets/reads.js
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const common = { bundle: true, target: 'es2022', platform: 'browser', legalComments: 'none', logLevel: 'warning' };

await build({
    ...common,
    entryPoints: [resolve(root, 'src/stateui/browser/hostPage.ts')],
    outfile: resolve(root, 'dist/stateui/browser/host.js'),
    format: 'iife'
});
await build({
    ...common,
    entryPoints: [resolve(root, 'src/stateui/browser/statenetView.ts')],
    outfile: resolve(root, 'dist/stateui/browser/statenetView.js'),
    format: 'esm'
});
await build({
    ...common,
    entryPoints: [resolve(root, 'src/edge/browser/editorReads.ts')],
    outfile: resolve(root, 'dist/edge/browser/reads.js'),
    format: 'iife',
    minify: true
});
