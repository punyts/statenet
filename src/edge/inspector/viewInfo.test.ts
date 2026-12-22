import { screenLayout } from '@punyts/stateui-app/document';
import type { LayoutBox } from '@punyts/stateui-app/document';
import { rootOf, screenInfoOf, unitFailures, unitsOf } from '@punyts/stateui-app/document';
import { modesOf, ownerTreeOf, themeTokensOf, TREE_RECORDS } from './viewInfo.js';

/** The shapes of the components the app places: which properties are content, and which the component keeps while it runs */
const SHAPES = {
    panel: { layout: true, properties: {} },
    text: { properties: { _text: { type: 'string', kind: 'content' } } },
    button: { events: ['press'], properties: {} },
    list: { events: ['select'], properties: { items: { type: ['array', 'object'] }, selected: { type: 'string' }, total: { type: 'integer', runtime: true } } },
    textField: { properties: { value: { type: 'string' }, touched: { type: 'boolean', runtime: true } } },
    toolbar: { takesChildren: true, properties: {} },
    menu: { childComponents: ['menuItem', 'divider'], properties: {} }
};

/** An app with a home screen of a header and a list, a details screen, and logic on both sides */
const DOCUMENT = {
    screens: {
        home: {
            root: {
            component: 'panel',
            layout: { type: 'column', gap: 'md' },
            children: {
                header: { component: 'panel', '@id': 'header', layout: { type: 'row', align: 'center' }, children: { title: { component: 'text', '@id': 'title', '<-_text': '$.app.title' } } },
                list: { component: 'list', '<-items': '$.data.tasks', '<-selected': '$.data.filter.text', on: { select: [{ command: 'set', target: '$.data.selected', from: '$.event.value' }, { command: 'navigate', target: 'details' }] } },
                weather: { component: 'text', '<-_text': '$.external.weather.today.summary' }
            }
            }
        },
        details: { root: { component: 'panel', children: {} } }
    },
    logic: {
        rules: {
            pick: { when: { path: '$.data.selected' }, do: [{ command: 'navigate', target: 'details' }], runs: 'browser' },
            audit: { when: { path: '$.data.tasks.{id}' }, do: [{ command: 'set', target: '$.server.log.{id}', value: true }] },
            // What the forecast effect calls is the request this rule writes
            ask: { when: { path: '$.data.filter.text' }, do: [{ command: 'set', target: '$.data.forecast.request', value: { connection: 'weather', endpoint: 'today' } }] }
        },
        effects: {
            forecast: { run: '$.functions.host.http', request: '$.data.forecast.request', status: '$.data.forecast.status' },
            alerts: { run: '$.functions.host.http', request: '$.data.alerts.request', status: '$.data.alerts.status' }
        }
    },
    // The alerts effect's request is in the starting data
    data: { tasks: {}, filter: { text: '' }, selected: '', forecast: {}, alerts: { request: { connection: 'weather', endpoint: 'alerts' } } },
    composed: { appHeader: {} }
};

