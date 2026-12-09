import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { report } from "@punyts/core";
import type { HeldToken, JsonValue, TokenScope } from "@punyts/state-sync";
import { BATCH_FILE } from "./FileEpochStorage.js";
import { addressOfFolder } from "./FileNamespaceStorage.js";
import { readAll, MAX_STREAM_BYTES } from "./streams/StreamStore.js";
import type { StreamStore } from "./streams/StreamStore.js";
import { STREAM_HASH, streamReferencesIn } from "./streams/records.js";

/** The category of the seeds' reports: owners, paths and counts, never values */
const CATEGORY = "statenet.seed";

/**
 * The seed owners (docs/design/statenet-seed.md, "Seeds"): numbers 1 to 99 of the reserved range below
 * `RESERVED_OWNERS`, which no person or org is given. An edge keeps its own owners from 100 up (Magnetic's pages are 100)
 */
export const SEED_OWNERS = Object.freeze({ system: "1", demo: "2", showcase: "3", library: "4", themes: "5", shapes: "6", icons: "7", images: "8", scene: "9" });

/** Owners below this number are the statenet's own: seed owners and those an edge keeps for itself */
export const RESERVED_OWNERS = 1_000_000_000;

/** The keys of an owner's tree a seed leaves out: what the node derives (`system`) and what people did (`instance`) */
export const SEED_LEFT_OUT: readonly string[] = Object.freeze(["system", "instance"]);

/**
 * The keys of an owner's tree a seed holds: the parts' first-layer keys (docs/design/statenet-patterns.md,
 * "First-layer keys"). An export leaves out every other key; a seed folder that holds another is refused
 */
export const SEED_KEYS: readonly string[] = Object.freeze(["component", "model", "logic", "reference", "lens", "theme", "locale", "icon", "bundle", "data"]);

/** Root keys a seed's namespace never holds: what stays on the authority (`server`) and what never syncs (`runtime`) */
const REFUSED_ROOT_KEYS: readonly string[] = Object.freeze(["server", "runtime"]);

/**
 * The key a release stamps on a part (stateui-app's `VERSION_KEY`): `{ version, hash, base?, revision }`. A seed keeps a
 * release's version, hash and base, never its `revision` (a revision of the statenet it was cut in): an export strips
 * it, and an install stamps the revision the namespace lands at, so the installed body is the released one
 */
export const SEED_VERSION_KEY = "@version";

/** The key of a release stamp that names a revision of the statenet it was cut in, which a seed never holds */
export const SEED_REVISION_KEY = "revision";

/** The folder of a seed that holds the bytes of its stream records, one file per hash: `streams/<hash>` */
export const SEED_STREAMS = "streams";

/** A stream a seed carries: the bytes a stream record of its state names by hash */
export interface SeedStream {
    readonly hash: string;
    readonly bytes: Uint8Array;
}

/** A namespace's file in a seed folder: `<key>/<name>.json` */
const FILE_SUFFIX = ".json";

/**
 * A step of a path in a seed: a safe file or folder name on every platform, with dots only between words, so a dotted
 * part name (`common.party.person`) is one step and no step ends in a dot
 */
const SEGMENT = /^(?=.{1,200}$)[A-Za-z0-9_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_][A-Za-z0-9_-]*)*$/;

type JsonObject = { [key: string]: JsonValue };

/** One namespace of a seed: its address under the owner (`component/tide-store`) and its state */
export interface SeedNamespace {
    readonly path: string;
    readonly state: JsonObject;
    /**
     * A kept dataset (`data/<name>`, listed in the seed folder's `kept.json`): the seed fills it only while it is empty,
     * and an update of a seed owner never replaces it, so what the owner wrote there stays across reseeds
     */
    readonly kept?: true;
}

/** The file of a seed folder that lists its kept datasets by path, a JSON array: `["data/settings"]` */
export const SEED_KEPT_FILE = "kept.json";

/** The key a kept namespace must be under: only a dataset is kept */
const KEPT_KEY = "data";

