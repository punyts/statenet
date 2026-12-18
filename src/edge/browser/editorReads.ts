/**
 * `/assets/reads.js`: what the editor reads of the app it edits, computed in the page from the assembled document the
 * live view holds (`stateuiHost.snapshot()`, sent over the app's sync), the editor library
 * (`/assets/editor-library.json`, read once) and the app's source (`/edit/<id>/source`: the part's body and the parts its
 * bindings name, read again with each document the live view gets). The server is asked for no read it would only
 * compute from the document (docs/design/editor-browser-first.md).
 *
 * `draw(operations)` shows a node write in the live app at once, before the server confirms it (`undraw` takes it
 * back for a write refused). `window.magneticReads` answers what the routes `/node`, `/scope`, `/screens`, `/views/screen` and `/state` answered,
 * each a promise, undefined where they answered 404. A read waits until the document is of the revision the page holds
 * (`magneticShell.revision()`, which a write's answer moves first), at most `CATCH_UP_MS`, so a part written is read back
 * as written.
 */

import { libraryOf, appScope, nodeInfo, nodeScope, readScreen, readScreens, readState } from '@punyts/stateui-app/document';
import type { EditorLibrary, EditorSource, Library } from '@punyts/stateui-app/document';
import { drawnDocument } from '../inspector/drawWrite.js';

type JsonRecord = Record<string, unknown>;

interface Snapshot {
    readonly document: JsonRecord;
    readonly revision: number;
    readonly part?: number;
    readonly data: JsonRecord;
}

interface Page {
    readonly stateuiHost?: { snapshot(): Snapshot | undefined; draw(document: JsonRecord): void; undraw(): void };
    readonly magneticShell?: { revision(): number | null };
    readonly document: { readonly body: { readonly dataset: Record<string, string | undefined> } };
    addEventListener(type: string, listener: () => void): void;
    magneticReads?: unknown;
}

/** How long a read waits for the live view's document to reach the revision the page holds */
const CATCH_UP_MS = 5000;

const page = globalThis as unknown as Page;
const base = '/edit/' + encodeURIComponent(page.document.body.dataset['appId'] ?? '');

let waiters: (() => void)[] = [];
page.addEventListener('stateui:document', () => {
    // Each document may come of a change of a part the source holds (a model's field) that left the document as it was
    source = undefined;
    const waiting = waiters;
    waiters = [];
    for (const resolve of waiting) resolve();
});

/** Resolves on the live view's next document, or after `ms` */
function nextDocument(ms: number): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        waiters.push(() => {
            clearTimeout(timer);
            resolve();
        });
    });
}

/**
 * The document the live view shows, once it is the server's (a copy kept from before has no part revision) and of the
 * revision the page holds; after `CATCH_UP_MS` the one it shows
 */
async function shown(): Promise<Snapshot | undefined> {
    const until = Date.now() + CATCH_UP_MS;
    for (;;) {
        const snapshot = page.stateuiHost?.snapshot();
        const held = page.magneticShell?.revision() ?? null;
        if (snapshot !== undefined && typeof snapshot.part === 'number' && (held === null || snapshot.part >= held)) return snapshot;
        const left = until - Date.now();
        if (left <= 0) return snapshot;
        await nextDocument(left);
    }
}

let library: Promise<Library> | undefined;
/** The editor library, read once */
function libraryRead(): Promise<Library> {
    library ??= fetch('/assets/editor-library.json')
        .then(async (response) => {
            if (!response.ok) throw new Error(`The editor library was not read (${response.status})`);
            return libraryOf((await response.json()) as EditorLibrary);
        })
        .catch((error: unknown) => {
            library = undefined;
            throw error;
        });
    return library;
}

let source: { readonly part: number | undefined; readonly read: Promise<EditorSource> } | undefined;
/**
 * The app's source for the document the live view holds, of its part revision: read again with each document it gets,
 * and once more when the one read is of an older part than the document
 */
async function sourceRead(part: number | undefined): Promise<EditorSource> {
    const read = await sourceFetch(part);
    if (part === undefined || read.revision >= part) return read;
    source = undefined;
    return sourceFetch(part);
}

function sourceFetch(part: number | undefined): Promise<EditorSource> {
    if (source !== undefined && source.part === part) return source.read;
    const read = fetch(base + '/source').then(async (response) => {
        if (!response.ok) throw new Error(`The app's source was not read (${response.status})`);
        return (await response.json()) as EditorSource;
    });
    const held = { part, read };
    source = held;
    read.catch(() => {
        if (source === held) source = undefined;
    });
    return read;
}

/** The document, the source at the document's part revision, and the library; undefined before the live view has one */
async function context(): Promise<{ readonly snapshot: Snapshot; readonly source: EditorSource; readonly library: Library } | undefined> {
    const snapshot = await shown();
    if (snapshot === undefined) return undefined;
    const [read, ready] = await Promise.all([sourceRead(snapshot.part), libraryRead()]);
    return { snapshot, source: { ...read, revision: snapshot.part ?? read.revision }, library: ready };
}

page.magneticReads = {
    /** The node at a path as the inspector reads it */
    node: async (path: string) => {
        const at = await context();
        return at === undefined ? undefined : nodeInfo(at.snapshot.document, at.source, at.library, path);
    },
    /** What the node at a path may name; with no path, what a logic unit may name across the app */
    scope: async (path?: string) => {
        const at = await context();
        if (at === undefined) return undefined;
        return path === undefined ? appScope(at.snapshot.document, at.source, at.library) : nodeScope(at.snapshot.document, at.source, at.library, path);
    },
    /** The app's screens and the one it opens on */
    screens: async () => {
        const at = await context();
        return at === undefined ? undefined : readScreens(at.snapshot.document, at.source.revision);
    },
    /** One screen's layout tree, paths, handlers, links and units */
    screen: async (name: string) => {
        const at = await context();
        return at === undefined ? undefined : readScreen(at.snapshot.document, at.source.revision, at.library, name);
    },
    /** `$.data` as the live app holds it, and the nodes and logic that use each path */
    state: async () => {
        const at = await context();
        return at === undefined ? undefined : readState(at.snapshot.document, at.snapshot.data, at.library);
    },
    /**
     * Draws a node write in the live app before the server answers it (`drawnDocument`): the node paths its adds made,
     * undefined when it was not drawn. The server's document replaces it; `undraw` shows the server's again for a write
     * refused
     */
    draw: (operations: readonly unknown[]): readonly string[] | undefined => {
        const host = page.stateuiHost;
        const snapshot = host?.snapshot();
        const drawn = snapshot === undefined ? undefined : drawnDocument(snapshot.document, operations);
        if (host === undefined || drawn === undefined) return undefined;
        host.draw(drawn.document);
        return drawn.added;
    },
    undraw: () => page.stateuiHost?.undraw(),
    /** Reads the editor library ahead of the first read */
    prepare: () => {
        void libraryRead().catch(() => undefined);
    }
};
