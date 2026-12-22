import { randomBytes, randomUUID } from 'node:crypto';
import { AGENT_ACCESS_SECONDS, AGENT_ASK_MINUTES, AGENT_REFRESH_DAYS, isAgentAsk, sessionKeyOf } from '../../../stores/accounts.js';
import type { AgentAsk, AgentTokenPair, AgentTokenStore } from '../../../stores/accounts.js';
import { tokenKey } from '../../layout.js';
import type { AgentAskRecord, AgentTokenRecord } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { collection, expiredIn, hashKey, remove, set } from '../../records.js';
import type { EdgeRecords, EdgeWrite } from '../../records.js';
import { asJson, liveSessionEnd, TOKEN } from './shared.js';

const ASK_MS = AGENT_ASK_MINUTES * 60 * 1000;
const ACCESS_MS = AGENT_ACCESS_SECONDS * 1000;
const REFRESH_MS = AGENT_REFRESH_DAYS * 24 * 60 * 60 * 1000;

const newToken = (): string => randomBytes(32).toString('base64url');

/** A PKCE verifier is 43 to 128 of its characters */
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/** The record key at the end of a path (`$.agentAsks.k…`) */
const lastKey = (path: string): string => path.slice(path.lastIndexOf('.') + 1);

/**
 * Agents signed in as a person, in the person's records (`agentAsks.<tokenKey(request)>`, `agentTokens.<tokenKey(access)>`;
 * docs/design/statenet-network.md, S10b). The person, signed in in a browser, sees an ask and allows it; the agent
 * trades the code with its PKCE verifier for an access token (an hour) and a refresh token (used once, 30 days).
 * Everything hangs on the browser session that allowed it, so ending that session ends the agent's access. Only hashes
 * are kept; the person's expired asks and tokens are deleted as new ones are written
 */
