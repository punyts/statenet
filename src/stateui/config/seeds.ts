import { report } from '@punyts/core';
import { installedSeedDirOf, installSeedStreams, readSeed, readSeedStreams, SEED_OWNERS, seedDirOf } from '../../index.js';
import type { Seed, SeedInstall, SeedStream, StreamStore } from '../../index.js';
import { ICONS_OWNER_ID, IMAGES_OWNER_ID, LIBRARY_OWNER_ID, SCENE_OWNER_ID, SHAPES_OWNER_ID, THEMES_OWNER_ID } from './workspaceServices.js';
import { SeedPartError } from '../domain/starterId.js';
import type { SeedInstallOptions } from '../domain/starterId.js';
import type { UiPartRepository } from '../application/ports/UiPartRepository.js';
import type { UseCaseReport } from '../application/ports/UseCaseReport.js';

/** The name of the component showcase's app */
export const SHOWCASE_APP = 'component-showcase';

/**
 * The seeds every new owner of a stateui-mcp or a Magnetic person's own space starts with, as copies in its own tree:
 * the component showcase (owner 3) and the demo apps (owner 2)
 */
export const STARTER_SEEDS: readonly string[] = Object.freeze([SEED_OWNERS.showcase, SEED_OWNERS.demo]);

/** The seed owners a stateui-mcp server installs beside its own owner (the library, the theme org, the shapes org, the icons org, the images org, the scene org): the owner's id and the seed it holds */
export const SEED_OWNER_IDS: ReadonlyArray<readonly [string, string]> = Object.freeze([
    [LIBRARY_OWNER_ID, SEED_OWNERS.library] as const,
    [THEMES_OWNER_ID, SEED_OWNERS.themes] as const,
    [SHAPES_OWNER_ID, SEED_OWNERS.shapes] as const,
    [ICONS_OWNER_ID, SEED_OWNERS.icons] as const,
    [IMAGES_OWNER_ID, SEED_OWNERS.images] as const,
    [SCENE_OWNER_ID, SEED_OWNERS.scene] as const
]);

/**
 * A part storage that installs seeds through the owner's node, reading the seed only for an owner with no part, or on
 * every call for a seed's own owner (`update`)
 */
export interface SeedParts extends Pick<UiPartRepository, 'findByName'> {
    installSeed(load: () => Promise<Seed>, options?: SeedInstallOptions): Promise<SeedInstall>;
}

export interface InstallStartersOptions {
    readonly parts: SeedParts;
    /**
     * The owner's stream store and its name there: the streams the seeds carry (`streams/<hash>`, the bytes of the
     * showcase's stream records) are stored before the seeds' namespaces land
     */
    readonly streams: { readonly store: StreamStore; readonly owner: string };
    readonly report: UseCaseReport;
    /** The seed folders to install, in order; the package's `STARTER_SEEDS` by default */
    readonly seedDirs?: readonly string[];
    /**
     * The owner is the seeds' own (a seed owner: 2, 3 or 4, never a person's or an org's): a seed that changed since it
     * was installed replaces the namespaces that differ, as one batch
     */
    readonly seedOwner?: boolean;
}

/** The streams of several seed folders as one, each hash once */
export async function seedStreamsOf(dirs: readonly string[]): Promise<SeedStream[]> {
    const merged = new Map<string, SeedStream>();
    for (const dir of dirs) for (const stream of await readSeedStreams(dir)) merged.set(stream.hash, stream);
    return [...merged.values()];
}

/** The seeds of several folders as one, refusing two that hold the same namespace */
export async function seedsOf(dirs: readonly string[]): Promise<Seed> {
    const merged = new Map<string, Seed[number]>();
    for (const dir of dirs) {
        for (const namespace of await readSeed(dir)) {
            if (merged.has(namespace.path)) throw new Error(`Two seeds hold ${namespace.path}`);
            merged.set(namespace.path, namespace);
        }
    }
    return [...merged.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * Installs seeds (docs/design/statenet-seed.md, "Seeds"), the starter seeds by default, in an owner with no part at
 * all: the folders read as one seed only then, and installed through the owner's node as one batch, so a start cut
 * short never leaves half of them. Deleting a starter keeps it deleted while anything else is there. The streams the
 * seeds carry are stored in the owner's stream store first, so no record lands without its bytes. A seed owner (`seedOwner`) is brought up to its seed
 * instead: what differs is replaced. A seed that is not valid is reported as an error and installs nothing, and the
 * owner opens without it. True when it installed or updated
 */
export async function installStarters(options: InstallStartersOptions): Promise<boolean> {
    const dirs = options.seedDirs ?? STARTER_SEEDS.map(seedDirOf);
    let installed: SeedInstall;
    try {
        installed = await options.parts.installSeed(async () => {
            try {
                const seed = await seedsOf(dirs);
                await installSeedStreams(options.streams.store, options.streams.owner, await seedStreamsOf(dirs));
                return seed;
            } catch (error) {
                throw new SeedPartError(error instanceof Error ? error.message : String(error));
            }
        }, options.seedOwner === true ? { update: true } : {});
    } catch (error) {
        if (!(error instanceof SeedPartError)) throw error;
        report.error('A seed was not installed, and the owner opens without it: %s', [error.message]);
        return false;
    }
    if (installed.result === 'present') return false;
    if (installed.result === 'updated') options.report.info('Updated a seed owner to its seed', { namespaces: String(installed.namespaces) });
    else options.report.info('Installed seeds in the new workspace', { namespaces: String(installed.namespaces) });
    return true;
}

/** What `installSeedOwners` installs through: a server's services that order their own namespaces */
export interface SeedOwnerServices {
    readonly installSeedOwner?: (ownerId: string, load: () => Promise<Seed>) => Promise<SeedInstall>;
}

/**
 * Installs the seed owners of `SEED_OWNER_IDS` (the library, the theme org) into a server's storage, as Magnetic installs its seed
 * owners: the seed's namespaces at the seed owner's own addresses, not copies in the server's owner; an owner installed
 * before gets what changed in its seed replaced. A seed owner's seed carries no streams: one that does is reported and
 * left out, as the server keeps no stream store for that owner, and the server starts without it. Services without `installSeedOwner` (a server on a statenet) install none. `owners` pairs each owner's
 * id with its seed folder. True when any installed
 */
export async function installSeedOwners(
    services: SeedOwnerServices,
    report: UseCaseReport,
    owners: ReadonlyArray<readonly [string, string]> = SEED_OWNER_IDS.map(([ownerId, owner]) => [ownerId, installedSeedDirOf(owner)] as const)
): Promise<boolean> {
    const install = services.installSeedOwner;
    if (install === undefined) return false;
    let any = false;
    for (const [ownerId, dir] of owners) {
        // installSeedOwner installs as the seed's own owner (update)
        const parts: SeedParts = { installSeed: (load) => install(ownerId, load), findByName: async () => undefined };
        if ((await readSeedStreams(dir)).length > 0) {
            report.info('A seed owner carries streams, which a seed owner may not; it is left out', { owner: ownerId });
            continue;
        }
        const none: StreamStore = {
            put: () => Promise.reject(new Error('A seed owner keeps no streams')),
            stat: async () => undefined,
            open: async () => undefined,
            remove: async () => false,
            list: async () => [],
            cleanUp: async () => 0
        };
        if (await installStarters({ parts, streams: { store: none, owner: ownerId }, report, seedDirs: [dir], seedOwner: true })) any = true;
    }
    return any;
}