/** Whether a stored namespace is empty for a kept dataset: never written, no state, or a dataset with no records */
export const isEmptyDataset = (stored: JsonObject | undefined): boolean => {
    if (stored === undefined || Object.keys(stored).length === 0) return true;
    const data = stored["data"];
    const records = isObject(data) ? data["records"] : undefined;
    return isObject(records) && Object.keys(records).length === 0;
};

/** An owner's state as a snapshot of its namespaces, sorted by path */
export type Seed = readonly SeedNamespace[];

/** The folder the statenet package ships its seeds in */
export const SEED_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "seed");

/** The folder of a seed owner's snapshot in the package: `seed/<owner>` */
export const seedDirOf = (owner: string): string => join(SEED_DIR, owner);

/**
 * The folder of a seed built on this machine and never committed (`seed/built/<owner>`, ignored by git): the images
 * org's whole seed, too large for git, is built there by stateui-mcp's `images:build` (docs/design/packs.md, "Images")
 */
export const builtSeedDirOf = (owner: string): string => join(SEED_DIR, "built", owner);

/**
 * The folder a seed owner is installed from: its built seed when one was built here (`builtSeedDirOf`), else its
 * committed seed (`seedDirOf`), which for the images org is a small sample
 */
export const installedSeedDirOf = (owner: string): string => (existsSync(builtSeedDirOf(owner)) ? builtSeedDirOf(owner) : seedDirOf(owner));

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
    if (Object.hasOwn(state, SEED_VERSION_KEY)) {
        const stamp = state[SEED_VERSION_KEY];
        if (!isObject(stamp)) return `${path} holds a ${SEED_VERSION_KEY} that is not a release's`;
        if (Object.hasOwn(stamp, SEED_REVISION_KEY)) return `${path} holds ${SEED_VERSION_KEY}.${SEED_REVISION_KEY}, a revision of the statenet it came from`;
    }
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
    const kept = await readKept(dir);
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(FILE_SUFFIX)) continue;
        const file = join(entry.parentPath, entry.name);
        if (relative(dir, file).split(sep)[0] === SEED_STREAMS || relative(dir, file) === SEED_KEPT_FILE) continue;
        const path = relative(dir, file).split(sep).join("/").slice(0, -FILE_SUFFIX.length);
        const problem = seedPathProblem(path);
        if (problem !== undefined) throw new Error(`The seed in ${dir}: ${problem}`);
        const state: unknown = JSON.parse(await readFile(file, "utf8"));
        if (!isObject(state)) throw new Error(`The seed in ${dir}: ${path} is not a JSON object`);
        const stateProblem = seedStateProblem(path, state);
        if (stateProblem !== undefined) throw new Error(`The seed in ${dir}: ${stateProblem}`);
        seed.push({ path, state, ...(kept.has(path) && { kept: true as const }) });
    }
    const missing = [...kept].find((path) => !seed.some((namespace) => namespace.path === path));
    if (missing !== undefined) throw new Error(`The seed in ${dir}: ${SEED_KEPT_FILE} keeps ${missing}, which the seed does not hold`);
    return seed.sort(byPath);
};

/** The kept datasets a seed folder lists (`kept.json`): none when it has no such file */
const readKept = async (dir: string): Promise<Set<string>> => {
    let text: string;
    try {
        text = await readFile(join(dir, SEED_KEPT_FILE), "utf8");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
        throw error;
    }
    const paths: unknown = JSON.parse(text);
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== "string")) throw new Error(`The seed in ${dir}: ${SEED_KEPT_FILE} is not a list of paths`);
    for (const path of paths as string[]) {
        const problem = keptPathProblem(path);
        if (problem !== undefined) throw new Error(`The seed in ${dir}: ${problem}`);
    }
    return new Set(paths as string[]);
};

/** Why a path cannot be kept: only a dataset, `data/<name>`, is */
const keptPathProblem = (path: string): string | undefined => seedPathProblem(path) ?? (path.split("/")[0] === KEPT_KEY && path.split("/").length === 2 ? undefined : `${path} is kept, and only a dataset (${KEPT_KEY}/<name>) is`);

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
    /** The streams the seed carries, written to `streams/<hash>` */
    readonly streams?: readonly SeedStream[];
}

