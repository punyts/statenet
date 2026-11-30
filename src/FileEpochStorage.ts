import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FencedError, isResave, serialOf } from "@punyts/state-sync/authority";
import type { BatchSave, EpochStorage } from "@punyts/state-sync/authority";
import { createFileNamespaceStorage, NAMESPACE_FILE } from "./FileNamespaceStorage.js";
import type { FileNamespaceStorageOptions } from "./FileNamespaceStorage.js";

/** The file beside a namespace's that keeps the newest epoch it was saved under and the revision and serial saved under it */
export const EPOCH_FILE = "epoch.json";

/**
 * Epoch storage as files, an aggregate's storage where there is no database (docs/design/statenet-network.md,
 * "Locally"): each namespace as `createFileNamespaceStorage` keeps it, in a folder named by its address with dots for
 * slashes, and beside it the newest epoch it was saved under with the revision and serial that landed. A save under an
 * older epoch is refused with `FencedError`; one that landed already under its own epoch (`isResave`) writes nothing.
 * The saves of one address run one at a time. A batch (`saveBatch`) waits for the queue of each of its addresses,
 * checks every fence, and only then writes each namespace: it is not atomic across a crash
 */
interface Head {
    epoch: number;
    revision: number;
    serial: number;
}

export const createFileEpochStorage = (options: FileNamespaceStorageOptions): EpochStorage & { remove(address: string, epoch?: number): Promise<void>; saveBatch(saves: readonly BatchSave[]): Promise<void> } => {
    const files = createFileNamespaceStorage(options);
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

    return {
        saveBatch: (saves) => {
            const before = saves.map((save) => queues.get(save.address) ?? Promise.resolve());
            const turn = Promise.all(before).then(async () => {
                const heads = await Promise.all(saves.map((save) => headOf(save.address)));
                for (const [index, save] of saves.entries()) {
                    const head = heads[index] as Head;
                    if (save.epoch < head.epoch) throw new FencedError(save.address, save.epoch, head.epoch);
                }
                for (const [index, save] of saves.entries()) await write(save, heads[index] as Head);
            });
            for (const save of saves) queues.set(save.address, turn.catch(() => undefined));
            return turn;
        },
        load: (address) => files.load(nameOf(address)),
        // the namespace's file goes, after the saves that came before; its epoch stays, so an older owner stays refused,
        // and what landed is forgotten, so the next save writes
        remove: (address, epoch) => {
            const turn = (queues.get(address) ?? Promise.resolve()).then(async () => {
                const current = (await headOf(address)).epoch;
                if (epoch !== undefined && epoch < current) throw new FencedError(address, epoch, current);
                await rm(join(options.dataDir, nameOf(address), NAMESPACE_FILE), { force: true });
                if (current > 0) await writeHead(address, { epoch: current, revision: 0, serial: 0 });
            });
            queues.set(address, turn.catch(() => undefined));
            return turn;
        },
        save: (address, stored, epoch) => {
            const turn = (queues.get(address) ?? Promise.resolve()).then(async () => {
                const head = await headOf(address);
                if (epoch < head.epoch) throw new FencedError(address, epoch, head.epoch);
                await write({ address, stored, epoch }, head);
            });
            queues.set(address, turn.catch(() => undefined));
            return turn;
        }
    };
};
