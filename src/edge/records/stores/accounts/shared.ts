import type { JsonValue } from '@punyts/state-sync';
import type { JsonObject } from '../../lookups.js';
import { collection, expiredIn, hashKey, keyHash, remove } from '../../records.js';
import type { EdgeWrite } from '../../records.js';

/** Every token the browser or an agent holds is 32 random bytes in base64url: 43 characters */
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A record as a value to write: a plain object whose optional fields are left out, never undefined */
export const asJson = (value: object): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;

/** The ISO time a session of a person's records ends, by its hash, while it is live at `now` */
export function liveSessionEnd(records: JsonObject, sessionHash: string, now: Date): string | undefined {
    const expiresAt = collection(records, 'sessions')[hashKey(sessionHash)]?.['expiresAt'];
    return typeof expiresAt === 'string' && expiresAt > now.toISOString() ? expiresAt : undefined;
}

/** The deletes of the agents' asks and tokens that hang on sessions, by the sessions' hashes: they end with them */
export function agentsOfSessions(records: JsonObject, sessionHashes: ReadonlySet<string>): EdgeWrite[] {
    const writes: EdgeWrite[] = [];
    for (const kind of ['agentAsks', 'agentTokens'] as const) {
        for (const [key, record] of Object.entries(collection(records, kind))) {
            if (typeof record['sessionHash'] === 'string' && sessionHashes.has(record['sessionHash'])) writes.push(remove(kind, key));
        }
    }
    return writes;
}

/** The deletes of a person's expired sessions, with the agents that hang on them */
export function expiredSessions(records: JsonObject, now: Date): EdgeWrite[] {
    const expired = expiredIn(records, 'expiresAt', now, 'sessions');
    const hashes = new Set(expired.map((write) => keyHash(write.path.slice('$.sessions.'.length))));
    return [...expired, ...agentsOfSessions(records, hashes)];
}
