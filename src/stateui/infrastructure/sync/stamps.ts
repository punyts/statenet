import { stampedFields } from '@punyts/stateui-app/core';
import type { ModelPart } from '@punyts/stateui-app/core';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';

/** The parties of a workspace's members, for the actor stamp; read ahead, since a change handler cannot wait */
export interface StampParties {
    /** The party of a person (an owner number) in this workspace: undefined when not read yet, null when they have none */
    party(person: string): string | null | undefined;
    /** Reads a person's party, so a change tried again finds it */
    load(person: string): Promise<void>;
}

/** The reason a write is refused while the writer's party is read */
export const PARTY_NOT_READ = "the writer's account is being read; try again";

/** A change to a dataset's records as its handler sees it */
interface RecordsChange {
    readonly path: string;
    readonly op: string;
    readonly value?: unknown;
}

/** What stamping a change gives: nothing to do, the value with its stamps, or why it is refused */
export type StampVerdict = undefined | { readonly value: JsonValue } | { readonly reason: string };

/**
 * Stamps the records a change adds and keeps the stamps of those it changes (docs/design/stateui-hard-ip-gaps.md, G1):
 * a field stamped `actor` takes the writer's party, one stamped `now` the time. A writer that names another party is
 * refused, and no change alters a stamp once set. `actor` is undefined for the server's own writes, which keep the value
 * they give; `party` is the writer's party, or null when they have none (refused unless they own the dataset, `owner`)
 */
export function stampRecords(
    model: ModelPart | undefined,
    base: string,
    change: RecordsChange,
    get: (path: string) => JsonValue | undefined,
    writer: { readonly party: string | null | undefined; readonly owner: boolean } | undefined,
    now: string
): StampVerdict {
    if (model === undefined) return undefined;
    const stamps = stampedFields(model);
    if (Object.keys(stamps).length === 0 || change.path === '$') return undefined;
    const rest = change.path === base ? [] : change.path.slice(base.length + 1).split('.');

    const stamped = (key: string, record: unknown): { record: JsonValue } | { reason: string } => {
        const before = get(`${base}.${key}`);
        if (!isJsonObject(record as JsonValue)) return { record: record as JsonValue };
        const next = { ...(record as JsonObject) };
        if (before !== undefined) {
            // a change keeps every stamp as it was
            const old = isJsonObject(before) ? before : {};
            for (const field of Object.keys(stamps)) {
                if (JSON.stringify(next[field]) !== JSON.stringify(old[field])) return { reason: `the field ${field} of record ${key} is stamped by the authority and never changes` };
            }
            return { record: next };
        }
        for (const [field, stamp] of Object.entries(stamps)) {
            if (stamp === 'now') next[field] = now;
            else if (writer !== undefined) {
                if (writer.party === undefined) return { reason: PARTY_NOT_READ };
                const party = writer.party ?? (writer.owner ? (typeof next[field] === 'string' ? (next[field] as string) : null) : null);
                if (party === null) return { reason: `the field ${field} of record ${key} takes the writer's party, and the writer has none in this workspace` };
                if (next[field] !== undefined && next[field] !== party) return { reason: `the field ${field} of record ${key} takes the writer's party, not another` };
                next[field] = party;
            }
        }
        return { record: next };
    };

    if (rest.length === 0) {
        // the whole records map: each record in it is stamped or kept
        if (change.op === 'delete' || !isJsonObject(change.value as JsonValue)) return undefined;
        const next: Record<string, JsonValue> = {};
        for (const [key, record] of Object.entries(change.value as JsonObject)) {
            const outcome = stamped(key, record);
            if ('reason' in outcome) return outcome;
            next[key] = outcome.record;
        }
        return { value: next };
    }
    const key = rest[0] as string;
    if (rest.length === 1) {
        if (change.op === 'delete') return undefined;
        const outcome = stamped(key, change.value);
        return 'reason' in outcome ? outcome : { value: outcome.record };
    }
    // a field of a record: a stamp is never written alone, and a record with stamps is added whole
    const field = rest[1] as string;
    if (stamps[field] !== undefined) return { reason: `the field ${field} of record ${key} is stamped by the authority and never changes` };
    if (get(`${base}.${key}`) === undefined) return { reason: `record ${key} has stamped fields: add it whole` };
    return undefined;
}
