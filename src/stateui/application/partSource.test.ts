import { describe, expect, it, vi } from 'vitest';
import { loadPartSource } from './partSource.js';
import { partReferences } from '../domain/partReferences.js';
import type { UiPartBodies } from '../domain/UiPart.js';
import { InMemoryUiPartRepository } from '../testing/InMemoryUiPartRepository.js';

const body = <K extends keyof UiPartBodies>(value: object): UiPartBodies[K] => value as unknown as UiPartBodies[K];

const SHOP = body<'apps'>({
    uses: { themes: ['brand'], data: { stock: { dataset: 'stock' } } },
    app: { component: 'stack' },
    screens: { home: { root: { component: 'stack', children: { a: { component: 'card' }, b: { component: 'text' }, c: { component: 'button' }, d: { component: 'image' }, e: { component: 'baner' } } } } },
    start: 'home'
});

async function owner() {
    const parts = new InMemoryUiPartRepository();
    await parts.create({ kind: 'models', name: 'product', body: body<'models'>({ fields: { title: { type: 'string' } } }) });
    await parts.create({ kind: 'data', name: 'stock', body: body<'data'>({ model: 'product', records: { a: { title: 'Lamp' } } }) });
    await parts.create({ kind: 'themes', name: 'brand', body: body<'themes'>({ tokens: { color: { accent: '#3047d8' } } }) });
    await parts.create({ kind: 'components', name: 'card', body: body<'components'>({ tree: { component: 'stack', children: { title: { component: 'text' } } } }) });
    await parts.create({ kind: 'components', name: 'banner', body: body<'components'>({ tree: { component: 'text' } }) });
    await parts.create({ kind: 'components', name: 'hero', body: body<'components'>({ tree: { component: 'text' } }) });
    return parts;
}

describe('loadPartSource', () => {
    it('should load the parts an app reaches and, for a name the owner has none of, only its parts of near names', async () => {
        // Arrange
        const parts = await owner();

        // Act
        const source = await loadPartSource(parts, partReferences('apps', SHOP));

        // Assert
        expect(Object.keys(source.themes ?? {})).toEqual(['brand']);
        expect(Object.keys(source.datasets ?? {})).toEqual(['stock']);
        expect(Object.keys(source.models ?? {})).toEqual(['product']);
        expect(Object.keys(source.components ?? {}).sort()).toEqual(['banner', 'card']);
    });

    it('should read only the parts of near names for a name the owner has none of, listing each kind once', async () => {
        // Arrange
        const parts = await owner();
        const find = vi.spyOn(parts, 'findByName');
        const list = vi.spyOn(parts, 'list');

        // Act
        await loadPartSource(parts, partReferences('apps', SHOP));

        // Assert
        expect(find.mock.calls.map(([kind, name]) => `${kind}/${name}`).sort()).toEqual(['components/banner', 'components/card', 'data/stock', 'models/product', 'themes/brand']);
        expect(list.mock.calls.map(([kind]) => kind).sort()).toEqual(['assets', 'components', 'data', 'models', 'themes']);
    });

    it('should name the owner of each model and texture asset it loads, so the page reads their bytes', async () => {
        // Arrange
        const parts = new InMemoryUiPartRepository({ ownerId: '5b0e3c1e-8a0f-4f57-9d55-0b7a7a1c2f10' });
        await parts.create({ kind: 'assets', name: 'wood', body: body<'assets'>({ type: 'texture', file: { type: 'image/png', codec: '', size: 1, segments: {} } }) });
        await parts.create({ kind: 'assets', name: 'wagon', body: body<'assets'>({ type: 'model', textures: { base: 'wood' }, file: { type: 'model/gltf-binary', codec: '', size: 1, segments: {} } }) });

        // Act
        const source = await loadPartSource(parts, [{ kind: 'assets', name: 'wagon' }]);

        // Assert
        expect(Object.keys(source.assets ?? {}).sort()).toEqual(['wagon', 'wood']);
        expect(source.assetOwners).toEqual({ wagon: '5b0e3c1e-8a0f-4f57-9d55-0b7a7a1c2f10', wood: '5b0e3c1e-8a0f-4f57-9d55-0b7a7a1c2f10' });
    });
});
