import type { FunctionCode, LogicEffectFunction } from '@punyts/stateui-app/core';
import type { InstanceCatalog, LogicInstance } from '../../stateui/index.js';
import type { MediaEdge } from '../../stateui/infrastructure/http/MediaEdge.js';
import type { CallLimits, CallReport } from '../connections/httpEffect.js';
import { CallRefused } from '../connections/guard.js';
import { PAPERS, PrintFailed } from './EdgePrinter.js';
import type { EdgePrinter, Paper, PrintSignIn } from './EdgePrinter.js';

/** Its name in the host's catalog */
const PDF_NAME = 'pdf';
/** The path apps run it by: `logic.effects.<name>: { request, run: "$.functions.host.pdf", value, ... }` */
export const PDF_EFFECT = `$.functions.host.${PDF_NAME}`;
/** Its GUID, kept for its life */
const PDF_EFFECT_ID = '719c4b75-01d0-47f3-87a1-cfe2f03e500a';

/** How many PDFs each app may print a minute */
export const PRINTS_PER_MINUTE = 6;

/** A state path of a node under a screen: `$.screens.<screen>.` and keys */
const NODE_PATH = /^\$\.screens\.([A-Za-z_][A-Za-z0-9_-]{0,99})(?:\.[A-Za-z0-9_-]{1,200}){1,64}$/;
/** A file name: letters, digits, spaces, `.`, `_` and `-` */
const FILE_NAME = /^[\p{L}\p{N} ._-]{1,120}$/u;

/** What an app asks to print: the `document` or `slideDeck` node at a state path, on a paper */
export interface PdfRequest {
    readonly node: string;
    readonly name?: string;
    readonly paper?: Paper;
    readonly orientation?: 'portrait' | 'landscape';
}

/** Options of the pdf effect of one running app */
export interface PdfEffectOptions {
    readonly printer: EdgePrinter;
    /** The address of an app's page that opens a screen */
    readonly pageUrl: (appId: string, screen: string) => string;
    /** The cookie the printing page signs in with: the workspace's agent */
    readonly signIn: () => PrintSignIn;
    /** The workspace's media, where the PDF is kept as a record */
    readonly media: () => Pick<MediaEdge, 'keep'>;
    readonly workspaceId: string;
    readonly instance: LogicInstance;
    readonly limits: CallLimits;
    /** One line a print: workspace, app, paper, outcome, size and time; never the content */
    readonly report: CallReport;
}

/**
 * The host's catalog entry of the pdf effect, the same for every app; its code is made for each running instance
 * (`loadFor`), bound to that app
 */
export function pdfCatalog(options: Omit<PdfEffectOptions, 'instance'>): InstanceCatalog {
    return {
        name: 'host',
        entries: [
            {
                id: PDF_EFFECT_ID,
                path: PDF_EFFECT,
                kind: 'effect',
                runs: ['server'],
                summary: 'Prints the document or slide deck node at a state path to PDF on the server; the effect\'s value is the media record of the PDF, to write into state',
                inputs: {
                    type: 'object',
                    properties: {
                        node: { type: 'string' },
                        name: { type: 'string' },
                        paper: { type: 'string', enum: [...PAPERS] },
                        orientation: { type: 'string', enum: ['portrait', 'landscape'] }
                    },
                    required: ['node']
                },
                outputs: {}
            }
        ],
        load: () => {
            throw new Error('The pdf effect runs only for an app');
        },
        loadFor: (_id: string, instance: LogicInstance) => pdfEffect({ ...options, instance }) as FunctionCode
    };
}

/**
 * The `pdf` effect of one app: the request names the state path of a `document` or `slideDeck` node under a screen.
 * The server opens that screen of the app in the agent's headless browser, as the workspace's agent sees it, prints the
 * node one page or slide on each sheet, and keeps the PDF as a media record of the workspace (`MediaEdge.keep`); the
 * record is the effect's value, which the effect's `value` path writes into state. Refused before printing: a path not
 * under a screen, an unknown paper, a bad name, or an app over its prints for the minute
 */
export function pdfEffect(options: PdfEffectOptions): LogicEffectFunction {
    const { workspaceId, instance } = options;
    return async (request, { signal }) => {
        const asked = (request ?? {}) as Partial<PdfRequest>;
        const screen = typeof asked.node === 'string' ? NODE_PATH.exec(asked.node)?.[1] : undefined;
        if (screen === undefined || asked.node === undefined) throw new CallRefused('A pdf request names the state path of a document or slide deck under a screen: { node: "$.screens.<screen>.root…" }.');
        const paper = asked.paper ?? 'letter';
        if (!PAPERS.includes(paper)) throw new CallRefused(`A paper is one of ${PAPERS.join(', ')}.`);
        if (asked.orientation !== undefined && asked.orientation !== 'portrait' && asked.orientation !== 'landscape') throw new CallRefused('An orientation is portrait or landscape.');
        const name = asked.name ?? 'document.pdf';
        if (typeof name !== 'string' || !FILE_NAME.test(name)) throw new CallRefused('A pdf name is up to 120 letters, digits, spaces, dots, _ and -.');
        if (!options.limits.take(`${workspaceId}/${instance.appId}`)) throw new CallRefused(`The app has printed ${PRINTS_PER_MINUTE} PDFs this minute; try again in a moment.`);
        const started = Date.now();
        let outcome = 'failed';
        let size = 0;
        try {
            let bytes: Uint8Array;
            try {
                bytes = await options.printer.print(workspaceId, { url: options.pageUrl(instance.appId, screen), node: asked.node, paper, landscape: asked.orientation === 'landscape' }, options.signIn, signal);
            } catch (error) {
                throw new CallRefused(error instanceof PrintFailed ? error.message : 'The PDF could not be printed.');
            }
            size = bytes.byteLength;
            const kept = await options.media().keep(name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`, bytes);
            if (kept.kind !== 'kept') {
                outcome = kept.kind;
                throw new CallRefused(kept.kind === 'quota' ? 'The workspace has no room for the PDF.' : kept.kind === 'too-large' ? 'The PDF is too large to keep.' : 'The printed file is not a PDF.');
            }
            outcome = 'printed';
            return { value: kept.record as never };
        } finally {
            options.report('PDF printed', { workspace: workspaceId, app: instance.appId, paper, outcome, size, ms: Date.now() - started });
        }
    };
}
