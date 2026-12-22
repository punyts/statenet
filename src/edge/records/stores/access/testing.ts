import { randomUUID } from 'node:crypto';
import { OwnerNumbers } from '../../../../node/OwnerNumbers.js';
import type { OwnerRow } from '../../../../node/stores.js';
import { set, MemoryEdgeRecords } from '../../records.js';

/** Edge records in memory with the owners' numbers they give, for the access stores' tests */
export interface AccessFixture {
    readonly records: MemoryEdgeRecords;
    readonly numbers: OwnerNumbers;
    /** Registers a person with an account; answers their id */
    person(name: string): Promise<string>;
    /** Registers an org with its workspace; answers both ids */
    org(): Promise<{ readonly id: string; readonly workspaceId: string }>;
    /** An owner's number */
    number(id: string): Promise<string>;
}

/** Edge records in memory, with a clock, and an `OwnerNumbers` over the owners they register */
export function accessFixture(now: () => Date = () => new Date()): AccessFixture {
    const records = new MemoryEdgeRecords(now);
    const rows: OwnerRow[] = [];
    const numbers = new OwnerNumbers({
        all: async () => rows,
        byIds: async (ids) => rows.filter((row) => ids.includes(row.id) || (row.workspaceId !== undefined && ids.includes(row.workspaceId))),
        byNumber: async (number) => rows.filter((row) => row.number === number)
    });
    return {
        records,
        numbers,
        async person(name) {
            const id = randomUUID();
            rows.push({ kind: 'user', id, number: await records.register('user', id, id) });
            await records.change(id, () => ({ writes: [set({ name, emailVerified: false, createdAt: now().toISOString() }, 'account')], result: undefined }));
            return id;
        },
        async org() {
            const id = randomUUID();
            const workspaceId = randomUUID();
            rows.push({ kind: 'org', id, workspaceId, number: await records.register('org', id, workspaceId) });
            return { id, workspaceId };
        },
        async number(id) {
            return numbers.nameOf(id);
        }
    };
}
