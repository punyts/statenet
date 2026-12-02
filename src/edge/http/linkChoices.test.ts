import { runInNewContext } from 'node:vm';
import { describeLink, LINK_CHOICES_JS, linkDrawn, linkFits, linkGroups, linkWrites, unlinkWrites } from './linkChoices.js';
import { INSPECT_JS } from './inspect.js';
import { textsOf } from './text.js';
import type { LinkGroup } from './linkChoices.js';

const HOME = '$.screens.home.children';

/**
 * What a field of the home screen may name: the books dataset and a draft binding to the book model, a list of the
 * books that selects nothing yet, a named Title field, a list in a row template, and a named banner on the app node
 */
const SCOPE = {
    datasets: [
        {
            binding: 'books',
            name: 'books-shelf',
            path: '$.data.books',
            kind: 'dataset',
            owned: true,
            fields: [
                { name: 'title', type: 'string', required: true },
                { name: 'pages', type: 'integer', required: false },
                { name: 'read', type: 'boolean', required: false }
            ]
        },
        { binding: 'draft', name: 'book', path: '$.data.draft', kind: 'model', owned: true, fields: [{ name: 'pages', type: 'integer', required: false }] }
    ],
    parts: [
        { name: 'list', named: false, suggested: 'list', path: `${HOME}.list`, label: '', inRow: false, selectable: 'none', records: [{ name: 'current', binding: 'books' }], properties: [{ name: 'current', type: 'object' }, { name: 'divided', type: 'boolean' }] },
        { name: 'title', named: true, suggested: 'title', path: `${HOME}.title`, label: 'Title', inRow: false, records: [], properties: [{ name: 'value', type: 'string' }, { name: 'icon', type: 'icon' }] },
        { name: 'many', named: true, suggested: 'many', path: `${HOME}.many`, label: '', inRow: false, selectable: 'multi', records: [{ name: 'current', binding: 'books' }], properties: [] },
        { name: 'text', named: false, suggested: 'rowText', path: `${HOME}.list.row`, label: 'Row', inRow: true, records: [], properties: [{ name: 'tone', type: 'string' }] },
        { name: 'banner', named: true, suggested: 'banner', path: '$.app.children.banner', label: 'Reading list', inRow: false, records: [], properties: [{ name: 'tone', type: 'string' }] },
        { name: 'logo', named: false, suggested: 'logo', path: '$.app.children.logo', label: 'Logo', inRow: false, records: [], properties: [{ name: 'alt', type: 'string' }] }
    ],
    row: null,
    own: ['hidden', 'size'],
    linked: []
};

const FIELD = `${HOME}.field`;

