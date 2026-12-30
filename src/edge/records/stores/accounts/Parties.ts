import { randomUUID } from 'node:crypto';
import type { PartyStore } from '../../../stores/parties.js';
import { recordAt, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import type { JsonObject } from '../../lookups.js';
import { accountOf } from './Accounts.js';

/** A member's account in a workspace's owner's records, `parties.<userId>` */
export interface PartyRecord {
    readonly party: string;
    readonly createdAt: string;
}

/** The party a workspace's records hold for a person, if any */
export function partyIn(records: JsonObject, userId: string): string | undefined {
    const record = recordAt(records, 'parties', userId.toLowerCase());
    const party = typeof record === 'object' && record !== null && !Array.isArray(record) ? record['party'] : undefined;
    return typeof party === 'string' ? party : undefined;
}

/** The write that gives a person a party in a workspace, or undefined when they have one */
export function partyWrite(records: JsonObject, userId: string, now: Date): { readonly keys: readonly string[]; readonly value: PartyRecord } | undefined {
    if (partyIn(records, userId) !== undefined) return undefined;
    return { keys: ['parties', userId.toLowerCase()], value: { party: randomUUID(), createdAt: now.toISOString() } };
}

/** The members' parties, in each workspace's owner's records (`parties.<userId>`: `PartyRecord`) */
export class Parties implements PartyStore {
    constructor(private readonly records: EdgeRecords) {}

    async find(workspaceId: string, userId: string): Promise<string | undefined> {
        return partyIn(await this.records.read(workspaceId), userId);
    }

    async userOf(workspaceId: string, party: string): Promise<string | undefined> {
        const parties = recordAt(await this.records.read(workspaceId), 'parties');
        if (typeof parties !== 'object' || parties === null || Array.isArray(parties)) return undefined;
        for (const [userId, record] of Object.entries(parties)) {
            if (typeof record === 'object' && record !== null && !Array.isArray(record) && record['party'] === party) return userId;
        }
        return undefined;
    }

    async partyOf(workspaceId: string, userId: string): Promise<string | undefined> {
        const found = await this.find(workspaceId, userId);
        if (found !== undefined) return found;
        // a party is a person's: an agent, a test run or an org gets none
        if (accountOf(await this.records.read(userId)) === undefined) return undefined;
        return this.records.change(workspaceId, (records) => {
            const write = partyWrite(records, userId, new Date());
            if (write === undefined) return { writes: [], result: partyIn(records, userId) as string };
            return { writes: [set({ ...write.value }, ...write.keys)], result: write.value.party };
        });
    }
}