export class AgentTokens implements AgentTokenStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** Records an ask the person is shown, from their session (its key, `sessionKeyOf`); returns its id for the page */
    async ask(userId: string, sessionKey: string, ask: AgentAsk): Promise<string> {
        if (!isAgentAsk(ask)) throw new Error('Not an ask an agent may make');
        const id = newToken();
        const now = this.now();
        const record: AgentAskRecord = { sessionHash: sessionKey, challenge: ask.challenge, redirectUri: ask.redirectUri, state: ask.state, expiresAt: new Date(now.getTime() + ASK_MS).toISOString() };
        await this.records.change(userId, (records) => ({ writes: [...expiredIn(records, 'expiresAt', now, 'agentAsks'), set(asJson(record), 'agentAsks', tokenKey(id))], result: undefined }));
        return id;
    }

    /**
     * The person allows an ask, from the session it was shown in: where to send the agent, with its code. Once only;
     * `undefined` for an ask that is unknown, expired, already allowed or another session's
     */
    async allow(id: string | undefined, sessionKey: string): Promise<{ readonly redirectUri: string; readonly code: string; readonly state: string } | undefined> {
        if (id === undefined || !TOKEN.test(id)) return undefined;
        const key = tokenKey(id);
        const hit = (await this.records.find('agent-ask', key))[0];
        if (hit === undefined) return undefined;
        const code = newToken();
        return this.records.change(hit.owner, (records) => {
            const now = this.now();
            const ask = collection(records, 'agentAsks')[key] as unknown as AgentAskRecord | undefined;
            if (ask === undefined || ask.sessionHash !== sessionKey || ask.codeHash !== undefined || ask.expiresAt <= now.toISOString() || liveSessionEnd(records, sessionKey, now) === undefined) return { writes: [], result: undefined };
            return { writes: [set(asJson({ ...ask, codeHash: sessionKeyOf(code) }), 'agentAsks', key)], result: { redirectUri: ask.redirectUri, code, state: ask.state } };
        });
    }

    /**
     * Trades a code for tokens: once, with the verifier of its challenge and the redirect URI it was sent to, while its
     * session lasts. `undefined` for anything else; a code tried with the wrong verifier or redirect is spent
     */
    async exchange(code: string | undefined, verifier: string | undefined, redirectUri: string | undefined): Promise<AgentTokenPair | undefined> {
        if (code === undefined || verifier === undefined || redirectUri === undefined || !TOKEN.test(code) || !VERIFIER.test(verifier)) return undefined;
        const codeHash = sessionKeyOf(code);
        const hit = (await this.records.find('agent-code', codeHash))[0];
        if (hit === undefined) return undefined;
        const key = lastKey(hit.path);
        return this.records.change(hit.owner, (records) => {
            const now = this.now();
            const ask = collection(records, 'agentAsks')[key] as unknown as AgentAskRecord | undefined;
            if (ask === undefined || ask.codeHash !== codeHash || ask.expiresAt <= now.toISOString()) return { writes: [], result: undefined };
            const spent = remove('agentAsks', key);
            const sessionEnds = liveSessionEnd(records, ask.sessionHash, now);
            if (sessionEnds === undefined || ask.redirectUri !== redirectUri || sessionKeyOf(verifier) !== ask.challenge) return { writes: [spent], result: undefined };
            const issued = this.issue(records, randomUUID(), ask.sessionHash, sessionEnds, now);
            return { writes: [spent, ...issued.writes], result: issued.result };
        });
    }

    /** Trades a refresh token for a new pair; the old pair stops working. `undefined` once it is used, expired or its session ended */
    async refresh(refreshToken: string | undefined): Promise<AgentTokenPair | undefined> {
        if (refreshToken === undefined || !TOKEN.test(refreshToken)) return undefined;
        const refreshHash = sessionKeyOf(refreshToken);
        const hit = (await this.records.find('agent-refresh', refreshHash))[0];
        if (hit === undefined) return undefined;
        const key = lastKey(hit.path);
        return this.records.change(hit.owner, (records) => {
            const now = this.now();
            const token = collection(records, 'agentTokens')[key] as unknown as AgentTokenRecord | undefined;
            if (token === undefined || token.refreshHash !== refreshHash || token.refreshExpiresAt <= now.toISOString()) return { writes: [], result: undefined };
            const spent = remove('agentTokens', key);
            const sessionEnds = liveSessionEnd(records, token.sessionHash, now);
            if (sessionEnds === undefined) return { writes: [spent], result: undefined };
            const issued = this.issue(records, token.agentId, token.sessionHash, sessionEnds, now);
            return { writes: [spent, ...issued.writes], result: issued.result };
        });
    }

    /**
     * The person an access token acts as, and the agent's id, while it and its session last. The id stays the same
     * across refreshes: it is the actor of the changes the agent makes for the person
     */
    async find(accessToken: string | undefined): Promise<{ readonly userId: string; readonly agentId: string } | undefined> {
        if (accessToken === undefined || !TOKEN.test(accessToken)) return undefined;
        const now = this.now().toISOString();
        const hit = (await this.records.find('agent-access', tokenKey(accessToken)))[0];
        const { agentId, sessionHash, accessExpiresAt } = hit?.value ?? {};
        if (hit === undefined || typeof agentId !== 'string' || typeof sessionHash !== 'string' || typeof accessExpiresAt !== 'string' || accessExpiresAt <= now) return undefined;
        const session = (await this.records.find('session', hashKey(sessionHash))).find((found) => found.owner === hit.owner);
        const sessionEnds = session?.value['expiresAt'];
        if (typeof sessionEnds !== 'string' || sessionEnds <= now) return undefined;
        return { userId: hit.owner, agentId };
    }

    /** The writes of a new pair for an agent, never lasting past its session, with the person's expired tokens deleted */
    private issue(records: JsonObject, agentId: string, sessionHash: string, sessionEnds: string, now: Date): { readonly writes: EdgeWrite[]; readonly result: AgentTokenPair } {
        const accessToken = newToken();
        const refreshToken = newToken();
        const refreshEnds = Math.min(now.getTime() + REFRESH_MS, new Date(sessionEnds).getTime());
        const accessEnds = Math.min(now.getTime() + ACCESS_MS, refreshEnds);
        const record: AgentTokenRecord = {
            refreshHash: sessionKeyOf(refreshToken),
            agentId,
            sessionHash,
            createdAt: now.toISOString(),
            accessExpiresAt: new Date(accessEnds).toISOString(),
            refreshExpiresAt: new Date(refreshEnds).toISOString()
        };
        return {
            writes: [...expiredIn(records, 'refreshExpiresAt', now, 'agentTokens'), set(asJson(record), 'agentTokens', tokenKey(accessToken))],
            result: { accessToken, refreshToken, expiresIn: Math.max(1, Math.floor((accessEnds - now.getTime()) / 1000)) }
        };
    }
}
