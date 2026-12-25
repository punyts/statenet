import { drawnDocument } from './drawWrite.js';
import { copy, isJson, isRecord } from './documentUpdate.js';
import type { Json, JsonRecord } from './documentUpdate.js';

/**
 * What the live app shows, as an app with the window beside it (an editor) hears it in `message.live`: the document
 * and its revision, the app part's revision it was assembled from (`part`, absent for a copy kept from before), the
 * app's own language (`base`), the language the view shows it in when it is another (`locale`), the screen shown, and
 * whether the document is one drawn ahead of the server's (`drawn`)
 */
export interface LiveShown {
    readonly document: JsonRecord;
    readonly revision: number;
    readonly part?: number;
    readonly base: string;
    readonly locale?: string;
    readonly screen: string | null;
    readonly drawn: boolean;
}

/** The store of the live app as `liveAsk` reads, writes and follows it */
export interface LiveStore {
    peek(path: string): unknown;
    set(path: string, value: never): void;
    on(paths: string[], listener: () => void): void;
    off(paths: string[], listener: () => void): void;
}

/** What `liveAsk` needs of the live app: the page's `LiveView` */
export interface LiveTarget {
    navigate(screen: string): void;
    view(change: { readonly locale?: string; readonly mode?: string; readonly motion?: string; readonly theme?: string }): void;
    draw(document: JsonRecord): void;
    undraw(): void;
    snapshot(): { document: JsonRecord; data: JsonRecord } | undefined;
    liveStore(): LiveStore | undefined;
}

/** What one app with the window follows of the live app: a node's values and the data, and how to stop */
export interface LiveFollows {
    node?: { readonly path: string; readonly names: readonly string[] };
    data: boolean;
    stop: () => void;
}

/**
 * The look the live app is shown in: the person's settings in use (`mode`, `motion`, as the page was served and as an
 * app with the window tells them since, `settings`), and a mode an app with the window chose for the live app's screens
 * (`pinned`), which holds against the settings
 */
export interface LiveLook {
    mode: string;
    motion: string;
    pinned?: string;
}

/** How long a follow of the live app's data waits after a change before it sends the data again */
export const LIVE_DATA_MS = 150;

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/**
 * Answers a `live` browser effect of an app with the window (an editor beside the live app), and asks of the live app:
 *
 * - `navigate`: the screen to show; answers true.
 * - `view`: `{ locale?, theme?, mode? }`, the view's own (nothing synced); a mode other than `system` holds against
 *   the person's settings until `system` gives the screens the settings' mode again (`pinned`); answers true.
 * - `settings`: `{ mode?, motion? }`, the person's settings in use as the app heard them (docs/design/person-settings.md):
 *   kept on the page (`data-mode`, `data-motion`) and shown in the live app, a mode only while no mode is pinned;
 *   answers true.
 * - `draw`: a node write's operations, drawn in the live app ahead of the server (`drawnDocument`); answers
 *   `{ added }`, the node paths its adds made, or null when the write is not one the page can draw. `undraw: true` shows
 *   the server's document again; answers true.
 * - `follow`: `{ path, names }` follows those values of a node as the running app holds them, sent as
 *   `message.liveNode` (`{ path, values }`) now and on each change; `data: true` follows the app's `$.data`, sent as
 *   `message.liveData` (`{ data }`) now and after each change. Each `follow` replaces the last; `follow: null` stops.
 * - `set`: `{ path, name, value }` sets a value of a node in the running app only, as a press in it would; answers true.
 *
 * A page with no live app answers only `settings`, kept on the page. Anything else is refused
 */
