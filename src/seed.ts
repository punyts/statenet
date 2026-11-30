import { randomUUID } from "node:crypto";
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { report } from "@punyts/core";
import type { HeldToken, JsonValue, TokenScope } from "@punyts/state-sync";
import { BATCH_FILE } from "./FileEpochStorage.js";

/** The category of the seeds' reports: owners, paths and counts, never values */
const CATEGORY = "statenet.seed";

/**
 * The seed owners (docs/design/statenet-seed.md, "Seeds"): numbers 1 to 99 of the reserved range below
 * `RESERVED_OWNERS`, which no person or org is given. An edge keeps its own owners from 100 up (Magnetic's pages are 100)
 */
export const SEED_OWNERS = Object.freeze({ system: "1", demo: "2", showcase: "3" });

/** Owners below this number are the statenet's own: seed owners and those an edge keeps for itself */
export const RESERVED_OWNERS = 1_000_000_000;

/** The keys of an owner's tree a seed leaves out: what the node derives (`system`) and what people did (`instance`) */
export const SEED_LEFT_OUT: readonly string[] = Object.freeze(["system", "instance"]);

/**
 * The keys of an owner's tree a seed holds: the parts' first-layer keys (docs/design/statenet-patterns.md,
 * "First-layer keys"). An export leaves out every other key; a seed folder that holds another is refused
 */
export const SEED_KEYS: readonly string[] = Object.freeze(["component", "model", "logic", "reference", "lens", "theme", "locale", "icon", "data"]);

/** Root keys a seed's namespace never holds: what stays on the authority (`server`) and what never syncs (`runtime`) */
const REFUSED_ROOT_KEYS: readonly string[] = Object.freeze(["server", "runtime"]);

/** The key a release stamps on a part (stateui-app's `VERSION_KEY`): a revision of the statenet it was cut in, which an export strips */
export const SEED_VERSION_KEY = "@version";

/** A namespace's file in a seed folder: `<key>/<name>.json` */
const FILE_SUFFIX = ".json";

/** A step of a path in a seed: a safe file or folder name on every platform, without dots */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,199}$/;

type JsonObject = { [key: string]: JsonValue };

/** One namespace of a seed: its address under the owner (`component/tide-store`) and its state */
export interface SeedNamespace {
    readonly path: string;
    readonly state: JsonObject;
}

/** An owner's state as a snapshot of its namespaces, sorted by path */
export type Seed = readonly SeedNamespace[];

/** The folder the statenet package ships its seeds in */
export const SEED_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "seed");

/** The folder of a seed owner's snapshot in the package: `seed/<owner>` */
export const seedDirOf = (owner: string): string => join(SEED_DIR, owner);

const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a path under an owner can be a seed's: safe steps, under a key a seed holds */
const seedPathProblem = (path: string): string | undefined => {
    const steps = path.split("/");
    if (steps.length < 2 || steps.some((step) => !SEGMENT.test(step))) return `${path} is not a path a seed can hold`;
    if (SEED_LEFT_OUT.includes(steps[0] as string)) return `${path} is under ${steps[0]}, which a seed leaves out`;
    if (!SEED_KEYS.includes(steps[0] as string)) return `${path} is under ${steps[0]}, which is not a key a seed holds`;
    return undefined;
};

/** Whether a namespace's state can be a seed's: no root key that stays on the authority or never syncs, no release stamp */
const seedStateProblem = (path: string, state: JsonObject): string | undefined => {
    const refused = REFUSED_ROOT_KEYS.find((key) => Object.hasOwn(state, key));
    if (refused !== undefined) return `${path} holds the root key ${refused}, which a seed never holds`;
    if (Object.hasOwn(state, SEED_VERSION_KEY)) return `${path} holds ${SEED_VERSION_KEY}, a release of the statenet it came from`;
    return undefined;
};

/** The first problem of a seed's namespace: its path, then its state; undefined when a seed may hold it */
export const seedNamespaceProblem = (namespace: SeedNamespace): string | undefined => seedPathProblem(namespace.path) ?? seedStateProblem(namespace.path, namespace.state);

