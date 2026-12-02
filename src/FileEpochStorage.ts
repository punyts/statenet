import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FencedError, isResave, serialOf } from "@punyts/state-sync/authority";
import type { BatchSave, EpochStorage } from "@punyts/state-sync/authority";
import { addressOfFolder, createFileNamespaceStorage, NAMESPACE_FILE } from "./FileNamespaceStorage.js";
import type { FileNamespaceStorageOptions } from "./FileNamespaceStorage.js";

/** The file beside a namespace's that keeps the newest epoch it was saved under and the revision and serial saved under it */
export const EPOCH_FILE = "epoch.json";

/** The file a batch is written to before any of its namespaces, so one cut short by a crash is finished at the next start */
export const BATCH_FILE = "batch.json";

/** The file that keeps a second process off a data folder one process orders (`lock`): the process id that holds it */
export const LOCK_FILE = "statenet.lock";

/** Thrown when another running process holds the data folder's lock */
export class DataFolderLockedError extends Error {
    constructor(readonly pid: number) {
        super(`Another process (${pid}) orders this data folder`);
        this.name = "DataFolderLockedError";
    }
}

export interface FileEpochStorageOptions extends FileNamespaceStorageOptions {
    /**
     * Takes the data folder's lock (`LOCK_FILE`), so a second process that would order the same namespaces under the same
     * epochs is refused (`DataFolderLockedError`); a lock left by a process that is gone is taken over
     */
    readonly lock?: boolean;
}

/** Whether a process runs */
const running = (pid: number): boolean => {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
};

/** Takes the lock of a data folder for this process; throws when another running process holds it */
const takeLock = (dataDir: string): void => {
    const file = join(dataDir, LOCK_FILE);
    mkdirSync(dataDir, { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            writeFileSync(file, String(process.pid), { flag: "wx" });
            return;
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
            const pid = Number(readFileSync(file, "utf8"));
            if (pid === process.pid) {
                return;
            }
            if (Number.isInteger(pid) && pid > 0 && running(pid)) {
                throw new DataFolderLockedError(pid);
            }
            rmSync(file, { force: true });
        }
    }
    throw new Error("The data folder's lock could not be taken");
};

/**
 * Epoch storage as files, an aggregate's storage where there is no database (docs/design/statenet-network.md,
 * "Locally"): each namespace as `createFileNamespaceStorage` keeps it, in a folder named by its address with dots for
 * slashes, and beside it the newest epoch it was saved under with the revision and serial that landed. A save under an
 * older epoch is refused with `FencedError`; one that landed already under its own epoch (`isResave`) writes nothing.
 * The saves of one address run one at a time. A batch (`saveBatch`) waits for the queue of each of its addresses,
 * checks every fence, writes the whole batch to `BATCH_FILE`, then each namespace, then removes it: a batch cut short by
 * a crash is written again when the storage is next made, so it lands whole. With `lock`, one process orders the folder
 */
interface Head {
    epoch: number;
    revision: number;
    serial: number;
}

export type FileEpochStorage = EpochStorage & {
    remove(address: string, epoch?: number): Promise<void>;
    saveBatch(saves: readonly BatchSave[]): Promise<void>;
    /** The newest epoch the namespace was saved under, 0 when it never was */
    epochOf(address: string): Promise<number>;
    /** The addresses saved under a prefix, in order */
    addresses(prefix: string): Promise<string[]>;
    /** Lets the data folder's lock go */
    close(): void;
};

