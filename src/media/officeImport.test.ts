import { writeSpreadsheet, writeWordprocessing } from '@punyts/stateui-folio';
import { importedJsonProblem } from './textImport.js';
import { deflateRawSync } from 'node:zlib';
import { importOffice, importOfficeApart, isImportedOfficeType, SPREADSHEET_TYPE, WORDPROCESSING_TYPE } from './officeImport.js';

/** A ZIP archive of one deflated entry */
function oneEntryZip(path: string, data: Buffer): Uint8Array {
    const name = Buffer.from(path, 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    name.copy(central, 46);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length, 12);
    end.writeUInt32LE(local.length + packed.length, 16);
    return new Uint8Array(Buffer.concat([local, packed, central, end]));
}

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

describe('importOfficeApart', () => {
    it('should read a workbook in a worker', async () => {
        // Arrange
        const bytes = writeSpreadsheet({ sheets: [{ name: 'Costs', cells: [{ column: 0, row: 0, value: 'Item' }] }] });

        // Act
        const content = (await importOfficeApart(SPREADSHEET_TYPE, bytes)) as Record<string, any>;

        // Assert
        expect(content['sheets']['s1']['cells']['A1']).toEqual({ input: 'Item' });
    }, 30_000);

    it('should answer nothing for a package made to unpack huge', async () => {
        // Arrange
        const bytes = oneEntryZip('xl/workbook.xml', Buffer.alloc(200 * 1024 * 1024, 0x20));

        // Act
        const content = await importOfficeApart(SPREADSHEET_TYPE, bytes);

        // Assert
        expect(content).toBeUndefined();
        expect(bytes.byteLength).toBeLessThan(1024 * 1024);
    }, 30_000);
});