const byPath = (a: SeedNamespace, b: SeedNamespace): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** A namespace's file as a seed keeps it: JSON with two spaces and a closing newline, keys in the order the state has them */
export const seedFileText = (state: JsonObject): string => `${JSON.stringify(state, null, 2)}\n`;

/** Reads a seed folder: every `.json` file under it is a namespace at its path. A folder that is not there is an empty seed */
export const readSeed = async (dir: string): Promise<Seed> => {
    let entries;
    try {
        entries = await readdir(dir, { recursive: true, withFileTypes: true });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
    }
    const seed: SeedNamespace[] = [];
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(FILE_SUFFIX)) continue;
        const file = join(entry.parentPath, entry.name);
        const path = relative(dir, file).split(sep).join("/").slice(0, -FILE_SUFFIX.length);
        const problem = seedPathProblem(path);
        if (problem !== undefined) throw new Error(`The seed in ${dir}: ${problem}`);
        const state: unknown = JSON.parse(await readFile(file, "utf8"));
        if (!isObject(state)) throw new Error(`The seed in ${dir}: ${path} is not a JSON object`);
        const stateProblem = seedStateProblem(path, state);
        if (stateProblem !== undefined) throw new Error(`The seed in ${dir}: ${stateProblem}`);
        seed.push({ path, state });
    }
    return seed.sort(byPath);
};

/** Whether `dir` is `other` or a folder above it (letter case aside on Windows) */
const holdsFolder = (dir: string, other: string): boolean => {
    const fold = (path: string): string => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
    const below = relative(fold(dir), fold(other));
    return below === "" || (!below.startsWith("..") && !isAbsolute(below));
};

export interface WriteSeedOptions {
    /**
     * Folders the seed folder must not be or hold, since writing it replaces it whole, besides the working folder: a
     * statenet's data folder when one is exported from
     */
    readonly protect?: readonly string[];
}

/**
 * Writes a seed to a folder, replacing what was there: one file per namespace (`seedFileText`), written to
 * `<dir>.tmp` first and renamed into place, so a write cut short leaves the old folder whole. Refuses a folder that is
 * or holds the working folder or a protected one, and the root of a drive
 */
export const writeSeed = async (dir: string, seed: Seed, options: WriteSeedOptions = {}): Promise<void> => {
    for (const namespace of seed) {
        const problem = seedNamespaceProblem(namespace);
        if (problem !== undefined) throw new Error(problem);
    }
    const target = resolve(dir);
    if (dirname(target) === target) throw new Error(`A seed is not written to the root of a drive: ${target}`);
    const kept = [process.cwd(), ...(options.protect ?? [])].find((other) => holdsFolder(target, other));
    if (kept !== undefined) throw new Error(`Writing a seed replaces its folder, and ${target} is or holds ${resolve(kept)}`);
    const temporary = `${target}.tmp`;
    await rm(temporary, { recursive: true, force: true });
    await mkdir(temporary, { recursive: true });
    for (const namespace of [...seed].sort(byPath)) {
        const file = join(temporary, ...namespace.path.split("/")) + FILE_SUFFIX;
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, seedFileText(namespace.state), "utf8");
    }
    await rm(target, { recursive: true, force: true });
    await rename(temporary, target);
};

/** Where a seed is exported from: the addresses saved under a prefix, and what each holds */
export interface SeedSource {
    addresses(prefix: string): Promise<readonly string[]>;
    load(address: string): Promise<{ readonly state: { [key: string]: JsonValue } } | undefined>;
    /**
     * Runs `read` over one consistent view of what is saved under a prefix (a database's one transaction), so an
     * export never mixes namespaces from before and after a batch. Without it the source is read as it is
     */
    snapshot?<T>(prefix: string, read: (source: SeedSource) => Promise<T>): Promise<T>;
}

