import type { RuntimeMe } from '../../domain/RuntimeMe.js';
import type { UiPartSummary } from '../../application/ports/UiPartRepository.js';

/** Everything that comes from an app (its name) is escaped before it reaches a page */
export function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The stylesheet of both pages. A separate file, because the policy forbids inline styles */
export const PAGE_CSS = `html, body { margin: 0; height: 100%; font-family: system-ui, sans-serif; }
body.list { padding: 2rem; max-width: 52rem; margin: 0 auto; height: auto; }
body.list h1 { font-size: 1.4rem; }
body.list table { border-collapse: collapse; width: 100%; }
body.list th, body.list td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid #ddd; }
body.list .muted { color: #666; }
body.view { display: flex; flex-direction: column; }
body.view iframe { border: 0; width: 100%; flex: 1; display: block; }
/* an app in the page fills it as the runtime page's body fills its frame */
body.view > [data-app-frame] { flex: 1; display: grid; min-height: 0; }
body.view[data-status="loading"]::after { content: "Loading..."; position: fixed; top: 0.5rem; right: 0.75rem; font-size: 0.8rem; color: #666; }
body.view[data-saving="off"]::before { content: "Changes are not being saved: the StateUI server is not running. What you change now is undone when it starts."; display: block; padding: 0.4rem 0.75rem; font-size: 0.85rem; background: #fff4ce; color: #4d3800; border-bottom: 1px solid #e0c870; }
body.view[data-status="failed"]::after { content: attr(data-note); position: fixed; top: 0.5rem; left: 0.75rem; font-size: 0.9rem; color: #b00020; }
`;

/** `GET /`: the apps with a link to each live view */
export function indexPage(apps: readonly Pick<UiPartSummary, 'id' | 'name' | 'revision' | 'updatedAt'>[]): string {
    const rows = apps
        .map(
            (app) =>
                `<tr><td><a href="/apps/${escapeHtml(app.id)}">${escapeHtml(app.name)}</a></td><td>${app.revision}</td><td>${escapeHtml(app.updatedAt.toISOString())}</td></tr>`
        )
        .join('\n');
    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>StateUI apps</title>',
        '<link rel="stylesheet" href="/assets/page.css">',
        '</head>',
        '<body class="list">',
        '<h1>StateUI apps</h1>',
        apps.length === 0
            ? '<p class="muted">No apps yet. An agent creates them through the MCP tools.</p>'
            : `<table><thead><tr><th>Name</th><th>Revision</th><th>Updated</th></tr></thead><tbody>\n${rows}\n</tbody></table>`,
        '</body>',
        '</html>',
        ''
    ].join('\n');
}

export interface AppPageOptions {
    readonly appId: string;
    readonly name: string;
    readonly runtimeUrl: string;
    /** The hash of the 3D renderer chunk the runtime origin serves beside the runtime (`data-chunk-3d`); absent when there is none */
    readonly chunk3d?: string;
    /** `headless` for the page of Playwright, `browser` for a person */
    readonly viewKind: 'browser' | 'headless';
    /** The sync namespace of the view's state: the app's instance */
    readonly namespace: string;
    /**
     * Why the app was taken back from the person (`data-revoked`): the host script deletes what the browser keeps
     * under the namespace and shows this instead of the app
     */
    readonly revoked?: string;
    /** Sync namespaces the host script deletes before it opens the app (`data-forget`, space separated) */
    readonly forget?: readonly string[];
    /** The `/paths` URL of the view's instance, `/paths/<owner>/instance/<app>`, under which its stream records are read and uploaded (`data-paths`) */
    readonly paths?: string;
    /** The first read grant of `/paths` (`data-grant`); the view's socket sends the next ones */
    readonly grant?: string;
    /**
     * The hash of the page bundle (`/assets/page/<hash>.js`) when the app runs in the page rather than in a frame
     * (`data-surface="page"`): the page loads the bundle before the host script and marks where the app goes with
     * `data-app-frame`
     */
    readonly pageBundle?: string;
    /** The language the visitor's browser asks for, of those the app holds (`data-locale`); the app's default when absent */
    readonly locale?: string;
    /** Who is using the app (`data-me`), which the host writes to `$.runtime.me` (docs/design/stateui-hard-ip-gaps.md, G1) */
    readonly me?: RuntimeMe;
}

/**
 * `GET /apps/:appId`: a shell with no inline script; the host script reads these attributes and builds the frame, or
 * mounts the app in the page's `[data-app-frame]` when the page bundle is given
 */
export function appPage(options: AppPageOptions): string {
    const surface = options.pageBundle === undefined ? `data-runtime-url="${escapeHtml(options.runtimeUrl)}"` : 'data-surface="page"';
    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escapeHtml(options.name)}</title>`,
        '<link rel="stylesheet" href="/assets/page.css">',
        '</head>',
        `<body class="view" data-app-id="${escapeHtml(options.appId)}" ${surface}${options.chunk3d === undefined ? '' : ` data-chunk-3d="${escapeHtml(options.chunk3d)}"`} data-view-kind="${options.viewKind}" data-namespace="${escapeHtml(options.namespace)}"${options.revoked === undefined ? '' : ` data-revoked="${escapeHtml(options.revoked)}"`}${options.forget === undefined ? '' : ` data-forget="${escapeHtml(options.forget.join(' '))}"`}${options.paths === undefined ? '' : ` data-paths="${escapeHtml(options.paths)}"`}${options.grant === undefined ? '' : ` data-grant="${escapeHtml(options.grant)}"`}${options.locale === undefined ? '' : ` data-locale="${escapeHtml(options.locale)}"`}${options.me === undefined ? '' : ` data-me="${escapeHtml(JSON.stringify(options.me))}"`} data-status="loading">`,
        ...(options.pageBundle === undefined ? [] : [`<script src="/assets/page/${escapeHtml(options.pageBundle)}.js"></script>`, '<div data-app-frame></div>']),
        '<script type="module" src="/assets/host.js"></script>',
        '</body>',
        '</html>',
        ''
    ].join('\n');
}
