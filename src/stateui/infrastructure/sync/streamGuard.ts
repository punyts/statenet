import { hashOfSource, isStreamRecord } from '../../../index.js';
import type { Authority } from '@punyts/state-sync/authority';

/** How long an upload's record is admitted where the namespace does not hold it yet (a shared dataset it reaches) */
export const STREAM_ADMISSION_MS = 5 * 60 * 1000;

/** A record as the guard compares it: its hash, type and size */
const keyOf = (hash: string, type: string, size: number): string => `${hash}|${type}|${size}`;

/** Calls `visit` with the key of each stream record held anywhere in a JSON value; a record is not looked inside */
function eachRecord(value: unknown, visit: (key: string) => void): void {
    if (Array.isArray(value)) {
        for (const item of value) eachRecord(item, visit);
        return;
    }
    if (typeof value !== 'object' || value === null) return;
    if (isStreamRecord(value)) {
        visit(keyOf(hashOfSource(value.source) as string, value.type, value.size));
        return;
    }
    for (const child of Object.values(value)) eachRecord(child, visit);
}

/**
 * The records an owner's uploads wrote, for a few minutes: the edge writes a record into an instance, and when the path
 * is a shared dataset's the dataset hub carries it on to the dataset as a person's change, which that dataset's guard
 * would otherwise refuse. One server's own: an upload on one server does not admit its record on another
 */
export class StreamAdmissions {
    private readonly admitted = new Map<string, number>();

    constructor(private readonly now: () => number = Date.now) {}

    /** Admits a record the edge is about to write */
    admit(record: { readonly type: string; readonly size: number; readonly source: string }): void {
        const hash = hashOfSource(record.source);
        if (hash === undefined) return;
        const now = this.now();
        for (const [key, until] of this.admitted) if (until <= now) this.admitted.delete(key);
        this.admitted.set(keyOf(hash, record.type, record.size), now + STREAM_ADMISSION_MS);
    }

    /** Whether a record of this hash, type and size was admitted within the last few minutes */
    has(key: string): boolean {
        const until = this.admitted.get(key);
        return until !== undefined && until > this.now();
    }
}

/**
 * Refuses a client change that brings a stream record the namespace has not held (docs/design/statenet-media.md,
 * "Uploads"): only the edge writes a new record, once the bytes are in the owner's stream store, so a client can move,
 * remove and restore its records (an undo) but never make one up from a hash. A record is known when one with the same
 * hash, type and size was in the namespace's state when the guard started or in a change applied since, a server's
 * write included, or when the owner's edge admitted it (`admissions`). The state is read once, at the start; each
 * change after is read only for its own value
 */
export function guardStreamRecords(authority: Pick<Authority, 'onChange' | 'onChanges' | 'state'>, admissions?: StreamAdmissions): () => void {
    const held = new Set<string>();
    const keep = (value: unknown): void => eachRecord(value, (key) => held.add(key));
    keep(authority.state());
    const stopKeeping = authority.onChanges((changes) => {
        for (const change of changes) if (change.op !== 'delete' && change.value !== undefined) keep(change.value);
    });
    const stopGuarding = authority.onChange('$', ({ change }) => {
        if (change.op === 'delete' || change.value === undefined) return undefined;
        let unknown = false;
        eachRecord(change.value, (key) => {
            if (!held.has(key) && admissions?.has(key) !== true) unknown = true;
        });
        return unknown ? { result: 'reject', reason: 'a stream record is written only by an upload' } : undefined;
    });
    return () => {
        stopKeeping();
        stopGuarding();
    };
}
