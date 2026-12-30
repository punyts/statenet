import { audit } from '../../audit.js';
import type { EdgeRecords } from '../../records.js';
import { domainOf, SSO_REQUIRED } from '../../../stores/orgs.js';
import type { OrgDomainStore, OrgPolicyStore, ScimDirectoryStore, SignInRuleStore } from '../../../stores/orgs.js';
import { Draft, joinParty, membersIn, orgIn, scimIn } from './orgRecords.js';

/**
 * What an org's policies say about signing in: `requireSso` lets people at the org's verified domains in only through
 * its own provider, and `autoJoin` adds people at those domains (with a verified email) or signed in through the
 * provider to the org as members. While an org takes its people by SCIM, a sign-in links the person it pushed with
 * that verified email instead, and `autoJoin` joins nobody else (docs/design/magnetic-scim.md). Every sign-in of an
 * org's member is written to that org's audit log
 */
export class SignInRules implements SignInRuleStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly domains: Pick<OrgDomainStore, 'orgOfEmail'>,
        private readonly policies: Pick<OrgPolicyStore, 'get'>,
        private readonly scim: Pick<ScimDirectoryStore, 'signedIn'>,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** Why a sign-in may not go on, or `undefined`: refused when the email's org requires its own provider and this is not it */
    async refusal(email: string | undefined, viaOrgId?: string): Promise<string | undefined> {
        const orgId = await this.domains.orgOfEmail(email);
        if (orgId === undefined || orgId === viaOrgId) return undefined;
        return (await this.policies.get(orgId)).requireSso ? SSO_REQUIRED : undefined;
    }

    /** Whether an email given by an org's own provider counts as verified: only at a domain that org has verified */
    async vouches(orgId: string, email: string | undefined): Promise<boolean> {
        return email !== undefined && (await this.domains.orgOfEmail(email)) === orgId;
    }

    /**
     * After a sign-in: joins the person to the org of their verified email's domain, or of the provider they came
     * through, when that org allows it; then writes the sign-in to the audit log of each org they are in
     */
    async signedIn(user: { readonly id: string; readonly email?: string; readonly emailVerified: boolean }, via: { readonly provider: string; readonly orgId?: string; readonly ip?: string }): Promise<void> {
        const candidates = new Set<string>();
        if (via.orgId !== undefined) candidates.add(via.orgId);
        if (user.emailVerified) {
            const orgId = await this.domains.orgOfEmail(user.email);
            if (orgId !== undefined) candidates.add(orgId);
        }
        if (user.emailVerified && user.email !== undefined) await this.scim.signedIn(user.id, user.email);
        for (const orgId of candidates) {
            if (!(await this.policies.get(orgId)).autoJoin) continue;
            await this.records.change(orgId, (records) => {
                const draft = new Draft(records, this.now());
                // An org that takes its people by SCIM joins only those it pushed
                if (orgIn(records, orgId) === undefined || scimIn(records) !== undefined || membersIn(records)[user.id] !== undefined) return draft.done(undefined);
                draft.set({ role: 'member', joinedAt: draft.now.toISOString() }, 'members', user.id);
                joinParty(draft, user.id);
                draft.audit({ orgId, actorId: user.id, action: 'member.auto_joined', targetKind: 'user', targetId: user.id, detail: { domain: domainOf(user.email) ?? null, provider: via.provider } });
                return draft.done(undefined);
            });
        }
        for (const hit of await this.records.find('org-member', user.id)) {
            await audit(this.records, { orgId: hit.owner, actorId: user.id, action: 'user.signed_in', targetKind: 'user', targetId: user.id, detail: { provider: via.provider }, ...(via.ip !== undefined && { ip: via.ip }) }, this.now());
        }
    }
}
