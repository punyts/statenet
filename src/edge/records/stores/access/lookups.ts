import type { LookupDeclaration } from '../../lookups.js';

/**
 * The lookups of permissions, billing and connections: a permission by id, subject, maker, link token or the day it was
 * revoked; a payment by its provider's reference or payment intent; a pack licence by its reference, subscription or
 * payment intent; a connection, an OAuth round trip and a connection's hook by its id
 */
export const ACCESS_LOOKUPS: readonly LookupDeclaration[] = [
    { name: 'permission', at: ['permissions', '*'], key: '@', carry: ['revokedAt'], unique: true },
    { name: 'permission-subject', at: ['permissions', '*'], key: 'subject' },
    { name: 'permission-maker', at: ['permissions', '*'], key: 'madeBy', carry: ['kind', 'pattern'] },
    { name: 'permission-token', at: ['permissions', '*'], key: 'tokenHash', unique: true },
    { name: 'permission-revoked', at: ['permissions', '*'], key: 'revokedDay', carry: ['revokedAt'] },
    { name: 'credit-ref', at: ['credits', '*'], key: 'providerRef', unique: true },
    { name: 'credit-intent', at: ['credits', '*'], key: 'paymentIntent', carry: ['kind'] },
    { name: 'pack-ref', at: ['packs', '*'], key: 'providerRef', unique: true },
    { name: 'pack-subscription', at: ['packs', '*'], key: 'subscription' },
    { name: 'pack-intent', at: ['packs', '*'], key: 'paymentIntent' },
    { name: 'connection', at: ['connections', '*'], key: '@', unique: true },
    { name: 'connection-oauth', at: ['oauthStates', '*'], key: '@', expires: 'expiresAt', unique: true },
    { name: 'connection-hook', at: ['hooks', '*'], key: '@', unique: true }
];
