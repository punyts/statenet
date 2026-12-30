import { randomUUID } from 'node:crypto';
import { patternContains, patternCovers, type PathPattern } from '@punyts/state';
import { grantPattern } from '@punyts/state-sync/authority';
import { MAX_DEPTH, type MakeInput, type Permission, PermissionError, type PermissionFilter, RIGHTS } from '../../../stores/permissions.js';
import { dayKey, tokenKey } from '../../layout.js';
import { LookupTaken, type JsonObject } from '../../lookups.js';
import { collection, set, type EdgeWrite } from '../../records.js';
import { asJson, type StoredPermission } from './shared.js';

/** Whether an entry holds at a time: not revoked, not past its `until` */
export const holds = (entry: Pick<Permission, 'revokedAt' | 'until'>, now: Date): boolean => entry.revokedAt === undefined && (entry.until === undefined || Date.parse(entry.until) > now.getTime());

/** A pattern of the table, read by @punyts/state's matcher; an error for one that is not a pattern */
export function compiled(pattern: string): PathPattern {
    const read = grantPattern(pattern);
    if (read === undefined) throw new PermissionError(400, `${pattern} is not a path pattern.`);
    return read;
}

/** Checks what an entry is made of, before any records are read */
export function checkMake(input: MakeInput): void {
    compiled(input.pattern);
    if (input.rights.length === 0 || !input.rights.every((right) => (RIGHTS as readonly string[]).includes(right))) throw new PermissionError(400, 'Rights are read, request, write, share and add.');
    if (!/^[0-9]+$/.test(input.owner)) throw new PermissionError(400, 'An entry is under an owner number.');
}

/** An entry as the store answers it, from its record and its owner's number */
export function permissionOf(id: string, owner: string, record: StoredPermission): Permission {
    return {
        id,
        owner,
        pattern: record.pattern,
        subject: record.subject,
        rights: record.rights as Permission['rights'],
        ...(record.parent !== undefined && { parent: record.parent }),
        kind: record.kind as Permission['kind'],
        ...(record.madeBy !== undefined && { madeBy: record.madeBy }),
        createdAt: record.createdAt,
        ...(record.until !== undefined && { until: record.until }),
        ...(record.revokedAt !== undefined && { revokedAt: record.revokedAt }),
        ...(record.revokedBy !== undefined && { revokedBy: record.revokedBy }),
        ...(record.token !== undefined && { token: record.token }),
        ...(record.label !== undefined && { label: record.label }),
        ...(record.lastUsedAt !== undefined && { lastUsedAt: record.lastUsedAt }),
        ...(record.requestDays !== undefined && { requestDays: record.requestDays })
    };
}

/** Whether an entry is one a filter takes; the filter's owner is the caller's to match */
export function matches(entry: Permission, filter: PermissionFilter): boolean {
    if (filter.pattern !== undefined && entry.pattern !== filter.pattern) return false;
    if (filter.datasets === true && !entry.pattern.startsWith('$.data.')) return false;
    if (filter.subject !== undefined && entry.subject !== filter.subject) return false;
    if (filter.kinds !== undefined && !filter.kinds.includes(entry.kind)) return false;
    if (filter.madeBy !== undefined && entry.madeBy !== filter.madeBy) return false;
    if (filter.right !== undefined && !entry.rights.includes(filter.right)) return false;
    if ((filter.live === true || filter.holdingAt !== undefined) && entry.revokedAt !== undefined) return false;
    if (filter.holdingAt !== undefined && entry.until !== undefined && Date.parse(entry.until) <= filter.holdingAt.getTime()) return false;
    return true;
}

/** Entries newest first (then by id), as the table ordered them */
export const newestFirst = (a: Permission, b: Permission): number => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);

/** Entries oldest first (then by id) */
export const oldestFirst = (a: Permission, b: Permission): number => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** Applies a filter's order and limit to the entries it took */
export function ordered(entries: Permission[], filter: PermissionFilter): Permission[] {
    entries.sort(filter.newestFirst === true ? newestFirst : oldestFirst);
    return filter.limit === undefined ? entries : entries.slice(0, filter.limit);
}

