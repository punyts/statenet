import { writeSpreadsheet, writeWordprocessing } from '@punyts/stateui-folio';
import { importedJsonProblem } from './textImport.js';
import { importOffice, isImportedOfficeType, SPREADSHEET_TYPE, WORDPROCESSING_TYPE } from './officeImport.js';

describe('importOffice', () => {
    it('should import a Word file as the document component\'s content', () => {
        // Arrange
        const bytes = writeWordprocessing({
            title: 'Site report',
            size: 'a4',
            orientation: 'portrait',
            margins: 'narrow',
            blocks: [
                { kind: 'heading', level: 1, number: '', text: 'The site' },
                { kind: 'paragraph', text: 'A level plot.' }
            ]
        });

        // Act
        const content = importOffice(WORDPROCESSING_TYPE, bytes) as Record<string, any>;

        // Assert
        expect(content['_title']).toBe('Site report');
        expect(content['paper']).toBe('a4');
        expect(content['margins']).toBe('narrow');
        const nodes = Object.values(content['children']['page1']['children']) as Record<string, unknown>[];
        expect(nodes.map((node) => node['component'])).toEqual(['heading', 'text']);
        expect(importedJsonProblem(content)).toBeUndefined();
    });

    it('should import a workbook as the sheet component\'s pages', () => {
        // Arrange
        const bytes = writeSpreadsheet({ sheets: [{ name: 'Costs', cells: [
            { column: 0, row: 0, value: 'Item', style: { bold: true } },
            { column: 1, row: 1, value: 42, formula: 'SUM(B3:B9)' }
        ] }] });

        // Act
        const content = importOffice(SPREADSHEET_TYPE, bytes) as Record<string, any>;

        // Assert
        expect(content['activeSheet']).toBe('s1');
        expect(content['sheets']['s1']['name']).toBe('Costs');
        expect(content['sheets']['s1']['cells']['A1']).toEqual({ input: 'Item', style: { bold: true } });
        expect(content['sheets']['s1']['cells']['B2']).toEqual({ input: '42' });
        expect(isImportedOfficeType('application/pdf')).toBe(false);
    });

    it('should throw on bytes that are not a package', () => {
        // Arrange
        const bytes = new TextEncoder().encode('not a package');

        // Act
        const read = (): unknown => importOffice(SPREADSHEET_TYPE, bytes);

        // Assert
        expect(read).toThrow();
    });
});
