import type { PartKind } from '../../domain/partName.js';
import type { UiPart, UiPartBodies } from '../../domain/UiPart.js';

/** What a caller supplies to create a part. The revision and timestamps come from the adapter, and the id unless given */
export interface CreateUiPartInput<K extends PartKind> {
    readonly kind: K;
    readonly name: string;
    readonly body: UiPartBodies[K];
    /**
     * The part's id, a UUID, when the caller must keep one (the converter keeps an old app's id as its part id); one a
     * part of the kind already has is `invalid`
     */
    readonly id?: string;
}

/** Why a given part id cannot be used, or undefined */
export const PART_ID_PROBLEM = 'A part id is a UUID';
export const PART_ID_TAKEN = 'A part of this kind already has this id';

/** One row of a part list: no body */
export interface UiPartSummary {
    readonly id: string;
    readonly kind: PartKind;
    readonly name: string;
    readonly revision: number;
    readonly updatedAt: Date;
}

/** A name that is not a slug, or a body that is not a JSON object; `reason` says which */
export interface UiPartInvalid {
    readonly kind: 'invalid';
    readonly reason: string;
}

/**
 * A part change the storage could not make durable, or a part another server holds past the wait: nothing tells whether
 * a retry would succeed at once, so the tools answer `unavailable` with this message, which names no address or value
 */
export class PartsUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PartsUnavailableError';
    }
}

export type CreateUiPartResult<K extends PartKind> =
    | { readonly kind: 'created'; readonly part: UiPart<K> }
    | { readonly kind: 'duplicate-name' }
    | UiPartInvalid;

/**
 * The outcome of creating several parts together: all of them, or none. `duplicate-name` names the first part whose name
 * is taken
 */
export type CreateUiPartsResult =
    | { readonly kind: 'created'; readonly parts: readonly UiPart[] }
    | { readonly kind: 'duplicate-name'; readonly part: { readonly kind: PartKind; readonly name: string } }
    | UiPartInvalid;

/** The outcome of a write. Only `written` changed anything */
export type UiPartWriteResult =
    | { readonly kind: 'written'; readonly revision: number }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'not-found' }
    | UiPartInvalid;

/** One of several writes made together (`writeAll`): with `expectedRevision` the revision read, without it a part made */
export interface UiPartWriteInput<K extends PartKind = PartKind> {
    readonly kind: K;
    readonly name: string;
    readonly body: UiPartBodies[K];
    readonly expectedRevision?: number;
}

/**
 * The outcome of several writes made together: all of them, with each part's revision in the order given, or none. The
 * other kinds name the first part that stopped them
 */
export type UiPartWriteAllResult =
    | { readonly kind: 'written'; readonly revisions: readonly number[] }
    | { readonly kind: 'conflict'; readonly part: { readonly kind: PartKind; readonly name: string }; readonly currentRevision: number }
    | { readonly kind: 'duplicate-name' | 'not-found'; readonly part: { readonly kind: PartKind; readonly name: string } }
    | UiPartInvalid;

export type UiPartDeleteResult =
    | { readonly kind: 'deleted' }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'not-found' };

/** A part that names the renamed part, with its new body and the revision its old body was read at */
export interface UiPartRewrite {
    readonly kind: PartKind;
    readonly name: string;
    readonly body: object;
    readonly expectedRevision: number;
}

/** A part a rename wrote, with its new revision */
export interface UiPartRewritten {
    readonly kind: PartKind;
    readonly name: string;
    readonly revision: number;
}

/**
 * The outcome of a rename. Only `renamed` changed anything: the part keeps its id and goes one revision up, and so does
 * each rewritten part. `conflict` names a rewritten part whose revision moved since it was read
 */
export type UiPartRenameResult =
    | { readonly kind: 'renamed'; readonly revision: number; readonly rewritten: readonly UiPartRewritten[] }
    | { readonly kind: 'conflict'; readonly part: { readonly kind: PartKind; readonly name: string }; readonly currentRevision: number }
    | { readonly kind: 'duplicate-name' }
    | { readonly kind: 'not-found' }
    | UiPartInvalid;

/**
 * Storage of the owner's parts, one contract for every kind. A part is found by kind and name, or by its immutable id;
 * names are unique within a kind. Writes and deletes take `expectedRevision`: a stale one returns `conflict` and
 * changes nothing. Bodies keep their key order. The repository checks names and that a body is an object; whether a
 * body is a valid part, and what depends on it, is the use cases' (O2.4). A rename changes the part's name and writes the
 * new bodies of the parts that name it (`rewrites`, which the rename use case computes, O2.5) all together or not at all
 */
export interface UiPartRepository {
    /** The workspace id of the owner whose parts these are: the `<owner>` of `/assets/<owner>/…` for its own model and texture assets */
    readonly ownerId?: string;
    create<K extends PartKind>(input: CreateUiPartInput<K>): Promise<CreateUiPartResult<K>>;
    /** Creates several parts at once, all or none (a copy of an app and the parts it reaches, moved to an org) */
    createAll(inputs: readonly CreateUiPartInput<PartKind>[]): Promise<CreateUiPartsResult>;
    findByName<K extends PartKind>(kind: K, name: string): Promise<UiPart<K> | undefined>;
    findById<K extends PartKind>(kind: K, id: string): Promise<UiPart<K> | undefined>;
    /**
     * The content a part had at a version it was released at, by its id, so a rename keeps it (a release diffs against
     * the body it released); undefined when that version was never kept
     */
    released<K extends PartKind>(kind: K, id: string, version: string): Promise<UiPartBodies[K] | undefined>;
    /** The parts of a kind by name, in name order */
    list(kind: PartKind): Promise<readonly UiPartSummary[]>;
    /**
     * Visits the body of every part of a kind as it is stored, without keeping the parts open (the usage index's build,
     * which reads every part once: an org of ten thousand assets would otherwise keep ten thousand namespaces in memory)
     */
    readEach<K extends PartKind>(kind: K, visit: (name: string, body: UiPartBodies[K]) => void): Promise<void>;
    write<K extends PartKind>(kind: K, name: string, body: UiPartBodies[K], expectedRevision: number): Promise<UiPartWriteResult>;
    /**
     * Writes several parts at once, all or none, each made or replaced from the revision read: a part store saves them
     * together, which writing them one by one does not (an asset pack is loaded this way)
     */
    writeAll(inputs: readonly UiPartWriteInput[]): Promise<UiPartWriteAllResult>;
    delete(kind: PartKind, name: string, expectedRevision: number): Promise<UiPartDeleteResult>;
    rename(kind: PartKind, from: string, to: string, rewrites?: readonly UiPartRewrite[]): Promise<UiPartRenameResult>;
}
