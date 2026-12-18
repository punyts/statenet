import { libraryFromCatalog, validateDocument } from '@punyts/stateui-app/core';
import type { CatalogSource } from '@punyts/stateui-app/core';
import { testCatalog as loadCatalogFile } from '../../stateui/testing/library.js';
import { scopeOf } from '@punyts/stateui-app/document';
import type { ScopeParts, Shapes } from '@punyts/stateui-app/document';
import { linkDrawn, linkGroups, propertyLinkWrites as linkWrites, unlinkWrites } from '@punyts/stateui-app/document';
import type { LinkOperation, LinkProperty } from '@punyts/stateui-app/document';

/**
 * The sweep of the Link chooser over the whole component library: every component, placed on a screen and in a list's
 * row template, has each property the inspector draws linked to every target the chooser offers, as the inspector
 * writes it, and the document is validated as the server's node write validates it (`validateDocument` of
 * stateui-app). A link may add no error and no warning to what the document had with the component placed plainly.
 * A part of the screen already links the component's `value` (`#target.value`), so a choice that would loop back is
 * seen. Unlink, with no literal kept, may add none either, on a node that makes a `requiredWhen` property required.
 */

type Json = Record<string, unknown>;

const catalog = await loadCatalogFile();
const library = libraryFromCatalog(catalog as unknown as CatalogSource);
const shapes: Shapes = Object.fromEntries(catalog.components.flatMap((component) => (component.shape ? [[component.name, component.shape]] : [])));
const components = catalog.components.filter((component) => component.shape !== undefined && component.name !== 'app').map((component) => component.name);

/** The book model with a field of each type a model has; draft binds it as one record, books as a dataset */
const MODEL = {
    fields: {
        title: { type: 'string', required: true },
        pages: { type: 'integer', default: 0 },
        rating: { type: 'number' },
        read: { type: 'boolean' },
        cover: { type: 'url' },
        tags: { type: 'array' },
        extra: { type: 'object' },
        anything: { type: 'any' }
    }
};
const PARTS: ScopeParts = { uses: { books: { dataset: 'books' }, draft: { model: 'book' } }, datasets: { books: { model: 'book' } }, models: { book: MODEL } };

const HOME = '$.screens.home.children';
const PLAIN = `${HOME}.target`;
const IN_ROW = `${HOME}.rows.row`;

/**
 * The document the sweep links in: a list of the books that selects nothing yet, a text, a number and a switch field
 * to link to, a field that links the value of the component under test, and that component placed plainly and as the
 * row of a second list of the books
 */
function documentWith(component: string): Json {
    return {
        app: { component: 'app' },
        start: 'home',
        screens: {
            home: {
                root: {
                    component: 'panel',
                    children: {
                        list: { component: 'list', '@id': 'list', '<-items': '$.data.books', selectable: 'none' },
                        title: { component: 'textField', '@id': 'title', _label: 'Title' },
                        count: { component: 'numberField', '@id': 'count', _label: 'Count' },
                        done: { component: 'switchField', '@id': 'done', _label: 'Done' },
                        mirror: { component: 'textField', '@id': 'mirror', _label: 'Mirror', '<-value': '#target.value' },
                        target: { component },
                        rows: { component: 'list', '<-items': '$.data.books', row: { component } }
                    }
                }
            }
        },
        data: {
            books: { b1: { title: 'Emma', pages: 474, rating: 4.5, read: true, cover: 'https://example.com/emma.png', tags: [], extra: {}, anything: null } },
            draft: { title: '', pages: 0 }
        }
    };
}

/** The steps of a node path in the document: a screen's root is kept as `screens.<name>.root` */
function stepsOf(path: string): string[] {
    const steps = path.slice(2).split('.');
    return steps[0] === 'screens' ? ['screens', steps[1] as string, 'root', ...steps.slice(2)] : steps;
}

/** Applies a node write's operations to a copy of the document, as the tool does */
function applied(document: Json, operations: readonly LinkOperation[]): Json {
    const copy = structuredClone(document);
    for (const operation of operations) {
        const steps = stepsOf(operation.path);
        const last = steps.pop() as string;
        let at = copy;
        for (const step of steps) at = at[step] as Json;
        if (operation.op === 'remove') delete at[last];
        else at[last] = operation.value;
    }
    return copy;
}

/** What validation says of a document: each error and warning by its code and its path */
function findings(document: Json): string[] {
    return validateDocument(document, library).errors.map((error) => `${error.severity ?? 'error'} ${error.code} ${error.statePath}`);
}

/** The node at a path of the document */
function nodeOf(document: Json, path: string): Json {
    let at = document;
    for (const step of stepsOf(path)) at = at[step] as Json;
    return at;
}

