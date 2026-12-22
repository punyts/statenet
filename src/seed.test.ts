import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { BatchSave } from '@punyts/state-sync/authority';
import { afterEach, describe, expect, it } from 'vitest';
import { createFileEpochStorage } from './FileEpochStorage.js';
import type { FileEpochStorage } from './FileEpochStorage.js';
import { createLocalNode, createLocalOwnershipStore } from './mesh/LocalNode.js';
import type { LocalNode } from './mesh/LocalNode.js';
import { BATCH_FILE } from './FileEpochStorage.js';
import { createFileByteStore } from './media/FileByteStore.js';
import { exportSeed, fileSeedSource, holdsUnder, installedSeedDirOf, installedSeedDirsOf, installSeed, readSeed, seedHashOf, SEED_DIR, SEED_OWNERS, SEED_PACKAGES, seedDirOf, seedEmbeddingsFileOf, SeedNotInstalledError, seedOf, SeedReleaseError, writeSeed } from './seed.js';
import type { Seed, SeedTarget } from './seed.js';
import { parseSeedOptions, runSeed } from './seedCli.js';

const closers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
});

const folder = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'seed-'));
    closers.push(() => rm(dir, { recursive: true, force: true }));
    return dir;
};

/** Every file under a folder, by its path with forward slashes */
const filesUnder = async (dir: string): Promise<Map<string, Buffer>> => {
    const files = new Map<string, Buffer>();
    for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) files.set(relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'), await readFile(join(entry.parentPath, entry.name)));
    }
    return files;
};

const SEED: Seed = [
    { path: 'component/shop', state: { '@part': { id: 'a1', kind: 'apps', createdAt: '2026-11-29T00:00:00.000Z' }, title: 'Shop', screens: { home: { root: { component: 'panel' } } } } },
    { path: 'data/products', state: { '@part': { id: 'd1', kind: 'data', createdAt: '2026-11-29T00:00:00.000Z' }, model: 'product', data: { records: { oak: { name: 'Oak', price: 12 }, ash: { name: 'Ash', price: 9 } } } } },
    { path: 'theme/tide', state: { '@part': { id: 't1', kind: 'themes', createdAt: '2026-11-29T00:00:00.000Z' }, color: { accent: { base: '#1f5d5b' } } } }
];

interface Node {
    readonly storage: FileEpochStorage;
    readonly local: LocalNode;
    readonly batches: BatchSave[][];
    readonly dir: string;
    target(owner: string): SeedTarget;
}

/** An owner node over a data folder, recording the batches it saves */
const nodeOver = async (dir?: string): Promise<Node> => {
    const dataDir = dir ?? (await folder());
    const files = createFileEpochStorage({ dataDir });
    const batches: BatchSave[][] = [];
    const storage: FileEpochStorage = {
        ...files,
        saveBatch: (saves) => {
            batches.push([...saves]);
            return files.saveBatch(saves);
        }
    };
    const local = createLocalNode({ storage, ownership: createLocalOwnershipStore((address) => storage.epochOf(address)) });
    closers.push(() => local.stop());
    return {
        storage,
        local,
        batches,
        dir: dataDir,
        target: (owner) => ({ owner, take: async (scope) => (await local.device(owner)).take({ scope }), holdsAnything: () => holdsUnder((prefix) => storage.addresses(prefix), owner) })
    };
};

/** Waits until a stored namespace holds state */
const stored = async (storage: FileEpochStorage, address: string): Promise<unknown> => {
    await expect.poll(async () => (await storage.load(address))?.state, { timeout: 5000 }).toBeDefined();
    return (await storage.load(address))?.state;
};

