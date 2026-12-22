import { groupSubject, type Holder, type MakeInput, MAX_DEPTH, membersSubject, ownerSubject, type Permission, PermissionError, type PermissionFilter, type PermissionStore, type Right } from '../../../stores/permissions.js';
import { type AuditEntry, ORG_ROLES, type OrgRole } from '../../../stores/orgs.js';
import { audit, auditWrite } from '../../audit.js';
import { dayKey, SYSTEM_RECORDS } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { applyWrites, collection, type EdgeRecords, type EdgeWrite } from '../../records.js';
import { checkMake, holds, ordered, PermissionBook } from './PermissionBook.js';
import { canonicalOwner, NUMBER, numberOf, type OwnerNames, UUID, workspaceOfNumber } from './shared.js';

/** The owners' changes a transaction holds until it ends: each owner's records as the transaction sees them, and its writes */
class Batch {
    readonly owners = new Map<string, { state: JsonObject; readonly writes: EdgeWrite[] }>();
}

/** The kinds `sharedBy` leaves out: they come with an org or an app */
const NOT_SHARED = ['admins', 'creator', 'bound'];

const DAY_MS = 86_400_000;

/**
 * The permission table (docs/design/statenet-permissions.md) over the edge's records: every entry is in the records of
 * the owner it is of (`permissions.<id>`), and entries are found across owners by the `permission`,
 * `permission-subject`, `permission-maker`, `permission-token` and `permission-revoked` lookups. An entry passed on is
 * never wider than its parent and is under the same owner, so a chain, a revocation and `endBound` are each one change
 * of one owner's records. A check (`holding`, `allows`) reads the owner's records once. A transaction keeps its writes
 * and changes each owner's records once when it ends, the writes of one owner together
 */
export class Permissions implements PermissionStore {
    private batch: Batch | undefined;

    constructor(
        private readonly records: EdgeRecords,
        private readonly numbers: OwnerNames,
        private readonly now: () => Date = () => new Date()
    ) {}

    private bound(now: () => Date, batch: Batch | undefined): Permissions {
        const table = new Permissions(this.records, this.numbers, now);
        table.batch = batch;
        return table;
    }

    at(now: Date): Permissions {
        return this.bound(() => now, this.batch);
    }

    async transaction<T>(work: (table: PermissionStore) => Promise<T>): Promise<T> {
        if (this.batch !== undefined) return work(this);
        const batch = new Batch();
        const result = await work(this.bound(this.now, batch));
        for (const [owner, pending] of batch.owners) {
            if (pending.writes.length > 0) await this.records.change(owner, () => ({ writes: pending.writes, result: undefined }));
        }
        return result;
    }

    /** An owner's records, as the transaction sees them when the table is in one */
    private async read(owner: string): Promise<JsonObject> {
        const pending = this.batch?.owners.get(owner);
        return pending === undefined ? this.records.read(owner) : structuredClone(pending.state);
    }

    /** Changes an owner's records, or keeps the writes for the end of the transaction the table is in */
    private async change<T>(owner: string, work: (records: JsonObject) => { writes: EdgeWrite[]; result: T }): Promise<T> {
        if (this.batch === undefined) return this.records.change(owner, work);
        let pending = this.batch.owners.get(owner);
        if (pending === undefined) {
            pending = { state: await this.records.read(owner), writes: [] };
            this.batch.owners.set(owner, pending);
        }
        const { writes, result } = work(structuredClone(pending.state));
        pending.writes.push(...writes);
        pending.state = applyWrites(pending.state, writes);
        return result;
    }

    /** The records' owner of an owner number; an error for a number no owner has */
    private async ownerOf(number: string): Promise<string> {
        const owner = await workspaceOfNumber(this.numbers, number);
        if (owner === undefined) throw new PermissionError(404, 'No such owner.');
        return owner;
    }

    /** Changes the permissions of an owner, by number */
    private async withBook<T>(number: string, work: (book: PermissionBook) => T): Promise<T> {
        const owner = await this.ownerOf(number);
        return this.change(owner, (records) => {
            const book = new PermissionBook(number, records);
            const result = work(book);
            return { writes: book.writes, result };
        });
    }

    /** Reads the permissions of an owner, by number; none for a number no owner has */
    private async book(number: string): Promise<PermissionBook> {
        const owner = await workspaceOfNumber(this.numbers, number);
        return new PermissionBook(number, owner === undefined ? {} : await this.read(owner));
    }

