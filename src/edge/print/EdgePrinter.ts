/** The papers a PDF is printed on */
export const PAPERS = ['letter', 'a4', 'legal'] as const;
export type Paper = (typeof PAPERS)[number];

/** A paper's size in points (1/72 inch), portrait */
export const PAPER_POINTS: Readonly<Record<Paper, { readonly width: number; readonly height: number }>> = {
    letter: { width: 612, height: 792 },
    a4: { width: 595.28, height: 841.89 },
    legal: { width: 612, height: 1008 }
};

/** The cookie a printing page signs in with: the workspace's agent */
export interface PrintSignIn {
    readonly name: string;
    readonly value: string;
    readonly url: string;
}

/** What to print: the app page at `url`, and in it the `document` or `slideDeck` node at a state path */
export interface PrintRequest {
    /** The app's view page, with the screen to open */
    readonly url: string;
    /** The state path of the node to print, `$.screens.report.root.children.doc` */
    readonly node: string;
    readonly paper: Paper;
    readonly landscape: boolean;
}

/**
 * Prints a node of an app page to PDF on the server: a document's pages or a slide deck's slides, one on each sheet.
 * statenet-server's adapter uses the agent's headless Chromium (`chromiumAgentBrowsers`)
 */
export interface EdgePrinter {
    /** The PDF's bytes; throws `PrintFailed` when the page or the node cannot be printed */
    print(workspaceId: string, request: PrintRequest, signIn: () => PrintSignIn, signal?: AbortSignal): Promise<Uint8Array>;
}

/** A print that could not be made; its message is safe to show the app (paths and names, never content) */
export class PrintFailed extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PrintFailed';
    }
}

/** A printer for tests: answers a small PDF and records each request */
export class MockEdgePrinter implements EdgePrinter {
    readonly requests: { readonly workspaceId: string; readonly request: PrintRequest }[] = [];

    constructor(private readonly answer: (request: PrintRequest) => Uint8Array | Promise<Uint8Array> = () => new TextEncoder().encode('%PDF-1.4\n%mock\n%%EOF\n')) {}

    async print(workspaceId: string, request: PrintRequest): Promise<Uint8Array> {
        this.requests.push({ workspaceId, request });
        return this.answer(request);
    }
}