describe('installSeed', () => {
    it('should install a seed for an owner with nothing as one batch, each namespace at revision 1', async () => {
        // Arrange
        const node = await nodeOver();

        // Act
        const installed = await installSeed(SEED, node.target('2'));
        await stored(node.storage, '2/theme/tide');

        // Assert
        expect(installed).toEqual({ result: 'installed', namespaces: 3 });
        expect(node.batches.map((batch) => batch.map((save) => save.address).sort())).toEqual([['2/component/shop', '2/data/products', '2/theme/tide']]);
        for (const namespace of SEED) {
            const saved = await node.storage.load(`2/${namespace.path}`);
            expect(saved?.state, namespace.path).toEqual(namespace.state);
            expect(saved?.revision, namespace.path).toBe(1);
        }
    });

    it('should install a released part with the revision its namespace lands at in its release stamp', async () => {
        // Arrange
        const node = await nodeOver();
        const released = { path: 'model/task', state: { '@part': { id: 'm1', kind: 'models', createdAt: '2026-11-29T00:00:00.000Z' }, '@version': { version: '1.0.0', hash: 'sha256:aa' }, fields: {} } };

        // Act
        await installSeed([released], node.target('4'), { checkRelease: () => undefined });
        const state = await stored(node.storage, '4/model/task');
        const exported = await seedOf(node.storage, '4');

        // Assert
        expect(state).toEqual({ ...released.state, '@version': { version: '1.0.0', hash: 'sha256:aa', revision: 1 } });
        expect((await node.storage.load('4/model/task'))?.revision).toBe(1);
        expect(exported).toEqual([released]);
    });

    it("should leave a seed owner whose seed is unchanged alone, keeping an edit made in it, until its seed changes", async () => {
        // Arrange
        const node = await nodeOver();
        const options = { checkRelease: () => undefined, update: true };
        // installed without a hash, as before seed owners kept one: the first update compares and writes only the hash
        await installSeed(SEED, node.target('4'));
        await stored(node.storage, '4/theme/tide');
        const hashed = await installSeed(SEED, node.target('4'), options);
        await stored(node.storage, '4/seed/installed');
        const edit = await node.target('4').take([{ prefix: '4/', pattern: '$', addresses: ['4/theme/tide'] }]);
        edit.order('4/theme/tide', { id: 'edit', path: '$.color', op: 'replace', value: { accent: { base: '#000000' } } });
        await edit.return();
        await expect.poll(async () => (await node.storage.load('4/theme/tide'))?.revision, { timeout: 5000 }).toBe(2);
        const changed = [SEED[0], SEED[1], { path: 'theme/tide', state: { ...(SEED[2] as Seed[number]).state, color: { accent: { base: '#ffffff' } } } }] as Seed;

        // Act
        const unchanged = await installSeed(SEED, node.target('4'), options);
        const editKept = (await node.storage.load('4/theme/tide'))?.state;
        const updated = await installSeed(changed, node.target('4'), options);
        await expect.poll(async () => (await node.storage.load('4/theme/tide'))?.revision, { timeout: 5000 }).toBe(3);

        // Assert
        expect(hashed).toEqual({ result: 'present' });
        expect((await node.storage.load('4/seed/installed'))?.state).toEqual({ hash: seedHashOf(changed) });
        expect(unchanged).toEqual({ result: 'present' });
        expect(editKept).toEqual({ ...(SEED[2] as Seed[number]).state, color: { accent: { base: '#000000' } } });
        expect(updated).toEqual({ result: 'updated', namespaces: 1 });
        expect((await node.storage.load('4/theme/tide'))?.state).toEqual((changed[2] as Seed[number]).state);
        expect(await seedOf(node.storage, '4')).toEqual(changed);
    });

    it('should refuse a seed with a release unless a checkRelease passes it, installing nothing', async () => {
        // Arrange
        const node = await nodeOver();
        const released = { path: 'model/task', state: { '@part': { id: 'm1', kind: 'models', createdAt: '2026-11-29T00:00:00.000Z' }, '@version': { version: '1.0.0', hash: 'sha256:aa' }, fields: {} } };

        // Act
        const unchecked = installSeed([released], node.target('4'));
        const refused = installSeed([released], node.target('4'), { checkRelease: (namespace) => (namespace.path === 'model/task' ? 'has a release whose hash is not that of its content' : undefined) });

        // Assert
        await expect(unchecked).rejects.toThrow('installing it needs a checkRelease');
        await expect(refused).rejects.toThrow(SeedReleaseError);
        await expect(refused).rejects.toThrow('The seed part model/task has a release whose hash is not that of its content');
        expect(node.batches).toEqual([]);
    });

    it("should update a seed owner's changed namespaces in one batch, each release at the revision it lands at, and leave an unchanged seed alone", async () => {
        // Arrange
        const node = await nodeOver();
        const header = { id: 'm1', kind: 'models', createdAt: '2026-11-29T00:00:00.000Z' };
        const first = { path: 'model/task', state: { '@part': header, fields: {}, '@version': { version: '1.0.0', hash: 'sha256:aa' } } };
        const kept = SEED[2] as Seed[number];
        const options = { checkRelease: () => undefined, update: true };
        await installSeed([first, kept], node.target('4'), options);
        await stored(node.storage, '4/theme/tide');
        const changed = { path: 'model/task', state: { '@part': header, fields: { title: { type: 'text' } }, '@version': { version: '1.1.0', hash: 'sha256:bb' } } };

        // Act
        const updated = await installSeed([changed, kept], node.target('4'), options);
        await expect.poll(async () => (await node.storage.load('4/model/task'))?.revision, { timeout: 5000 }).toBe(2);
        const again = await installSeed([changed, kept], node.target('4'), options);
        const person = await installSeed([changed, kept], node.target('4'), { checkRelease: () => undefined });

        // Assert
        expect(updated).toEqual({ result: 'updated', namespaces: 1 });
        expect(again).toEqual({ result: 'present' });
        expect(person).toEqual({ result: 'present' });
        // one namespace changed, so the update is that one replace and the seed's new hash
        expect(node.batches.map((batch) => batch.map((save) => save.address).sort())).toEqual([
            ['4/model/task', '4/seed/installed', '4/theme/tide'],
            ['4/model/task', '4/seed/installed']
        ]);
        expect((await node.storage.load('4/model/task'))?.state).toEqual({ ...changed.state, '@version': { version: '1.1.0', hash: 'sha256:bb', revision: 2 } });
        expect((await node.storage.load('4/theme/tide'))?.revision).toBe(1);
    });

    it("should empty a seed owner's parts that a changed seed no longer holds, when the target lists them", async () => {
        // Arrange
        const node = await nodeOver();
        const dropped = { path: 'component/chat', state: { '@part': { id: 'c1', kind: 'components', createdAt: '2026-11-29T00:00:00.000Z' }, tree: {} } };
        const asset = { path: 'asset/chat', state: { '@part': { id: 'a1', kind: 'assets', createdAt: '2026-11-29T00:00:00.000Z' }, type: 'icon', taxonomy: 'ui.communication', outline: ['M4 5h16'] } };
        const options = { update: true };
        await installSeed([dropped], node.target('4'), options);
        await stored(node.storage, '4/component/chat');
        const target: SeedTarget = { ...node.target('4'), partAddresses: async () => ['4/component/chat'] };

        // Act
        const updated = await installSeed([asset], target, options);
        await expect.poll(async () => (await node.storage.load('4/component/chat'))?.revision, { timeout: 5000 }).toBe(2);

        // Assert
        // the asset is new, so the seed is installed there; the part it dropped is emptied in the same batch
        expect(updated).toEqual({ result: 'installed', namespaces: 1 });
        expect((await node.storage.load('4/component/chat'))?.state).toEqual({});
        expect((await node.storage.load('4/asset/chat'))?.state).toEqual(asset.state);
    });

    it('should never overwrite: a second install, or one over an owner that holds anything, leaves it alone', async () => {
        // Arrange
        const node = await nodeOver();
        await installSeed(SEED, node.target('2'));
        await stored(node.storage, '2/theme/tide');
        await node.local.node.write('3/model/note', { id: 'w1', path: '$', op: 'replace', value: { fields: {} }, base: 0 }, undefined, { subject: '3' });
        await (await node.local.node.authorityOf('3/model/note'))?.whenDurable();

        // Act
        const again = await installSeed(SEED, node.target('2'));
        const other = await installSeed(SEED, node.target('3'));

        // Assert
        expect(again).toEqual({ result: 'present' });
        expect(other).toEqual({ result: 'present' });
        expect(node.batches).toHaveLength(1);
        expect(await node.storage.load('3/component/shop')).toBeUndefined();
    });

    it("should fill a seed owner's kept dataset only while it is empty, and keep what the owner wrote there across updates", async () => {
        // Arrange
        const node = await nodeOver();
        const settings = { path: 'data/settings', kept: true as const, state: { '@part': { id: 's1', kind: 'data', createdAt: '2026-11-29T00:00:00.000Z' }, model: 'settings', data: { records: { site: { name: 'Magnetic' } } } } };
        const options = { update: true };
        await installSeed([settings, SEED[2] as Seed[number]], node.target('1'), options);
        await stored(node.storage, '1/data/settings');
        const written = { '@part': settings.state['@part'], model: 'settings', data: { records: { site: { name: 'Ours' } } } };
        await node.local.node.write('1/data/settings', { id: 'w1', path: '$', op: 'replace', value: written, base: 1 }, undefined, { subject: '1' });
        await (await node.local.node.authorityOf('1/data/settings'))?.whenDurable();
        const changed = { ...settings, state: { ...settings.state, data: { records: { site: { name: 'Magnetic 2' } } } } };
        const theme = { path: 'theme/tide', state: { ...(SEED[2] as Seed[number]).state, color: { accent: { base: '#000000' } } } };

        // Act
        const updated = await installSeed([changed, theme], node.target('1'), options);
        await expect.poll(async () => (await node.storage.load('1/theme/tide'))?.revision, { timeout: 5000 }).toBe(2);
        await node.local.node.write('1/data/settings', { id: 'w2', path: '$', op: 'replace', value: { ...written, data: { records: {} } }, base: 2 }, undefined, { subject: '1' });
        await (await node.local.node.authorityOf('1/data/settings'))?.whenDurable();
        const refilled = await installSeed([changed, theme], node.target('1'), options);

        // Assert
        expect(updated).toEqual({ result: 'updated', namespaces: 1 });
        expect(refilled).toEqual({ result: 'updated', namespaces: 1 });
        await expect.poll(async () => (await node.storage.load('1/data/settings'))?.state['data'], { timeout: 5000 }).toEqual({ records: { site: { name: 'Magnetic 2' } } });
    });

    it('should read and write the kept datasets of a seed folder, and refuse a kept part that is not a dataset', async () => {
        // Arrange
        const dir = await folder();
        const seed: Seed = [{ ...(SEED[1] as Seed[number]), kept: true }, SEED[2] as Seed[number]];

        // Act
        await writeSeed(dir, seed);
        const read = await readSeed(dir);
        const keptFile = await readFile(join(dir, 'kept.json'), 'utf8');
        const refused = writeSeed(await folder(), [{ ...(SEED[2] as Seed[number]), kept: true }]);

        // Assert
        expect(read).toEqual(seed);
        expect(JSON.parse(keptFile)).toEqual(['data/products']);
        await expect(refused).rejects.toThrow(/only a dataset/);
    });

    it("should leave a seed alone when one of its namespaces was written before, though emptied since", async () => {
        // Arrange
        const node = await nodeOver();
        await node.local.node.write('2/theme/tide', { id: 'w1', path: '$', op: 'replace', value: { a: 1 }, base: 0 }, undefined, { subject: '2' });
        await node.local.node.write('2/theme/tide', { id: 'w2', path: '$', op: 'replace', value: {}, base: 1 }, undefined, { subject: '2' });
        const target: SeedTarget = { owner: '2', take: async (scope) => (await node.local.device('2')).take({ scope }) };

        // Act
        const installed = await installSeed(SEED, target);

        // Assert
        expect(installed).toEqual({ result: 'present' });
        expect(await node.storage.load('2/component/shop')).toBeUndefined();
    });

    it('should refuse a seed that holds what the node derives or what people did', async () => {
        // Arrange
        const node = await nodeOver();

        // Act
        const derived = installSeed([{ path: 'system/parts', state: {} }], node.target('2'));
        const instance = installSeed([{ path: 'instance/app', state: {} }], node.target('2'));

        // Assert
        await expect(derived).rejects.toThrow('system/parts is under system, which a seed leaves out');
        await expect(instance).rejects.toThrow('instance/app is under instance, which a seed leaves out');
    });
});