describe('The Link chooser over the component library', () => {
    it('should start from a document the validator takes with no error and no warning', () => {
        // Act and Assert
        expect(findings(documentWith('textField'))).toEqual([]);
    });

    it.each(components)('should offer only links the validator takes with no new error or warning: %s', (component) => {
        // Arrange
        const base = documentWith(component);
        const before = new Set(findings(base));
        const properties = (shapes[component] as { properties: Record<string, LinkProperty> }).properties;
        const added: string[] = [];
        let offered = 0;

        for (const path of [PLAIN, IN_ROW]) {
            const scope = scopeOf(base, path, shapes, PARTS) as unknown as Record<string, unknown>;
            const settings = nodeOf(base, path);
            // Each property's links in the order offered; round k links every property to its k-th, as one document
            const links = Object.entries(properties)
                .filter(([, property]) => linkDrawn(property) !== null)
                .map(([name, property]) => linkGroups(scope, path, name, property).flatMap((group) => group.targets.map((target) => ({ name, write: linkWrites(path, name, settings, group, target), to: target.path }))));
            const rounds = Math.max(0, ...links.map((each) => each.length));
            for (let round = 0; round < rounds; round += 1) {
                // Act
                const chosen = links.flatMap((each) => {
                    const link = each[round];
                    return link === undefined ? [] : [link];
                });
                offered += chosen.length;
                const linked = applied(base, chosen.flatMap((link) => link.write.operations));
                const after = findings(linked).filter((finding) => !before.has(finding));

                // Assert (gathered, so one run names every round that fails)
                if (after.length > 0) added.push(`${chosen.map((link) => `${path.slice(HOME.length + 1)}.${link.name} <- ${link.to}`).join(', ')}: ${after.join('; ')}`);
            }
        }
        expect(added).toEqual([]);
        // A component with a literal field is offered at least the other parts' properties of its type
        if (Object.values(properties).some((property) => linkDrawn(property) === 'field')) expect(offered).toBeGreaterThan(0);
    });

    it.each(components)('should unlink with no literal kept and add no error or warning, or not offer Unlink: %s', (component) => {
        // Arrange
        const properties = (shapes[component] as { properties: Record<string, LinkProperty> }).properties;
        const added: string[] = [];
        for (const [name, property] of Object.entries(properties)) {
            if (linkDrawn(property) === null) continue;
            // A node on which the property is required: what its requiredWhen names is set to the value that requires it
            const base = documentWith(component);
            const condition = property.requiredWhen;
            if (condition !== undefined && 'equals' in condition) nodeOf(base, PLAIN)[condition.property] = condition.equals as unknown;
            const scope = scopeOf(base, PLAIN, shapes, PARTS) as unknown as Record<string, unknown>;
            const group = linkGroups(scope, PLAIN, name, property)[0];
            const target = group?.targets[0];
            if (group === undefined || target === undefined) continue;
            const linked = applied(base, linkWrites(PLAIN, name, nodeOf(base, PLAIN), group, target).operations);
            // What the linked node already has is not the Unlink's: a required property it lacks is satisfied by the link
            const before = new Set(findings(linked));

            // Act
            const writes = unlinkWrites(PLAIN, name, nodeOf(linked, PLAIN), properties, undefined);
            const after = writes === null ? [] : findings(applied(linked, writes.operations)).filter((finding) => !before.has(finding));

            // Assert (gathered)
            if (after.length > 0) added.push(`${name} <- ${target.path}, unlinked: ${after.join('; ')}`);
        }
        expect(added).toEqual([]);
    });

    it('should not offer what the validator refuses or warns of: $.data to own state, $row outside a row, a row part from outside it', () => {
        // Arrange
        const base = documentWith('text');
        const plain = scopeOf(base, PLAIN, shapes, PARTS) as unknown as Record<string, unknown>;
        const row = scopeOf(base, IN_ROW, shapes, PARTS) as unknown as Record<string, unknown>;
        const targetsOf = (scope: Record<string, unknown>, path: string, name: string): string[] =>
            linkGroups(scope, path, name, (shapes['text'] as { properties: Record<string, LinkProperty> }).properties[name] as LinkProperty).flatMap((group) => group.targets.map((target) => target.path));

        // Act
        const tone = targetsOf(plain, PLAIN, 'tone');
        const text = targetsOf(plain, PLAIN, '_text');
        const rowText = targetsOf(row, IN_ROW, '_text');
        const own = findings(applied(base, [{ op: 'set', path: `${PLAIN}.<-tone`, value: '$.data.draft.read' }]));
        const outside = findings(applied(base, [{ op: 'remove', path: `${PLAIN}._text` }, { op: 'set', path: `${PLAIN}.<-_text`, value: '$row.title' }]));

        // Assert: what is left out is what the validator would warn of or refuse
        expect(tone.some((path) => path.startsWith('$.') || path.startsWith('$row'))).toBe(false);
        expect(own.some((finding) => finding.includes('SUI-LINK-OWN'))).toBe(true);
        expect(text.some((path) => path.startsWith('$row.'))).toBe(false);
        expect(outside.some((finding) => finding.includes('SUI-LINK-ROW'))).toBe(true);
        expect(text.some((path) => path.startsWith('#rowText') || path.includes('.row.'))).toBe(false);
        expect(text).toContain('#title.value');
        expect(text).toContain('$.data.draft.title');
        expect(text).not.toContain('$.data.books');
        expect(rowText).toContain('$row.title');
        expect(rowText).toContain('$row.pages');
        expect(rowText).not.toContain('$row.read');
        expect([...text, ...rowText].some((path) => path.includes('$.server') || path.includes('$.runtime.requests'))).toBe(false);
    });
});