/**
 * Writes a seed to a folder, replacing what was there: one file per namespace (`seedFileText`), written to
 * `<dir>.tmp` first and renamed into place, so a write cut short leaves the old folder whole. Refuses a folder that is
 * or holds the working folder or a protected one, and the root of a drive
 */
export const writeSeed = async (dir: string, seed: Seed, options: WriteSeedOptions = {}): Promise<void> => {
    for (const namespace of seed) {
        const problem = seedNamespaceProblem(namespace) ?? (namespace.kept === true ? keptPathProblem(namespace.path) : undefined);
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
    const keptPaths = [...seed].sort(byPath).filter((namespace) => namespace.kept === true).map((namespace) => namespace.path);
    if (keptPaths.length > 0) await writeFile(join(temporary, SEED_KEPT_FILE), `${JSON.stringify(keptPaths, null, 2)}\n`, "utf8");
    if ((options.streams ?? []).length > 0) {
        await mkdir(join(temporary, SEED_STREAMS), { recursive: true });
        for (const stream of options.streams ?? []) {
            if (!STREAM_HASH.test(stream.hash) || hashOf(stream.bytes) !== stream.hash) throw new Error("A seed stream is named by the SHA-256 of its bytes");
            await writeFile(join(temporary, SEED_STREAMS, stream.hash), stream.bytes);
        }
    }
    await rm(target, { recursive: true, force: true });
    await rename(temporary, target);
};

const hashOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/**
 * The streams a seed folder carries (`streams/<hash>`), each checked against its name. A folder without streams carries
 * none
 */
export const readSeedStreams = async (dir: string): Promise<SeedStream[]> => {
    let names: string[];
    try {
        names = await readdir(join(dir, SEED_STREAMS));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
    }
    const streams: SeedStream[] = [];
    for (const name of names.sort()) {
        if (!STREAM_HASH.test(name)) throw new Error(`The seed in ${dir}: ${SEED_STREAMS}/${name} is not named by a hash`);
        const bytes = new Uint8Array(await readFile(join(dir, SEED_STREAMS, name)));
        if (hashOf(bytes) !== name) throw new Error(`The seed in ${dir}: ${SEED_STREAMS}/${name} does not hold the bytes of its hash`);
        streams.push({ hash: name, bytes });
    }
    return streams;
};

/**
 * Puts a seed's streams in the owner's stream store, before its namespaces are installed so no record lands without its
 * bytes. A stream the owner holds already is stored again (its grace starts over). Answers how many were new
 */
export const installSeedStreams = async (store: StreamStore, owner: string, streams: readonly SeedStream[]): Promise<number> => {
    let created = 0;
    for (const stream of streams) {
        const put = await store.put(owner, stream.bytes, MAX_STREAM_BYTES);
        if (put.kind !== "stored" || put.hash !== stream.hash) throw new Error(`A stream of the seed of ${owner} was not stored`);
        if (put.created) created++;
    }
    if (streams.length > 0) report(CATEGORY, "Stored the streams of the seed of %s: %s of %s new", [owner, created, streams.length]);
    return created;
};

/** The streams a store holds for the stream records of a seed's state; a record whose bytes are not there is refused */
export const seedStreamsOf = async (seed: Seed, store: StreamStore, owner: string): Promise<SeedStream[]> => {
    const streams: SeedStream[] = [];
    for (const hash of [...streamReferencesIn(...seed.map((namespace) => namespace.state)).keys()].sort()) {
        const content = await store.open(owner, hash);
        if (content === undefined) throw new Error(`The seed of ${owner} holds a stream record whose bytes ${owner} does not hold`);
        streams.push({ hash, bytes: await readAll(content) });
    }
    return streams;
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

/** A namespace's state with its release stamp's revision left out */
const withoutRevision = (state: JsonObject): JsonObject => {
    const stamp = state[SEED_VERSION_KEY];
    if (!isObject(stamp) || !Object.hasOwn(stamp, SEED_REVISION_KEY)) return state;
    const { [SEED_REVISION_KEY]: _revision, ...kept } = stamp;
    return { ...state, [SEED_VERSION_KEY]: kept };
};

/** A namespace's state with its release stamp at the revision it lands at, when it has a release */
const atRevision = (state: JsonObject, revision: number): JsonObject => {
    const stamp = state[SEED_VERSION_KEY];
    return isObject(stamp) ? { ...state, [SEED_VERSION_KEY]: { ...stamp, [SEED_REVISION_KEY]: revision } } : state;
};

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
        // a release's revision is one of this statenet's history, which a seed does not carry; its version and hash stay
        const namespace = { path, state: withoutRevision(stored.state) };
        const problem = seedNamespaceProblem(namespace);
        if (problem !== undefined) throw new Error(problem);
        seed.push(namespace);
    }
    if (skipped.length > 0) report(CATEGORY, "Left %s namespaces of %s out of its seed, under keys a seed does not hold: %s", [skipped.length, owner, skipped.join(", ")]);
    return seed.sort(byPath);
};