export function liveAsk(live: LiveTarget | undefined, asked: Record<string, unknown>, raise: (name: string, payload: Json) => void, follows: LiveFollows, look: LiveLook): Json {
    if (isRecord(asked['settings'])) return settingsAsk(live, asked['settings'], look);
    if (live === undefined) throw new Error('no live app');
    if (isText(asked['navigate'])) {
        live.navigate(asked['navigate']);
        return true;
    }
    if (isRecord(asked['view'])) {
        const view = asked['view'];
        const change: { locale?: string; mode?: string; theme?: string } = {};
        if (isText(view['locale'])) change.locale = view['locale'];
        if (isText(view['theme'])) change.theme = view['theme'];
        if (isText(view['mode'])) {
            if (view['mode'] === 'system') delete look.pinned;
            else look.pinned = view['mode'];
            change.mode = view['mode'] === 'system' ? look.mode : view['mode'];
        }
        live.view(change);
        return true;
    }
    if (Array.isArray(asked['draw'])) {
        const shown = live.snapshot();
        const drawn = shown === undefined ? undefined : drawnDocument(shown.document, asked['draw']);
        if (drawn === undefined) return null;
        live.draw(drawn.document as JsonRecord);
        return { added: [...drawn.added] };
    }
    if (asked['undraw'] === true) {
        live.undraw();
        return true;
    }
    if ('follow' in asked) {
        const follow = asked['follow'];
        follows.node = isRecord(follow) && isText(follow['path']) && Array.isArray(follow['names']) ? { path: follow['path'], names: follow['names'].filter(isText) } : undefined;
        follows.data = isRecord(follow) && follow['data'] === true;
        followLive(live, raise, follows);
        return true;
    }
    if (isRecord(asked['set']) && isText(asked['set']['path']) && isText(asked['set']['name']) && isJson(asked['set']['value'])) {
        live.liveStore()?.set(`${asked['set']['path']}.${asked['set']['name']}`, copy(asked['set']['value']) as never);
        return true;
    }
    throw new Error('not a live ask');
}

/**
 * Follows what `follows` names on the live app's store now (a new mount has a new store: call it again then), sending
 * each now and as it changes
 */
export function followLive(live: LiveTarget, raise: (name: string, payload: Json) => void, follows: LiveFollows): void {
    follows.stop();
    follows.stop = () => undefined;
    const store = live.liveStore();
    const stops: (() => void)[] = [];
    const node = follows.node;
    if (node !== undefined) {
        const send = (): void => {
            const values = store === undefined ? {} : Object.fromEntries(node.names.map((name) => [name, store.peek(`${node.path}.${name}`)]).filter(([, value]) => value !== undefined && isJson(value)).map(([name, value]) => [name, copy(value as Json)]));
            raise('message.liveNode', { path: node.path, values });
        };
        send();
        if (store !== undefined && node.names.length > 0) {
            const paths = node.names.map((name) => `${node.path}.${name}`);
            store.on(paths, send);
            stops.push(() => store.off(paths, send));
        }
    }
    if (follows.data) {
        const send = (): void => raise('message.liveData', { data: live.snapshot()?.data ?? {} });
        send();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const changed = (event: Event): void => {
            const path = (event as CustomEvent<{ path?: unknown }>).detail?.path;
            if (typeof path !== 'string' || !(path === '$.data' || path.startsWith('$.data.'))) return;
            clearTimeout(timer);
            timer = setTimeout(send, LIVE_DATA_MS);
        };
        window.addEventListener('stateui:change', changed);
        stops.push(() => {
            clearTimeout(timer);
            window.removeEventListener('stateui:change', changed);
        });
    }
    follows.stop = () => stops.forEach((stop) => stop());
}

/** The person's settings in use, kept on the page and shown in the live app (a mode only while none is pinned) */
function settingsAsk(live: LiveTarget | undefined, settings: Record<string, unknown>, look: LiveLook): Json {
    const change: { mode?: string; motion?: string } = {};
    for (const kind of ['mode', 'motion'] as const) {
        const value = settings[kind];
        if (!isText(value) || value === look[kind]) continue;
        look[kind] = value;
        document.documentElement.dataset[kind] = value;
        document.body.dataset[kind] = value;
        if (kind === 'motion' || look.pinned === undefined) change[kind] = value;
    }
    if (Object.keys(change).length > 0) live?.view(change);
    return true;
}
