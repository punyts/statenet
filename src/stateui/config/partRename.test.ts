import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileUiInstanceRepository } from '../infrastructure/storage/FileUiInstanceRepository.js';
import { IndexedUiPartRepository } from '../application/IndexedUiPartRepository.js';
import { KeyedLock } from '../infrastructure/storage/KeyedLock.js';
import { PartFolders } from '../infrastructure/storage/PartFolders.js';
import { createStatenetParts } from './statenetParts.js';
import type { PartKind } from '../domain/partName.js';
import type { StatenetParts } from './statenetParts.js';
import type { UiPartBodies } from '../domain/UiPart.js';
import { RenamePart } from '../application/use-cases/RenamePart.js';
function deepFreeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null) {
        for (const child of Object.values(value)) deepFreeze(child);
        Object.freeze(value);
    }
    return value;
}

const REPORT = Object.freeze({ info: (): void => undefined });
const OWNER = '00000000-0000-4000-8000-0000000000aa';

/** A model `product` named by a dataset, a logic module and two apps: five files for a rename of the model */
const STORED = deepFreeze([
    ['models', 'product', { fields: { name: { type: 'string' } } }],
    ['models', 'order', { fields: { total: { type: 'number' } } }],
    ['themes', 'store', { tokens: { color: { accent: { base: '#204080' } } } }],
    ['data', 'stock', { model: 'product', records: { p1: { name: 'Lamp' } } }],
    ['logic', 'cart', { needs: { lines: { model: 'product' }, orders: { model: 'order' } } }],
    ['components', 'hero', { tree: { component: 'text', _text: 'Welcome' }, exposes: [] }],
    [
        'apps',
        'shop',
        {
            uses: { themes: ['store'], data: { stock: { dataset: 'stock' }, wishes: { model: 'product' } }, logic: { cart: {} } },
            start: 'home',
            app: { component: 'app' },
            screens: {
                home: { root: { component: 'hero', on: { click: [{ command: 'navigate', target: 'about' }] } } },
                about: { root: { component: 'text', _text: 'About' } }
            }
        }
    ],
    ['apps', 'kiosk', { uses: { themes: ['store'], data: { picks: { model: 'product' } } }, start: 'main', app: { component: 'app' }, screens: { main: { root: { component: 'hero' } } } }]
] as const);


let dir: string;
let made: StatenetParts;

function repository(): { parts: IndexedUiPartRepository; rename: RenamePart } {
    const parts = new IndexedUiPartRepository(made.parts);
    return { parts, rename: new RenamePart(parts, parts, REPORT) };
}

/** Every part of the owner with its revision and body, by kind and name */
async function snapshot(): Promise<Record<string, { revision: number; body: unknown }>> {
    const { parts } = repository();
    const found: Record<string, { revision: number; body: unknown }> = {};
    for (const kind of ['apps', 'components', 'themes', 'logic', 'models', 'data'] as const) {
        for (const summary of await parts.list(kind)) {
            const part = await parts.findByName(kind, summary.name);
            found[`${kind}/${summary.name}`] = { revision: part?.revision ?? 0, body: part?.body };
        }
    }
    return found;
}

async function body(parts: IndexedUiPartRepository, kind: PartKind, name: string): Promise<unknown> {
    return (await parts.findByName(kind, name))?.body;
}

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'stateui-rename-'));
    made = createStatenetParts({ ownerId: OWNER });
    const { parts } = repository();
    for (const [kind, name, partBody] of STORED) {
        const created = await parts.create({ kind, name, body: partBody as unknown as UiPartBodies[typeof kind] } as never);
        if (created.kind !== 'created') throw new Error(`${name}: ${JSON.stringify(created)}`);
    }
});

afterEach(async () => {
    await made.close();
    await rm(dir, { recursive: true, force: true });
});