describe('seed folders', () => {
    it('should export what was installed byte for byte as the seed it came from', async () => {
        // Arrange
        const seedDir = await folder();
        const exportDir = await folder();
        await writeSeed(seedDir, SEED);
        const node = await nodeOver();
        await installSeed(await readSeed(seedDir), node.target('2'));
        await stored(node.storage, '2/theme/tide');

        // Act
        const count = await exportSeed(node.storage, '2', exportDir);

        // Assert
        expect(count).toBe(3);
        expect(await filesUnder(exportDir)).toEqual(await filesUnder(seedDir));
        expect([...(await filesUnder(seedDir)).keys()].sort()).toEqual(['component/shop.json', 'data/products.json', 'theme/tide.json']);
    });

    it('should keep the key order of the state, integer-like keys aside, with two spaces and a closing newline', async () => {
        // Arrange
        const dir = await folder();

        // Act
        await writeSeed(dir, [{ path: 'model/z', state: { zeta: 1, alpha: { b: 2, a: 1 } } }]);
        const text = await readFile(join(dir, 'model', 'z.json'), 'utf8');

        // Assert
        expect(text).toBe('{\n  "zeta": 1,\n  "alpha": {\n    "b": 2,\n    "a": 1\n  }\n}\n');
        expect(await readSeed(dir)).toEqual([{ path: 'model/z', state: { zeta: 1, alpha: { b: 2, a: 1 } } }]);
    });

    it("should leave out the part index, people's instances and emptied namespaces from an export", async () => {
        // Arrange
        const node = await nodeOver();
        const write = async (address: string, value: object): Promise<void> => {
            await node.local.node.write(address, { id: `w-${address}`, path: '$', op: 'replace', value: value as never, base: 0 }, undefined, { subject: '2' });
            await (await node.local.node.authorityOf(address))?.whenDurable();
        };
        await write('2/system/parts', { p1: { kind: 'apps' } });
        await write('2/instance/app', { route: {} });
        await write('2/model/gone', {});
        await write('2/model/task', { fields: {} });
        await write('20/model/other', { fields: {} });

        // Act
        const seed = await seedOf(node.storage, '2');

        // Assert
        expect(seed).toEqual([{ path: 'model/task', state: { fields: {} } }]);
    });

    it('should read a seed folder that is not there as an empty seed, and refuse a file outside its paths', async () => {
        // Arrange
        const dir = await folder();
        await writeFile(join(dir, 'loose.json'), '{}');

        // Act
        const missing = await readSeed(join(dir, 'nothing'));
        const loose = readSeed(dir);

        // Assert
        expect(missing).toEqual([]);
        await expect(loose).rejects.toThrow('loose is not a path a seed can hold');
    });

    it('should ship the seed owners in the reserved range, each folder under seed/', () => {
        // Assert
        expect(SEED_OWNERS).toEqual({ system: '1', demo: '2', showcase: '3', library: '4', themes: '5', universal: '6', icons: '7', images: '8' });
        expect(seedDirOf('2')).toBe(join(SEED_DIR, '2'));
    });

    it('should install the universal org from its package and the folder here, and every other owner from one folder', () => {
        // Act
        const universal = installedSeedDirsOf(SEED_OWNERS.universal);
        const images = installedSeedDirsOf(SEED_OWNERS.images);

        // Assert
        expect(universal).toEqual([seedDirOf(SEED_OWNERS.universal), join(SEED_DIR, SEED_OWNERS.universal)]);
        expect(images).toEqual([installedSeedDirOf(SEED_OWNERS.images)]);
        expect(installedSeedDirsOf(SEED_OWNERS.library)).toEqual([join(SEED_DIR, SEED_OWNERS.library)]);
    });

    it('should find the seed a library ships in its package, with its vectors beside it', () => {
        // Act
        const showcase = seedDirOf(SEED_OWNERS.showcase);
        const shapes = seedDirOf(SEED_OWNERS.universal);

        // Assert
        expect(SEED_PACKAGES).toEqual({ '3': '@punyts/stateui-components', '6': '@punyts/stateui-2d' });
        expect([basename(dirname(showcase)), basename(showcase)]).toEqual(['stateui-components', 'seed']);
        expect([basename(dirname(shapes)), basename(shapes)]).toEqual(['stateui-2d', 'seed']);
        expect(seedEmbeddingsFileOf(SEED_OWNERS.showcase)).toBe(join(dirname(showcase), 'seed.embeddings.json'));
        expect(seedEmbeddingsFileOf(SEED_OWNERS.library)).toBe(join(SEED_DIR, '4.embeddings.json'));
        expect(existsSync(join(showcase, 'component')) && existsSync(join(shapes, 'component'))).toBe(true);
    });
});