export const createFileEpochStorage = (options: FileEpochStorageOptions): FileEpochStorage => {
    if (options.lock === true) {
        takeLock(options.dataDir);
    }
    const files = createFileNamespaceStorage(options);
    const batchFile = join(options.dataDir, BATCH_FILE);
    const queues = new Map<string, Promise<void>>();
    const nameOf = (address: string): string => address.split("/").join(".");
    const epochFile = (address: string): string => join(options.dataDir, nameOf(address), EPOCH_FILE);

    const headOf = async (address: string): Promise<Head> => {
        try {
            const parsed = JSON.parse(await readFile(epochFile(address), "utf8")) as { epoch?: unknown; revision?: unknown; serial?: unknown };
            const revision = typeof parsed.revision === "number" ? parsed.revision : 0;
            return { epoch: typeof parsed.epoch === "number" ? parsed.epoch : 0, revision, serial: typeof parsed.serial === "number" ? parsed.serial : revision };
        } catch {
            return { epoch: 0, revision: 0, serial: 0 };
        }
    };
    const writeHead = async (address: string, head: Head): Promise<void> => {
        await mkdir(join(options.dataDir, nameOf(address)), { recursive: true });
        await writeFile(epochFile(address), JSON.stringify(head), "utf8");
    };

    const write = async (save: BatchSave, head: Head): Promise<void> => {
        // a save sent again (after the aggregate restarted, or over another relay) is what landed
        if (save.epoch === head.epoch && head.serial > 0 && isResave(save.stored, head)) return;
        await files.save(nameOf(save.address), save.stored);
        await writeHead(save.address, { epoch: save.epoch, revision: save.stored.revision, serial: serialOf(save.stored) });
    };

    /** Writes each namespace of a batch whose fences were checked, after the batch itself, which goes once they landed */
    const writeBatch = async (saves: readonly BatchSave[], heads: readonly Head[]): Promise<void> => {
        if (saves.length > 1) {
            await mkdir(options.dataDir, { recursive: true });
            await writeFile(`${batchFile}.tmp`, JSON.stringify(saves), "utf8");
            await rename(`${batchFile}.tmp`, batchFile);
        }
        for (const [index, save] of saves.entries()) await write(save, heads[index] as Head);
        if (saves.length > 1) {
            await rm(batchFile, { force: true });
        }
    };
    /** A batch a crash cut short is written again first: each namespace that landed already is a resave, which writes nothing */
    const recovered: Promise<void> = (async () => {
        let saves: BatchSave[];
        try {
            saves = JSON.parse(await readFile(batchFile, "utf8")) as BatchSave[];
        }
        catch {
            return;
        }
        const heads = await Promise.all(saves.map((save) => headOf(save.address)));
        if (saves.every((save, index) => save.epoch >= (heads[index] as Head).epoch)) {
            await writeBatch(saves, heads);
        }
        await rm(batchFile, { force: true });
    })();
    recovered.catch(() => undefined);

    return {
        saveBatch: (saves) => {
            const before = [recovered, ...saves.map((save) => queues.get(save.address))];
            const turn = Promise.all(before).then(async () => {
                const heads = await Promise.all(saves.map((save) => headOf(save.address)));
                for (const [index, save] of saves.entries()) {
                    const head = heads[index] as Head;
                    if (save.epoch < head.epoch) throw new FencedError(save.address, save.epoch, head.epoch);
                }
                await writeBatch(saves, heads);
            });
            for (const save of saves) queues.set(save.address, turn.catch(() => undefined));
            return turn;
        },
        load: async (address) => {
            await recovered;
            return files.load(nameOf(address));
        },
        epochOf: async (address) => {
            await recovered;
            return (await headOf(address)).epoch;
        },
        addresses: async (prefix) => {
            await recovered;
            const names = await readdir(options.dataDir, { withFileTypes: true }).catch(() => []);
            return names.filter((entry) => entry.isDirectory()).map((entry) => addressOfFolder(entry.name)).filter((address) => address.startsWith(prefix)).sort();
        },
        close: () => {
            if (options.lock !== true) {
                return;
            }
            const file = join(options.dataDir, LOCK_FILE);
            try {
                if (Number(readFileSync(file, "utf8")) === process.pid) {
                    rmSync(file, { force: true });
                }
            }
            catch {
                //no lock left to let go
            }
        },
        // the namespace's file goes, after the saves that came before; its epoch stays, so an older owner stays refused,
        // and what landed is forgotten, so the next save writes
        remove: (address, epoch) => {
            const turn = Promise.all([recovered, queues.get(address)]).then(async () => {
                const current = (await headOf(address)).epoch;
                if (epoch !== undefined && epoch < current) throw new FencedError(address, epoch, current);
                await rm(join(options.dataDir, nameOf(address), NAMESPACE_FILE), { force: true });
                if (current > 0) await writeHead(address, { epoch: current, revision: 0, serial: 0 });
            });
            queues.set(address, turn.catch(() => undefined));
            return turn;
        },
        save: (address, stored, epoch) => {
            const turn = Promise.all([recovered, queues.get(address)]).then(async () => {
                const head = await headOf(address);
                if (epoch < head.epoch) throw new FencedError(address, epoch, head.epoch);
                await write({ address, stored, epoch }, head);
            });
            queues.set(address, turn.catch(() => undefined));
            return turn;
        }
    };
};
