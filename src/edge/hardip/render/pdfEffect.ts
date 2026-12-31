import { ORIENTATIONS, PAPERS, PrintFailed, readRenderRequest } from '@punyts/stateui-app/core';
import type { FunctionCode, LogicEffectFunction, MediaStore, Paper, Printer, RenderPage } from '@punyts/stateui-app/core';
import type { InstanceCatalog, LogicInstance } from '../../../stateui/index.js';
import type { CallLimits } from '@punyts/stateui-app/core';
import type { CallReport } from '../../connections/httpEffect.js';
import { CallRefused } from '@punyts/stateui-app/core';

/** The cookie a printing page signs in with: the workspace's agent */
export interface PrintSignIn {
    readonly name: string;
    readonly value: string;
    readonly url: string;
}

/** A page the edge prints: the render core's page, in the workspace's signed-in browser */
export interface EdgePage extends RenderPage {
    readonly workspaceId: string;
    readonly signIn: () => PrintSignIn;
}

/**
 * The render primitive's printer on the edge. statenet-server's adapter uses the agent's headless Chromium
 * (`chromiumPrinter`)
 */
export type EdgePrinter = Printer<EdgePage>;

/** Its name in the host's catalog */
const PDF_NAME = 'pdf';
/** The path apps run it by: `logic.effects.<name>: { request, run: "$.functions.host.pdf", value, ... }` */
export const PDF_EFFECT = `$.functions.host.${PDF_NAME}`;
/** Its GUID, kept for its life */
const PDF_EFFECT_ID = '719c4b75-01d0-47f3-87a1-cfe2f03e500a';

/** How many PDFs each app may print a minute */
export const PRINTS_PER_MINUTE = 6;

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
    readonly media: () => Pick<MediaStore, 'keep'>;
    readonly workspaceId: string;
    /** The app it runs for: an instance's, or a relayed call's */
    readonly instance: Pick<LogicInstance, 'appId'>;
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
                        orientation: { type: 'string', enum: [...ORIENTATIONS] }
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
 * node one page or slide on each sheet, and keeps the PDF as a media record of the workspace (`MediaStore.keep`); the
 * record is the effect's value, which the effect's `value` path writes into state. Refused before printing: a path not
 * under a screen, an unknown paper, a bad name, or an app over its prints for the minute
 */
export function pdfEffect(options: PdfEffectOptions): LogicEffectFunction {
    const { workspaceId, instance } = options;
    return async (request, { signal }) => {
        const read = readRenderRequest(request);
        if ('reason' in read) throw new CallRefused('SUI-RENDER-REQUEST', { reason: read.reason });
        const { node, screen, paper, landscape, name } = read.request;
        if (!options.limits.take(`${workspaceId}/${instance.appId}`)) throw new CallRefused('SUI-RUN-RATE', { limit: PRINTS_PER_MINUTE, name: 'PDFs' });
        const started = Date.now();
        let outcome = 'failed';
        let size = 0;
        try {
            let bytes: Uint8Array;
            try {
                bytes = await options.printer.pdf({ url: options.pageUrl(instance.appId, screen), node, paper, landscape, workspaceId, signIn: options.signIn }, signal);
            } catch (error) {
                throw new CallRefused('SUI-RENDER-FAILED', { reason: error instanceof PrintFailed ? error.message.replace(/\.$/, '') : 'the printer failed' });
            }
            size = bytes.byteLength;
            const kept = await options.media().keep(name, bytes);
            if (kept.kind !== 'kept') {
                outcome = kept.kind;
                throw new CallRefused('SUI-RENDER-KEEP', { reason: kept.kind === 'quota' ? 'the workspace has no room for it' : kept.kind === 'too-large' ? 'it is too large to keep' : 'the printed file is not a PDF' });
            }
            outcome = 'printed';
            return { value: kept.record as never };
        } finally {
            options.report('PDF printed', { workspace: workspaceId, app: instance.appId, paper, outcome, size, ms: Date.now() - started });
        }
    };
}
