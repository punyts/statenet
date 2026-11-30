#!/usr/bin/env node
import { startHostReporting } from "./hostReporting.js";
import { HELP_TEXT, parseOptions, UsageError } from "./options.js";
import { runSeed } from "./seedCli.js";
import { startStatenet } from "./Statenet.js";

const main = async (): Promise<void> => {
    const argv = process.argv.slice(2);
    // `statenet seed …` is a command of its own, with its own options (docs/design/statenet-seed.md)
    if (argv[0] === "seed") {
        process.exitCode = await runSeed(argv.slice(1), process.env, (text) => process.stdout.write(text), (text) => process.stderr.write(text));
        return;
    }
    let options;
    try {
        options = parseOptions(argv, process.env);
    } catch (error) {
        if (error instanceof UsageError) {
            process.stderr.write(`${error.message}\n\n${HELP_TEXT}`);
            process.exitCode = 2;
            return;
        }
        throw error;
    }
    if (options.help) {
        process.stdout.write(HELP_TEXT);
        return;
    }

    // statenet.*, state-sync.* and the operator's categories, with those PUNYTS_REPORT adds: paths, ids and counts, never values
    startHostReporting("statenet", process.env);

    const statenet = await startStatenet({
        host: options.host,
        port: options.port,
        dataDir: options.dataDir,
        logLength: options.logLength,
        allowedOrigins: options.allowedOrigins
    });
    process.stderr.write(`statenet: ${statenet.url}  data in ${options.dataDir}\n`);

    let stopping = false;
    const stop = (): void => {
        if (stopping) return;
        stopping = true;
        void statenet.close().finally(() => process.exit(0));
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
};

main().catch((error: unknown) => {
    process.stderr.write(`statenet: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
});
