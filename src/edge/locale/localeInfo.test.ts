import { testCatalog as loadCatalogFile, testLibrary } from '../../stateui/testing/library.js';

const loadComponentOverlay = (name: string, code: string): unknown => testLibrary().overlay(name, code);
import { localeInfo, localeLibrary } from '@punyts/stateui-app/document';

const library = localeLibrary(loadCatalogFile(), loadComponentOverlay);

/** A document of one screen, `due`, whose root panel holds one date field */
function documentOf(field: Record<string, unknown>): Record<string, unknown> {
    return { screens: { due: { title: 'Due', root: { component: 'panel', children: { date: { component: 'dateField', ...field } } } } } };
}

describe('localeInfo', () => {
    it("should list a content map text by text, and the texts a node leaves at its component's default with the component's words", () => {
        // Arrange
        const document = documentOf({ _label: 'Due', _errors: { required: 'Pick a day' } });
        const body = { locales: {}, screens: { due: { locales: { de: { children: { date: { _errors: { required: 'Wähle einen Tag' } } } } } } } };

        // Act
        const info = localeInfo(document, body, library);

        // Assert
        const rows = Object.fromEntries(info.rows.map((row) => [row.property, row]));
        expect(Object.keys(rows)).toEqual(expect.arrayContaining(['_label', '_errors.required', '_errors.min', '_errors.max']));
        expect(rows['_errors.required']).toMatchObject({ path: 'root.children.date._errors.required', node: '$.screens.due.children.date', base: 'Pick a day', values: { de: 'Wähle einen Tag' } });
        expect(rows['_errors.min']).toMatchObject({ base: 'Too early', values: {}, library: { de: 'Zu früh' } });
        expect(info.rows.filter((row) => row.property === '_label')).toHaveLength(1);
    });

    it('should leave out a linked text and an empty default', () => {
        // Arrange
        const document = documentOf({ '<-_label': '$.data.label' });

        // Act
        const info = localeInfo(document, {}, library);

        // Assert
        const properties = info.rows.map((row) => row.property);
        expect(properties).not.toContain('_label');
        expect(properties).not.toContain('_help');
        expect(info.linked).toBe(1);
    });
});
