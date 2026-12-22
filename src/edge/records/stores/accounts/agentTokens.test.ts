import { createHash, randomBytes } from 'node:crypto';
import { sessionKeyOf } from '../../../stores/accounts.js';
import { MemoryEdgeRecords } from '../../records.js';
import { Accounts } from './Accounts.js';
import { AgentTokens } from './AgentTokens.js';
import { Sessions } from './Sessions.js';

const REDIRECT = 'http://127.0.0.1:53111/callback';

/** A PKCE verifier and its S256 challenge */
function pkce(): { verifier: string; challenge: string } {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** A signed-in person: their id and their session's token */
async function person(records: MemoryEdgeRecords, now: () => Date = () => new Date()): Promise<{ userId: string; session: string; sessions: Sessions }> {
    const user = await new Accounts(records, now).signIn({ provider: 'dev', subject: 'ana' }, { name: 'Ana' });
    const sessions = new Sessions(records, now);
    return { userId: user.id, session: await sessions.start(user.id), sessions };
}

describe('AgentTokens', () => {
    it('should give an agent tokens for the person once they allow its ask, with the verifier of its challenge', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const { userId, session } = await person(records);
        const tokens = new AgentTokens(records);
        const { verifier, challenge } = pkce();
        const id = await tokens.ask(userId, sessionKeyOf(session), { redirectUri: REDIRECT, challenge, state: 's1' });

        // Act
        const allowed = await tokens.allow(id, sessionKeyOf(session));
        const wrongVerifier = await tokens.exchange(allowed?.code, pkce().verifier, REDIRECT);
        const allowedAgain = await tokens.allow(id, sessionKeyOf(session));

        // Assert
        expect(allowed).toMatchObject({ redirectUri: REDIRECT, state: 's1' });
        expect(wrongVerifier).toBeUndefined();
        expect(allowedAgain).toBeUndefined();
        // the code was spent by the wrong verifier, so a second ask is needed
        const id2 = await tokens.ask(userId, sessionKeyOf(session), { redirectUri: REDIRECT, challenge, state: 's2' });
        const code = (await tokens.allow(id2, sessionKeyOf(session)))?.code;
        expect(await tokens.exchange(code, verifier, 'http://127.0.0.1:1/other')).toBeUndefined();
        const id3 = await tokens.ask(userId, sessionKeyOf(session), { redirectUri: REDIRECT, challenge, state: 's3' });
        const pair = await tokens.exchange((await tokens.allow(id3, sessionKeyOf(session)))?.code, verifier, REDIRECT);
        expect(pair?.expiresIn).toBe(3600);
        expect(await tokens.find(pair?.accessToken)).toEqual({ userId, agentId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
        expect(JSON.stringify(await records.read(userId))).not.toContain(pair?.accessToken);
    });

    it('should refuse an ask allowed from another session', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const { userId, session, sessions } = await person(records);
        const other = await sessions.start(userId);
        const tokens = new AgentTokens(records);
        const id = await tokens.ask(userId, sessionKeyOf(session), { redirectUri: REDIRECT, challenge: pkce().challenge, state: '' });

        // Act
        const allowed = await tokens.allow(id, sessionKeyOf(other));

        // Assert
        expect(allowed).toBeUndefined();
    });

    it("should rotate the refresh token, keep the agent's id, and end the access an hour on", async () => {
        // Arrange
        let now = new Date('2026-11-20T10:00:00Z');
        const records = new MemoryEdgeRecords(() => now);
        const { userId, session } = await person(records, () => now);
        const tokens = new AgentTokens(records, () => now);
        const { verifier, challenge } = pkce();
        const id = await tokens.ask(userId, sessionKeyOf(session), { redirectUri: REDIRECT, challenge, state: '' });
        const first = await tokens.exchange((await tokens.allow(id, sessionKeyOf(session)))?.code, verifier, REDIRECT);
        const agentId = (await tokens.find(first?.accessToken))?.agentId;

        // Act
        now = new Date('2026-11-20T11:00:01Z');
        const expired = await tokens.find(first?.accessToken);
        const second = await tokens.refresh(first?.refreshToken);
        const reused = await tokens.refresh(first?.refreshToken);

        // Assert
        expect(expired).toBeUndefined();
        expect(agentId).toBeDefined();
        expect(await tokens.find(second?.accessToken)).toEqual({ userId, agentId });
        expect(reused).toBeUndefined();
    });

    it('should end the agent with the session that allowed it', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const { userId, session, sessions } = await person(records);
        const tokens = new AgentTokens(records);
        const { verifier, challenge } = pkce();
        const id = await tokens.ask(userId, sessionKeyOf(session), { redirectUri: REDIRECT, challenge, state: '' });
        const pair = await tokens.exchange((await tokens.allow(id, sessionKeyOf(session)))?.code, verifier, REDIRECT);

        // Act
        await sessions.end(session);

        // Assert
        expect(await tokens.find(pair?.accessToken)).toBeUndefined();
        expect(await tokens.refresh(pair?.refreshToken)).toBeUndefined();
        expect(await records.read(userId)).toMatchObject({ agentAsks: {}, agentTokens: {} });
    });

    it('should never let a refresh token outlast the session that allowed it', async () => {
        // Arrange
        let now = new Date('2026-11-20T10:00:00Z');
        const records = new MemoryEdgeRecords(() => now);
        const { userId, session } = await person(records, () => now);
        const tokens = new AgentTokens(records, () => now);
        const { verifier, challenge } = pkce();
        now = new Date('2026-12-20T09:30:00Z');
        const id = await tokens.ask(userId, sessionKeyOf(session), { redirectUri: REDIRECT, challenge, state: '' });

        // Act
        const pair = await tokens.exchange((await tokens.allow(id, sessionKeyOf(session)))?.code, verifier, REDIRECT);
        now = new Date('2026-12-20T10:00:01Z');

        // Assert
        expect(pair?.expiresIn).toBe(1800);
        expect(await tokens.refresh(pair?.refreshToken)).toBeUndefined();
    });

    it('should refuse an ask that is not an agent\'s, and malformed tokens', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const { userId, session } = await person(records);
        const tokens = new AgentTokens(records);

        // Act
        const ask = tokens.ask(userId, sessionKeyOf(session), { redirectUri: 'https://evil.example/cb', challenge: pkce().challenge, state: '' });

        // Assert
        await expect(ask).rejects.toThrow();
        expect(await tokens.allow('short', sessionKeyOf(session))).toBeUndefined();
        expect(await tokens.exchange('A'.repeat(43), 'B'.repeat(43), REDIRECT)).toBeUndefined();
        expect(await tokens.refresh(undefined)).toBeUndefined();
        expect(await tokens.find('A'.repeat(43))).toBeUndefined();
    });
});
