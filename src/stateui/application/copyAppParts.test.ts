import { describe, expect, it } from 'vitest';
import type { UiPartBodies } from '../domain/UiPart.js';
import { InMemoryUiPartRepository } from '../testing/InMemoryUiPartRepository.js';
import { copyAppParts } from './copyAppParts.js';

const body = <K extends keyof UiPartBodies>(value: object): UiPartBodies[K] => value as unknown as UiPartBodies[K];

const PRODUCT = body<'models'>({ fields: { title: { type: 'string' } } });
const STOCK = body<'data'>({ model: 'product', records: { a: { title: 'Lamp' } } });
const BRAND = body<'themes'>({ tokens: { color: { accent: '#3047d8' } } });
const CARD = body<'components'>({ tree: { component: 'stack', children: { title: { component: 'text' } } } });
const SHOP = body<'apps'>({
    uses: { themes: ['brand'], data: { stock: { dataset: 'stock' } } },
    app: { component: 'stack' },
    screens: { home: { root: { component: 'card' } } },
    start: 'home'
});

async function source() {
    const parts = new InMemoryUiPartRepository();
    await parts.create({ kind: 'models', name: 'product', body: PRODUCT });
    await parts.create({ kind: 'data', name: 'stock', body: STOCK });
    await parts.create({ kind: 'themes', name: 'brand', body: BRAND });
    await parts.create({ kind: 'components', name: 'card', body: CARD });
    const app = await parts.create({ kind: 'apps', name: 'shop', body: SHOP });
    if (app.kind !== 'created') throw new Error('no app');
    return { parts, appId: app.part.id };
}

describe('copyAppParts', () => {
    it('should copy the app and every part it reaches into an empty target', async () => {
        // Arrange
        const { parts, appId } = await source();
        const target = new InMemoryUiPartRepository();

        // Act
        const result = await copyAppParts(parts, target, appId);

        // Assert
        expect(result.kind).toBe('copied');
        if (result.kind !== 'copied') return;
        expect(result.app.name).toBe('shop');
        expect(result.app.id).not.toBe(appId);
        expect(result.app.body).toEqual(SHOP);
        expect(result.parts.map((part) => `${part.kind}/${part.name}`).sort()).toEqual(['components/card', 'data/stock', 'models/product', 'themes/brand']);
        expect((await target.findByName('data', 'stock'))?.body).toEqual(STOCK);
    });

    it('should reuse a part the target has with the same body, rename one it has with another, and rewrite what names it', async () => {
        // Arrange
        const { parts, appId } = await source();
        const target = new InMemoryUiPartRepository();
        await target.create({ kind: 'models', name: 'product', body: PRODUCT });
        await target.create({ kind: 'themes', name: 'brand', body: body<'themes'>({ tokens: {} }) });
        await target.create({ kind: 'components', name: 'card', body: body<'components'>({ tree: { component: 'text' } }) });
        await target.create({ kind: 'apps', name: 'shop', body: SHOP });

        // Act
        const result = await copyAppParts(parts, target, appId);

        // Assert
        expect(result.kind).toBe('copied');
        if (result.kind !== 'copied') return;
        expect(result.app.name).toBe('shop-2');
        expect(result.parts).toEqual(expect.arrayContaining([
            { kind: 'themes', name: 'brand-2', from: 'brand' },
            { kind: 'components', name: 'card-2', from: 'card' },
            { kind: 'data', name: 'stock' }
        ]));
        expect(result.parts.some((part) => part.kind === 'models')).toBe(false);
        const app = result.app.body as unknown as { uses: { themes: string[] }; screens: { home: { root: { component: string } } } };
        expect(app.uses.themes).toEqual(['brand-2']);
        expect(app.screens.home.root.component).toBe('card-2');
        expect((await target.findByName('themes', 'brand-2'))?.body).toEqual(BRAND);
        expect((await target.findByName('themes', 'brand'))?.body).toEqual({ tokens: {} });
    });

    it('should reuse an earlier numbered copy with the same body rather than copy the part again', async () => {
        // Arrange
        const { parts, appId } = await source();
        const target = new InMemoryUiPartRepository();
        await target.create({ kind: 'themes', name: 'brand', body: body<'themes'>({ tokens: {} }) });
        await target.create({ kind: 'themes', name: 'brand-3', body: BRAND });

        // Act
        const again = await copyAppParts(parts, target, appId);

        // Assert
        expect(again.kind).toBe('copied');
        if (again.kind !== 'copied') return;
        expect(again.parts.some((part) => part.kind === 'themes')).toBe(false);
        expect((again.app.body as unknown as { uses: { themes: string[] } }).uses.themes).toEqual(['brand-3']);
        expect((await target.list('themes')).map((theme) => theme.name).sort()).toEqual(['brand', 'brand-3']);
    });

    it('should copy a linked part as its link, never as the release it reads', async () => {
        // Arrange
        const { parts, appId } = await source();
        const link = { '@link': { owner: 'library', id: 'theme-1', name: 'brand', range: '^1.0.0' } };
        const linked = {
            ...parts,
            findById: parts.findById.bind(parts),
            list: parts.list.bind(parts),
            findByName: async (kind: never, name: string) => {
                const part = await parts.findByName(kind, name);
                return part !== undefined && (kind as string) === 'themes' ? { ...part, storedLink: link } : part;
            }
        };
        const target = new InMemoryUiPartRepository();

        // Act
        const result = await copyAppParts(linked, target, appId);

        // Assert
        expect(result.kind).toBe('copied');
        expect((await target.findByName('themes', 'brand'))?.body).toEqual(link);
    });

    it('should copy under the name given and say when the app is not found', async () => {
        // Arrange
        const { parts, appId } = await source();
        const target = new InMemoryUiPartRepository();

        // Act
        const named = await copyAppParts(parts, target, appId, { name: 'my-shop' });
        const missing = await copyAppParts(parts, target, '00000000-0000-4000-8000-0000000000ff');

        // Assert
        expect(named.kind === 'copied' && named.app.name).toBe('my-shop');
        expect(missing).toEqual({ kind: 'not-found' });
    });

    it('should list the functions the app and its parts name that the target server does not run', async () => {
        // Arrange
        const parts = new InMemoryUiPartRepository();
        await parts.create({ kind: 'components', name: 'card', body: body<'components'>({ tree: { component: 'text', _text: '{{ $.functions.text.upper($.data.name) }}' } }) });
        const app = await parts.create({
            kind: 'apps',
            name: 'shop',
            body: body<'apps'>({ app: { component: 'stack' }, screens: { home: { root: { component: 'card' } } }, start: 'home', logic: { computes: { tax: { inputs: {}, run: '$.functions.host.tax', outputs: {} } } } })
        });
        if (app.kind !== 'created') throw new Error('no app');
        const runs = [{ id: '00000000-0000-4000-8000-000000000001', path: '$.functions.host.tax', kind: 'compute', runs: ['server'], summary: 'tax', inputs: {}, outputs: {} }] as const;

        // Act
        const result = await copyAppParts(parts, new InMemoryUiPartRepository(), app.part.id, { functions: runs });
        const unasked = await copyAppParts(parts, new InMemoryUiPartRepository(), app.part.id);

        // Assert
        expect(result.kind === 'copied' && result.missingFunctions).toEqual(['$.functions.text.upper']);
        expect(unasked.kind === 'copied' && 'missingFunctions' in unasked).toBe(false);
    });
});
