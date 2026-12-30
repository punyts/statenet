/**
 * Word and workbook uploads keep their bytes and also come in as state (docs/design/stateui-hard-ip-gaps.md, G9): a
 * WordprocessingML package becomes the `document` component's content and a SpreadsheetML package the `sheet`'s
 * pages. Formulas come in as the values the workbook saved, and pictures as captioned placeholders.
 */
import { documentPagesOf, sheetPagesOf } from '@punyts/stateui-components';
import { readSpreadsheet, readWordprocessing } from '@punyts/stateui-folio';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export const WORDPROCESSING_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const SPREADSHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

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
