import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/** The largest JSON file read for stream records: a data folder holds no state larger */
const MAX_STATE_FILE_BYTES = 64 * 1024 * 1024;

/**
 * Every JSON file under a folder, parsed, the given top folders left out: the stored states of a data folder, for the
 * stream collection. A file that does not parse is skipped; one that cannot be read makes the answer undefined, so the
 * collection removes nothing it could not check
 */
export async function jsonStatesUnder(dir: string, leftOut: readonly string[] = []): Promise<readonly unknown[] | undefined> {
    let entries;
    try {
        entries = await readdir(dir, { recursive: true, withFileTypes: true });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        return undefined;
    }
    const states: unknown[] = [];
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const file = join(entry.parentPath, entry.name);
        if (leftOut.includes(relative(dir, file).split(sep)[0] as string)) continue;
        try {
            if ((await stat(file)).size > MAX_STATE_FILE_BYTES) return undefined;
            states.push(JSON.parse(await readFile(file, 'utf8')) as unknown);
        } catch (error) {
            if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') continue;
            return undefined;
        }
    }
    return states;
}