    /** The owner number whose records hold an entry, by its id */
    private async locate(id: string): Promise<string | undefined> {
        if (!UUID.test(id)) return undefined;
        for (const [owner, pending] of this.batch?.owners ?? []) if (collection(pending.state, 'permissions')[id] !== undefined) return numberOf(this.numbers, owner);
        const hit = (await this.records.find('permission', id))[0];
        return hit === undefined ? undefined : numberOf(this.numbers, hit.owner);
    }

    /** The owner numbers a lookup finds entries in, and the ones the transaction has changed */
    private async ownersFound(lookup: string, key: string): Promise<string[]> {
        const owners = new Set((await this.records.find(lookup, key)).map((hit) => hit.owner));
        for (const owner of this.batch?.owners.keys() ?? []) owners.add(owner);
        return this.numbersOf([...owners]);
    }

    private async numbersOf(owners: readonly string[]): Promise<string[]> {
        const numbers = new Set<string>();
        for (const owner of owners) {
            const number = await numberOf(this.numbers, owner);
            if (number !== undefined) numbers.add(number);
        }
        return [...numbers];
    }

    /** The owner numbers whose entries a filter can take */
    private async ownersOf(filter: PermissionFilter): Promise<string[]> {
        if (filter.owner !== undefined) return NUMBER.test(filter.owner) ? [filter.owner] : [];
        if (filter.subject !== undefined) return this.ownersFound('permission-subject', filter.subject);
        if (filter.madeBy !== undefined) return this.ownersFound('permission-maker', filter.madeBy);
        return this.numbersOf([...(await this.records.owners('user')), ...(await this.records.owners('org')), ...(await this.records.owners('system'))]);
    }

    numberOf(id: string): Promise<string | undefined> {
        return numberOf(this.numbers, id);
    }

    workspaceOf(number: string): Promise<string | undefined> {
        return workspaceOfNumber(this.numbers, number);
    }

    async get(id: string): Promise<Permission | undefined> {
        const owner = await this.locate(id);
        return owner === undefined ? undefined : (await this.book(owner)).get(id);
    }

    async revokedAmong(ids: readonly string[]): Promise<ReadonlySet<string>> {
        const revoked = new Set<string>();
        for (const id of new Set(ids.filter((each) => UUID.test(each)))) {
            const hits = await this.records.find('permission', id);
            if (hits.some((hit) => typeof hit.value['revokedAt'] === 'string')) revoked.add(id);
        }
        return revoked;
    }

