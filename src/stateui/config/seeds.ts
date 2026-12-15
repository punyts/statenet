import { report } from '@punyts/core';
import { installedSeedDirOf, readSeed, SEED_OWNERS, seedDirOf } from '../../index.js';
import type { Seed, SeedInstall, SeedNamespace } from '../../index.js';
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

/** The names of the shapes org's showcase apps start with this (stateui-mcp `scripts/shapes/showcase.mjs`) */
export const SHAPE_SHOWCASE_PREFIX = 'shape-showcase-';

/**
 * The shapes showcase as starters (docs/design/library-seeds.md): the shapes org's showcase apps and the themes they
 * switch between (a diagram scheme each, docs/design/shape-colour-slots.md), and a link to the shapes org's release of
 * every shape they draw, at the starter id and name the shape has there. A shape that draws
 * another is followed, so every name the apps compose is there
 */
export async function shapeStarters(dir: string = seedDirOf(SEED_OWNERS.shapes)): Promise<Seed> {
    const seed = await readSeed(dir);
    const byName = new Map(seed.map((namespace) => [namespace.path.split('/')[1] as string, namespace]));
    const showcase = (kind: string) => (namespace: SeedNamespace): boolean => headerOf(namespace)?.kind === kind && (namespace.path.split('/')[1] as string).startsWith(SHAPE_SHOWCASE_PREFIX);
    const apps = seed.filter(showcase('apps'));
    const themes = seed.filter(showcase('themes'));
    const links = new Map<string, SeedNamespace>();
    const visit = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(visit);
        if (typeof value !== 'object' || value === null) return;
        for (const [key, child] of Object.entries(value)) {
            if (key === 'component' && typeof child === 'string') link(child);
            else visit(child);
        }
    };
    const link = (name: string): void => {
        const shape = byName.get(name);
        const header = shape === undefined ? undefined : headerOf(shape);
        if (shape === undefined || header?.kind !== 'components' || links.has(name)) return;
        const stamp = shape.state['@version'];
        const version = typeof stamp === 'object' && stamp !== null && !Array.isArray(stamp) ? stamp['version'] : undefined;
        if (typeof version !== 'string') throw new Error(`The shape ${name} has no release to link`);
        links.set(name, { path: shape.path, state: { '@part': shape.state['@part'] as SeedNamespace['state'][string], '@link': { owner: SHAPES_OWNER_ID, id: header.id, name, range: `^${version}` } } });
        visit(shape.state['tree']);
    };
    apps.forEach((app) => visit(app.state));
    return [...apps, ...themes, ...links.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function headerOf(namespace: SeedNamespace): { kind: string; id: string } | undefined {
    const header = namespace.state['@part'];
    if (typeof header !== 'object' || header === null || Array.isArray(header)) return undefined;
    return typeof header['kind'] === 'string' && typeof header['id'] === 'string' ? { kind: header['kind'], id: header['id'] } : undefined;
}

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
    readonly report: UseCaseReport;
    /** The seed folders to install, in order; the package's `STARTER_SEEDS` by default */
    readonly seedDirs?: readonly string[];
    /**
     * The owner is the seeds' own (a seed owner: 2, 3 or 4, never a person's or an org's): a seed that changed since it
     * was installed replaces the namespaces that differ, as one batch
     */
    readonly seedOwner?: boolean;
    /**
     * Whether a person's workspace gets copies of the shapes showcase apps (`shapeStarters`); true by default. The edge
     * gives none: it opens the shapes org's own apps to every person
     */
    readonly shapeShowcase?: boolean;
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
 * Installs seeds (docs/design/statenet-seed.md, "Seeds"), the starter seeds and the shapes showcase starters by default, in an owner with no part at
 * all: the folders read as one seed only then, and installed through the owner's node as one batch, so a start cut
 * short never leaves half of them. Deleting a starter keeps it deleted while anything else is there. Byte values the
 * seeds carry as text become references in the owner's byte tier as they land. A seed owner (`seedOwner`) is brought up to its seed
 * instead: what differs is replaced. A seed that is not valid is reported as an error and installs nothing, and the
 * owner opens without it. True when it installed or updated
 */
export async function installStarters(options: InstallStartersOptions): Promise<boolean> {
    const installed = await installSeedOf(options, async () => seedsOf(options.seedDirs ?? STARTER_SEEDS.map(seedDirOf)), options.seedOwner === true ? { update: true } : {});
    // a person's workspace also gets the shapes showcase, beside whatever it holds, unless one of those parts was written
    const shapes = options.seedDirs === undefined && options.shapeShowcase !== false ? await installSeedOf(options, () => (shapeStartersRead ??= shapeStarters()), { alongside: true }, SHAPES_INSTALLED) : false;
    return installed || shapes;
}

/** What is logged when the shapes showcase starters land in a workspace */
export const SHAPES_INSTALLED = 'Installed the shapes showcase in the workspace';

/** The shapes starters, read once a process: every workspace that opens asks for them */
let shapeStartersRead: Promise<Seed> | undefined;

/** Installs one seed through the parts, reporting a seed that is not valid and installing nothing of it. True when it installed or updated */
async function installSeedOf(options: InstallStartersOptions, read: () => Promise<Seed>, install: SeedInstallOptions, said = 'Installed seeds in the new workspace'): Promise<boolean> {
    let installed: SeedInstall;
    try {
        installed = await options.parts.installSeed(async () => {
            try {
                return await read();
            } catch (error) {
                throw new SeedPartError(error instanceof Error ? error.message : String(error));
            }
        }, install);
    } catch (error) {
        if (!(error instanceof SeedPartError)) throw error;
        report.error('A seed was not installed, and the owner opens without it: %s', [error.message]);
        return false;
    }
    if (installed.result === 'present') return false;
    if (installed.result === 'updated') options.report.info('Updated a seed owner to its seed', { namespaces: String(installed.namespaces) });
    else options.report.info(said, { namespaces: String(installed.namespaces) });
    return true;
}

/** What `installSeedOwners` installs through: a server's services that order their own namespaces */
export interface SeedOwnerServices {
    readonly installSeedOwner?: (ownerId: string, load: () => Promise<Seed>) => Promise<SeedInstall>;
}

/**
 * Installs the seed owners of `SEED_OWNER_IDS` (the library, the theme org) into a server's storage, as Magnetic installs its seed
 * owners: the seed's namespaces at the seed owner's own addresses, not copies in the server's owner; an owner installed
 * before gets what changed in its seed replaced. Services without `installSeedOwner` (a server on a statenet) install none. `owners` pairs each owner's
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
        if (await installStarters({ parts, report, seedDirs: [dir], seedOwner: true })) any = true;
    }
    return any;
}