describe("The editor's views of an app", () => {
    it('should lay a screen out as nested boxes with each layout and its settings, and nothing for another screen', () => {
        // Act
        const layout = screenLayout(DOCUMENT, 'home', SHAPES);

        // Assert
        expect(layout).toMatchObject({ path: '$.screens.home', key: 'home', layout: 'column', note: 'gap md' });
        expect(layout?.children.map((child: LayoutBox) => [child.key, child.layout])).toEqual([['header', 'row'], ['list', null], ['weather', null]]);
        expect(layout?.children[0]?.children[0]).toMatchObject({ path: '$.screens.home.children.header.children.title', layout: null });
        expect(screenLayout(DOCUMENT, 'nowhere', SHAPES)).toBeUndefined();
    });

    it('should mark the containers: a node with a layout or of a component that lays out children, also while it holds none', () => {
        // Arrange
        const document = { screens: { home: { root: { component: 'panel', children: { empty: { component: 'panel' }, framed: { component: 'list', layout: { type: 'row' } }, tip: { component: 'tooltip', trigger: { component: 'text' } } } } } } };

        // Act
        const layout = screenLayout(document, 'home', SHAPES);

        // Assert
        expect(layout?.container).toBe(true);
        expect(layout?.children.map((child: LayoutBox) => [child.key, child.container])).toEqual([['empty', true], ['framed', true], ['tip', false]]);
    });

    it('should make a component that arranges its children itself a container named by it, with the children it accepts', () => {
        // Arrange
        const document = { screens: { home: { root: { component: 'panel', children: { bar: { component: 'toolbar' }, more: { component: 'menu' } } } } } };

        // Act
        const layout = screenLayout(document, 'home', SHAPES);

        // Assert
        expect(layout?.children[0]).toMatchObject({ key: 'bar', container: true, layout: 'toolbar', accepts: null });
        expect(layout?.children[1]).toMatchObject({ key: 'more', container: true, layout: 'menu', accepts: ['menuItem', 'divider'] });
        expect(layout?.accepts).toBeNull();
    });

    it('should give each box the events its component fires, its links and whether it could take data', () => {
        // Arrange
        const document = { screens: { home: { root: { component: 'panel', children: { go: { component: 'button' }, tasks: { component: 'list', '<-items': '$.data.tasks' }, name: { component: 'textField', '<-value': '$.data.name', '<-_label': '$.app.label' } } } } } };

        // Act
        const layout = screenLayout(document, 'home', SHAPES);

        // Assert
        expect(layout?.children.map((child: LayoutBox) => [child.key, child.events, child.takesData])).toEqual([['go', ['press'], false], ['tasks', ['select'], true], ['name', [], true]]);
        expect(layout?.children[2]?.links).toEqual([{ property: 'value', path: '$.data.name', writes: true }, { property: '_label', path: '$.app.label', writes: false }]);
    });

    it('should list the parts of a screen that show records, with the property they take them in and what it holds', () => {
        // Arrange
        const document = { screens: { home: { root: { component: 'panel', children: { tasks: { component: 'list', '<-items': '$.data.tasks' }, picks: { component: 'list', items: [{ id: 'a' }] }, title: { component: 'text', _text: 'Tasks' } } } } } };

        // Act
        const info = screenInfoOf(document, 'home', SHAPES);

        // Assert
        expect(info?.records).toEqual([
            { node: '$.screens.home.children.tasks', key: 'tasks', component: 'list', property: 'items', linked: '$.data.tasks', literal: false, bare: false },
            { node: '$.screens.home.children.picks', key: 'picks', component: 'list', property: 'items', linked: null, literal: true, bare: false }
        ]);
    });

    it('should list where each unit runs, the server unless it says the browser', () => {
        // Act
        const units = unitsOf(DOCUMENT);

        // Assert
        expect(units.find((unit) => unit.name === 'pick')).toMatchObject({ group: 'rules', runs: 'browser' });
        expect(units.find((unit) => unit.name === 'audit')).toMatchObject({ group: 'rules', runs: 'server' });
        expect(unitsOf({ screens: {} })).toEqual([]);
    });

    it("should gather a screen's paths, its handlers, the screens it leads to and the units that touch its paths", () => {
        // Act
        const info = screenInfoOf(DOCUMENT, 'home', SHAPES);

        // Assert
        const paths = Object.fromEntries((info?.paths ?? []).map((path) => [path.path, path]));
        expect(Object.keys(paths).sort()).toEqual(['$.app.title', '$.data.filter', '$.data.selected', '$.data.tasks', '$.external.weather'].sort());
        expect(paths['$.data.filter']).toMatchObject({ reads: true, writes: true, outside: false });
        expect(paths['$.data.selected']).toMatchObject({ reads: false, writes: true });
        expect(paths['$.external.weather']).toMatchObject({ reads: true, outside: true });
        expect(info?.handlers).toEqual([{ node: '$.screens.home.children.list', event: 'select', commands: expect.any(Array) }]);
        expect(info?.navigates).toEqual(expect.arrayContaining([{ from: '$.screens.home.children.list', to: 'details' }, { from: 'logic:rules.pick', to: 'details' }]));
        expect(info?.units.map((unit) => unit.name).sort()).toEqual(['ask', 'audit', 'pick']);
        expect(screenInfoOf(DOCUMENT, 'nowhere', SHAPES)).toBeUndefined();
    });

    it("should count a link as a read always, and as a write too when the component writes the linked property", () => {
        // Arrange: a field's value, a text and a property the field keeps while it runs, each linked to a path of its own
        const document = {
            screens: {
                home: {
                    root: {
                        component: 'panel',
                        children: {
                            name: { component: 'textField', '<-value': '$.data.person.name', '<-touched': '$.data.flags.touched' },
                            shown: { component: 'text', '<-_text': '$.data.shown.name' },
                            other: { component: 'unknownThing', '<-value': '$.data.other.value', '<-_caption': '$.data.captions.other' }
                        }
                    }
                }
            }
        };

        // Act
        const paths = Object.fromEntries((screenInfoOf(document, 'home', SHAPES)?.paths ?? []).map((path) => [path.path, path]));

        // Assert: content and runtime properties are read only; a component the library does not know may write
        expect(paths['$.data.person']).toMatchObject({ reads: true, writes: true, nodes: ['$.screens.home.children.name'] });
        expect(paths['$.data.shown']).toMatchObject({ reads: true, writes: false });
        expect(paths['$.data.flags']).toMatchObject({ reads: true, writes: false });
        expect(paths['$.data.other']).toMatchObject({ reads: true, writes: true });
        expect(paths['$.data.captions']).toMatchObject({ reads: true, writes: false });
    });

    it('should list the nodes of a screen a rule runs on a press of, by their name, and not a rule with any other trigger', () => {
        // Arrange: Add book named by its @id, a button named by its key, and a rule on a field's value
        const document = {
            screens: {
                home: {
                    root: {
                        component: 'panel',
                        children: {
                            button: { component: 'button', '@id': 'addBook' },
                            clear: { component: 'button' },
                            title: { component: 'textField', '@id': 'title' }
                        }
                    }
                },
                about: { root: { component: 'panel', children: {} } }
            },
            logic: {
                rules: {
                    addBookPressed: { when: { path: '#addBook.pressed' }, do: [{ command: 'save-data', into: '$.data.books', value: { title: '#title.value' } }] },
                    clearPressed: { when: { path: '#clear.pressed' }, do: [{ command: 'set', target: '#title.value', value: '' }] },
                    typed: { when: { path: '#title.value' }, do: [{ command: 'set', target: '$.data.typed', value: true }] }
                }
            },
            data: { books: {} }
        };

        // Act
        const home = screenInfoOf(document, 'home', SHAPES)?.pressed;
        const about = screenInfoOf(document, 'about', SHAPES)?.pressed;

        // Assert
        expect(home).toEqual([
            { node: '$.screens.home.children.button', part: 'addBook', unit: 'rules.addBookPressed' },
            { node: '$.screens.home.children.clear', part: 'clear', unit: 'rules.clearPressed' }
        ]);
        expect(about).toEqual([]);
    });

    it('should cut a path at its dataset', () => {
        // Act and Assert
        expect(rootOf('$.data.tasks.r1.done')).toBe('$.data.tasks');
        expect(rootOf('$.external.weather')).toBe('$.external.weather');
    });

    it("should draw the owner's tree by state path: every part under its branch, what the app does not use dimmed, one level below a part", () => {
        // Arrange
        const keys = Array.from({ length: TREE_RECORDS + 2 }, (_, index) => `k${index}`);

        // Act
        const tree = ownerTreeOf({
            app: {
                id: 'a1',
                name: 'tasks',
                title: 'Tasks',
                uses: {
                    themes: ['calm', 'bold'],
                    data: { tasks: { dataset: 'tasks' }, mine: { model: 'note', scope: 'person' } },
                    logic: { billing: {} },
                    external: { prices: { owner: 'w2', dataset: 'prices' }, stock: { app: 'a2', path: '$.data.stock' } }
                },
                document: DOCUMENT,
                sharedWith: 3
            },
            apps: [{ id: 'a1', name: 'tasks', title: 'Tasks' }, { id: 'a2', name: 'stock', title: 'Stock' }],
            themes: ['bold', 'calm', 'spare'],
            datasets: [{ name: 'tasks', model: 'task', keys }, { name: 'leads', model: 'lead', keys: [] }],
            models: [{ name: 'task', fields: { title: 'string' } }, { name: 'note', fields: {} }, { name: 'lead', fields: {} }],
            modules: [{ name: 'billing', units: [{ group: 'rules', name: 'total' }], needs: [] }, { name: 'spare', units: [], needs: [] }],
            components: ['appHeader', 'footer'],
            patterns: ['cardList'],

            assets: [],
            connections: [{ name: 'weather', host: 'api.example.com', endpoints: [{ name: 'today', method: 'GET', path: '/today' }] }, { name: 'mail', host: 'mail.example.com', endpoints: [] }],
            ownerNames: { w2: 'Acme' },
            appNames: { a2: 'Stock' },
            manages: false,
            person: { id: 'U1', name: 'Ana', apps: [{ id: 'A2', updatedAt: '2026-11-18T10:00:00.000Z' }, { id: 'a1', updatedAt: '2026-11-17T10:00:00.000Z' }, { id: 'gone', updatedAt: '2026-11-16T10:00:00.000Z' }] },
            functions: []
        });

        // Assert
        const node = (id: string) => tree.nodes.find((candidate) => candidate.id === id);
        expect(tree.nodes.filter((each) => each.parent === '$').map((each) => each.id)).toEqual(['$.components', '$.themes', '$.data', '$.models', '$.logic', '$.assets', '$.connections', '$.functions', '$.people']);
        expect(tree.nodes.every((each) => each.parent === null || (each.id.startsWith(each.parent + '.') && tree.nodes.some((other) => other.id === each.parent)))).toBe(true);
        expect(node('$.components.tasks')).toMatchObject({ kind: 'app', label: 'Tasks', current: true, count: 3, screens: ['home', 'details'] });
        expect(node('$.components.stock')).toMatchObject({ used: false, appId: 'a2' });
        expect(node('$.components.tasks.screens.details')).toMatchObject({ kind: 'screen', parent: '$.components.tasks.screens' });
        expect(node('$.components.tasks.uses.data.tasks')).toMatchObject({ kind: 'binding', note: 'tasks' });
        expect(node('$.components.tasks.uses.data.mine')).toMatchObject({ kind: 'personal', note: 'note' });
        expect(node('$.components.tasks.data.filter')).toMatchObject({ kind: 'state', note: '$.data.filter' });
        expect(node('$.components.tasks.data.tasks')).toBeUndefined();
        expect(node('$.components.tasks.uses.external.prices')).toMatchObject({ kind: 'shared', note: 'Acme', outside: true });
        expect(node('$.components.tasks.uses.external.stock')).toMatchObject({ kind: 'otherApp', label: 'Stock', note: '$.data.stock' });
        expect(tree.nodes.filter((each) => each.kind === 'theme').map((each) => [each.label, each.used, each.isDefault])).toEqual([['calm', true, true], ['bold', true, false], ['spare', false, false]]);
        expect(node('$.data.tasks')).toMatchObject({ used: true, note: 'task', more: 2, add: 'record' });
        expect(tree.nodes.filter((each) => each.parent === '$.data.tasks')).toHaveLength(TREE_RECORDS);
        expect(node('$.data.leads')).toMatchObject({ used: false });
        expect([node('$.models.task')?.used, node('$.models.note')?.used, node('$.models.lead')?.used]).toEqual([true, true, false]);
        expect(node('$.models.task.fields.title')).toMatchObject({ kind: 'field', note: 'string', parent: '$.models.task' });
        expect(node('$.logic.billing.rules.total')).toMatchObject({ kind: 'unit', note: 'rules' });
        expect([node('$.logic.billing')?.used, node('$.logic.spare')?.used]).toEqual([true, false]);
        expect(node('$.components.appHeader')).toMatchObject({ used: true, screens: [] });
        expect(node('$.components.footer')).toMatchObject({ used: false });
        expect(node('$.components.cardList')).toMatchObject({ kind: 'pattern', parent: '$.components' });
        expect(node('$.connections.weather')).toMatchObject({ used: true, note: 'api.example.com' });
        expect(node('$.connections.mail')).toMatchObject({ used: false });
        expect(node('$.connections.weather.endpoints.alerts')).toMatchObject({ missing: true, note: 'weather' });
        // Only the person editing, with the apps of the workspace they have state in, the app being edited marked
        expect(node('$.people')).toMatchObject({ used: true });
        expect(node('$.people.u1')).toMatchObject({ kind: 'person', label: 'Ana', used: true });
        expect(tree.nodes.filter((each) => each.parent === '$.people.u1').map((each) => [each.id, each.label, each.used])).toEqual([
            ['$.people.u1.apps.a2', 'Stock', false],
            ['$.people.u1.apps.a1', 'Tasks', true]
        ]);
        expect(node('$.people.u1.apps.a1')).toMatchObject({ kind: 'instance', current: true, appId: 'a1', updatedAt: '2026-11-17T10:00:00.000Z' });
        expect(tree.edges).toContainEqual({ from: '$.components.tasks', to: '$.people.u1.apps.a1', kind: 'instance' });
        // The +: what each branch makes (an app under $.components); none for patterns, nor for connections without the right to manage them
        expect(['$.components', '$.components.tasks.screens', '$.components.tasks.uses.data', '$.themes', '$.data', '$.models', '$.logic', '$.models.task', '$.logic.billing'].map((id) => node(id)?.add)).toEqual(['app', 'screen', 'binding', 'theme', 'dataset', 'model', 'module', 'field', 'unit']);
        expect([node('$.patterns'), node('$.connections')?.add]).toEqual([undefined, undefined]);
        // The edges: what the app uses, a binding's dataset, a dataset's model, an endpoint the app calls
        expect(tree.edges).toContainEqual({ from: '$.components.tasks.uses.data.tasks', to: '$.data.tasks', kind: 'binding', label: '$.data.tasks' });
        expect(tree.edges).toContainEqual({ from: '$.models.task', to: '$.data.tasks', kind: 'model' });
        expect(tree.edges).toContainEqual({ from: '$.components.tasks', to: '$.logic.billing', kind: 'uses' });
        expect(tree.edges).toContainEqual({ from: '$.components.tasks', to: '$.connections.weather.endpoints.today', kind: 'call', label: 'forecast' });
    });
    it("should draw the tree over the owner's namespaces: addresses, @part, revisions, authority, held tokens linked to what they cover, the index and the instance's overlay", () => {
        // Arrange
        const document = { screens: { home: { root: { component: 'panel', children: { top: { component: 'appHeader' } } } } }, composed: { appHeader: {} } };
        const header = { id: 'a1', kind: 'apps', createdAt: '2026-11-01T00:00:00.000Z' };

        // Act
        const tree = ownerTreeOf({
            app: { id: 'A1', name: 'tasks', title: 'Tasks', uses: { data: { tasks: { dataset: 'tasks' } } }, document, sharedWith: 0 },
            apps: [{ id: 'A1', name: 'tasks', title: 'Tasks' }],
            themes: [], datasets: [{ name: 'tasks', keys: [] }], models: [], modules: [], components: ['appHeader'], patterns: ['cardList'], assets: ['universal.bpmn.task'], connections: [],
            ownerNames: {}, appNames: {}, manages: true,
            person: { id: 'U1', name: 'Ana', apps: [{ id: 'A1', updatedAt: '2026-11-17T10:00:00.000Z' }] },
            functions: [],
            statenet: {
                owner: '17',
                person: '17',
                namespaces: [
                    { address: '17/component/tasks', revision: 4, updatedAt: '2026-11-17T10:00:00.000Z', authority: { node: 'n1', epoch: 2 } },
                    { address: '17/data/tasks', revision: 9, updatedAt: '2026-11-17T10:00:00.000Z' },
                    { address: '17/system/parts', revision: 12, updatedAt: '2026-11-17T10:00:00.000Z' },
                    { address: '17/instance/a1', revision: 3, updatedAt: '2026-11-17T10:00:00.000Z' }
                ],
                tokens: [
                    { scope: ['17/data/tasks $'], addresses: ['17/data/tasks'], subject: '17', until: '2026-11-18T10:00:00.000Z', status: 'held', offline: true, connected: false },
                    { scope: ['17/component/* $'], addresses: ['17/component/tasks', '17/system/parts'], subject: '40', until: '2026-11-18T10:00:00.000Z', status: 'fenced', offline: false, connected: true }
                ],
                headers: { '17/component/tasks': header },
                indexed: 3,
                overlay: { screens: { home: { root: { children: { top: {} } } } }, route: { screen: 'home' } }
            }
        });

        // Assert
        const node = (id: string) => tree.nodes.find((candidate) => candidate.id === id);
        expect(node('$')?.label).toBe('17');
        expect(node('$.components')?.label).toBe('17/component');
        expect(node('$.components.tasks')).toMatchObject({ address: '17/component/tasks', part: header, revision: 4, authority: { node: 'n1', epoch: 2 } });
        expect(node('$.components.tasks')?.held).toBeUndefined();
        // A pattern is a component: one branch, at `component`
        expect(node('$.components.cardList')).toMatchObject({ kind: 'pattern', address: '17/component/cardList' });
        expect(node('$.patterns')).toBeUndefined();
        // A dotted name is one part: its address holds the whole name
        expect(node('$.assets.universal.bpmn.task')).toMatchObject({ kind: 'asset', address: '17/asset/universal.bpmn.task' });
        // Held by a token that is held; a fenced token holds nothing
        expect(node('$.data.tasks')).toMatchObject({ address: '17/data/tasks', revision: 9, held: true });
        expect(node('$.system.parts')).toMatchObject({ kind: 'index', note: '3', address: '17/system/parts', revision: 12 });
        expect(node('$.tokens.t1')).toMatchObject({ kind: 'token', label: '17/data/tasks $', note: '17', token: { status: 'held', offline: true, connected: false } });
        expect(tree.edges.filter((edge) => edge.kind === 'token')).toEqual([
            { from: '$.tokens.t1', to: '$.data.tasks', kind: 'token' },
            { from: '$.tokens.t2', to: '$.components.tasks', kind: 'token' },
            { from: '$.tokens.t2', to: '$.system.parts', kind: 'token' }
        ]);
        // The instance at its address, the nodes it sets values of marked, and what else it holds
        const instance = '$.people.u1.apps.a1';
        expect(node(instance)).toMatchObject({ kind: 'instance', address: '17/instance/a1', revision: 3 });
        expect(tree.nodes.filter((each) => each.overlaid === true).map((each) => each.id)).toEqual([`${instance}.screens.home.root.children.top`]);
        expect(node(`${instance}.route`)).toMatchObject({ kind: 'overlay', label: '$.route', parent: instance });
        expect(tree.nodes.every((each) => each.parent === null || tree.nodes.some((other) => other.id === each.parent))).toBe(true);
    });

    it('should draw the instance of the app being edited with its own tree, branching at components', () => {
        // Arrange
        const document = { ...DOCUMENT, screens: { ...DOCUMENT.screens, details: { root: { component: 'panel', children: { top: { component: 'appHeader' } } } } } };

        // Act
        const tree = ownerTreeOf({
            app: { id: 'a1', name: 'tasks', title: 'Tasks', uses: {}, document, sharedWith: 0 },
            apps: [{ id: 'a1', name: 'tasks', title: 'Tasks' }, { id: 'a2', name: 'stock', title: 'Stock' }],
            themes: [], datasets: [], models: [], modules: [], components: [], patterns: [], assets: [], connections: [],
            ownerNames: {}, appNames: {}, manages: false,
            person: { id: 'u1', name: 'Ana', apps: [{ id: 'a1', updatedAt: '2026-11-17T10:00:00.000Z' }, { id: 'a2', updatedAt: '2026-11-16T10:00:00.000Z' }] },
            functions: []
        });

        // Assert
        const instance = '$.people.u1.apps.a1';
        const below = (parent: string) => tree.nodes.filter((each) => each.parent === parent).map((each) => [each.id.slice(instance.length), each.kind, each.label]);
        expect(below(instance)).toEqual([['.screens', 'branch', 'screens']]);
        expect(below(`${instance}.screens`)).toEqual([['.screens.home', 'screen', 'home'], ['.screens.details', 'screen', 'details']]);
        expect(below(`${instance}.screens.home`)).toEqual([['.screens.home.root.children.header', 'node', '#header']]);
        expect(below(`${instance}.screens.home.root.children.header`)).toEqual([['.screens.home.root.children.header.children.title', 'node', '#title']]);
        expect(below(`${instance}.screens.details`)).toEqual([['.screens.details.root.children.top', 'node', 'appHeader']]);
        expect(tree.nodes.filter((each) => each.parent === '$.people.u1.apps.a2')).toEqual([]);
    });

    it("should show the person's app being edited and its most recent others, TREE_RECORDS in all, and count the rest", () => {
        // Arrange: state in the app being edited, the oldest, and in TREE_RECORDS + 3 others before it
        const count = TREE_RECORDS + 3;
        const apps = Array.from({ length: count }, (_, index) => ({ id: `b${index}`, name: `app${index}`, title: `App ${index}` }));
        const recent = apps.map((each, index) => ({ id: each.id, updatedAt: new Date(Date.UTC(2026, 10, 18) - index * 60_000).toISOString() }));

        // Act
        const tree = ownerTreeOf({
            app: { id: 'a1', name: 'tasks', title: 'Tasks', uses: {}, document: {}, sharedWith: 0 },
            apps: [{ id: 'a1', name: 'tasks', title: 'Tasks' }, ...apps],
            themes: [],
            datasets: [],
            models: [],
            modules: [],
            components: [],
            patterns: [],

            assets: [],
            connections: [],
            ownerNames: {},
            appNames: {},
            manages: false,
            person: { id: 'w1', name: 'Ana', apps: [...recent, { id: 'a1', updatedAt: '2026-11-01T10:00:00.000Z' }] },
            functions: []
        });

        // Assert
        const shown = tree.nodes.filter((each) => each.parent === '$.people.w1').map((each) => each.appId);
        expect(shown).toEqual([...apps.slice(0, TREE_RECORDS - 1).map((each) => each.id), 'a1']);
        expect(tree.nodes.find((each) => each.id === '$.people.w1')).toMatchObject({ more: count + 1 - TREE_RECORDS });
        expect(tree.edges.filter((each) => each.kind === 'instance')).toHaveLength(TREE_RECORDS);
    });
    it('should show the functions as hard IP: the host\'s and others\' under $.functions, a component\'s under it, each linked from the units that run it', () => {
        // Arrange: a module's compute runs the tree layout, the app's own effect runs the host's http, and a splitPane slot places the diagram
        const entry = (path: string, kind: 'compute' | 'effect', runs: ('server' | 'browser')[]) => ({ id: `id-${path}`, path, kind, runs, summary: `Does ${path}`, inputs: { type: 'object' as const }, outputs: { type: 'object' as const } });
        const document = {
            screens: { home: { root: { component: 'splitPane', start: { component: 'treeDiagram' } } } },
            logic: { computes: { layout: { run: '$.components.treeDiagram.functions.layoutTree', inputs: {}, output: '$.data.layout' } }, effects: { fetch: { run: '$.functions.host.http', request: '$.data.request' } } }
        };

        // Act
        const tree = ownerTreeOf({
            app: { id: 'a1', name: 'tasks', title: 'Tasks', uses: { logic: { diagrams: {} } }, document, sharedWith: 0 },
            apps: [{ id: 'a1', name: 'tasks', title: 'Tasks' }],
            themes: [],
            datasets: [],
            models: [],
            modules: [{ name: 'diagrams', units: [{ group: 'computes', name: 'layout' }], needs: [] }],
            components: [],
            patterns: [],

            assets: [],
            connections: [],
            ownerNames: {},
            appNames: {},
            manages: false,
            person: { id: 'w1', name: 'Ana', apps: [] },
            functions: [entry('$.functions.host.http', 'effect', ['server']), entry('$.functions.layout.grid', 'compute', ['server', 'browser']), entry('$.components.treeDiagram.functions.layoutTree', 'compute', ['server', 'browser'])]
        });

        // Assert
        const node = (id: string) => tree.nodes.find((candidate) => candidate.id === id);
        expect(node('$.functions')).toMatchObject({ kind: 'branch', used: true });
        expect(node('$.functions.host')).toMatchObject({ kind: 'branch', label: 'host', used: true });
        expect(node('$.functions.host.http')).toMatchObject({ kind: 'function', label: 'http', note: 'effect', used: true, fn: { id: 'id-$.functions.host.http', runs: ['server'], fixed: false } });
        expect(node('$.functions.layout')).toMatchObject({ used: false });
        expect(node('$.functions.layout.grid')).toMatchObject({ used: false });
        expect(node('$.components')).toMatchObject({ used: true });
        expect(node('$.components.treeDiagram')).toMatchObject({ kind: 'library', used: true, screens: ['home'] });
        expect(node('$.components.treeDiagram.functions.layoutTree')).toMatchObject({ kind: 'function', parent: '$.components.treeDiagram', used: true, fn: { fixed: true, summary: 'Does $.components.treeDiagram.functions.layoutTree', inputs: { type: 'object' } } });
        expect(tree.nodes.some((each) => each.add !== undefined && each.id.includes('functions'))).toBe(false);
        expect(tree.edges).toContainEqual({ from: '$.logic.diagrams.computes.layout', to: '$.components.treeDiagram.functions.layoutTree', kind: 'run' });
        expect(tree.edges).toContainEqual({ from: '$.components.tasks', to: '$.functions.host.http', kind: 'run' });
        expect(tree.edges).toContainEqual({ from: '$.components.tasks', to: '$.components.treeDiagram', kind: 'uses' });
    });

    it("should give each token its value in every mode and what the theme writes for it, base and per mode", () => {
        // Arrange: a mode's own value wins over the base tokens in that mode, as the runtime layers them
        const theme = { tokens: { color: { text: { base: '#112233' } } }, overlays: { dark: { kind: 'mode', tokens: { color: { accent: { base: '#ff6600' }, text: { base: '#eeeeee' } } } }, dusk: { kind: 'mode', tokens: {} } } };

        // Act
        const { modes, tokens } = themeTokensOf(theme);

        // Assert
        expect(modes).toEqual(expect.arrayContaining(['light', 'dark', 'dusk']));
        expect(modesOf({})).not.toContain('dusk');
        const accent = tokens.find((token) => token.path === 'color.accent.base');
        expect(accent).toMatchObject({ group: 'color', modes: { dark: '#ff6600' } });
        expect(accent?.own).toBeUndefined();
        expect(accent?.values['dark']).toBe('#ff6600');
        expect(accent?.values['light']).not.toBe('#ff6600');
        const text = tokens.find((token) => token.path === 'color.text.base');
        expect(text).toMatchObject({ own: '#112233', modes: { dark: '#eeeeee' }, values: { light: '#112233', dark: '#eeeeee' } });
        // A reference is followed to its value
        expect(String(tokens.find((token) => token.path === 'color.surface.base')?.values['light'])).not.toMatch(/^\{/);
    });

    it('should show high contrast as shipped over the base tokens while the theme does not write that mode', () => {
        // Arrange
        const plain = { tokens: { color: { text: { base: '#112233' } } } };
        const written = { tokens: { color: { text: { base: '#112233' } } }, overlays: { contrast: { kind: 'mode', tokens: {} } } };

        // Act
        const shipped = themeTokensOf(plain).tokens.find((token) => token.path === 'color.text.base');
        const own = themeTokensOf(written).tokens.find((token) => token.path === 'color.text.base');

        // Assert
        expect(shipped?.values['light']).toBe('#112233');
        expect(shipped?.values['contrast']).not.toBe('#112233');
        expect(own?.values['contrast']).toBe('#112233');
    });

    it('should mark the tokens a mode may set, the color and elevation groups, and no others', () => {
        // Arrange
        const theme = { tokens: {} };

        // Act
        const { tokens } = themeTokensOf(theme);

        // Assert
        const moded = (path: string) => tokens.find((token) => token.path === path)?.moded;
        expect(moded('color.accent.base')).toBe(true);
        expect(tokens.filter((token) => token.group === 'elevation').every((token) => token.moded)).toBe(true);
        expect(moded('palette.neutral.50')).toBe(false);
        expect(tokens.filter((token) => token.group !== 'color' && token.group !== 'elevation').some((token) => token.moded)).toBe(false);
    });
});

describe('unitFailures', () => {
    it('should keep the last failure of each unit until it fires or a guard refuses again', () => {
        // Arrange: oldest run first
        const runs = [
            { events: [{ kind: 'rule', name: 'save', outcome: 'failed', reason: 'first' }, { kind: 'rule', name: 'count', outcome: 'failed', reason: 'gone' }] },
            { events: [{ kind: 'rule', name: 'save', outcome: 'condition' }, { kind: 'rule', name: 'count', outcome: 'fired' }] },
            { events: [{ kind: 'machine', name: 'save', outcome: 'failed', reason: 'machine' }] }
        ];

        // Act
        const failures = unitFailures(runs);

        // Assert
        expect(failures).toEqual({ 'rule:save': 'first', 'machine:save': 'machine' });
        expect(unitFailures(undefined)).toEqual({});
    });
});
