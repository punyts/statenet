import { randomBytes } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import { LookupTaken } from '../../lookups.js';
import { textKey } from '../../layout.js';
import type { EdgeRecords } from '../../records.js';
import { domainOf, isDomainName, OrgError, RECORD_LABEL } from '../../../stores/orgs.js';
import type { OrgDomain, OrgDomainStore, OrgStore, TxtResolver } from '../../../stores/orgs.js';
import { Draft, domainsIn, orgIn } from './orgRecords.js';
import type { DomainRecord } from './orgRecords.js';

const shown = (record: DomainRecord): OrgDomain => ({
    domain: record.domain,
    recordName: `${RECORD_LABEL}.${record.domain}`,
    recordValue: `magnetic-verification=${record.txtToken}`,
    ...(record.verifiedAt !== undefined && { verifiedAt: record.verifiedAt })
});

/**
 * The email domains orgs claim (`domains.<textKey(domain)>` of the org's namespace, found by the `org-domain` lookup).
 * An owner adds a domain and gets a TXT record to publish; verifying looks the record up in DNS. A domain belongs to one
 * org, and only a verified one routes sign-in to the org's provider or lets people join by it. Every change is written
 * to the audit log in the same change
 */
export class OrgDomains implements OrgDomainStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly orgs: Pick<OrgStore, 'require'>,
        private readonly resolve: TxtResolver = resolveTxt,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** An org's domains; for its admins and owners */
    async list(actorId: string, orgId: string): Promise<OrgDomain[]> {
        await this.orgs.require(orgId, actorId, 'admin');
        return Object.values(domainsIn(await this.records.read(orgId)))
            .sort((a, b) => (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0))
            .map(shown);
    }

    /** Claims a domain for the org, unverified; owners */
    async add(actorId: string, orgId: string, typed: string): Promise<OrgDomain> {
        const domain = typed.trim().toLowerCase().replace(/^@/, '');
        if (!isDomainName(domain) || domain.length > 253) throw new OrgError(400, 'That is not a domain, such as example.com.');
        await this.orgs.require(orgId, actorId, 'owner');
        const record: DomainRecord = { domain, txtToken: randomBytes(18).toString('base64url'), createdAt: this.now().toISOString() };
        try {
            await this.records.change(orgId, (records) => {
                if (orgIn(records, orgId) === undefined) throw new OrgError(404, 'No such org.');
                if (domainsIn(records)[textKey(domain)] !== undefined) throw new OrgError(409, 'This domain is already claimed.');
                const draft = new Draft(records, this.now());
                draft.set(record, 'domains', textKey(domain));
                draft.audit({ orgId, actorId, action: 'domain.added', targetKind: 'domain', targetId: domain });
                return draft.done(undefined);
            });
        } catch (error) {
            if (error instanceof LookupTaken) throw new OrgError(409, 'This domain is already claimed.');
            throw error;
        }
        return shown(record);
    }

    /** Looks the domain's TXT record up, and marks the domain verified when it says what it must; owners */
    async verify(actorId: string, orgId: string, domain: string): Promise<boolean> {
        await this.orgs.require(orgId, actorId, 'owner');
        const record = domainsIn(await this.records.read(orgId))[textKey(domain)];
        if (record === undefined) throw new OrgError(404, 'The org has not claimed this domain.');
        if (record.verifiedAt !== undefined) return true;
        let found: string[][] = [];
        try {
            found = await this.resolve(`${RECORD_LABEL}.${domain}`);
        } catch {
            found = [];
        }
        if (!found.some((parts) => parts.join('').trim() === `magnetic-verification=${record.txtToken}`)) return false;
        await this.records.change(orgId, (records) => {
            const current = domainsIn(records)[textKey(domain)];
            if (current === undefined) throw new OrgError(404, 'The org has not claimed this domain.');
            const draft = new Draft(records, this.now());
            if (current.verifiedAt !== undefined) return draft.done(undefined);
            draft.set({ ...current, verifiedAt: draft.now.toISOString() }, 'domains', textKey(domain));
            draft.audit({ orgId, actorId, action: 'domain.verified', targetKind: 'domain', targetId: domain });
            return draft.done(undefined);
        });
        return true;
    }

    /** Gives a domain up; owners */
    async remove(actorId: string, orgId: string, domain: string): Promise<void> {
        await this.orgs.require(orgId, actorId, 'owner');
        await this.records.change(orgId, (records) => {
            if (domainsIn(records)[textKey(domain)] === undefined) throw new OrgError(404, 'The org has not claimed this domain.');
            const draft = new Draft(records, this.now());
            draft.remove('domains', textKey(domain));
            draft.audit({ orgId, actorId, action: 'domain.removed', targetKind: 'domain', targetId: domain });
            return draft.done(undefined);
        });
    }

    /** The org that has verified the domain of an email, if any */
    async orgOfEmail(email: string | undefined): Promise<string | undefined> {
        const domain = domainOf(email);
        if (domain === undefined) return undefined;
        return (await this.records.find('org-domain', domain)).find((hit) => typeof hit.value['verifiedAt'] === 'string')?.owner;
    }
}
