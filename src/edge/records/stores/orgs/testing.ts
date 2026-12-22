import type { OwnerRow, OwnerStore } from '../../../../node/stores.js';
import { OwnerNumbers } from '../../../../node/OwnerNumbers.js';
import { MemoryEdgeRecords, set } from '../../records.js';
import type { OwnerKind } from '../../records.js';
import type { MakeInput, PermissionFilter, PermissionStore } from '../../../stores/permissions.js';
import { OrgError } from '../../../stores/orgs.js';

/** Edge records in memory that keep their owners as the owner store does, for `OwnerNumbers` and the permission fake */
export class TestRecords extends MemoryEdgeRecords {
    readonly rows: OwnerRow[] = [];

    override async register(kind: OwnerKind, id: string, workspaceId: string): Promise<string> {
        const number = await super.register(kind, id, workspaceId);
        if (!this.rows.some((row) => row.id === id)) this.rows.push({ number, kind, id, ...(kind === 'org' && { workspaceId }) });
        return number;
    }

    /** The owner store over the owners registered */
    get ownerStore(): OwnerStore {
        return {
            all: async () => this.rows,
            byIds: async (ids) => this.rows.filter((row) => ids.includes(row.id) || (row.workspaceId !== undefined && ids.includes(row.workspaceId))),
            byNumber: async (number) => this.rows.filter((row) => row.number === number)
        };
    }

    numbers(): OwnerNumbers {
        return new OwnerNumbers(this.ownerStore);
    }

    /** Makes a person with an account, registered as an owner; their id */
    async person(id: string, name: string, email: string, emailVerified = true): Promise<string> {
        await this.register('user', id, id);
        await this.change(id, () => ({ writes: [set({ name, email, emailVerified, createdAt: new Date().toISOString() }, 'account')], result: undefined }));
        return id;
    }
}

/** The permission store as the org stores call it: what was made and revoked, and owners' numbers from the records */
export class FakePermissions {
    readonly made: MakeInput[] = [];
    readonly revoked: PermissionFilter[] = [];
    readonly ended: Array<{ readonly owner: string; readonly subject: string }> = [];

    constructor(private readonly records: TestRecords) {}

    get store(): PermissionStore {
        return this as unknown as PermissionStore;
    }

    at(): PermissionStore {
        return this.store;
    }

    async numberOf(id: string): Promise<string | undefined> {
        return this.records.rows.find((row) => row.id === id || row.workspaceId === id)?.number;
    }

    async make(input: MakeInput): Promise<unknown> {
        this.made.push(input);
        return { ...input, id: `p${this.made.length}`, createdAt: new Date().toISOString() };
    }

    async revokeAll(filter: PermissionFilter): Promise<string[]> {
        this.revoked.push(filter);
        return [];
    }

    async endBound(owner: string, subject: string): Promise<string[]> {
        this.ended.push({ owner, subject });
        return [];
    }

    async held(filter: PermissionFilter): Promise<unknown[]> {
        return this.made.filter((entry) => entry.owner === filter.owner).map((entry, index) => ({ ...entry, id: `p${index + 1}`, createdAt: '2026-12-22T00:00:00.000Z' }));
    }
}

/** A clock that moves on a millisecond each time it is read, from a start */
export function tickingClock(start = '2026-12-22T10:00:00.000Z'): { now: () => Date; advance: (ms: number) => void } {
    let at = Date.parse(start);
    return {
        now: () => new Date(at++),
        advance: (ms) => {
            at += ms;
        }
    };
}

/** The status of an `OrgError` a promise is refused with; undefined when it resolves, -1 for another error */
export const status = async (work: Promise<unknown>): Promise<number | undefined> => work.then(() => undefined).catch((error: unknown) => (error instanceof OrgError ? error.status : -1));