/**
 * An owner's seed from a source: every namespace under `<owner>/` with state under the keys a seed holds
 * (`SEED_KEYS`), a release stamp (`@version`) without its revision, read from one snapshot when the source has one.
 * Throws for a namespace with a root `server` or `runtime` key
 */
export const seedOf = async (source: SeedSource, owner: string): Promise<Seed> =>
    source.snapshot === undefined ? seedFrom(source, owner) : source.snapshot(`${owner}/`, (view) => seedFrom(view, owner));

export interface ExportSeedOptions extends WriteSeedOptions {
    /** Writes an owner that holds nothing as an empty folder; refused otherwise, since an empty export is most likely the wrong owner or data folder */
    readonly allowEmpty?: boolean;
    /** The owner's stream store: the bytes of the seed's stream records are exported beside it. A seed that holds a stream record and no store is refused */
    readonly streamStore?: StreamStore;
    /** Datasets to mark kept (`data/<name>`), besides those the folder it replaces keeps already */
    readonly kept?: readonly string[];
}

/** Exports an owner's state from a source to a seed folder (`statenet seed export`); answers how many namespaces it wrote */
export const exportSeed = async (source: SeedSource, owner: string, dir: string, options: ExportSeedOptions = {}): Promise<number> => {
    // the folder's kept datasets stay kept, as the state exported holds no mark
    const keep = new Set([...(await readKept(dir).catch(() => new Set<string>())), ...(options.kept ?? [])]);
    const seed = (await seedOf(source, owner)).map((namespace) => (keep.has(namespace.path) ? { ...namespace, kept: true as const } : namespace));
    if (seed.length === 0 && options.allowEmpty !== true) throw new Error(`The owner ${owner} holds nothing to export; allow an empty seed to write one`);
    if (options.streamStore === undefined && streamReferencesIn(...seed.map((namespace) => namespace.state)).size > 0) throw new Error(`The seed of ${owner} holds stream records: name the owner's stream store to export their bytes`);
    const streams = options.streamStore === undefined ? [] : await seedStreamsOf(seed, options.streamStore, owner);
    await writeSeed(dir, seed, { ...(options.protect !== undefined && { protect: options.protect }), streams });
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
 * file storages keep them; the steps after owner and key are the name, whose dots stay) and its `namespace.json`. It
 * takes no lock and removes nothing, so it reads the folder of a statenet that is running: what that statenet saved
 */