/** Whether an entry gives access to an owner's apps: while a person holds one, their `bound` entries there hold */
const givesAccess = (kind: string): boolean => kind === 'opened' || kind.startsWith('access.');

/**
 * The permissions of one owner's records (`permissions.<id>`), read and changed as one: every change is kept as a
 * write and applied to the book at once, so what follows in the same change reads it. An entry's ancestors are under
 * the same owner (an entry passed on stays in its parent's tree), so a chain is read from one book
 */
export class PermissionBook {
    readonly writes: EdgeWrite[] = [];
    private readonly entries = new Map<string, StoredPermission>();

    constructor(
        /** The owner number the records are of */
        readonly owner: string,
        records: JsonObject
    ) {
        for (const [id, record] of Object.entries(collection(records, 'permissions'))) this.entries.set(id, record as unknown as StoredPermission);
    }

    has(id: string): boolean {
        return this.entries.has(id);
    }

    get(id: string): Permission | undefined {
        const record = this.entries.get(id);
        return record === undefined ? undefined : permissionOf(id, this.owner, record);
    }

    /** Every entry of the owner */
    all(): Permission[] {
        return [...this.entries].map(([id, record]) => permissionOf(id, this.owner, record));
    }

    /** The entries a filter takes, in no order */
    held(filter: PermissionFilter): Permission[] {
        return this.all().filter((entry) => matches(entry, filter));
    }

    /** An entry and its ancestors, the entry first; empty for an entry that is not here */
    chain(id: string): Permission[] {
        const chain: Permission[] = [];
        let next: string | undefined = id;
        while (next !== undefined && chain.length < MAX_DEPTH + 2) {
            const entry = this.get(next);
            if (entry === undefined) break;
            chain.push(entry);
            next = entry.parent;
        }
        return chain;
    }

    /** Writes a whole entry */
    put(id: string, record: StoredPermission): void {
        this.entries.set(id, record);
        this.writes.push(set(asJson(record), 'permissions', id));
    }

    /** Changes fields of an entry, each with a write of its own, so nothing else of the entry is written over */
    private patch(id: string, fields: Partial<StoredPermission>): void {
        const record = this.entries.get(id);
        if (record === undefined) return;
        this.entries.set(id, { ...record, ...fields });
        for (const [field, value] of Object.entries(fields)) if (value !== undefined) this.writes.push(set(asJson(value), 'permissions', id, field));
    }

    /**
     * Makes an entry. One passed on must come from an entry that holds, all of whose ancestors hold, under the same
     * owner, with a pattern its parent's contains, no more rights and no later `until`; its `until` is cut to its
     * parent's. A parent in another owner's records is the caller's to refuse
     */
    make(input: MakeInput, now: Date): Permission {
        checkMake(input);
        const pattern = compiled(input.pattern);
        let until = input.until;
        if (input.parent !== undefined) {
            const chain = this.chain(input.parent);
            const parent = chain[0];
            if (parent === undefined || !chain.every((entry) => holds(entry, now))) throw new PermissionError(404, 'That grant is not there any more.');
            if (chain.length >= MAX_DEPTH) throw new PermissionError(400, 'That grant was passed on too many times.');
            if (parent.owner !== input.owner || !patternContains(compiled(parent.pattern), pattern) || !input.rights.every((right) => parent.rights.includes(right))) {
                throw new PermissionError(403, 'A grant passed on can only be narrower than the one it came from.');
            }
            if (parent.until !== undefined && (until === undefined || Date.parse(parent.until) < until.getTime())) until = new Date(parent.until);
        }
        const id = input.id ?? randomUUID();
        if (this.entries.has(id)) throw new Error('An entry with that id is there already');
        const tokenHash = input.token === undefined ? undefined : tokenKey(input.token);
        if (tokenHash !== undefined && [...this.entries.values()].some((record) => record.tokenHash === tokenHash)) throw new LookupTaken('permission-token');
        const record: StoredPermission = {
            pattern: input.pattern,
            subject: input.subject,
            rights: [...input.rights],
            ...(input.parent !== undefined && { parent: input.parent }),
            kind: input.kind,
            ...(input.madeBy !== undefined && { madeBy: input.madeBy }),
            createdAt: now.toISOString(),
            ...(until !== undefined && { until: until.toISOString() }),
            ...(input.token !== undefined && { token: input.token, tokenHash }),
            ...(input.label !== undefined && { label: input.label }),
            ...(input.requestDays !== undefined && { requestDays: input.requestDays })
        };
        this.put(id, record);
        return permissionOf(id, this.owner, record);
    }

