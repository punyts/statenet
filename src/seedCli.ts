import { resolve } from "node:path";
import { exportSeed, fileSeedSource } from "./seed.js";
import { createFileByteStore } from "./media/FileByteStore.js";
import { UsageError } from "./options.js";

export const SEED_HELP_TEXT = `statenet seed: an owner's state as a seed folder (docs/design/statenet-seed.md)

Usage: statenet seed export <owner> <dir> [--data-dir <dir>] [--bytes-dir <dir>] [--allow-empty]

  export <owner> <dir>   Writes every namespace of <owner> that holds state to <dir>, one JSON file each
                         (<key>/<name>.json), replacing what <dir> held. Only the parts' keys are
                         written: the part index (system/), people's instances (instance/) and
                         any other key are left out. A release stamp (@version) keeps its version
                         and hash, without the revision of this statenet it names.
                         <dir> may not be or hold the working folder or the data folder
  --data-dir <dir>       The statenet's data folder to read, which may be in use: what it saved is read
                         (env STATENET_DATA_DIR, default ./data)
  --bytes-dir <dir>      The owner's byte store (a file byte store, such as a stateui-mcp data
                         folder's bytes/): the seed's byte references are written as their bytes.
                         A seed that holds a byte reference needs it (env STATENET_BYTES_DIR)
  --allow-empty          Write an owner that holds nothing as an empty folder (refused otherwise)
  -h, --help             Show this help
`;

export interface SeedExportOptions {
    readonly command: "export";
    readonly owner: string;
    readonly dir: string;
    readonly dataDir: string;
    readonly bytesDir?: string;
    readonly allowEmpty: boolean;
}

export type SeedOptions = SeedExportOptions | { readonly command: "help" };

/** An owner as addresses name it: letters, digits, `_` and `-` */
const OWNER = /^[0-9A-Za-z_-]{1,200}$/;

/** Reads `statenet seed …` (the arguments after `seed`) and the environment */
export const parseSeedOptions = (argv: readonly string[], env: Readonly<Record<string, string | undefined>>): SeedOptions => {
    let dataDir = env["STATENET_DATA_DIR"] ?? "./data";
    let bytesDir = env["STATENET_BYTES_DIR"];
    let allowEmpty = false;
    const positional: string[] = [];
    for (let index = 0; index < argv.length; index++) {
        const argument = argv[index] as string;
        if (argument === "-h" || argument === "--help") return { command: "help" };
        if (argument === "--data-dir" || argument.startsWith("--data-dir=")) {
            const value = argument.includes("=") ? argument.slice(argument.indexOf("=") + 1) : argv[++index];
            if (value === undefined || value === "") throw new UsageError("--data-dir needs a value");
            dataDir = value;
            continue;
        }
        if (argument === "--bytes-dir" || argument.startsWith("--bytes-dir=")) {
            const value = argument.includes("=") ? argument.slice(argument.indexOf("=") + 1) : argv[++index];
            if (value === undefined || value === "") throw new UsageError("--bytes-dir needs a value");
            bytesDir = value;
            continue;
        }
        if (argument === "--allow-empty") {
            allowEmpty = true;
            continue;
        }
        if (argument.startsWith("-")) throw new UsageError(`Unknown option: ${argument}`);
        positional.push(argument);
    }
    const [command, owner, dir, ...rest] = positional;
    if (command !== "export") throw new UsageError(command === undefined ? "Name a seed command: export" : `Unknown seed command: ${command}`);
    if (owner === undefined || dir === undefined || rest.length > 0) throw new UsageError("seed export takes an owner and a folder");
    if (!OWNER.test(owner)) throw new UsageError(`Invalid owner: ${owner}`);
    return { command, owner, dir: resolve(dir), dataDir: resolve(dataDir), ...(bytesDir !== undefined && bytesDir !== "" && { bytesDir: resolve(bytesDir) }), allowEmpty };
};

/** Runs `statenet seed …`; answers the exit code */
export const runSeed = async (argv: readonly string[], env: Readonly<Record<string, string | undefined>>, out: (text: string) => void, err: (text: string) => void): Promise<number> => {
    let options: SeedOptions;
    try {
        options = parseSeedOptions(argv, env);
    } catch (error) {
        if (error instanceof UsageError) {
            err(`${error.message}\n\n${SEED_HELP_TEXT}`);
            return 2;
        }
        throw error;
    }
    if (options.command === "help") {
        out(SEED_HELP_TEXT);
        return 0;
    }
    let count: number;
    try {
        count = await exportSeed(fileSeedSource(options.dataDir), options.owner, options.dir, {
            allowEmpty: options.allowEmpty,
            protect: [options.dataDir, ...(options.bytesDir === undefined ? [] : [options.bytesDir])],
            ...(options.bytesDir !== undefined && { bytes: createFileByteStore(options.bytesDir) })
        });
    } catch (error) {
        err(`statenet seed export: ${error instanceof Error ? error.message : String(error)}\n`);
        return 1;
    }
    out(`Exported ${count} namespaces of ${options.owner} to ${options.dir}\n`);
    return 0;
};
