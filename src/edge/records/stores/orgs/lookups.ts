import type { LookupDeclaration } from '../../lookups.js';

/** The lookups of orgs' records: an org by slug, member, domain, invite or group, the orgs that grant a workspace their library, and its sign-in settings' tokens and replay caches */
export const ORGS_LOOKUPS: readonly LookupDeclaration[] = [
    { name: 'org-slug', at: ['org'], key: 'slug', unique: true },
    { name: 'org-member', at: ['members', '*'], key: '@', carry: ['role'] },
    { name: 'org-domain', at: ['domains', '*'], key: 'domain', fold: true, carry: ['verifiedAt'], unique: true },
    { name: 'invite', at: ['invites', '*'], key: '@', unique: true },
    { name: 'invite-token', at: ['invites', '*'], key: 'tokenHash', unique: true },
    { name: 'invite-email', at: ['invites', '*'], key: 'email', fold: true, when: 'open', expires: 'expiresAt' },
    { name: 'org-group', at: ['groups', '*'], key: '@', carry: ['name'], unique: true },
    { name: 'scim-token', at: ['scim'], key: 'tokenHash', unique: true },
    { name: 'scim-email', at: ['scimUsers', '*'], key: 'email', fold: true, when: 'unlinked' },
    { name: 'saml-request', at: ['samlRequests', '*'], key: '@', expires: 'expiresAt', unique: true },
    { name: 'library-grant', at: ['libraryGrants', '*'], key: 'reader' },
    { name: 'saml-assertion', at: ['samlAssertions', '*'], key: '@', expires: 'expiresAt', unique: true },
];