describe('RenamePart over part namespaces', () => {
    it('should rename a model and the four parts that name it, keep its id and raise every revision', async () => {
        // Arrange
        const { parts, rename } = repository();
        const id = (await parts.findByName('models', 'product'))?.id;

        // Act
        const result = await rename.execute({ kind: 'models', name: 'product', to: 'item' });

        // Assert
        expect(result).toEqual({
            kind: 'renamed',
            revision: 1,
            rewritten: [
                { kind: 'apps', name: 'kiosk', revision: 2 },
                { kind: 'apps', name: 'shop', revision: 2 },
                { kind: 'logic', name: 'cart', revision: 2 },
                { kind: 'data', name: 'stock', revision: 2 }
            ]
        });
        expect((await parts.findByName('models', 'item'))?.id).toBe(id);
        expect(await body(parts, 'data', 'stock')).toEqual({ model: 'item', records: { p1: { name: 'Lamp' } } });
        expect(await body(parts, 'logic', 'cart')).toEqual({ needs: { lines: { model: 'item' }, orders: { model: 'order' } } });
        expect((await body(parts, 'apps', 'shop')) as { uses: unknown }).toMatchObject({ uses: { data: { stock: { dataset: 'stock' }, wishes: { model: 'item' } } } });
        expect((await body(parts, 'apps', 'kiosk')) as { uses: unknown }).toMatchObject({ uses: { data: { picks: { model: 'item' } } } });
        expect((await parts.usage()).usedBy('models', 'item').map((ref) => ref.name)).toEqual(['kiosk', 'shop', 'cart', 'stock']);
        expect((await parts.usage()).usedBy('models', 'product')).toEqual([]);
    });

    it('should rename a theme, a logic module and a component in place, keeping key order', async () => {
        // Arrange
        const { parts, rename } = repository();

        // Act
        const results = [
            await rename.execute({ kind: 'themes', name: 'store', to: 'brand' }),
            await rename.execute({ kind: 'logic', name: 'cart', to: 'basket' }),
            await rename.execute({ kind: 'components', name: 'hero', to: 'banner' })
        ];

        // Assert
        expect(results.map((result) => result.kind)).toEqual(['renamed', 'renamed', 'renamed']);
        const shop = (await body(parts, 'apps', 'shop')) as { uses: { themes: string[]; logic: object }; screens: { home: { root: { component: string } } } };
        expect(shop.uses.themes).toEqual(['brand']);
        expect(Object.keys(shop.uses)).toEqual(['themes', 'data', 'logic']);
        expect(shop.uses.logic).toEqual({ basket: {} });
        expect(shop.screens.home.root.component).toBe('banner');
        expect(((await body(parts, 'apps', 'kiosk')) as { screens: { main: { root: unknown } } }).screens.main.root).toEqual({ component: 'banner' });
    });

    it('should keep the whole version of a renamed part, so its released body still reads as released', async () => {
        // Arrange
        const { parts, rename } = repository();
        const order = await parts.findByName('models', 'order');
        await parts.write('models', 'order', { ...(order?.body as object), '@version': { version: '1.0.0', revision: 1 } } as never, order?.revision ?? 0);

        // Act
        await rename.execute({ kind: 'models', name: 'order', to: 'sale' });

        // Assert
        expect(((await body(parts, 'models', 'sale')) as { '@version': unknown })['@version']).toEqual({ version: '1.0.0', revision: 1 });
    });

    it('should change only the renamed part when nothing names it', async () => {
        // Arrange
        const { parts, rename } = repository();
        const cart = await parts.findByName('logic', 'cart');
        await parts.write('logic', 'cart', { needs: {} } as never, cart?.revision ?? 1);
        const before = await snapshot();

        // Act
        const result = await rename.execute({ kind: 'models', name: 'order', to: 'purchase' });
        const after = await snapshot();

        // Assert
        expect(result).toEqual({ kind: 'renamed', revision: 1, rewritten: [] });
        const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
        expect(changed.sort()).toEqual(['models/order', 'models/purchase']);
    });

    it('should load the instance of a renamed app, which is kept by the app id', async () => {
        // Arrange
        const { parts, rename } = repository();
        const instances = new FileUiInstanceRepository(new PartFolders(dir), new KeyedLock(), OWNER);
        const shop = await parts.findByName('apps', 'shop');
        const appId = shop?.id ?? '';
        await instances.write(appId, { screens: { about: { _text: 'About' } } }, { screens: { about: { _text: 'Our story' } } });

        // Act
        const result = await rename.execute({ kind: 'apps', name: 'shop', to: 'store-front' });
        const renamed = await parts.findByName('apps', 'store-front');
        const instance = await instances.get(renamed?.id ?? '');

        // Assert
        expect(result).toEqual({ kind: 'renamed', revision: 1, rewritten: [] });
        expect(renamed?.id).toBe(appId);
        expect(instance.value).toEqual({ screens: { about: { _text: 'Our story' } } });
    });

    it('should refuse a name that is taken or not a slug, and change no part', async () => {
        // Arrange
        const { rename } = repository();
        const before = await snapshot();

        // Act
        const taken = await rename.execute({ kind: 'models', name: 'product', to: 'order' });
        const notSlug = await rename.execute({ kind: 'models', name: 'product', to: 'New Item' });
        const missing = await rename.execute({ kind: 'models', name: 'nothing', to: 'item' });

        // Assert
        expect(taken).toEqual({ kind: 'duplicate-name' });
        expect(notSlug.kind).toBe('invalid');
        expect(missing).toEqual({ kind: 'not-found' });
        expect(await snapshot()).toEqual(before);
    });

    it('should rename a screen with the app revision: the key in place, start and navigate targets', async () => {
        // Arrange
        const { parts, rename } = repository();
        const before = await snapshot();

        // Act
        const stale = await rename.execute({ kind: 'screens', app: 'shop', name: 'about', to: 'story', expectedRevision: 5 });
        const unchanged = await snapshot();
        const taken = await rename.execute({ kind: 'screens', app: 'shop', name: 'about', to: 'home', expectedRevision: 1 });
        const renamedAbout = await rename.execute({ kind: 'screens', app: 'shop', name: 'about', to: 'story', expectedRevision: 1 });
        const renamedHome = await rename.execute({ kind: 'screens', app: 'shop', name: 'home', to: 'welcome', expectedRevision: 2 });

        // Assert
        expect(stale).toEqual({ kind: 'conflict', currentRevision: 1 });
        expect(unchanged).toEqual(before);
        expect(taken).toEqual({ kind: 'duplicate-name' });
        expect(renamedAbout).toEqual({ kind: 'renamed', revision: 2, rewritten: [] });
        expect(renamedHome).toEqual({ kind: 'renamed', revision: 3, rewritten: [] });
        const shop = (await body(parts, 'apps', 'shop')) as { start: string; screens: Record<string, { root: { on?: unknown } }> };
        expect(shop.start).toBe('welcome');
        expect(Object.keys(shop.screens)).toEqual(['welcome', 'story']);
        expect(shop.screens['welcome']?.root.on).toEqual({ click: [{ command: 'navigate', target: 'story' }] });
    });
});
