import { randomBytes } from 'node:crypto';
import { SESSION_DAYS } from '../../../stores/accounts.js';
import type { Session, SessionStore } from '../../../stores/accounts.js';
import { tokenKey } from '../../layout.js';
import { collection, keyHash, remove, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { agentsOfSessions, expiredSessions, TOKEN } from './shared.js';

const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

/**
 * Signed-in sessions, in the person's records (`sessions.<tokenKey>`). The token is 32 random bytes, sent only in the
 * session cookie; the records keep its hash, so they alone open nothing. An expired session is never found, and is
 * deleted when the same person starts another. The agents a session allowed end with it
 */
export class Sessions implements SessionStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** Starts a session for a user and returns its token, for the cookie */
    async start(userId: string): Promise<string> {
        const token = randomBytes(32).toString('base64url');
        const now = this.now();
        await this.records.change(userId, (records) => ({
            writes: [...expiredSessions(records, now), set({ createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + SESSION_MS).toISOString() }, 'sessions', tokenKey(token))],
            result: undefined
        }));
        return token;
    }

    /** The live session of a token, or `undefined` for a token that is malformed, unknown or expired */
    async find(token: string | undefined): Promise<Session | undefined> {
        if (token === undefined || !TOKEN.test(token)) return undefined;
        const hit = (await this.records.find('session', tokenKey(token)))[0];
        const createdAt = hit?.value['createdAt'];
        const expiresAt = hit?.value['expiresAt'];
        if (hit === undefined || typeof createdAt !== 'string' || typeof expiresAt !== 'string' || expiresAt <= this.now().toISOString()) return undefined;
        return { userId: hit.owner, createdAt, expiresAt };
    }

    /** Ends the session of a token; nothing happens for an unknown one */
    async end(token: string | undefined): Promise<void> {
        if (token === undefined || !TOKEN.test(token)) return;
        const key = tokenKey(token);
        const hit = (await this.records.find('session', key))[0];
        if (hit === undefined) return;
        await this.records.change(hit.owner, (records) => {
            if (collection(records, 'sessions')[key] === undefined) return { writes: [], result: undefined };
            return { writes: [remove('sessions', key), ...agentsOfSessions(records, new Set([keyHash(key)]))], result: undefined };
        });
    }

    /** Ends every session of a user, such as one removed from everything; returns the keys (`sessionKeyOf`) of those ended */
    async endAll(userId: string): Promise<string[]> {
        return this.records.change(userId, (records) => {
            const keys = Object.keys(collection(records, 'sessions'));
            const hashes = keys.map(keyHash);
            return { writes: [...keys.map((key) => remove('sessions', key)), ...agentsOfSessions(records, new Set(hashes))], result: hashes };
        });
    }
}