    /** The ids of the entries revoked after a time: the `permission-revoked` lookup of each day from then to now */
    async revokedSince(since: Date): Promise<string[]> {
        const after = since.toISOString();
        const ids = new Set<string>();
        const end = dayKey(this.now());
        for (let day = Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()); dayKey(new Date(day)) <= end; day += DAY_MS) {
            for (const hit of await this.records.find('permission-revoked', dayKey(new Date(day)))) {
                const at = hit.value['revokedAt'];
                if (typeof at === 'string' && at > after) ids.add(hit.path.slice('$.permissions.'.length));
            }
        }
        return [...ids];
    }

    async held(filter: PermissionFilter): Promise<Permission[]> {
        const found: Permission[] = [];
        for (const owner of await this.ownersOf(filter)) found.push(...(await this.book(owner)).held(filter));
        return ordered(found, filter);
    }

    async sharedBy(owner: string, userId: string): Promise<Permission[]> {
        const maker = userId.toLowerCase();
        const byId = new Map<string, Permission>();
        if (NUMBER.test(owner)) for (const entry of (await this.book(owner)).all()) byId.set(entry.id, entry);
        for (const number of await this.ownersFound('permission-maker', maker)) {
            for (const entry of (await this.book(number)).held({ madeBy: maker })) byId.set(entry.id, entry);
        }
        return ordered(
            [...byId.values()].filter((entry) => !NOT_SHARED.includes(entry.kind)),
            { newestFirst: true, limit: 500 }
        );
    }

    async make(input: MakeInput): Promise<Permission> {
        const now = this.now();
        checkMake(input);
        if (input.parent !== undefined) {
            // a parent in another owner's records: refused as the table refused it, by its chain first
            const parentOwner = await this.locate(input.parent);
            if (parentOwner !== undefined && parentOwner !== input.owner) {
                const chain = (await this.book(parentOwner)).chain(input.parent);
                if (!chain.every((entry) => holds(entry, now))) throw new PermissionError(404, 'That grant is not there any more.');
                if (chain.length >= MAX_DEPTH) throw new PermissionError(400, 'That grant was passed on too many times.');
                throw new PermissionError(403, 'A grant passed on can only be narrower than the one it came from.');
            }
        }
        return this.withBook(input.owner, (book) => book.make(input, now));
    }

    async revoke(id: string, by: string | undefined): Promise<string[]> {
        const owner = await this.locate(id);
        if (owner === undefined) return [];
        const now = this.now();
        return this.withBook(owner, (book) => book.revoke(id, now, by));
    }

    async revokeAll(filter: PermissionFilter, by: string | undefined): Promise<string[]> {
        const { newestFirst: _newest, limit: _limit, ...taken } = filter;
        const now = this.now();
        const revoked: string[] = [];
        for (const owner of await this.ownersOf(taken)) {
            if ((await this.book(owner)).held({ ...taken, live: true }).length === 0) continue;
            revoked.push(...(await this.withBook(owner, (book) => book.revokeAll(taken, now, by))));
        }
        return revoked;
    }

    async endBound(owner: string, subject: string, by: string | undefined): Promise<string[]> {
        if (!NUMBER.test(owner)) return [];
        const now = this.now();
        return this.withBook(owner, (book) => book.endBound(subject, now, by));
    }

    async setRequestDays(owner: string, pattern: string, days: number): Promise<void> {
        if (!NUMBER.test(owner)) return;
        await this.withBook(owner, (book) => book.setRequestDays(pattern, days));
    }

    async ensureCreator(owner: string, pattern: string, userId: string): Promise<void> {
        const number = await this.numberOf(userId);
        if (number === undefined) return;
        const now = this.now();
        await this.withBook(owner, (book) => book.ensureCreator(pattern, ownerSubject(number), userId, now));
    }

    async chain(id: string): Promise<Permission[]> {
        const owner = await this.locate(id);
        return owner === undefined ? [] : (await this.book(owner)).chain(id);
    }

    /** Who a person is to the table: their own number, everyone, and each org they are a member of (its role and the roles below, its groups) */
    async holder(userId: string): Promise<Holder | undefined> {
        const number = await this.numberOf(userId);
        if (number === undefined) return undefined;
        const subjects = [ownerSubject(number), 'everyone'];
        const orgSubjects = new Map<string, string>();
        for (const hit of await this.records.find('org-member', userId)) {
            const org = await numberOf(this.numbers, hit.owner);
            if (org === undefined) continue;
            const role = hit.value['role'] as OrgRole;
            orgSubjects.set(ownerSubject(org), org);
            subjects.push(ownerSubject(org), membersSubject(org));
            // a role reaches every role below it
            for (const below of ORG_ROLES.slice(ORG_ROLES.indexOf(role))) subjects.push(membersSubject(org, below));
            const records = await this.read(await canonicalOwner(this.numbers, hit.owner));
            for (const [groupId, group] of Object.entries(collection(records, 'groups'))) {
                const members = group['members'];
                if (typeof members === 'object' && members !== null && !Array.isArray(members) && members[userId] === true) subjects.push(groupSubject(org, groupId));
            }
        }
        return { userId, number, subjects, orgSubjects };
    }

    /**
     * The entries that give a person something at a path of an owner's tree now: their subject is the person, an org
     * they act for (outside its own tree), a membership, role or group of theirs, or everyone; their pattern covers the
     * path; they and their ancestors hold. Reads the owner's records once
     */
    async holding(holder: Holder, owner: string, path: string): Promise<Permission[]> {
        if (!NUMBER.test(owner)) return [];
        const subjects = new Set(holder.subjects.filter((subject) => holder.orgSubjects.get(subject) !== owner));
        return (await this.book(owner)).holding(subjects, path, this.now());
    }

    async allows(userId: string, owner: string, path: string, right: Right): Promise<boolean> {
        const holder = await this.holder(userId);
        if (holder === undefined) return false;
        if (holder.number === owner) return true;
        return (await this.holding(holder, owner, path)).some((entry) => entry.rights.includes(right));
    }

    async used(id: string): Promise<void> {
        const owner = await this.locate(id);
        if (owner === undefined) return;
        const now = this.now();
        await this.withBook(owner, (book) => book.used(id, now));
    }

    /** Writes one event to the org's audit log (the system owner's for none), with the transaction's writes when the table is in one */
    async audit(entry: AuditEntry): Promise<void> {
        if (this.batch === undefined) return audit(this.records, entry, this.now());
        const owner = entry.orgId === undefined ? SYSTEM_RECORDS : await canonicalOwner(this.numbers, entry.orgId);
        const at = this.now();
        await this.change(owner, () => ({ writes: [auditWrite(entry, at)], result: undefined }));
    }
}