describe('statenet seed export', () => {
    it('should read the owner, the folder and the data folder, a flag winning over the environment', () => {
        // Act
        const parsed = parseSeedOptions(['export', '2', 'out', '--data-dir', 'state'], { STATENET_DATA_DIR: 'elsewhere' });
        const fromEnv = parseSeedOptions(['export', '2', 'out'], { STATENET_DATA_DIR: 'elsewhere' });

        // Assert
        expect(parsed).toMatchObject({ command: 'export', owner: '2', dir: join(process.cwd(), 'out'), dataDir: join(process.cwd(), 'state') });
        expect(fromEnv).toMatchObject({ dataDir: join(process.cwd(), 'elsewhere') });
        expect(parseSeedOptions(['--help'], {})).toEqual({ command: 'help' });
    });

    it('should refuse a command it does not know, a missing folder and an owner with a slash or a dot', () => {
        // Assert
        expect(() => parseSeedOptions(['import', '2', 'out'], {})).toThrow('Unknown seed command: import');
        expect(() => parseSeedOptions(['export', '2'], {})).toThrow('seed export takes an owner and a folder');
        expect(() => parseSeedOptions(['export', '2/x', 'out'], {})).toThrow('Invalid owner: 2/x');
        expect(() => parseSeedOptions(['export', '2.x', 'out'], {})).toThrow('Invalid owner: 2.x');
    });

    it("should export an owner from a running statenet's data folder", async () => {
        // Arrange
        const node = await nodeOver();
        await installSeed(SEED, node.target('2'));
        await stored(node.storage, '2/theme/tide');
        const out = join(await folder(), 'seed');
        const written: string[] = [];

        // Act
        const code = await runSeed(['export', '2', out, '--data-dir', node.dir], {}, (text) => written.push(text), (text) => written.push(text));

        // Assert
        expect(code).toBe(0);
        expect(written).toEqual([`Exported 3 namespaces of 2 to ${out}\n`]);
        expect(await readSeed(out)).toEqual(SEED);
        expect(await seedOf(fileSeedSource(node.dir), '2')).toEqual(SEED);
    });

    it("should read a dotted part name from a data folder as one step, so it writes and reads back as <key>/<name>", async () => {
        // Arrange
        const node = await nodeOver();
        const dotted = [{ path: 'model/common.party.person', state: { '@part': { id: 'p1', kind: 'models' } } }];
        await installSeed(dotted, node.target('2'));
        await stored(node.storage, '2/model/common.party.person');
        const out = join(await folder(), 'seed');

        // Act
        const seed = await seedOf(fileSeedSource(node.dir), '2');
        await writeSeed(out, seed);

        // Assert
        expect(seed.map((namespace) => namespace.path)).toEqual(['model/common.party.person']);
        expect(await readSeed(out)).toEqual(seed);
    });

    it('should answer a usage error with the help and exit code 2', async () => {
        // Arrange
        const errors: string[] = [];

        // Act
        const code = await runSeed(['export'], {}, () => undefined, (text) => errors.push(text));

        // Assert
        expect(code).toBe(2);
        expect(errors.join('')).toContain('Usage: statenet seed export <owner> <dir>');
    });
});


