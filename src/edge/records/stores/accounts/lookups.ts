import type { LookupDeclaration } from '../../lookups.js';

/** The lookups of people's records: a person by email or identity, and the tokens only the browser or the agent holds, by their hashes */
export const ACCOUNTS_LOOKUPS: readonly LookupDeclaration[] = [
    { name: 'user-email', at: ['account'], key: 'email', fold: true, when: 'emailVerified', carry: ['createdAt'] },
    { name: 'identity', at: ['identities', '*'], key: ['provider', 'subject'], unique: true },
    { name: 'session', at: ['sessions', '*'], key: '@', expires: 'expiresAt', carry: ['createdAt', 'expiresAt'], unique: true },
    { name: 'device-link', at: ['deviceLinks', '*'], key: '@', expires: 'expiresAt', unique: true },
    { name: 'agent-ask', at: ['agentAsks', '*'], key: '@', expires: 'expiresAt', unique: true },
    { name: 'agent-code', at: ['agentAsks', '*'], key: 'codeHash', expires: 'expiresAt', unique: true },
    { name: 'agent-access', at: ['agentTokens', '*'], key: '@', expires: 'accessExpiresAt', carry: ['agentId', 'sessionHash', 'accessExpiresAt'], unique: true },
    { name: 'agent-refresh', at: ['agentTokens', '*'], key: 'refreshHash', expires: 'refreshExpiresAt', unique: true },
];
