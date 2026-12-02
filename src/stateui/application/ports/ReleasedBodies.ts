import type { PartLink } from '../../domain/partLink.js';
import type { PartKind } from '../../domain/partName.js';
import type { ReleasedBody, ReleasedEntry, ReleasedRef } from '../../domain/releasedBody.js';

export type { ReleasedBody, ReleasedEntry, ReleasedRef } from '../../domain/releasedBody.js';

/** Which kept versions a listing answers: every one, or those of some kinds, of one part id or under one name */
export interface ReleasedFilter {
    readonly kinds?: readonly PartKind[];
    readonly id?: string;
    readonly name?: string;
}

/**
 * The bodies of an owner's released versions (docs/design/statenet-library.md, "Released bodies"), kept by part id and
 * version beside the parts, so a rename keeps them and no number of edits pushes them out. A kept version is never
 * replaced: keeping one again does nothing
 */
export interface ReleasedBodies {
    /** Keeps each body under its owner, kind, id and version, unless that version is kept already */
    keep(owner: string, bodies: readonly ReleasedBody[]): Promise<void>;
    /** The kept versions of the owner the filter takes, without bodies */
    entries(owner: string, filter?: ReleasedFilter): Promise<readonly ReleasedEntry[]>;
    /** The kept bodies of the versions named; a version not kept is left out */
    bodies(owner: string, refs: readonly ReleasedRef[]): Promise<readonly ReleasedBody[]>;
}

/** True when an entry is one the filter takes */
export function releasedFilterTakes(filter: ReleasedFilter, entry: ReleasedEntry): boolean {
    return (filter.kinds === undefined || filter.kinds.includes(entry.kind)) && (filter.id === undefined || filter.id === entry.id) && (filter.name === undefined || filter.name === entry.name);
}

/** Reads the library release a linked part follows: the newest in its range, or undefined when there is none */
export interface LinkedReleases {
    resolve(kind: PartKind, link: PartLink): Promise<ReleasedBody | undefined>;
}
