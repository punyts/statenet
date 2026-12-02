import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { releasedFilterTakes } from '../../application/ports/ReleasedBodies.js';
import type { ReleasedBodies, ReleasedBody, ReleasedEntry, ReleasedFilter, ReleasedRef } from '../../application/ports/ReleasedBodies.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import { isPartKind } from '../../domain/UiPart.js';
import { isMissing, readJson, writeJsonAtomic } from './atomicFile.js';

const keyOf = (ref: ReleasedRef): string => `${ref.kind}/${ref.id}/${ref.version}`;

const entryOf = (body: ReleasedBody): ReleasedEntry => ({
    kind: body.kind,
    id: body.id,
    name: body.name,
    version: body.version,
    hash: body.hash,
    ...(body.base !== undefined && { base: body.base })
});

/** Released bodies in memory: what tests and a server without a data folder keep */
export class MemoryReleasedBodies implements ReleasedBodies {
    private readonly owners = new Map<string, Promise<Map<string, ReleasedBody>>>();

    async keep(owner: string, bodies: readonly ReleasedBody[]): Promise<void> {
        const kept = await this.of(owner);
        const added: ReleasedBody[] = [];
        for (const body of bodies) {
            if (kept.has(keyOf(body))) continue;
            kept.set(keyOf(body), body);
            added.push(body);
        }
        if (added.length > 0) await this.stored(owner, added);
    }

    async entries(owner: string, filter: ReleasedFilter = {}): Promise<readonly ReleasedEntry[]> {
        return [...(await this.of(owner)).values()].filter((body) => releasedFilterTakes(filter, body)).map(entryOf);
    }

    async bodies(owner: string, refs: readonly ReleasedRef[]): Promise<readonly ReleasedBody[]> {
        const kept = await this.of(owner);
        return refs.flatMap((ref) => {
            const body = kept.get(keyOf(ref));
            return body === undefined ? [] : [body];
        });
    }

    /** The kept versions of an owner by key; the file store loads them once */
    protected async of(owner: string): Promise<Map<string, ReleasedBody>> {
        let kept = this.owners.get(owner);
        if (kept === undefined) {
            const loading = this.loaded(owner);
            kept = loading;
            this.owners.set(owner, loading);
            loading.catch(() => {
                if (this.owners.get(owner) === loading) this.owners.delete(owner);
            });
        }
        return kept;
    }

    /** What an owner holds before anything is kept here */
    protected loaded(_owner: string): Promise<Map<string, ReleasedBody>> {
        return Promise.resolve(new Map());
    }

    /** Called with the versions just kept */
    protected stored(_owner: string, _bodies: readonly ReleasedBody[]): Promise<void> {
        return Promise.resolve();
    }
}

/** A file name segment: a version's `+` and `.` are safe, a slash is not */
function segment(text: string): string {
    return encodeURIComponent(text);
}

/**
 * Released bodies as files of a data folder, one per version at `<dir>/<owner>/<kind>/<id>/<version>.json`, each written
 * once and never replaced. An owner's files are read at its first use and kept in memory after
 */
export class FileReleasedBodies extends MemoryReleasedBodies {
    constructor(private readonly dir: string) {
        super();
    }

    protected override async loaded(owner: string): Promise<Map<string, ReleasedBody>> {
        const kept = new Map<string, ReleasedBody>();
        const root = join(this.dir, segment(owner));
        const list = async (path: string): Promise<string[]> => {
            try {
                return await readdir(path);
            } catch (error) {
                if (isMissing(error)) return [];
                throw error;
            }
        };
        for (const kind of await list(root)) {
            for (const id of await list(join(root, kind))) {
                for (const file of await list(join(root, kind, id))) {
                    if (!file.endsWith('.json')) continue;
                    const body = released(await readJson(join(root, kind, id, file)));
                    if (body !== undefined) kept.set(keyOf(body), body);
                }
            }
        }
        return kept;
    }

    protected override async stored(owner: string, bodies: readonly ReleasedBody[]): Promise<void> {
        for (const body of bodies) {
            await writeJsonAtomic(join(this.dir, segment(owner), body.kind, segment(body.id), `${segment(body.version)}.json`), body);
        }
    }
}

/** A stored released body, or undefined for a file that is not one */
function released(value: unknown): ReleasedBody | undefined {
    if (!isJsonObject(value)) return undefined;
    const record = value as Record<string, unknown>;
    const { kind, id, name, version, hash, base, body } = record;
    if (!isPartKind(kind) || typeof id !== 'string' || typeof name !== 'string' || typeof version !== 'string' || typeof hash !== 'string') return undefined;
    if (!isJsonObject(body) || (base !== undefined && typeof base !== 'string')) return undefined;
    return { kind, id, name, version, hash, ...(typeof base === 'string' && { base }), body: body as ReleasedBody['body'] };
}
