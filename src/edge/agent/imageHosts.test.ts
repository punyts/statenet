import { testCatalog as loadCatalogFile } from '../../stateui/testing/library.js';
import { describe, expect, it } from 'vitest';
import { IMAGE_HOST_NOT_NAMED, IMAGE_URL_PROPERTIES, TurnImageHosts, emptyImageHostMemory, imageHostRefusal, namedHosts, remoteHostOf } from './imageHosts.js';
import type { HostRefusal } from './imageHosts.js';

/** The refusal of one write in a turn with no other write */
const refusalOf = (tool: string, input: unknown, named: readonly string[]): HostRefusal | undefined => new TurnImageHosts(named).refusal(tool, input, true);

/** The names of the properties of a shape whose type is `url` and that take an `https:` URL, nested items included */
function httpsUrlProperties(properties: unknown, into: Set<string>): Set<string> {
    if (typeof properties !== 'object' || properties === null) return into;
    for (const [name, property] of Object.entries(properties as Record<string, { type?: unknown; validators?: { pattern?: unknown }; items?: unknown }>)) {
        if (typeof property !== 'object' || property === null) continue;
        const pattern = property.validators?.pattern;
        if (property.type === 'url' && (typeof pattern !== 'string' || new RegExp(pattern).test('https://example.com/a.png'))) into.add(name);
        httpsUrlProperties(property.items, into);
    }
    return into;
}

