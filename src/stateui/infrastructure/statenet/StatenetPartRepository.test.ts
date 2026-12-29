import { createMemoryEpochStorage } from '@punyts/state-sync/authority';
import type { EpochStorage } from '@punyts/state-sync/authority';
import { afterEach, describe, expect, it } from 'vitest';
import { PartsUnavailableError } from '../../application/ports/UiPartRepository.js';
import type { UiPartBodies } from '../../domain/UiPart.js';
import { partState } from '../../domain/PartNamespace.js';
import { starterId } from '../../domain/starterId.js';
import type { Seed } from '../../../index.js';
import { createStatenetParts } from '../../config/statenetParts.js';
import type { PartNode } from '../../application/ports/PartNode.js';
import { INDEX_DERIVED, PART_HEADER_FIXED } from './PartNamespaces.js';
import { StatenetPartRepository } from './StatenetPartRepository.js';

const MODEL: UiPartBodies['models'] = { fields: { title: { type: 'string' } } } as UiPartBodies['models'];

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
});

function parts(storage?: EpochStorage): ReturnType<typeof createStatenetParts> {
    const made = createStatenetParts(storage === undefined ? {} : { storage });
    closers.push(() => made.close());
    return made;
}

describe('StatenetPartRepository', () => {
    it('should throw PartsUnavailableError when a write did not reach storage, rather than report it written', async () => {
        // Arrange
        const memory = createMemoryEpochStorage();
        let failing = false;
        const storage: EpochStorage = {
            load: (address) => memory.load(address),
            save: (address, stored, epoch) => (failing && address.includes('/model/') ? Promise.reject(new Error('disk full')) : memory.save(address, stored, epoch))
        };
        const made = parts(storage);
        await made.parts.create({ kind: 'models', name: 'product', body: MODEL });
        failing = true;

        // Act
        const written = made.parts.write('models', 'product', { fields: { name: { type: 'string' } } } as UiPartBodies['models'], 1);

        // Assert
        await expect(written).rejects.toBeInstanceOf(PartsUnavailableError);
    });

    it('should read a model again before refusing records its fields as read before do not take, as after another server changed it', async () => {
        // Arrange: the models here hear no part change, as a server before another server's notice comes
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'product', body: MODEL });
        await made.parts.create({ kind: 'data', name: 'products', body: { model: 'product', records: { p1: { title: 'Lamp' } } } as UiPartBodies['data'] });
        await made.parts.write('models', 'product', { fields: { title: { type: 'string' }, short: { type: 'string' } } } as UiPartBodies['models'], 1);

        // Act
        const written = await made.parts.write('data', 'products', { model: 'product', records: { p1: { title: 'Lamp', short: 'L' } } } as UiPartBodies['data'], 1);
        const refused = await made.parts.write('data', 'products', { model: 'product', records: { p1: { title: 'Lamp', long: 'Lamp' } } } as UiPartBodies['data'], 2);

        // Assert
        expect(written).toEqual({ kind: 'written', revision: 2 });
        expect(refused).toMatchObject({ kind: 'invalid' });
    });

    it("should refuse a write to the part index and to a part's @part header", async () => {
        // Arrange
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'product', body: MODEL });

        // Act
        const index = await made.node.write(made.namespaces.indexAddress(), { id: 'forged-index', base: 0, path: '$.forged', op: 'set', value: true });
        const header = await made.node.write('owner/model/product', { id: 'forged-header', base: 1, path: '$.@part.kind', op: 'set', value: 'data' });

        // Assert
        expect(index).toMatchObject({ result: 'rejected', reason: INDEX_DERIVED });
        expect(header).toMatchObject({ result: 'rejected', reason: PART_HEADER_FIXED });
        expect((await made.parts.list('models')).map((part) => part.name)).toEqual(['product']);
    });

    it('should rebuild the part index from the stored parts when a node starts without it', async () => {
        // Arrange
        const storage = createMemoryEpochStorage();
        const first = parts(storage);
        await first.parts.create({ kind: 'models', name: 'product', body: MODEL });
        await first.parts.create({ kind: 'themes', name: 'night', body: { tokens: {} } as never });
        await first.close();
        await storage.save('owner/system/parts', { state: {}, revision: 99, log: [], applied: [], serial: 99 } as never, 1);

        // Act
        const second = parts(storage);
        const models = await second.parts.list('models');
        const themes = await second.parts.list('themes');

        // Assert
        expect(models.map((part) => part.name)).toEqual(['product']);
        expect(themes.map((part) => part.name)).toEqual(['night']);
    });

    it('should rebuild an entry the index lost, loading only the parts whose saved revision the index lacks', async () => {
        // Arrange: two parts, then the index saved without one of them, as when a derive was lost
        const memory = createMemoryEpochStorage();
        const first = parts(memory);
        await first.parts.create({ kind: 'models', name: 'product', body: MODEL });
        await first.parts.create({ kind: 'themes', name: 'night', body: { tokens: {} } as never });
        await first.close();
        const index = (await memory.load('owner/system/parts')) as unknown as { state: Record<string, { name: string }>; revision: number; serial: number };
        const lost = Object.keys(index.state).find((id) => index.state[id]?.name === 'night') as string;
        delete index.state[lost];
        await memory.save('owner/system/parts', { ...index, revision: index.revision + 1, serial: index.serial + 1, log: [], applied: [] } as never, 1);
        const loads: string[] = [];
        const storage = {
            load: (address: string) => (loads.push(address), memory.load(address)),
            save: memory.save.bind(memory),
            heads: async (prefix: string) => new Map<string, number>((await memory.addresses(prefix)).map((address) => [address, 0])).set('owner/theme/night', 1).set('owner/model/product', 1)
        } as EpochStorage;

        // Act
        const second = parts(storage);
        const themes = await second.parts.list('themes');
        const models = await second.parts.list('models');

        // Assert
        expect(themes.map((part) => part.name)).toEqual(['night']);
        expect(models.map((part) => part.name)).toEqual(['product']);
        expect(loads.filter((address) => address !== 'owner/system/parts')).toEqual(['owner/theme/night']);
    });

    it('should read each part of a kind as stored without keeping it open, as the usage index is built', async () => {
        // Arrange
        const memory = createMemoryEpochStorage();
        const first = parts(memory);
        await first.parts.create({ kind: 'models', name: 'product', body: MODEL });
        await first.parts.create({ kind: 'models', name: 'order', body: MODEL });
        await first.close();
        const loads: string[] = [];
        const second = parts({ load: (address) => (loads.push(address), memory.load(address)), save: memory.save.bind(memory) });
        await second.parts.list('models');
        loads.length = 0;

        // Act
        const read: string[] = [];
        await second.parts.readEach('models', (name, body) => read.push(`${name}:${Object.keys(body.fields).join()}`));
        await second.parts.findByName('models', 'product');

        // Assert: findByName loads the part again, as readEach kept nothing open
        expect(read.sort()).toEqual(['order:title', 'product:title']);
        expect(loads.sort()).toEqual(['owner/model/order', 'owner/model/product', 'owner/model/product']);
    });

    it('should follow creates, renames and deletes in the part index without reading the whole index again', async () => {
        // Arrange
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'product', body: MODEL });
        await made.parts.create({ kind: 'models', name: 'order', body: MODEL });
        await made.parts.list('models');
        const index = await made.node.authority(made.namespaces.indexAddress());
        const state = index.state;
        let wholeReads = 0;
        index.state = () => (wholeReads++, state());

        // Act
        await made.parts.create({ kind: 'models', name: 'invoice', body: MODEL });
        await made.parts.rename('models', 'order', 'purchase');
        await made.parts.delete('models', 'product', 1);
        const names = (await made.parts.list('models')).map((part) => part.name).sort();

        // Assert
        expect(names).toEqual(['invoice', 'purchase']);
        expect(wholeReads).toBe(0);
    });

    it('should create every part of a batch or none, and keep the stored @version whole on a rename', async () => {
        // Arrange
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'order', body: MODEL });
        await made.parts.create({ kind: 'themes', name: 'day', body: { tokens: {}, '@version': { version: '1.0.0', revision: 3 } } as never });

        // Act
        const refused = await made.parts.createAll([
            { kind: 'models', name: 'product', body: MODEL },
            { kind: 'models', name: 'order', body: MODEL }
        ]);
        const created = await made.parts.createAll([
            { kind: 'models', name: 'product', body: MODEL },
            { kind: 'models', name: 'price', body: MODEL }
        ]);
        await made.parts.rename('themes', 'day', 'morning');

        // Assert
        expect(refused).toEqual({ kind: 'duplicate-name', part: { kind: 'models', name: 'order' } });
        expect(created.kind).toBe('created');
        expect((await made.parts.list('models')).map((part) => part.name)).toEqual(['order', 'price', 'product']);
        expect(((await made.parts.findByName('themes', 'morning'))?.body as unknown as Record<string, unknown>)['@version']).toEqual({ version: '1.0.0', revision: 3 });
    });

    it('should write several parts together, made and replaced, and none when one of them moved since it was read', async () => {
        // Arrange
        const made = parts();
        const order = await made.parts.create({ kind: 'models', name: 'order', body: MODEL });
        const revision = order.kind === 'created' ? order.part.revision : -1;
        const changed = { ...MODEL, summary: 'changed' } as never;

        // Act
        const stale = await made.parts.writeAll([
            { kind: 'models', name: 'price', body: MODEL },
            { kind: 'models', name: 'order', body: changed, expectedRevision: revision + 5 }
        ]);
        const afterStale = (await made.parts.list('models')).map((part) => part.name);
        const written = await made.parts.writeAll([
            { kind: 'models', name: 'price', body: MODEL },
            { kind: 'models', name: 'order', body: changed, expectedRevision: revision }
        ]);

        // Assert
        expect(stale).toEqual({ kind: 'conflict', part: { kind: 'models', name: 'order' }, currentRevision: revision });
        expect(afterStale).toEqual(['order']);
        expect(written.kind).toBe('written');
        expect((await made.parts.list('models')).map((part) => part.name)).toEqual(['order', 'price']);
        expect(((await made.parts.findByName('models', 'order'))?.body as unknown as Record<string, unknown>)['summary']).toBe('changed');
    });

    it('should keep a dotted name at its address and refuse a name that lies inside or around another of its key', async () => {
        // Arrange
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'common.party.person', body: MODEL });
        await made.parts.create({ kind: 'models', name: 'order', body: MODEL });

        // Act
        const around = await made.parts.create({ kind: 'models', name: 'common.party', body: MODEL });
        const inside = await made.parts.createAll([{ kind: 'models', name: 'order.line', body: MODEL }]);
        const together = await made.parts.createAll([
            { kind: 'models', name: 'shop.cart', body: MODEL },
            { kind: 'models', name: 'shop.cart.line', body: MODEL }
        ]);
        const renamed = await made.parts.rename('models', 'order', 'common.party.person.order');
        const otherKind = await made.parts.create({ kind: 'themes', name: 'common.party', body: { tokens: {} } as never });
        const found = await made.parts.findByName('models', 'common.party.person');

        // Assert
        expect([around.kind, inside.kind, together.kind, renamed.kind, otherKind.kind]).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'created']);
        expect(found?.name).toBe('common.party.person');
        expect((await made.parts.list('models')).map((part) => part.name)).toEqual(['common.party.person', 'order']);
    });

    it("should check a new dataset's records against the model it names, read before the write and not loaded before", async () => {
        // Arrange
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'product', body: MODEL });

        // Act
        const wrong = await made.parts.create({ kind: 'data', name: 'products', body: { model: 'product', records: { p1: { title: 5 } } } as never });
        const right = await made.parts.create({ kind: 'data', name: 'products', body: { model: 'product', records: { p1: { title: 'Lamp' } } } as never });

        // Assert
        expect(wrong.kind).toBe('invalid');
        expect(right.kind).toBe('created');
    });

    it('should check a dataset made together with its model against that model, before either is stored', async () => {
        // Arrange
        const made = parts();

        // Act
        const wrong = await made.parts.createAll([
            { kind: 'models', name: 'product', body: MODEL },
            { kind: 'data', name: 'products', body: { model: 'product', records: { p1: { title: 5 } } } as never }
        ]);
        const right = await made.parts.createAll([
            { kind: 'models', name: 'product', body: MODEL },
            { kind: 'data', name: 'products', body: { model: 'product', records: { p1: { title: 'Lamp' } } } as never }
        ]);

        // Assert
        expect(wrong.kind).not.toBe('created');
        expect(await made.parts.findByName('data', 'products')).toMatchObject({ body: { model: 'product', records: { p1: { title: 'Lamp' } } } });
        expect(right.kind).toBe('created');
    });

    it('should check the records of an updated seed against the new body of the model it updates with them', async () => {
        // Arrange
        const storage = createMemoryEpochStorage();
        const createdAt = '2026-12-06T00:00:00.000Z';
        const seed = (fields: object, record: object): Seed => [
            { path: 'data/products', state: partState({ id: starterId('data/products'), kind: 'data', createdAt }, { model: 'product', records: { p1: record } }) as Seed[number]['state'] },
            { path: 'model/product', state: partState({ id: starterId('models/product'), kind: 'models', createdAt }, { fields }) as Seed[number]['state'] }
        ];
        const first = parts(storage);
        await first.parts.installSeed(async () => seed({ title: { type: 'string' }, grain: { type: 'number' } }, { title: 'Lamp', grain: 3 }), { update: true });
        await first.close();
        // a restarted server reads the dataset's model from what is stored: the old body
        const made = parts(storage);

        // Act
        const updated = await made.parts.installSeed(async () => seed({ title: { type: 'string' }, grain: { type: 'string' } }, { title: 'Lamp', grain: 'fine' }), { update: true });

        // Assert
        expect(updated).toEqual({ result: 'updated', namespaces: 2 });
        expect(await made.parts.findByName('data', 'products')).toMatchObject({ body: { records: { p1: { title: 'Lamp', grain: 'fine' } } } });
    });

    it('should answer conflict to a rename that a record write overtook, and keep the record and the old name', async () => {
        // Arrange
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'product', body: MODEL });
        await made.parts.create({ kind: 'data', name: 'products', body: { model: 'product', records: { p1: { title: 'Lamp' } } } as never });
        // the write lands after the rename read the dataset, before it takes the token
        const racing: PartNode = {
            ...made.node,
            take: async (scope) => {
                const outcome = await made.node.write('owner/data/products', { id: 'racing-write', base: 1, path: '$.data.records.p2', op: 'set', value: { title: 'Desk' } });
                expect(outcome.result).toBe('applied');
                return made.node.take(scope);
            }
        };
        const renaming = new StatenetPartRepository(racing, made.namespaces, 'owner', { newId: () => 'unused', now: () => new Date() });

        // Act
        const renamed = await renaming.rename('data', 'products', 'goods');
        const again = await made.parts.rename('data', 'products', 'goods');

        // Assert: the overtaken rename wrote nothing; the next one carries the record
        expect(renamed).toEqual({ kind: 'conflict', part: { kind: 'data', name: 'products' }, currentRevision: 2 });
        expect(again.kind).toBe('renamed');
        expect(await made.parts.findByName('data', 'products')).toBeUndefined();
        expect((await made.parts.findByName('data', 'goods'))?.body).toEqual({ model: 'product', records: { p1: { title: 'Lamp' }, p2: { title: 'Desk' } } });
    });

    it('should answer conflict to a rename whose rewritten part a write overtook, and keep that write', async () => {
        // Arrange
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'product', body: MODEL });
        await made.parts.create({ kind: 'data', name: 'products', body: { model: 'product', records: {} } as never });
        const racing: PartNode = {
            ...made.node,
            take: async (scope) => {
                await made.parts.write('data', 'products', { model: 'product', records: { p1: { title: 'Lamp' } } } as never, 1);
                return made.node.take(scope);
            }
        };
        const renaming = new StatenetPartRepository(racing, made.namespaces, 'owner', { newId: () => 'unused', now: () => new Date() });

        // Act
        const renamed = await renaming.rename('models', 'product', 'item', [{ kind: 'data', name: 'products', body: { model: 'item', records: {} } as never, expectedRevision: 1 }]);

        // Assert
        expect(renamed).toEqual({ kind: 'conflict', part: { kind: 'data', name: 'products' }, currentRevision: 2 });
        expect(await made.parts.findByName('models', 'item')).toBeUndefined();
        expect(await made.parts.findByName('models', 'product')).toMatchObject({ revision: 1 });
        expect((await made.parts.findByName('data', 'products'))?.body).toEqual({ model: 'product', records: { p1: { title: 'Lamp' } } });
    });
});
