import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFileEpochStorage } from '../FileEpochStorage.js';
import { createLocalNode, createLocalOwnershipStore } from './LocalNode.js';

const closers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
});

const folder = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'local-node-'));
    closers.push(() => rm(dir, { recursive: true, force: true }));
    return dir;
};

describe('createLocalNode', () => {
    it('should order a replace of the root as one revision and land a token over a prefix as one batch', async () => {
        // Arrange
        const storage = createFileEpochStorage({ dataDir: await folder() });
        const local = createLocalNode({ storage, ownership: createLocalOwnershipStore((address) => storage.epochOf(address)) });
        closers.push(() => local.stop());

        // Act
        const written = await local.node.write('alice/model/task', { id: 'w1', path: '$', op: 'replace', value: { '@part': { id: 'p1' }, fields: {} }, base: 0 }, undefined, { subject: 'alice' });
        const device = await local.device('alice');
        const held = await device.take({ scope: [{ prefix: 'alice/', pattern: '$', addresses: ['alice/model/task', 'alice/component/home'] }] });
        held.order('alice/model/task', { id: 'w2', path: '$', op: 'replace', value: {} });
        held.order('alice/component/home', { id: 'w3', path: '$', op: 'replace', value: { '@part': { id: 'p2' } } });
        const end = await held.return();
        await (await local.node.authorityOf('alice/component/home'))?.whenDurable();

        // Assert
        expect(written).toMatchObject({ result: 'applied', revision: 1 });
        expect(end).toEqual({ result: 'returned' });
        expect((await storage.load('alice/model/task'))?.state).toEqual({});
        expect((await storage.load('alice/component/home'))?.state).toEqual({ '@part': { id: 'p2' } });
    });

    it('should take an address above the epoch it was saved under before a restart', async () => {
        // Arrange
        const dir = await folder();
        const first = createFileEpochStorage({ dataDir: dir });
        const before = createLocalNode({ storage: first, ownership: createLocalOwnershipStore((address) => first.epochOf(address)) });
        await before.node.write('alice/theme/main', { id: 'w1', path: '$', op: 'replace', value: { tokens: {} }, base: 0 }, undefined, { subject: 'alice' });
        await (await before.node.authorityOf('alice/theme/main'))?.flush();
        await before.stop();
        const second = createFileEpochStorage({ dataDir: dir });
        const after = createLocalNode({ storage: second, ownership: createLocalOwnershipStore((address) => second.epochOf(address)) });
        closers.push(() => after.stop());

        // Act
        const written = await after.node.write('alice/theme/main', { id: 'w2', path: '$', op: 'replace', value: { tokens: { a: 1 } }, base: 1 }, undefined, { subject: 'alice' });
        await (await after.node.authorityOf('alice/theme/main'))?.whenDurable();

        // Assert
        expect(written).toMatchObject({ result: 'applied', revision: 2, epoch: 2 });
    });
});