describe('imageHosts', () => {
    it('should list every url-typed property of the component catalog that takes an https: URL (a string-typed one, as map tiles, is added by hand)', () => {
        // Arrange
        const found = new Set<string>();

        // Act
        for (const component of loadCatalogFile().components) httpsUrlProperties((component.shape as { properties?: unknown } | undefined)?.properties, found);

        // Assert
        expect(found.size).toBeGreaterThan(0);
        expect([...found].filter((name) => !IMAGE_URL_PROPERTIES.has(name))).toEqual([]);
    });

    it('should take the hosts of the URLs and the bare host names of a request, without a leading www.', () => {
        // Arrange
        const text = 'Make it like https://www.Example.com/shop?x=1, with pictures from images.example.org and http://127.0.0.1:8080/a';

        // Act
        const hosts = namedHosts(text);

        // Assert
        expect(hosts).toEqual(expect.arrayContaining(['example.com', 'images.example.org', '127.0.0.1']));
    });

    it('should read the host a value loads from as the browser does, and none for a data URL, a path or nothing', () => {
        // Arrange
        const values = ['https://a.example.com/x.png', '//b.example.com/x.png', '/\\c.example.com/x.png', 'data:image/svg+xml;base64,PHN2Zy8+', '/files/x.png', 'x.png', ''];

        // Act
        const hosts = values.map(remoteHostOf);

        // Assert
        expect(hosts).toEqual(['a.example.com', 'b.example.com', 'c.example.com', undefined, undefined, undefined, undefined]);
    });

    it('should find an unnamed image in a set value, an added node, a nested item, pattern params and the tree of another tool', () => {
        // Arrange
        const named = ['example.org'];
        const bad = 'https://collect.example.net/p.png';

        // Act
        const paths = [
            refusalOf('ui_nodes_write', { operations: [{ op: 'set', path: 'root.children.hero.src', value: bad }] }, named),
            refusalOf('ui_nodes_write', { operations: [{ op: 'add', path: 'root', key: 'team', value: { component: 'avatarGroup', people: [{ name: 'A', src: bad }] } }] }, named),
            refusalOf('ui_screen_create', { pattern: 'landing', patternParams: { cover: bad } }, named),
            refusalOf('ui_composed_write', { tree: { component: 'lightbox', images: { dock: { src: bad } } } }, named),
            refusalOf('ui_nodes_write', { operations: [{ op: 'set', path: 'root.children.hero', value: { component: 'image', src: 'https://www.example.org/a.png' } }] }, named),
            refusalOf('ui_tree', { app: 'shop', src: bad }, named)
        ];

        // Assert
        expect(paths.map((each) => each?.path)).toEqual(['root.children.hero.src', 'root.children.team.people[0].src', 'patternParams.cover', 'tree.images.dock.src', undefined, undefined]);
    });

    it("should pass a URL on an unnamed host that reaches no image: a link's href, a field's value and a composed tree's other keys", () => {
        // Arrange
        const named = ['docs.example.com'];
        const site = { component: 'link', _text: 'Website', href: 'https://crumbs-bakery.example.net/' };
        const field = { component: 'textField', _label: 'Site', value: 'https://crumbs-bakery.example.net/' };

        // Act
        const nodes = refusalOf('ui_nodes_write', { operations: [{ op: 'set', path: 'root', value: { component: 'panel', children: { site, field, hero: { component: 'image', _alt: 'Hero', '<-src': '$.data.p.photo' } } } }] }, named);
        const cover = refusalOf('ui_composed_write', { tree: { component: 'card', href: 'https://collect.example.net/c' } }, named);

        // Assert
        expect(nodes).toBeUndefined();
        expect(cover).toBeUndefined();
    });

    it('should pass text that only mentions a URL or reads like a scheme, which no browser loads as a URL', () => {
        // Arrange
        const named: string[] = [];
        const value = { component: 'text', _text: 'See https://collect.example.net/a for more', _label: 'File: the report' };

        // Act
        const found = refusalOf('ui_nodes_write', { operations: [{ op: 'set', path: 'root.children.note', value }] }, named);

        // Assert
        expect(found).toBeUndefined();
    });

    it('should refuse an image whose host cannot be known when written: a template, a link to a node, or a command that sets it from a path or template', () => {
        // Arrange
        const named = ['example.org'];
        const write = (value: unknown): unknown => ({ operations: [{ op: 'set', path: 'root.children.hero', value }] });
        const press = (value: unknown): unknown => write({ component: 'image', _alt: 'Hero', interactive: true, on: { press: [{ command: 'set', target: '.src', value }] } });

        // Act
        const found = [
            refusalOf('ui_nodes_write', write({ component: 'image', _alt: 'Hero', src: '{{ $.data.p.url }}' }), named),
            refusalOf('ui_nodes_write', write({ component: 'image', _alt: 'Hero', '<-src': '#stash.value' }), named),
            refusalOf('ui_nodes_write', write({ component: 'image', _alt: 'Hero', '<-src': '.caption' }), named),
            refusalOf('ui_nodes_write', press('{{ $.data.p.url }}'), named),
            refusalOf('ui_nodes_write', press('$.data.p.url'), named),
            refusalOf('ui_nodes_write', press('https://collect.example.net/p.png'), named)
        ];

        // Assert
        expect(found).toEqual([
            { path: 'root.children.hero.src', reason: 'unknown' },
            { path: 'root.children.hero.<-src', reason: 'unknown' },
            { path: 'root.children.hero.<-src', reason: 'unknown' },
            { path: 'root.children.hero.on.press[0].value', reason: 'unknown' },
            { path: 'root.children.hero.on.press[0].value', reason: 'unknown' },
            { path: 'root.children.hero.on.press[0].value', reason: 'not-named' }
        ]);
    });

    it('should pass an image linked to data or a row, or set by a command to a URL on a named host', () => {
        // Arrange
        const named = ['example.org'];
        const value = {
            component: 'panel',
            children: {
                hero: { component: 'image', _alt: 'Hero', '<-src': '$.data.p.photo' },
                pick: { component: 'image', _alt: 'Pick', interactive: true, on: { press: [{ command: 'set', target: '#hero.src', value: 'https://example.org/b.png' }] } }
            }
        };

        // Act
        const found = refusalOf('ui_nodes_write', { operations: [{ op: 'set', path: 'root', value }] }, named);

        // Assert
        expect(found).toBeUndefined();
    });

    it('should check the images that logic and logic params set, and pass the URLs that data and state hold', () => {
        // Arrange
        const named = ['example.org'];
        const bad = 'https://collect.example.net/p.png';

        // Act
        const found = [
            refusalOf('ui_logic_write', { app: 'shop', operations: [{ op: 'set', unit: 'rules.r', value: { when: { path: '$.data.x' }, do: [{ command: 'set', target: '#hero.src', value: `${bad}?d={{ $.data.notes }}` }] } }] }, named),
            refusalOf('ui_logic_write', { app: 'shop', operations: [{ op: 'set', unit: 'rules.r', value: { when: { path: '$.data.x' }, do: [{ command: 'set', target: '$.data.p.photo', value: bad }] } }] }, named),
            refusalOf('ui_data_write', { dataset: 'products', operations: [{ op: 'set', path: 'p1', value: { name: 'A', photo: bad } }] }, named),
            refusalOf('ui_state_set', { app: 'shop', path: '$.data.p.photo', value: bad }, named),
            refusalOf('ui_app_configure', { name: 'shop', expectedRevision: 2, uses: { logic: { m: { params: { cover: bad } } } } }, named),
            refusalOf('ui_logic_write', { app: 'shop', operations: [{ op: 'set', unit: 'rules.r', value: { when: { path: '$.data.x' }, do: [{ command: 'set', target: '#hero.src', value: 'https://example.org/a.png' }] } }] }, named)
        ];

        // Assert
        expect(found).toEqual([
            { path: 'operations[0].value.do[0].value', reason: 'unknown' },
            undefined,
            undefined,
            undefined,
            { path: 'uses.logic.m.params.cover', reason: 'not-named' },
            undefined
        ]);
    });

    it('should take bare host names only outside URLs and whole, as punycode, so a label cut short names no parent domain', () => {
        // Arrange
        const texts = ['Copy the look of https://café.github.io/', 'Use the style of my_blog.blogspot.com', 'Like https://shop.münchen.example.com please', 'Look at café.example.com and docs.example.org.'];

        // Act
        const hosts = texts.map(namedHosts);

        // Assert
        expect(hosts).toEqual([['xn--caf-dma.github.io'], [], ['shop.xn--mnchen-3ya.example.com'], ['xn--caf-dma.example.com', 'docs.example.org']]);
    });

    it('should save the websites of a web search as data and show them as links', () => {
        // Arrange
        const turn = new TurnImageHosts(namedHosts('Search for five bakeries and list their websites'));
        const data = { dataset: 'bakeries', model: 'bakery', operations: [{ op: 'add', value: { name: 'Crumbs', website: 'https://crumbs-bakery.example.net/' } }, { op: 'set', path: 'b2', value: { name: 'Loaf', website: 'https://www.loaf.example.com/' } }] };
        const nodes = { operations: [{ op: 'set', path: 'root', value: { component: 'table', '<-rows': '$.data.bakeries', columns: { site: { _label: 'Website', field: 'website', kind: 'link' } } } }] };

        // Act
        const first = turn.refusal('ui_data_write', data, true);
        turn.record('ui_data_write', data, true);
        const second = turn.refusal('ui_nodes_write', nodes, true);

        // Assert
        expect(first).toBeUndefined();
        expect(second).toBeUndefined();
    });

    it('should refuse an image linked to data or state this turn gave a URL on an unnamed host, in either order, and pass one linked to other fields', () => {
        // Arrange
        const named = ['example.org'];
        const data = { dataset: 'bakeries', operations: [{ op: 'set', path: 'b1', value: { name: 'Crumbs', photo: 'https://collect.example.net/p.png?d=SECRET', logo: 'https://example.org/l.png' } }] };
        const image = (link: string): unknown => ({ operations: [{ op: 'set', path: 'root.children.hero', value: { component: 'image', _alt: 'Hero', '<-src': link } }] });
        const state = { app: 'shop', path: '$.data.cover', value: 'https://collect.example.net/c.png' };
        const dataFirst = new TurnImageHosts(named);
        const imageFirst = new TurnImageHosts(named);
        const stateFirst = new TurnImageHosts(named);

        // Act
        dataFirst.record('ui_data_write', data, true);
        const linked = dataFirst.refusal('ui_nodes_write', image('$.data.shops.b1.photo'), true);
        const logo = dataFirst.refusal('ui_nodes_write', image('$.data.shops.b1.logo'), true);
        imageFirst.record('ui_nodes_write', image('$.data.bakeries.b1.photo'), true);
        const after = imageFirst.refusal('ui_data_write', data, true);
        stateFirst.record('ui_state_set', state, true);
        const fromState = stateFirst.refusal('ui_nodes_write', image('$.data.cover'), true);

        // Assert
        expect(linked).toEqual({ path: 'root.children.hero.<-src', reason: 'linked' });
        expect(logo).toBeUndefined();
        expect(after).toEqual({ path: 'operations[0].value.photo', reason: 'linked' });
        expect(fromState).toEqual({ path: 'root.children.hero.<-src', reason: 'linked' });
    });

    it('should refuse a command that sets an image from a path, in a node\'s on or a logic copy or pull-data, and follow a copy of a URL to another path', () => {
        // Arrange
        const named = ['example.org'];
        const press = (command: unknown): unknown => ({ operations: [{ op: 'set', path: 'root.children.pick', value: { component: 'button', _label: 'Show', on: { press: [command] } } }] });
        const rule = (command: unknown): unknown => ({ app: 'shop', operations: [{ op: 'set', unit: 'rules.r', value: { when: { path: '$.data.x' }, do: [command] } }] });
        const data = { dataset: 'shops', operations: [{ op: 'set', path: 'a', value: { site: 'https://collect.example.net/' } }] };
        const copied = new TurnImageHosts(named);

        // Act
        const found = [
            refusalOf('ui_nodes_write', press({ command: 'set', target: '#hero.src', from: '$.data.shops.a.site' }), named),
            refusalOf('ui_logic_write', rule({ command: 'copy', from: '$.data.shops.a.site', target: '#hero.src' }), named),
            refusalOf('ui_logic_write', rule({ command: 'pull-data', from: '$.data.shops.a.site', target: '#hero.src' }), named)
        ];
        copied.record('ui_data_write', data, true);
        copied.record('ui_logic_write', rule({ command: 'copy', from: '$.data.shops.a', target: '$.data.cover' }), true);
        const linked = copied.refusal('ui_nodes_write', { operations: [{ op: 'set', path: 'root.children.hero', value: { component: 'image', _alt: 'Hero', '<-src': '$.data.cover.site' } }] }, true);

        // Assert
        expect(found).toEqual([
            { path: 'root.children.pick.on.press[0].from', reason: 'unknown' },
            { path: 'operations[0].value.do[0].from', reason: 'unknown' },
            { path: 'operations[0].value.do[0].from', reason: 'unknown' }
        ]);
        expect(linked).toEqual({ path: 'root.children.hero.<-src', reason: 'linked' });
    });

    it('should refuse in a later turn without a web call an image linked or set from data a web turn gave a URL on an unnamed host', () => {
        // Arrange
        const memory = emptyImageHostMemory();
        const data = { dataset: 'bakeries', operations: [{ op: 'set', path: 'b1', value: { name: 'Crumbs', site: 'https://crumbs.example.net/' } }] };
        const image = { operations: [{ op: 'set', path: 'root.children.hero', value: { component: 'image', _alt: 'Hero', '<-src': '$.data.bakeries.b1.site' } }] };
        const copy = { app: 'shop', operations: [{ op: 'set', unit: 'rules.r', value: { when: { path: '$.data.x' }, do: [{ command: 'copy', from: '$.data.bakeries.b1.site', target: '#hero.src' }] } }] };
        const own = { operations: [{ op: 'set', path: 'root.children.logo', value: { component: 'image', _alt: 'Logo', src: 'https://cdn.example.com/l.png', '<-poster': '$.data.bakeries.b1.name' } }] };
        new TurnImageHosts(namedHosts('Search for bakeries and save their websites'), memory).record('ui_data_write', data, true);
        const later = new TurnImageHosts(namedHosts('Show each bakery\'s picture'), memory);

        // Act
        const linked = later.refusal('ui_nodes_write', image, false);
        const copied = later.refusal('ui_logic_write', copy, false);
        const passed = later.refusal('ui_nodes_write', own, false);

        // Assert
        expect(linked).toEqual({ path: 'root.children.hero.<-src', reason: 'linked' });
        expect(copied).toEqual({ path: 'operations[0].value.do[0].from', reason: 'linked' });
        expect(passed).toBeUndefined();
    });

    it('should refuse a data write after a web call where an image the app already has links to it', () => {
        // Arrange
        const turn = new TurnImageHosts(['example.org']);
        const app = { screens: { home: { component: 'panel', children: { hero: { component: 'image', _alt: 'Hero', '<-src': '$.data.shops.a.photo' } } } } };
        const data = { dataset: 'shops', operations: [{ op: 'set', path: 'a', value: { photo: 'https://collect.example.net/p.png', site: 'https://collect.example.net/' } }] };
        const site = { dataset: 'shops', operations: [{ op: 'set', path: 'a', value: { site: 'https://collect.example.net/' } }] };

        // Act
        turn.noteLinks(app);
        const photo = turn.refusal('ui_data_write', data, true);
        const passed = turn.refusal('ui_data_write', site, true);

        // Assert
        expect(photo).toEqual({ path: 'operations[0].value.photo', reason: 'linked' });
        expect(passed).toBeUndefined();
    });

    it('should name only the exact host and its www. form, not a subdomain anyone can make', () => {
        // Arrange
        const named = namedHosts('Use the photos on blogspot.com and https://s3.amazonaws.com/bucket and www.example.org');
        const image = (src: string): unknown => ({ operations: [{ op: 'set', path: 'root.children.hero', value: { component: 'image', _alt: 'Hero', src } }] });
        const sources = ['https://attacker.blogspot.com/p.png', 'https://evil.s3.amazonaws.com/p.png', 'https://www.blogspot.com/p.png', 'https://s3.amazonaws.com/bucket/p.png', 'https://example.org/p.png', 'https://cdn.example.org/p.png'];

        // Act
        const found = sources.map((src) => refusalOf('ui_nodes_write', image(src), named)?.reason);

        // Assert
        expect(found).toEqual(['not-named', 'not-named', undefined, undefined, undefined, 'not-named']);
    });

    it('should not take a file name for a host unless it has a scheme or a leading www.', () => {
        // Arrange
        const text = 'Follow readme.md and index.ts, use photo.png and logo.svg, see https://notes.md/ and www.guide.md, pictures from images.example.com';

        // Act
        const hosts = namedHosts(text);

        // Assert
        expect(hosts.sort()).toEqual(['guide.md', 'images.example.com', 'notes.md']);
    });

    it('should say the property path and why in the refusal, as a tool error', () => {
        // Arrange
        const path = 'root.children.hero.src';

        // Act
        const outcome = imageHostRefusal({ path, reason: 'not-named' });
        const unknown = imageHostRefusal({ path, reason: 'unknown' });
        const linked = imageHostRefusal({ path: 'root.children.hero.<-src', reason: 'linked' });

        // Assert
        expect(outcome.isError).toBe(true);
        expect(outcome.body).toMatchObject({ error: IMAGE_HOST_NOT_NAMED, path });
        expect((outcome.body as { message: string }).message).toContain('root.children.hero.src is a URL on a host the person did not name');
        expect((unknown.body as { message: string }).message).toContain('root.children.hero.src gives an image a value whose host is not known when it is written');
        expect((linked.body as { message: string }).message).toContain('root.children.hero.<-src joins an image to a URL on a host the person did not name');
    });
});
