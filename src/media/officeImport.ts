/**
 * Word and workbook uploads keep their bytes and also come in as state (docs/design/stateui-hard-ip-gaps.md, G9): a
 * WordprocessingML package becomes the `document` component's content and a SpreadsheetML package the `sheet`'s
 * pages. Formulas come in as the values the workbook saved, and pictures as captioned placeholders. The server reads
 * a package apart from its event loop (`importOfficeApart`): in a worker thread with its own heap limit and a timeout,
 * so a package made to unpack huge cannot stall or exhaust the server. This module imports no other module of
 * statenet, so the worker runs it on its own.
 */
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { documentPagesOf, sheetPagesOf } from '@punyts/stateui-components';
import { readSpreadsheet, readWordprocessing } from '@punyts/stateui-folio';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export const WORDPROCESSING_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const SPREADSHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** How long a worker may read one package, the heap it may grow to, and how many read at once */
export const OFFICE_IMPORT_TIMEOUT_MS = 20_000;
export const OFFICE_IMPORT_HEAP_MB = 384;
export const MAX_OFFICE_IMPORTS = 2;

/** Whether an upload of this media type is also imported as state */
export function isImportedOfficeType(type: string): boolean {
    return type === WORDPROCESSING_TYPE || type === SPREADSHEET_TYPE;
}

/**
 * The state an office upload brings: a document as `{ _title, paper, orientation, margins, children }` (pages keyed
 * page1, page2…), a workbook as `{ sheets, activeSheet }` (pages keyed s1, s2…). Throws when the package cannot be read
 */
export function importOffice(type: string, bytes: Uint8Array): Json {
    if (type === WORDPROCESSING_TYPE) {
        const folio = readWordprocessing(bytes);
        return {
            _title: folio.title,
            paper: folio.size,
            orientation: folio.orientation,
            margins: folio.margins,
            children: documentPagesOf(folio) as unknown as Json
        };
    }
    if (type === SPREADSHEET_TYPE) {
        const sheets = sheetPagesOf(readSpreadsheet(bytes));
        return { sheets: sheets as unknown as Json, activeSheet: 's1' };
    }
    throw new Error(`Not an office type: ${type}`);
}

interface ImportJob {
    readonly officeImport: true;
    readonly type: string;
    readonly bytes: Uint8Array;
}

let running = 0;
const waiting: (() => void)[] = [];

/**
 * `importOffice` in a worker thread: the content, or undefined when the package cannot be read, the worker runs out of
 * its heap (`OFFICE_IMPORT_HEAP_MB`) or takes longer than `OFFICE_IMPORT_TIMEOUT_MS`. At most `MAX_OFFICE_IMPORTS`
 * workers run at once; the rest wait their turn
 */
export async function importOfficeApart(type: string, bytes: Uint8Array): Promise<Json | undefined> {
    if (running >= MAX_OFFICE_IMPORTS) await new Promise<void>((resolve) => waiting.push(resolve));
    running += 1;
    try {
        return await new Promise<Json | undefined>((resolve) => {
            const job: ImportJob = { officeImport: true, type, bytes };
            const worker = new Worker(new URL(import.meta.url), {
                workerData: job,
                resourceLimits: { maxOldGenerationSizeMb: OFFICE_IMPORT_HEAP_MB, maxYoungGenerationSizeMb: 32 }
            });
            let settled = false;
            const settle = (content: Json | undefined): void => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                void worker.terminate();
                resolve(content);
            };
            const timer = setTimeout(() => settle(undefined), OFFICE_IMPORT_TIMEOUT_MS);
            worker.once('message', (answer: { content?: Json }) => settle(answer.content));
            worker.once('error', () => settle(undefined));
            worker.once('exit', () => settle(undefined));
        });
    } finally {
        running -= 1;
        waiting.shift()?.();
    }
}

const job = isMainThread ? undefined : (workerData as Partial<ImportJob> | null);
if (job?.officeImport === true && parentPort !== null && typeof job.type === 'string' && job.bytes instanceof Uint8Array) {
    let content: Json | undefined;
    try {
        content = importOffice(job.type, job.bytes);
    } catch {
        content = undefined;
    }
    parentPort.postMessage(content === undefined ? {} : { content });
}
