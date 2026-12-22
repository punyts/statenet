import type { JsonValue } from '@punyts/state-sync';
import { ACCESS_LOOKUPS } from './stores/access/lookups.js';
import { ACCOUNTS_LOOKUPS } from './stores/accounts/lookups.js';
import { ORGS_LOOKUPS } from './stores/orgs/lookups.js';

/** A JSON object: a record, or an owner's edge state */
export type JsonObject = { [key: string]: JsonValue };

/**
 * The edge's state by value (docs/design/edge-state.md, Lookups). Every owner keeps the edge's records in one
 * namespace, `<owner>/edge`; a lookup finds a record in any of them by a field, as a table's index did. Lookups are
 * declared here once, in code; the storage keeps their rows in the save that changes the records, so a lookup is
 * never behind its state. Adding one is a code change, never a schema change
 */
export interface LookupDeclaration {
    readonly name: string;
    /** The records' path below the namespace root, by key: `*` matches every key at its depth */
    readonly at: readonly string[];
    /**
     * The field of the record the key is read from; `@` is the record's own key. Several fields make one key, joined
     * by a newline. A field that is missing or not a string makes no row
     */
    readonly key: string | readonly string[];
    /** Keys are compared lowercased (an email, a domain) */
    readonly fold?: true;
    /** A field that must be true for the record to be found (a verified email) */
    readonly when?: string;
    /** The record's field with the ISO time after which it is no longer found */
    readonly expires?: string;
    /** Fields of the record kept with the row, read without loading the namespace */
    readonly carry?: readonly string[];
    /** One record at most may hold a key: a write that would give it a second is refused (`LookupTaken`) */
    readonly unique?: true;
}

/** One row of a lookup: its key, the record's path in its namespace, and what it carries */
export interface LookupRow {
    readonly name: string;
    readonly key: string;
    readonly path: string;
    readonly value?: JsonObject;
    readonly expiresAt?: string;
}

/** What a lookup finds: the owner (its id) whose namespace holds the record, the record's path, and what it carries */
export interface LookupHit {
    readonly owner: string;
    readonly path: string;
    readonly value: JsonObject;
}

/** The address of an owner's edge namespace, by the owner's name (its number) */
export const edgeAddress = (ownerName: string): string => `${ownerName}/edge`;

/** Whether an address is an owner's edge namespace */
export const isEdgeAddress = (address: string): boolean => /^[0-9]+\/edge$/.test(address);

/** The owner name an edge address is of */
export const ownerOfEdgeAddress = (address: string): string => address.slice(0, address.indexOf('/'));

/** A lookup's name used twice, or a key another owner's record holds */
export class LookupTaken extends Error {
    constructor(readonly lookup: string) {
        super(`The ${lookup} is taken`);
    }
}

/** Every lookup of the edge, each group's declared beside its stores */
export const EDGE_LOOKUPS: readonly LookupDeclaration[] = [...ACCOUNTS_LOOKUPS, ...ORGS_LOOKUPS, ...ACCESS_LOOKUPS];

const isObject = (value: JsonValue | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The records under a path pattern, with their own keys and paths */
function recordsAt(state: JsonObject, at: readonly string[]): Array<{ readonly key: string; readonly path: string; readonly record: JsonObject }> {
    let level: Array<{ key: string; path: string; value: JsonValue }> = [{ key: '', path: '$', value: state }];
    for (const segment of at) {
        const next: typeof level = [];
        for (const { path, value } of level) {
            if (!isObject(value)) continue;
            if (segment === '*') for (const [key, child] of Object.entries(value)) next.push({ key, path: `${path}.${key}`, value: child });
            else if (segment in value) next.push({ key: segment, path: `${path}.${segment}`, value: value[segment] as JsonValue });
        }
        level = next;
    }
    return level.filter((entry): entry is { key: string; path: string; value: JsonObject } => isObject(entry.value)).map((entry) => ({ key: entry.key, path: entry.path, record: entry.value }));
}

/** A lookup's key of a record, or undefined when the record makes no row */
function keyOf(declaration: LookupDeclaration, key: string, record: JsonObject): string | undefined {
    const fields = typeof declaration.key === 'string' ? [declaration.key] : declaration.key;
    const parts: string[] = [];
    for (const field of fields) {
        const value = field === '@' ? key : record[field];
        if (typeof value !== 'string' || value === '') return undefined;
        parts.push(value);
    }
    const joined = parts.join('\n');
    return declaration.fold === true ? joined.toLowerCase() : joined;
}

/** A key as a lookup compares it */
export function lookupKey(name: string, key: string): string {
    return EDGE_LOOKUPS.find((declaration) => declaration.name === name)?.fold === true ? key.toLowerCase() : key;
}

/** Every lookup row of an edge namespace's state */
export function lookupRowsOf(state: JsonObject, declarations: readonly LookupDeclaration[] = EDGE_LOOKUPS): LookupRow[] {
    const rows: LookupRow[] = [];
    for (const declaration of declarations) {
        for (const { key, path, record } of recordsAt(state, declaration.at)) {
            if (declaration.when !== undefined && record[declaration.when] !== true) continue;
            const found = keyOf(declaration, key, record);
            if (found === undefined) continue;
            const value: Record<string, JsonValue> = {};
            for (const field of declaration.carry ?? []) if (record[field] !== undefined) value[field] = record[field] as JsonValue;
            const expires = declaration.expires === undefined ? undefined : record[declaration.expires];
            rows.push({
                name: declaration.name,
                key: found,
                path,
                ...(Object.keys(value).length > 0 && { value }),
                ...(typeof expires === 'string' && { expiresAt: expires })
            });
        }
    }
    return rows;
}

/** The unique lookups' rows of a state, for checking a save against other owners' */
export function uniqueRowsOf(rows: readonly LookupRow[]): LookupRow[] {
    const unique = new Set(EDGE_LOOKUPS.filter((declaration) => declaration.unique === true).map((declaration) => declaration.name));
    return rows.filter((row) => unique.has(row.name));
}