const seedFrom = async (source: SeedSource, owner: string): Promise<Seed> => {
    const prefix = `${owner}/`;
    const seed: SeedNamespace[] = [];
    const skipped: string[] = [];
    for (const address of await source.addresses(prefix)) {
        if (!address.startsWith(prefix)) continue;
        const path = address.slice(prefix.length);
        const key = path.split("/")[0] as string;
        if (SEED_LEFT_OUT.includes(key)) continue;
        if (!SEED_KEYS.includes(key)) {
            skipped.push(path);
            continue;
        }
        const stored = await source.load(address);
        // a deleted part leaves its namespace empty: nothing of it is the owner's state
        if (stored === undefined || Object.keys(stored.state).length === 0) continue;
        // a release's stamp is a revision of this statenet's history, which a seed does not carry
        const { [SEED_VERSION_KEY]: _version, ...state } = stored.state;
        const namespace = { path, state };
        const problem = seedNamespaceProblem(namespace);
        if (problem !== undefined) throw new Error(problem);
        seed.push(namespace);
    }
    if (skipped.length > 0) report(CATEGORY, "Left %s namespaces of %s out of its seed, under keys a seed does not hold: %s", [skipped.length, owner, skipped.join(", ")]);
    return seed.sort(byPath);
};

/**
 * An owner's seed from a source: every namespace under `<owner>/` with state under the keys a seed holds
 * (`SEED_KEYS`), each without its release stamp (`@version`), read from one snapshot when the source has one.
 * Throws for a namespace with a root `server` or `runtime` key
 */
export const seedOf = async (source: SeedSource, owner: string): Promise<Seed> =>
    source.snapshot === undefined ? seedFrom(source, owner) : source.snapshot(`${owner}/`, (view) => seedFrom(view, owner));

export interface ExportSeedOptions extends WriteSeedOptions {
    /** Writes an owner that holds nothing as an empty folder; refused otherwise, since an empty export is most likely the wrong owner or data folder */
    readonly allowEmpty?: boolean;
}

/** Exports an owner's state from a source to a seed folder (`statenet seed export`); answers how many namespaces it wrote */
export const exportSeed = async (source: SeedSource, owner: string, dir: string, options: ExportSeedOptions = {}): Promise<number> => {
    const seed = await seedOf(source, owner);
    if (seed.length === 0 && options.allowEmpty !== true) throw new Error(`The owner ${owner} holds nothing to export; allow an empty seed to write one`);
    await writeSeed(dir, seed, options.protect === undefined ? {} : { protect: options.protect });
    report(CATEGORY, "Exported the seed of %s: %s namespaces", [owner, seed.length]);
    return seed.length;
};

/** How long an export of a data folder waits for a batch being written there to finish */
const BATCH_WAIT_MS = 2000;
const BATCH_POLL_MS = 50;

const exists = (path: string): Promise<boolean> =>
    access(path).then(
        () => true,
        () => false
    );

/**
 * A statenet's data folder as a seed source, read only: each folder named by an address with dots for slashes (as the
 * file storages keep them) and its `namespace.json`. It takes no lock and removes nothing, so it reads the folder of a
 * statenet that is running: what that statenet saved
 */
export const fileSeedSource = (dataDir: string): SeedSource => {
    const plain: SeedSource = {
        addresses: async (prefix) => {
            const names = await readdir(dataDir, { withFileTypes: true }).catch(() => []);
            return names
                .filter((entry) => entry.isDirectory())
                .map((entry) => entry.name.split(".").join("/"))
                .filter((address) => address.startsWith(prefix))
                .sort();
        },
        load: async (address) => {
            let text: string;
            try {
                text = await readFile(join(dataDir, address.split("/").join("."), "namespace.json"), "utf8");
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
                throw error;
            }
            const parsed: unknown = JSON.parse(text);
            if (!isObject(parsed) || !isObject(parsed["state"])) throw new Error(`The stored namespace ${address} is damaged`);
            return { state: parsed["state"] };
        }
    };
    return {
        ...plain,
        /**
         * A batch over several namespaces is journaled in `BATCH_FILE` while its namespaces are written
         * (FileEpochStorage): the folder is read once there is none, and read again when one was there when the read
         * ended; refused when a batch is still there after `BATCH_WAIT_MS`
         */
        snapshot: async (_prefix, read) => {
            const batch = join(dataDir, BATCH_FILE);
            const until = Date.now() + BATCH_WAIT_MS;
            for (;;) {
                if (!(await exists(batch))) {
                    const result = await read(plain);
                    if (!(await exists(batch))) return result;
                }
                if (Date.now() > until) throw new Error(`The data folder ${dataDir} is writing a batch (${BATCH_FILE}); export again once it is done`);
                await new Promise((done) => setTimeout(done, BATCH_POLL_MS));
            }
        }
    };
};

