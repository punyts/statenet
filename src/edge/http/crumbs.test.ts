import { CRUMBS_JS, crumbsOf } from './crumbs.js';
import { INSPECT_JS } from './inspect.js';

const WORDS = { app: 'App', row: 'Row', empty: 'Empty', cell: 'Cell of {column}' };
const label = (step: string): string => `<${step}>`;
const labels = (path: string): string[] => crumbsOf(path, WORDS, label).map((crumb) => crumb.label);

describe('crumbsOf', () => {
    it("should name a screen, its children by key and a list's row and empty node", () => {
        // Act
        const crumbs = crumbsOf('$.screens.home.children.shelf.row', WORDS, label);

        // Assert
        expect(crumbs).toEqual([
            { path: '$.screens.home', label: 'home screen' },
            { path: '$.screens.home.children.shelf', label: 'shelf' },
            { path: '$.screens.home.children.shelf.row', label: 'Row' }
        ]);
        expect(labels('$.app.children.banner.empty')).toEqual(['App', 'banner', 'Empty']);
    });

    it("should name a table's cell by its column, with no crumb for the columns and the column's key", () => {
        // Act
        const crumbs = crumbsOf('$.screens.home.children.prices.columns.name.cell', WORDS, label);

        // Assert
        expect(crumbs).toEqual([
            { path: '$.screens.home', label: 'home screen' },
            { path: '$.screens.home.children.prices', label: 'prices' },
            { path: '$.screens.home.children.prices.columns.name.cell', label: 'Cell of name' }
        ]);
        expect(labels('$.screens.home.children.prices.columns.columns.cell')).toEqual(['home screen', 'prices', 'Cell of columns']);
    });

    it('should keep the crumbs below a child whose key is columns', () => {
        // Act and Assert
        expect(labels('$.screens.home.children.columns.row')).toEqual(['home screen', 'columns', 'Row']);
        expect(labels('$.screens.home.children.columns.empty')).toEqual(['home screen', 'columns', 'Empty']);
        expect(labels('$.screens.home.children.columns.children.columns.columns.name.cell')).toEqual(['home screen', 'columns', 'columns', 'Cell of name']);
    });

    it("should be the page script's own", () => {
        // Act and Assert
        expect(INSPECT_JS).toContain(CRUMBS_JS);
    });
});
