import { partContent, partHash, VERSION_KEY, versionProblems } from '@punyts/stateui-app/core';
import type { JsonObject as LibraryJsonObject } from '@punyts/stateui-app/core';
import { isJsonObject } from './JsonValue.js';
import type { JsonObject } from './JsonValue.js';
import type { PartKind } from './partName.js';

/** One released version of a part, without its body: what a listing answers */
export interface ReleasedEntry {
    readonly kind: PartKind;
    /** The part's id, which a rename keeps */
    readonly id: string;
    /** The name the part had when this version was kept */
    readonly name: string;
    readonly version: string;
    readonly hash: string;
    readonly base?: string;
}

/** A released version with its body: the part's content as released, without `@version` */
export interface ReleasedBody extends ReleasedEntry {
    readonly body: JsonObject;
}

/** One version of one part, as a read names it */
export interface ReleasedRef {
    readonly kind: PartKind;
    readonly id: string;
    readonly version: string;
}

/**
 * The released body a part's body is, or undefined: a body whose `@version` is a valid release (its revision aside, which
 * a seed leaves out) and whose hash is that of its content. A body edited since its release keeps the release's
 * `@version` with another content, so it is not one
 */
export function releasedBodyOf(kind: PartKind, id: string, name: string, body: JsonObject): ReleasedBody | undefined {
    const stamp = body[VERSION_KEY];
    if (!isJsonObject(stamp) || typeof stamp['version'] !== 'string' || typeof stamp['hash'] !== 'string') return undefined;
    const checked = { ...body, [VERSION_KEY]: { ...stamp, revision: typeof stamp['revision'] === 'number' ? stamp['revision'] : 1 } } as unknown as LibraryJsonObject;
    if (versionProblems(checked, kind).length > 0) return undefined;
    const base = typeof stamp['base'] === 'string' ? stamp['base'] : undefined;
    const content = partContent(body as unknown as LibraryJsonObject) as unknown as JsonObject;
    if (partHash(kind, content as unknown as LibraryJsonObject, base) !== stamp['hash']) return undefined;
    return { kind, id, name, version: stamp['version'], hash: stamp['hash'], ...(base !== undefined && { base }), body: content };
}