/** The owner's authority a seed is installed through */
export interface SeedTarget {
    /** The owner's name in addresses */
    readonly owner: string;
    /** Takes a write token over a scope of the owner's, as the owner (a device of the owner connected to its node) */
    take(scope: TokenScope): Promise<HeldToken>;
    /**
     * Whether the owner holds anything already; a seed goes only to an owner with nothing. Without it, only the seed's
     * own namespaces are looked at
     */
    holdsAnything?(): Promise<boolean>;
}

export type SeedInstall = { readonly result: "installed"; readonly namespaces: number } | { readonly result: "present" };

/** Thrown when an install's batch did not land: nothing of the seed is there */
export class SeedNotInstalledError extends Error {
    constructor(owner: string, why: string) {
        super(`The seed of ${owner} was not installed: ${why}`);
        this.name = "SeedNotInstalledError";
    }
}

/**
 * Installs a seed for an owner with nothing (docs/design/statenet-seed.md, "Seeds"), through the owner's authority:
 * one write token over `<owner>/` holding each of the seed's namespaces, each checked never written (revision 0, no
 * state), a replace of each ordered under it, and the token given back, so the seed lands as one batch or not at all.
 * It never overwrites: an owner that holds anything (`holdsAnything`), or any of whose seed namespaces was ever written
 * (a part deleted since included), is left alone and answered `present`. What the node derives (the part index) is
 * derived by its node from what lands; the seed holds none of it
 */
export const installSeed = async (seed: Seed, target: SeedTarget): Promise<SeedInstall> => {
    if (seed.length === 0) return { result: "present" };
    for (const namespace of seed) {
        const problem = seedNamespaceProblem(namespace);
        if (problem !== undefined) throw new Error(problem);
    }
    if ((await target.holdsAnything?.()) === true) return { result: "present" };
    const addresses = seed.map((namespace) => `${target.owner}/${namespace.path}`);
    const held = await target.take([{ prefix: `${target.owner}/`, pattern: "$", addresses }]);
    const giveBack = async (): Promise<void> => {
        const end = await held.return();
        if (end.result !== "returned") throw new SeedNotInstalledError(target.owner, `the token ended ${end.result}`);
    };
    const written = addresses.find((address) => (held.revision(address) ?? 0) !== 0 || Object.keys(held.state(address) ?? {}).length > 0);
    if (written !== undefined) {
        await giveBack();
        report(CATEGORY, "Left the seed of %s alone: %s was written before", [target.owner, written]);
        return { result: "present" };
    }
    try {
        // ordered in one task: a throw half way is discarded before anything ordered is streamed to the node
        for (const [index, namespace] of seed.entries()) held.order(addresses[index] as string, { id: randomUUID(), path: "$", op: "replace", value: namespace.state });
    } catch (error) {
        await held.discard();
        throw new SeedNotInstalledError(target.owner, error instanceof Error ? error.message : String(error));
    }
    await giveBack();
    report(CATEGORY, "Installed the seed of %s: %s namespaces", [target.owner, seed.length]);
    return { result: "installed", namespaces: seed.length };
};

/**
 * Whether a storage that lists its addresses holds anything of an owner outside the keys a seed leaves out: the
 * `holdsAnything` of a target over files or Postgres
 */
export const holdsUnder = async (addresses: (prefix: string) => Promise<readonly string[]>, owner: string): Promise<boolean> =>
    (await addresses(`${owner}/`)).some((address) => !SEED_LEFT_OUT.includes(address.slice(owner.length + 1).split("/")[0] as string));
