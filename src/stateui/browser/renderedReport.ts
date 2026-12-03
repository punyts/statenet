/** The report a view sends when it shows a revision without loading the app again */
export interface RenderedReport {
    readonly type: 'ready' | 'rendered';
    readonly revision: number;
    readonly load: number;
}

/**
 * What a view reports when it shows `revision` without a new load: the attach message after its socket reconnected,
 * or a document written in place. Once its runtime is mounted it says `ready` again, because the server attached the
 * reconnected view as not ready, and a wait for a rendered revision (`ui_screenshot` on the page it already has) counts
 * only ready views; before that it says `rendered`, and the runtime's own `ready` follows
 */
export function renderedReport(ready: boolean, revision: number, load: number): RenderedReport {
    return { type: ready ? 'ready' : 'rendered', revision, load };
}
