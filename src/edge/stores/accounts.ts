import { createHash } from 'node:crypto';
import type { Identity, Profile, User } from '../accounts/identity.js';

/** How long a session lasts after sign-in */
export const SESSION_DAYS = 30;

/** A signed-in session */
export interface Session {
    readonly userId: string;
    readonly createdAt: string;
    readonly expiresAt: string;
}

/** How long a sign-in link for another device lasts */
export const DEVICE_LINK_MINUTES = 10;

/** How long the person has to allow an agent, and the agent to trade its code, after the ask */
export const AGENT_ASK_MINUTES = 10;

/** How long an agent's access token lasts */
export const AGENT_ACCESS_SECONDS = 60 * 60;

/** How long an agent's refresh token lasts, never past the session that allowed it */
export const AGENT_REFRESH_DAYS = 30;

/** Every agent token and PKCE challenge is 32 random bytes in base64url: 43 characters */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The longest `state` an agent may send, returned as it is */
const MAX_STATE = 200;

/** What an agent asks for: where to send the code, the PKCE challenge (S256) and its `state` */
export interface AgentAsk {
    readonly redirectUri: string;
    readonly challenge: string;
    readonly state: string;
}

/** The tokens an agent gets, as the token endpoint answers them */
export interface AgentTokenPair {
    readonly accessToken: string;
    readonly refreshToken: string;
    /** Seconds the access token lasts */
    readonly expiresIn: number;
}

/**
 * Whether a redirect URI is one an agent on the person's own computer listens on (RFC 8252): `http` to 127.0.0.1 or
 * [::1] with a port, no user, query or fragment
 */
export function isLoopbackRedirect(text: string): boolean {
    let url: URL;
    try {
        url = new URL(text);
    } catch {
        return false;
    }
    return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]') && url.port !== '' && url.username === '' && url.password === '' && url.search === '' && url.hash === '' && text.length <= 200;
}

/** Checks an ask's parts: a loopback redirect, an S256 challenge and a short `state` */
export function isAgentAsk(ask: { readonly redirectUri: string; readonly challenge: string; readonly state: string }): boolean {
    return isLoopbackRedirect(ask.redirectUri) && TOKEN.test(ask.challenge) && ask.state.length <= MAX_STATE;
}

/** A key for the session of a token that is safe to keep in memory and logs: the token's hash */
export function sessionKeyOf(token: string): string {
    return createHash('sha256').update(token).digest('base64url');
}

/** The people who sign in (their `account` and `identities` records) */
export interface AccountStore {
    user(id: string): Promise<User | undefined>;
    users(ids: readonly string[]): Promise<Map<string, User>>;
    /** Signs in through a provider's identity, making the person on their first sign-in */
    signIn(identity: Identity, profile: Profile, orgId?: string): Promise<User>;
    /** Signs in by a verified email address, making the person on their first sign-in */
    signInByEmail(email: string, name?: string): Promise<User>;
    byVerifiedEmail(email: string): Promise<User | undefined>;
}

/** Signed-in sessions: tokens only the cookie holds */
export interface SessionStore {
    /** Starts a session for a user and returns its token, for the cookie */
    start(userId: string): Promise<string>;
    /** The live session of a token, or `undefined` for a token that is malformed, unknown or expired */
    find(token: string | undefined): Promise<Session | undefined>;
    end(token: string | undefined): Promise<void>;
    /** Ends every session of a user; returns the keys (`sessionKeyOf`) of those ended */
    endAll(userId: string): Promise<string[]>;
}

/** Sign-in links for another device, each used once */
export interface DeviceLinkStore {
    make(userId: string): Promise<string>;
    /** The user a live link signs in as, without using it */
    peek(token: string | undefined): Promise<string | undefined>;
    /** Uses a live link: the user it signs in as, once */
    use(token: string | undefined): Promise<string | undefined>;
}

/** Agents signed in as a person, by an ask the person allows and PKCE */
export interface AgentTokenStore {
    ask(userId: string, sessionKey: string, ask: AgentAsk): Promise<string>;
    allow(id: string | undefined, sessionKey: string): Promise<{ readonly redirectUri: string; readonly code: string; readonly state: string } | undefined>;
    exchange(code: string | undefined, verifier: string | undefined, redirectUri: string | undefined): Promise<AgentTokenPair | undefined>;
    refresh(refreshToken: string | undefined): Promise<AgentTokenPair | undefined>;
    find(accessToken: string | undefined): Promise<{ readonly userId: string; readonly agentId: string } | undefined>;
}