describe('seed checks', () => {
    it('should discard the token when an order throws half way, so nothing of the seed lands', async () => {
        // Arrange
        const node = await nodeOver();
        let ordered = 0;
        const target: SeedTarget = {
            owner: '2',
            take: async (scope) => {
                const held = await (await node.local.device('2')).take({ scope });
                return new Proxy(held, {
                    get: (token, key) => {
                        if (key === 'order') {
                            return (address: string, change: never) => {
                                if (++ordered === 2) throw new Error('the token ended');
                                return token.order(address, change);
                            };
                        }
                        const value: unknown = Reflect.get(token, key);
                        return typeof value === 'function' ? value.bind(token) : value;
                    }
                });
            }
        };

        // Act
        const installed = installSeed(SEED, target);

        // Assert
        await expect(installed).rejects.toThrow(SeedNotInstalledError);
        await new Promise((done) => setTimeout(done, 100));
        expect(node.batches).toEqual([]);
        expect(await node.storage.load('2/component/shop')).toBeUndefined();
    });

    it("should leave keys other than the parts' out of an export, strip the release stamp's revision, and refuse a root server or runtime key", async () => {
        // Arrange
        const node = await nodeOver();
        const write = async (address: string, value: object): Promise<void> => {
            await node.local.node.write(address, { id: `w-${address}`, path: '$', op: 'replace', value: value as never, base: 0 }, undefined, { subject: address.split('/')[0] as string });
            await (await node.local.node.authorityOf(address))?.whenDurable();
        };
        await write('2/model/task', { '@part': { id: 'm1', kind: 'models', createdAt: 'x' }, '@version': { version: '1.2.0', hash: 'sha256:aa', revision: 7 }, fields: {} });
        await write('2/notes/loose', { a: 1 });

        // Act
        const seed = await seedOf(node.storage, '2');
        const refused = seedOf({ addresses: async () => ['3/model/secret'], load: async () => ({ state: { server: { key: 'k' } } }) }, '3');

        // Assert
        expect(seed).toEqual([{ path: 'model/task', state: { '@part': { id: 'm1', kind: 'models', createdAt: 'x' }, '@version': { version: '1.2.0', hash: 'sha256:aa' }, fields: {} } }]);
        await expect(refused).rejects.toThrow('model/secret holds the root key server, which a seed never holds');
    });

    it("should refuse to install or read a namespace with a root runtime key, a release stamp's revision, an empty dotted step or a key that is not a part's", async () => {
        // Arrange
        const node = await nodeOver();
        const dir = await folder();
        await mkdir(join(dir, 'model'), { recursive: true });
        await writeFile(join(dir, 'model', 'task.json'), '{ "@version": { "version": "1.0.0", "hash": "sha256:aa", "revision": 3 } }');

        // Act
        const runtime = installSeed([{ path: 'component/app', state: { runtime: {} } }], node.target('2'));
        const dotted = installSeed([{ path: 'component/a..b', state: {} }], node.target('2'));
        const loose = installSeed([{ path: 'notes/a', state: {} }], node.target('2'));
        const stamped = readSeed(dir);

        // Assert
        await expect(runtime).rejects.toThrow('component/app holds the root key runtime');
        await expect(dotted).rejects.toThrow('component/a..b is not a path a seed can hold');
        await expect(loose).rejects.toThrow('notes/a is under notes, which is not a key a seed holds');
        await expect(stamped).rejects.toThrow('model/task holds @version.revision, a revision of the statenet it came from');
        await expect(installSeed([{ path: 'model/task', state: { '@version': '1.0.0' } }], node.target('2'))).rejects.toThrow("model/task holds a @version that is not a release's");
    });

    it('should refuse to export an owner that holds nothing unless an empty seed is allowed', async () => {
        // Arrange
        const node = await nodeOver();
        const out = join(await folder(), 'seed');

        // Act
        const refused = exportSeed(node.storage, '9', out);
        await expect(refused).rejects.toThrow('The owner 9 holds nothing to export');
        const allowed = await exportSeed(node.storage, '9', out, { allowEmpty: true });

        // Assert
        expect(allowed).toBe(0);
        expect(await readdir(out)).toEqual([]);
    });

    it('should refuse a seed folder that is or holds the working folder or a protected one, and leave no temporary folder', async () => {
        // Arrange
        const parent = await folder();
        const dataDir = join(parent, 'data');
        const out = join(parent, 'out');
        await writeSeed(out, SEED);

        // Act
        const outcomes = await Promise.allSettled([writeSeed(parent, SEED, { protect: [dataDir] }), writeSeed(dataDir, SEED, { protect: [dataDir] }), writeSeed(resolve(process.cwd(), '..'), SEED)]);
        await writeSeed(out, SEED.slice(0, 1));

        // Assert
        expect(outcomes.map((outcome) => (outcome.status === 'rejected' ? String(outcome.reason) : 'written'))).toEqual(outcomes.map(() => expect.stringContaining('is or holds')));
        expect((await readSeed(out)).map((namespace) => namespace.path)).toEqual(['component/shop']);
        expect((await readdir(parent)).sort()).toEqual(['out']);
    });

    it('should read a data folder once a batch being written there is done, and refuse while one stays', async () => {
        // Arrange
        const node = await nodeOver();
        await installSeed(SEED, node.target('2'));
        await stored(node.storage, '2/theme/tide');
        const batch = join(node.dir, BATCH_FILE);
        await writeFile(batch, '[]');
        setTimeout(() => void rm(batch, { force: true }), 200);

        // Act
        const after = await seedOf(fileSeedSource(node.dir), '2');
        await writeFile(batch, '[]');
        const refused = seedOf(fileSeedSource(node.dir), '2');

        // Assert
        expect(after).toEqual(SEED);
        await expect(refused).rejects.toThrow('is writing a batch');
    });

    it('should export through the built statenet command', async () => {
        // Arrange
        const node = await nodeOver();
        await installSeed(SEED, node.target('2'));
        await stored(node.storage, '2/theme/tide');
        const out = join(await folder(), 'seed');
        const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
        const run = promisify(execFile);

        // Act
        const { stdout } = await run(process.execPath, [cli, 'seed', 'export', '2', out, '--data-dir', node.dir]);
        const empty = run(process.execPath, [cli, 'seed', 'export', '9', out, '--data-dir', node.dir]);

        // Assert
        expect(stdout).toBe(`Exported 3 namespaces of 2 to ${out}\n`);
        expect(await readSeed(out)).toEqual(SEED);
        await expect(empty).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('holds nothing to export') });
    });
});