describe("The inspector's Link chooser", () => {
    it('should draw a text that may take plural forms as a field, and leave out a map of anything else', () => {
        // Arrange
        const text = { type: ['string', 'map'], items: 'string' };
        const options = { type: ['map'] };

        // Act
        const drawn = [linkDrawn(text), linkDrawn(options)];

        // Assert
        expect(drawn).toEqual(['field', null]);
    });

    it('should fit a value to a property by its types: a whole number to a number, records to a list and a map, numbers to content', () => {
        // Act and Assert
        expect(linkFits('value', { type: 'string' }, 'string')).toBe(true);
        expect(linkFits('value', { type: 'string' }, 'integer')).toBe(false);
        expect(linkFits('value', { type: ['number', 'string'] }, 'integer')).toBe(true);
        expect(linkFits('value', { type: ['number', 'string'] }, ['string', 'integer'])).toBe(true);
        expect(linkFits('total', { type: 'integer' }, 'number')).toBe(false);
        expect(linkFits('href', { type: 'url' }, 'string')).toBe(false);
        expect(linkFits('value', { type: 'string' }, 'url')).toBe(true);
        expect(linkFits('items', { type: ['array', 'object'] }, 'records')).toBe(true);
        expect(linkFits('filters', { type: 'map' }, 'records')).toBe(false);
        expect(linkFits('_text', { type: 'string', kind: 'content' }, 'integer')).toBe(true);
        expect(linkFits('_text', { type: 'string', kind: 'content' }, 'boolean')).toBe(false);
        expect(linkFits('icon', { type: 'icon' }, 'string')).toBe(false);
        expect(linkFits('icon', { type: 'icon' }, 'icon')).toBe(true);
        expect(linkFits('value', { type: 'string' }, 'any')).toBe(false);
        expect(linkFits('data', { type: 'any' }, 'any')).toBe(true);
    });

    it("should offer a text property the list's selected record, each binding's fitting fields, the parts and the connection, in that order", () => {
        // Act
        const groups = linkGroups(SCOPE, FIELD, 'value', { type: 'string' });

        // Assert: a list that selects many rows has no current record; a dataset gives no single field
        expect(groups.map((group) => group.key)).toEqual([`selected:${HOME}.list:current`, 'parts', 'sync']);
        expect(groups[0]).toEqual({
            key: `selected:${HOME}.list:current`,
            kind: 'selected',
            title: 'list',
            targets: [{ path: '#list.current.title', field: 'title', name: { path: `${HOME}.list.@id`, value: 'list' } }],
            single: `${HOME}.list.selectable`
        });
        // Not a part of the row template, nor one of the app node without a name
        expect(groups[1]?.targets).toEqual([
            { path: '#title.value', part: 'Title', property: 'value' },
            { path: '#banner.tone', part: 'Reading list', property: 'tone' }
        ]);
        expect(groups[2]?.targets.map((target) => target.word)).toEqual(['syncStatus', 'syncMode']);
    });

    it("should offer a number property a model binding's fields and the waiting changes, and a list's items all records", () => {
        // Act
        const number = linkGroups(SCOPE, FIELD, 'value', { type: ['number', 'string'] });
        const items = linkGroups(SCOPE, `${HOME}.other`, 'items', { type: ['array', 'object'] });

        // Assert
        expect(number.find((group) => group.key === 'data:draft')).toMatchObject({ title: 'book', tip: 'draft', targets: [{ path: '$.data.draft.pages', field: 'pages' }] });
        expect(number.find((group) => group.key === 'sync')?.targets.map((target) => target.word)).toEqual(['syncStatus', 'syncMode', 'syncWaiting']);
        expect(items.map((group) => group.key)).toEqual(['data:books']);
        expect(items[0]).toMatchObject({ title: 'books-shelf', targets: [{ path: '$.data.books', word: 'allRecords' }] });
    });

    it("should offer a property SUI-LINK-OWN watches the parts of the screen only, and an icon only another part's icon", () => {
        // Act
        const hidden = linkGroups(SCOPE, FIELD, 'hidden', { type: 'boolean' });
        const icon = linkGroups(SCOPE, FIELD, 'icon', { type: 'icon' });

        // Assert
        expect(hidden.map((group) => group.key)).toEqual(['parts']);
        expect(hidden[0]?.targets).toEqual([{ path: '#list.divided', part: 'list', property: 'divided', name: { path: `${HOME}.list.@id`, value: 'list' } }]);
        expect(icon).toEqual([{ key: 'parts', kind: 'parts', targets: [{ path: '#title.icon', part: 'Title', property: 'icon' }] }]);
    });

    it("should offer This row first inside a row template, with the fields of the owner's dataset", () => {
        // Arrange
        const scope = { ...SCOPE, row: { owner: `${HOME}.list`, binding: 'books' } };

        // Act
        const groups = linkGroups(scope, `${HOME}.list.row`, '_text', { type: 'string', kind: 'content' });

        // Assert: content takes the whole number of pages too, but not whether the book was read
        expect(groups[0]).toEqual({
            key: 'row',
            kind: 'row',
            targets: [
                { path: '$row.title', field: 'title' },
                { path: '$row.pages', field: 'pages' }
            ]
        });
    });

    it('should leave out every group when nothing fits', () => {
        // Act and Assert
        expect(linkGroups({ datasets: [], parts: [], row: null, own: [] }, FIELD, 'value', { type: 'string' })).toEqual([{ key: 'sync', kind: 'sync', targets: [{ path: '$.runtime.sync.status', word: 'syncStatus' }, { path: '$.runtime.sync.mode', word: 'syncMode' }] }]);
        expect(linkGroups({ datasets: [], parts: [], row: null, own: [] }, FIELD, 'checked', { type: 'boolean' })).toEqual([]);
    });

    it("should write a link to the selected record with the list's name and selectable, in place of the literal, and take all of it back", () => {
        // Arrange
        const group = linkGroups(SCOPE, FIELD, 'value', { type: 'string' })[0] as LinkGroup;

        // Act
        const writes = linkWrites(FIELD, 'value', { component: 'textField', value: 'Draft' }, group, group.targets[0]!);

        // Assert
        expect(writes.operations).toEqual([
            { op: 'set', path: `${HOME}.list.@id`, value: 'list' },
            { op: 'set', path: `${HOME}.list.selectable`, value: 'single' },
            { op: 'remove', path: `${FIELD}.value` },
            { op: 'set', path: `${FIELD}.<-value`, value: '#list.current.title' }
        ]);
        expect(writes.back).toEqual([
            { op: 'remove', path: `${FIELD}.<-value` },
            { op: 'set', path: `${FIELD}.value`, value: 'Draft' },
            { op: 'set', path: `${HOME}.list.selectable`, value: 'none' },
            { op: 'remove', path: `${HOME}.list.@id` }
        ]);
    });

    it('should change a link in place, and take it back to the link it had', () => {
        // Arrange
        const group = linkGroups(SCOPE, FIELD, 'value', { type: 'string' }).find((each) => each.key === 'parts') as LinkGroup;

        // Act
        const writes = linkWrites(FIELD, 'value', { component: 'textField', '<-value': '#banner.tone' }, group, group.targets[0]!);

        // Assert
        expect(writes.operations).toEqual([{ op: 'set', path: `${FIELD}.<-value`, value: '#title.value' }]);
        expect(writes.back).toEqual([{ op: 'set', path: `${FIELD}.<-value`, value: '#banner.tone' }]);
    });

    it('should unlink to the literal kept, else to the default of a required property, else to nothing', () => {
        // Arrange
        const settings = { component: 'textField', '<-value': '$.data.draft.title' };

        // Act
        const kept = unlinkWrites(FIELD, 'value', settings, { value: { type: 'string', default: '' } }, 'Draft');
        const required = unlinkWrites(FIELD, 'value', settings, { value: { type: 'string', required: true, default: 'none' } }, undefined);
        const plain = unlinkWrites(FIELD, 'value', settings, { value: { type: 'string', default: '' } }, undefined);

        // Assert
        expect(kept).toEqual({
            operations: [
                { op: 'remove', path: `${FIELD}.<-value` },
                { op: 'set', path: `${FIELD}.value`, value: 'Draft' }
            ],
            back: [
                { op: 'remove', path: `${FIELD}.value` },
                { op: 'set', path: `${FIELD}.<-value`, value: '$.data.draft.title' }
            ]
        });
        expect(required?.operations[1]).toEqual({ op: 'set', path: `${FIELD}.value`, value: 'none' });
        expect(plain).toEqual({ operations: [{ op: 'remove', path: `${FIELD}.<-value` }], back: [{ op: 'set', path: `${FIELD}.<-value`, value: '$.data.draft.title' }] });
    });

    it('should unlink a property its requiredWhen requires, or one that names it, to its default, an empty text for content, or not at all', () => {
        // Arrange
        const image = { _alt: { type: 'string', kind: 'content', requiredWhen: { property: 'decorative', equals: false } }, decorative: { type: 'boolean', default: false } };
        const money = {
            format: { type: 'string', default: 'number' },
            currency: { type: 'string', requiredWhen: { property: 'format', equals: 'currency' } },
            unit: { type: 'string', default: 'EUR', requiredWhen: { property: 'format', equals: 'currency' } }
        };
        const linkedAlt = { component: 'image', '<-_alt': '$.data.draft.title' };

        // Act
        const alt = unlinkWrites(FIELD, '_alt', linkedAlt, image, undefined);
        const decorative = unlinkWrites(FIELD, '_alt', { ...linkedAlt, decorative: true }, image, undefined);
        const currency = unlinkWrites(FIELD, 'currency', { component: 'numberField', format: 'currency', '<-currency': '$.data.draft.title' }, money, undefined);
        const keptCurrency = unlinkWrites(FIELD, 'currency', { component: 'numberField', format: 'currency', '<-currency': '$.data.draft.title' }, money, 'USD');
        const unit = unlinkWrites(FIELD, 'unit', { component: 'numberField', format: 'currency', '<-unit': '$.data.draft.title' }, money, undefined);
        const linkedFormat = unlinkWrites(FIELD, 'currency', { component: 'numberField', '<-format': '$.data.draft.title', '<-currency': '$.data.draft.title' }, money, undefined);
        const unlinkedDecorative = unlinkWrites(FIELD, 'decorative', { component: 'image', '<-decorative': '$.data.draft.read' }, image, undefined);
        const notCurrency = unlinkWrites(FIELD, 'currency', { component: 'numberField', '<-currency': '$.data.draft.title' }, money, undefined);

        // Assert
        expect(alt?.operations).toEqual([
            { op: 'remove', path: `${FIELD}.<-_alt` },
            { op: 'set', path: `${FIELD}._alt`, value: '' }
        ]);
        expect(decorative?.operations).toEqual([{ op: 'remove', path: `${FIELD}.<-_alt` }]);
        expect(currency).toBeNull();
        expect(keptCurrency?.operations[1]).toEqual({ op: 'set', path: `${FIELD}.currency`, value: 'USD' });
        expect(unit?.operations[1]).toEqual({ op: 'set', path: `${FIELD}.unit`, value: 'EUR' });
        expect(linkedFormat?.operations).toEqual([{ op: 'remove', path: `${FIELD}.<-currency` }]);
        expect(unlinkedDecorative?.operations).toEqual([
            { op: 'remove', path: `${FIELD}.<-decorative` },
            { op: 'set', path: `${FIELD}._alt`, value: '' }
        ]);
        expect(notCurrency?.operations).toEqual([{ op: 'remove', path: `${FIELD}.<-currency` }]);
    });

    it("should not offer a part's property whose links lead back to the property being linked", () => {
        // Arrange: c's value links a's, which links b's own; d's value links b's label, which links e's
        const scope = {
            ...SCOPE,
            name: 'b',
            links: { label: '#e.value' },
            parts: [
                { name: 'a', named: true, suggested: 'a', path: `${HOME}.a`, label: 'A', inRow: false, records: [], properties: [{ name: 'value', type: 'string' }], links: { value: '#b.value' } },
                { name: 'c', named: true, suggested: 'c', path: `${HOME}.c`, label: 'C', inRow: false, records: [], properties: [{ name: 'value', type: 'string' }], links: { value: '#a.value' } },
                { name: 'd', named: true, suggested: 'd', path: `${HOME}.d`, label: 'D', inRow: false, records: [], properties: [{ name: 'value', type: 'string' }], links: { value: '#b.label' } },
                { name: 'e', named: true, suggested: 'e', path: `${HOME}.e`, label: 'E', inRow: false, records: [], properties: [{ name: 'value', type: 'string' }], links: { value: '$.data.draft.title' } }
            ]
        };

        // Act
        const offered = linkGroups(scope, `${HOME}.b`, 'value', { type: 'string' }).flatMap((group) => group.targets.map((target) => target.path));
        const forLabel = linkGroups(scope, `${HOME}.b`, 'label', { type: 'string' }).flatMap((group) => group.targets.map((target) => target.path));

        // Assert
        expect(offered).not.toContain('#a.value');
        expect(offered).not.toContain('#c.value');
        expect(offered).toContain('#d.value');
        expect(offered).toContain('#e.value');
        expect(forLabel).not.toContain('#d.value');
        expect(forLabel).toContain('#a.value');
    });

    it("should say where a link reads from: a row's field, a selected record, a binding, one record, a part and the connection", () => {
        // Act and Assert
        expect(describeLink('$row.title', SCOPE)).toEqual({ kind: 'row', field: 'title' });
        expect(describeLink('#list.current.title', SCOPE)).toEqual({ kind: 'selected', part: 'list', field: 'title' });
        expect(describeLink('$.data.books', SCOPE)).toEqual({ kind: 'records', name: 'books-shelf' });
        expect(describeLink('$.data.draft.pages', SCOPE)).toEqual({ kind: 'field', name: 'book', field: 'pages' });
        expect(describeLink('$.data.books.r1.title', SCOPE)).toEqual({ kind: 'record', name: 'books-shelf', key: 'r1', field: 'title' });
        expect(describeLink('#title.value', SCOPE)).toEqual({ kind: 'part', part: 'Title', property: 'value' });
        expect(describeLink('$.runtime.sync.waiting', SCOPE)).toEqual({ kind: 'sync', which: 'waiting' });
        expect(describeLink('$.runtime.requests.save', SCOPE)).toEqual({ kind: 'other', text: '$.runtime.requests.save' });
    });

    it("should word a refused link to what is no longer there, and leave another refusal's message as it is", () => {
        // Arrange: the page script's own refusalText, with the English texts
        const start = INSPECT_JS.indexOf('function refusalText');
        const text = INSPECT_JS.slice(start, INSPECT_JS.indexOf('async function sendNodes', start));
        const refusalText = runInNewContext(`(${text.trim()})`, { T: textsOf('en'), fill: (template: string) => template }) as (error: unknown, operations: unknown[]) => string;
        const missing = { code: 'SUI-LINK-MISSING', message: 'Link target x is missing', statePath: `${FIELD}` };
        const link = [{ op: 'set', path: `${FIELD}.<-value`, value: '#gone.value' }];

        // Act
        const worded = refusalText(missing, link);
        const elsewhere = refusalText(missing, [{ op: 'set', path: `${FIELD}.value`, value: 'x' }]);

        // Assert
        expect(worded).toBe('What this links to is no longer there');
        expect(elsewhere).toBe('Link target x is missing');
    });

    it('should be the same functions in the page script, which holds their text', () => {
        // Arrange
        const page = runInNewContext(`${LINK_CHOICES_JS}({ linkGroups, linkWrites, unlinkWrites, describeLink })`) as {
            linkGroups: typeof linkGroups;
            linkWrites: typeof linkWrites;
            unlinkWrites: typeof unlinkWrites;
            describeLink: typeof describeLink;
        };
        const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

        // Act
        const groups = page.linkGroups(SCOPE, FIELD, 'value', { type: 'string' });
        const writes = page.linkWrites(FIELD, 'value', { value: 'Draft' }, groups[0] as LinkGroup, (groups[0] as LinkGroup).targets[0]!);

        // Assert
        expect(plain(groups)).toEqual(linkGroups(SCOPE, FIELD, 'value', { type: 'string' }));
        expect(plain(writes)).toEqual(linkWrites(FIELD, 'value', { value: 'Draft' }, groups[0] as LinkGroup, (groups[0] as LinkGroup).targets[0]!));
        expect(plain(page.unlinkWrites(FIELD, 'value', { '<-value': '#title.value' }, {}, 'x'))).toEqual(unlinkWrites(FIELD, 'value', { '<-value': '#title.value' }, {}, 'x'));
        expect(plain(page.describeLink('$row.title', SCOPE))).toEqual({ kind: 'row', field: 'title' });
        expect(INSPECT_JS).toContain(LINK_CHOICES_JS);
    });
});