    /**
     * Revokes an entry and everything passed on from it that still holds; answers the ids revoked. A person's access to
     * the owner's apps ending (an `opened` or `access.*` entry) ends their `bound` entries here too (`endBound`)
     */
    revoke(id: string, now: Date, by: string | undefined): string[] {
        const tree: string[] = [];
        const seen = new Set<string>();
        const queue = this.entries.has(id) ? [id] : [];
        while (queue.length > 0) {
            const next = queue.shift() as string;
            if (seen.has(next)) continue;
            seen.add(next);
            tree.push(next);
            for (const [child, record] of this.entries) if (record.parent === next) queue.push(child);
        }
        const revoked = tree.filter((each) => this.entries.get(each)?.revokedAt === undefined);
        for (const each of revoked) this.revokeOne(each, now, by);
        const subjects = new Set(revoked.map((each) => this.entries.get(each) as StoredPermission).filter((record) => givesAccess(record.kind)).map((record) => record.subject));
        for (const subject of subjects) revoked.push(...this.endBound(subject, now, by));
        return revoked;
    }

    private revokeOne(id: string, now: Date, by: string | undefined): void {
        this.patch(id, { revokedAt: now.toISOString(), revokedDay: dayKey(now), ...(by !== undefined && { revokedBy: by }) });
    }

    /**
     * Revokes a person's `bound` entries here (docs/design/statenet-requests.md) unless they still hold an `opened` or
     * `access.*` entry: they write the owner's datasets only while they can open its apps. Answers the ids revoked
     */
    endBound(subject: string, now: Date, by: string | undefined): string[] {
        const entries = this.all().filter((entry) => entry.subject === subject);
        if (entries.some((entry) => givesAccess(entry.kind) && holds(entry, now))) return [];
        const bound = entries.filter((entry) => entry.kind === 'bound' && entry.revokedAt === undefined).map((entry) => entry.id);
        for (const id of bound) this.revokeOne(id, now, by);
        return bound;
    }

    /** Revokes every live entry a filter takes, with everything passed on from them; the ids revoked */
    revokeAll(filter: PermissionFilter, now: Date, by: string | undefined): string[] {
        const ids = this.held({ ...filter, live: true }).sort(oldestFirst).map((entry) => entry.id);
        const revoked: string[] = [];
        for (const id of ids) revoked.push(...this.revoke(id, now, by));
        return revoked;
    }

    /** Sets how long requests wait on the live `bound` entries of a pattern */
    setRequestDays(pattern: string, days: number): void {
        for (const entry of this.held({ kinds: ['bound'], pattern, live: true })) this.patch(entry.id, { requestDays: days });
    }

    /** Gives a person, by subject, the management of an app (a `creator` entry), once */
    ensureCreator(pattern: string, subject: string, userId: string, now: Date): void {
        if (this.held({ pattern, subject, kinds: ['creator'], live: true }).length > 0) return;
        this.make({ owner: this.owner, pattern, subject, rights: ['read', 'write', 'share'], kind: 'creator', madeBy: userId }, now);
    }

    /** Records that an entry was used to sign a token */
    used(id: string, now: Date): void {
        this.patch(id, { lastUsedAt: now.toISOString() });
    }

    /**
     * The entries that give one of these subjects something at a path now: their pattern covers the path, and they and
     * their ancestors hold
     */
    holding(subjects: ReadonlySet<string>, path: string, now: Date): Permission[] {
        return this.all().filter((entry) => {
            if (!subjects.has(entry.subject) || !holds(entry, now)) return false;
            const pattern = grantPattern(entry.pattern);
            if (pattern === undefined || !patternCovers(pattern, path)) return false;
            return entry.parent === undefined || this.chain(entry.parent).every((ancestor) => holds(ancestor, now));
        });
    }
}