describe('seed bytes', () => {
    it("should export the owner's byte references as their bytes from the byte store named, and refuse such a seed without one", async () => {
        // Arrange
        const node = await nodeOver();
        const data = new Uint8Array(3000).map((_, index) => index % 251);
        const bytesDir = await folder();
        const put = await createFileByteStore(bytesDir).put('5', data, data.length);
        const hash = put.kind === 'stored' ? put.hash : '';
        await installSeed([{ path: 'data/media', state: { records: { r1: { clip: { type: 'model/gltf-binary', codec: '', size: data.length, segments: { s0: { at: 0, bytes: { '@bytes': hash, size: data.length } } } } } } } }], node.target('5'));
        await stored(node.storage, '5/data/media');
        const out = join(await folder(), 'seed');
        const errors: string[] = [];

        // Act
        const refused = await runSeed(['export', '5', join(await folder(), 'none'), '--data-dir', node.dir], {}, () => undefined, (text) => errors.push(text));
        const code = await runSeed(['export', '5', out, '--data-dir', node.dir, '--bytes-dir', bytesDir], {}, () => undefined, () => undefined);

        // Assert
        expect(refused).toBe(1);
        expect(errors.join('')).toContain('holds byte references');
        expect(code).toBe(0);
        const [media] = await readSeed(out);
        expect((media?.state as { records: { r1: { clip: { segments: { s0: { bytes: unknown } } } } } }).records.r1.clip.segments.s0.bytes).toBe(Buffer.from(data).toString('base64url'));
    });
});