export const fileSeedSource = (dataDir: string): SeedSource => {
    const plain: SeedSource = {
        addresses: async (prefix) => {
            const names = await readdir(dataDir, { withFileTypes: true }).catch(() => []);
            return names
                .filter((entry) => entry.isDirectory())
                .map((entry) => addressOfFolder(entry.name))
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

export type SeedInstall =
    | { readonly result: "installed"; readonly namespaces: number }
    | { readonly result: "updated"; readonly namespaces: number }
    | { readonly result: "present" };

/** Thrown when an install's batch did not land: nothing of the seed is there */
export class SeedNotInstalledError extends Error {
    constructor(owner: string, why: string) {
        super(`The seed of ${owner} was not installed: ${why}`);
        this.name = "SeedNotInstalledError";
    }
}

/** Thrown when a seed's release stamp is refused by the install's `checkRelease`: nothing of the seed is installed */
export class SeedReleaseError extends Error {
    constructor(path: string, why: string) {
        super(`The seed part ${path} ${why}`);
        this.name = "SeedReleaseError";
    }
}

export interface InstallSeedOptions {
    /**
     * Checks a released namespace (one with `@version`, without its revision) before anything is installed: the
     * problem that refuses it (`SeedReleaseError`), or undefined. statenet cannot hash a part (the hash is the edge's,
     * stateui-app's `partHash`), so the edge that installs a seed with releases passes it; installing a seed that holds a
     * release without one is refused, since an edited seed would carry a release of other content
     */
    readonly checkRelease?: (namespace: SeedNamespace) => string | undefined;
    /**
     * The target is the seed's own owner (a seed owner, 1 to 99, never a person's or an org's): an owner that holds
     * parts already gets every namespace whose state differs from the seed's replaced, in one batch (`updated`), so a
     * changed seed reaches it. A namespace the seed no longer holds is left as it is. The batch also writes the seed's
     * hash (`SEED_HASH_PATH`); an update whose seed has the hash the owner holds compares only the seed's kept datasets,
     * so an edit made elsewhere in a seed owner stays until its seed changes
     */
    readonly update?: boolean;
}

/** The revision a namespace that was never written lands at with its first change */
const FIRST_REVISION = 1;

/**
 * Where a seed owner keeps the hash of the seed it was last brought up to (`{ hash }`), under a key no seed holds, so
 * an export leaves it out. An update whose seed has that hash loads only the seed's kept datasets, not the rest of
 * its namespaces
 */
export const SEED_HASH_PATH = "seed/installed";

/** The hash of a seed: its namespaces' paths, states and kept marks, in the seed's order */
export const seedHashOf = (seed: Seed): string =>
    `sha256:${createHash("sha256").update(JSON.stringify(seed.map((namespace) => [namespace.path, namespace.state, namespace.kept === true]))).digest("hex")}`;

/** The seed hash a seed owner holds, read under a write token over that one namespace */
const heldSeedHash = async (target: SeedTarget, address: string): Promise<string | undefined> => {
    const held = await target.take([{ prefix: `${target.owner}/`, pattern: "$", addresses: [address] }]);
    const hash = held.state(address)?.["hash"];
    const end = await held.return();
    if (end.result !== "returned") throw new SeedNotInstalledError(target.owner, `the token ended ${end.result}`);
    return typeof hash === "string" ? hash : undefined;
};

/** Whether a stored namespace holds the seed's state: the same JSON, its release stamp's revision aside */
const holdsSeedState = (stored: JsonObject | undefined, seeded: JsonObject): boolean =>
    stored !== undefined && JSON.stringify(withoutRevision(stored)) === JSON.stringify(seeded);

/**
 * Installs a seed for an owner with nothing (docs/design/statenet-seed.md, "Seeds"), through the owner's authority:
 * one write token over `<owner>/` holding each of the seed's namespaces, each checked never written (revision 0, no
 * state), a replace of each ordered under it, and the token given back, so the seed lands as one batch or not at all.
 * It never overwrites: an owner that holds anything (`holdsAnything`), or any of whose seed namespaces was ever written
 * (a part deleted since included), is left alone and answered `present`, unless `update` says the owner is the seed's
 * own. What the node derives (the part index) is derived by its node from what lands; the seed holds none of it. A part
 * released in the seed (`@version` without a revision) is checked by `checkRelease` and lands with the revision of its
 * namespace's replace in its stamp, so the release names the installed body
 */
export const installSeed = async (seed: Seed, target: SeedTarget, options: InstallSeedOptions = {}): Promise<SeedInstall> => {
    if (seed.length === 0) return { result: "present" };
    for (const namespace of seed) {
        const problem = seedNamespaceProblem(namespace);
        if (problem !== undefined) throw new Error(problem);
        if (!Object.hasOwn(namespace.state, SEED_VERSION_KEY)) continue;
        if (options.checkRelease === undefined) {
            throw new Error(`The seed of ${target.owner} holds a release (${namespace.path}); installing it needs a checkRelease`);
        }
        const releaseProblem = options.checkRelease(namespace);
        if (releaseProblem !== undefined) throw new SeedReleaseError(namespace.path, releaseProblem);
    }
    const update = options.update === true;
    if (!update && (await target.holdsAnything?.()) === true) return { result: "present" };
    const hashAddress = `${target.owner}/${SEED_HASH_PATH}`;
    const hash = update ? seedHashOf(seed) : undefined;
    // an owner brought up to this seed before compares only its kept datasets, which the seed fills again once emptied
    const current = hash !== undefined && (await heldSeedHash(target, hashAddress)) === hash;
    const pending = current ? seed.filter((namespace) => namespace.kept === true) : seed;
    if (pending.length === 0) return { result: "present" };
    const writesHash = hash !== undefined && !current;
    const addresses = pending.map((namespace) => `${target.owner}/${namespace.path}`);
    const held = await target.take([{ prefix: `${target.owner}/`, pattern: "$", addresses: writesHash ? [...addresses, hashAddress] : addresses }]);
    const giveBack = async (): Promise<void> => {
        const end = await held.return();
        if (end.result !== "returned") throw new SeedNotInstalledError(target.owner, `the token ended ${end.result}`);
    };
    const written = addresses.find((address) => (held.revision(address) ?? 0) !== 0 || Object.keys(held.state(address) ?? {}).length > 0);
    if (written !== undefined && !update) {
        await giveBack();
        report(CATEGORY, "Left the seed of %s alone: %s was written before", [target.owner, written]);
        return { result: "present" };
    }
    let ordered = 0;
    try {
        // ordered in one task: a throw half way is discarded before anything ordered is streamed to the node
        for (const [index, namespace] of pending.entries()) {
            const address = addresses[index] as string;
            if (written === undefined) {
                // nothing of the seed was written, so each replace lands at the first revision, the one its release names
                held.order(address, { id: randomUUID(), path: "$", op: "replace", value: atRevision(namespace.state, FIRST_REVISION) });
                ordered++;
                continue;
            }
            const stored = held.state(address) as JsonObject | undefined;
            if (holdsSeedState(stored, namespace.state)) continue;
            // a kept dataset is filled only while it is empty: what the owner wrote there stays
            if (namespace.kept === true && !isEmptyDataset(stored)) continue;
            // a replace over the held revision lands at the next one, which its release names
            held.order(address, { id: randomUUID(), path: "$", op: "replace", value: atRevision(namespace.state, (held.revision(address) ?? 0) + 1) });
            ordered++;
        }
        // the seed's hash lands in the same batch, so the next update of an unchanged seed loads none of its namespaces
        if (writesHash) held.order(hashAddress, { id: randomUUID(), path: "$", op: "replace", value: { hash } });
    } catch (error) {
        await held.discard();
        throw new SeedNotInstalledError(target.owner, error instanceof Error ? error.message : String(error));
    }
    await giveBack();
    if (written !== undefined) {
        if (ordered === 0) return { result: "present" };
        report(CATEGORY, "Updated the seed of %s: %s of %s namespaces replaced", [target.owner, ordered, seed.length]);
        return { result: "updated", namespaces: ordered };
    }
    report(CATEGORY, "Installed the seed of %s: %s namespaces", [target.owner, seed.length]);
    return { result: "installed", namespaces: seed.length };
};

/**
 * Whether a storage that lists its addresses holds anything of an owner outside the keys a seed leaves out: the
 * `holdsAnything` of a target over files or Postgres
 */
export const holdsUnder = async (addresses: (prefix: string) => Promise<readonly string[]>, owner: string): Promise<boolean> =>
    (await addresses(`${owner}/`)).some((address) => !SEED_LEFT_OUT.includes(address.slice(owner.length + 1).split("/")[0] as string));
