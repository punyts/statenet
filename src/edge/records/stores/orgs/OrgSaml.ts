import { recordAt } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { fetchIdpMetadata, isProviderUrl, MAX_METADATA_BYTES, MetadataError, parseIdpMetadata } from '../../../auth/samlMetadata.js';
import type { IdpMetadata } from '../../../auth/samlMetadata.js';
import type { AddressRules } from '@punyts/stateui-app/core';
import { METADATA_REFRESH_HOURS, OrgError } from '../../../stores/orgs.js';
import type { OrgSamlInput, OrgSamlSettings, OrgSamlStore, OrgStore, SamlProvider } from '../../../stores/orgs.js';
import { Draft, orgIn } from './orgRecords.js';
import type { SamlRecord, SsoRecord } from './orgRecords.js';

/** The most metadata URLs one refresh reads */
const REFRESH_BATCH = 100;

/**
 * Each org's own SAML 2.0 identity provider (`saml` of the org's namespace, docs/design/statenet-network.md, S12): its
 * metadata, by URL or as XML, and the attribute that holds the email. Owners set it; admins see it. An org signs in with
 * one kind of provider at a time, so switching this on switches its OpenID Connect provider off, keeping its settings.
 * A metadata URL is read when the settings are saved and again every day (`refreshDue`), and a failed read keeps the
 * last good copy and shows why
 */
export class OrgSaml implements OrgSamlStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly orgs: Pick<OrgStore, 'require'>,
        /** The edge's connection guard: http on this machine is a provider URL only where it reaches private addresses */
        private readonly guard: AddressRules = {},
        private readonly fetchMetadata: (url: string) => Promise<{ readonly xml: string; readonly metadata: IdpMetadata }> = (url) => fetchIdpMetadata(url, guard),
        private readonly now: () => Date = () => new Date()
    ) {}

    async get(actorId: string, orgId: string): Promise<OrgSamlSettings | undefined> {
        await this.orgs.require(orgId, actorId, 'admin');
        const saml = recordAt(await this.records.read(orgId), 'saml') as SamlRecord | undefined;
        if (saml === undefined) return undefined;
        return {
            ...(saml.metadataUrl !== undefined && { metadataUrl: saml.metadataUrl }),
            entityId: saml.entityId,
            ssoUrl: saml.ssoUrl,
            certificates: saml.certificates.length,
            ...(saml.emailAttribute !== undefined && { emailAttribute: saml.emailAttribute }),
            enabled: saml.enabled,
            ...(saml.fetchedAt !== undefined && { fetchedAt: saml.fetchedAt }),
            ...(saml.fetchError !== undefined && { fetchError: saml.fetchError })
        };
    }

    /**
     * Sets the org's provider. A metadata URL is read now and its metadata must be good; XML given in its place is
     * taken as it is. With neither, the metadata kept stays, so an owner can change the email attribute or switch it
     * on and off. Owners
     */
    async set(actorId: string, orgId: string, input: OrgSamlInput): Promise<void> {
        await this.orgs.require(orgId, actorId, 'owner');
        const url = input.metadataUrl.trim();
        const given = input.metadataXml.trim();
        const emailAttribute = input.emailAttribute.trim();
        if (emailAttribute.length > 500) throw new OrgError(400, 'The email attribute is the name of one attribute.');
        if (url !== '' && given !== '') throw new OrgError(400, 'Give the metadata URL or the metadata XML, not both.');
        if (url !== '' && (!isProviderUrl(url, this.guard) || url.length > 2048)) throw new OrgError(400, 'The metadata URL is an https:// address.');
        if (Buffer.byteLength(given, 'utf8') > MAX_METADATA_BYTES) throw new OrgError(400, 'The metadata is larger than 1 MB.');
        let read: { xml: string; metadata: IdpMetadata } | undefined;
        try {
            if (url !== '') read = await this.fetchMetadata(url);
            else if (given !== '') read = { xml: given, metadata: parseIdpMetadata(given, this.guard) };
        } catch (error) {
            if (error instanceof MetadataError) throw new OrgError(400, error.message);
            throw error;
        }
        await this.records.change(orgId, (records) => {
            const kept = recordAt(records, 'saml') as SamlRecord | undefined;
            const draft = new Draft(records, this.now());
            const at = draft.now.toISOString();
            const { emailAttribute: _, ...keptRest } = kept ?? ({} as Partial<SamlRecord>);
            if (read === undefined) {
                if (kept === undefined) throw new OrgError(400, "Give the identity provider's metadata URL or its metadata XML.");
                draft.set({ ...keptRest, ...(emailAttribute !== '' && { emailAttribute }), enabled: input.enabled, updatedBy: actorId, updatedAt: at }, 'saml');
            } else {
                const saml: SamlRecord = {
                    ...(url !== '' && { metadataUrl: url }),
                    metadataXml: read.xml,
                    entityId: read.metadata.entityId,
                    ssoUrl: read.metadata.ssoUrl,
                    certificates: [...read.metadata.certificates],
                    ...(emailAttribute !== '' && { emailAttribute }),
                    enabled: input.enabled,
                    ...(url !== '' && { fetchedAt: at }),
                    updatedBy: actorId,
                    updatedAt: at
                };
                draft.set(saml, 'saml');
            }
            // One kind of org sign-in at a time
            const sso = recordAt(records, 'sso') as SsoRecord | undefined;
            if (input.enabled && sso !== undefined && sso.enabled) draft.set({ ...sso, enabled: false }, 'sso');
            draft.audit({
                orgId,
                actorId,
                action: 'saml.changed',
                targetKind: 'org',
                targetId: orgId,
                detail: { enabled: input.enabled, ...(read !== undefined && { entityId: read.metadata.entityId, metadataUrl: url === '' ? null : url }), emailAttribute: emailAttribute === '' ? null : emailAttribute }
            });
            return draft.done(undefined);
        });
    }

    /** The org's provider to sign in with, when it has one switched on */
    async provider(orgId: string): Promise<SamlProvider | undefined> {
        const saml = recordAt(await this.records.read(orgId), 'saml') as SamlRecord | undefined;
        if (saml === undefined || !saml.enabled) return undefined;
        return { entityId: saml.entityId, ssoUrl: saml.ssoUrl, certificates: [...saml.certificates], ...(saml.emailAttribute !== undefined && { emailAttribute: saml.emailAttribute }) };
    }

    /**
     * Reads again each metadata URL last read a day ago or more, the longest unread first. Good metadata replaces the
     * copy kept; a failed read keeps it and records why. Answers how many were read and how many failed
     */
    async refreshDue(): Promise<{ readonly read: number; readonly failed: number }> {
        const dueBefore = new Date(this.now().getTime() - METADATA_REFRESH_HOURS * 3_600_000).toISOString();
        const due: Array<{ readonly orgId: string; readonly url: string; readonly fetchedAt: string }> = [];
        for (const orgId of await this.records.owners('org')) {
            const records = await this.records.read(orgId);
            const saml = recordAt(records, 'saml') as SamlRecord | undefined;
            if (orgIn(records, orgId) === undefined || saml?.metadataUrl === undefined) continue;
            if (saml.fetchedAt === undefined || saml.fetchedAt < dueBefore) due.push({ orgId, url: saml.metadataUrl, fetchedAt: saml.fetchedAt ?? '' });
        }
        due.sort((a, b) => (a.fetchedAt < b.fetchedAt ? -1 : a.fetchedAt > b.fetchedAt ? 1 : 0));
        const batch = due.slice(0, REFRESH_BATCH);
        let failed = 0;
        for (const { orgId, url } of batch) {
            let change: Partial<SamlRecord>;
            try {
                const read = await this.fetchMetadata(url);
                change = { metadataXml: read.xml, entityId: read.metadata.entityId, ssoUrl: read.metadata.ssoUrl, certificates: [...read.metadata.certificates] };
            } catch (error) {
                failed += 1;
                // fetchedAt moves on too, so a provider that is down is tried again tomorrow, not every hour
                change = { fetchError: error instanceof MetadataError ? error.message : 'The metadata URL could not be read.' };
            }
            await this.records.change(orgId, (records) => {
                const saml = recordAt(records, 'saml') as SamlRecord | undefined;
                const draft = new Draft(records, this.now());
                if (saml === undefined || saml.metadataUrl !== url) return draft.done(undefined);
                const { fetchError: _, ...rest } = saml;
                draft.set({ ...rest, ...change, fetchedAt: draft.now.toISOString() }, 'saml');
                return draft.done(undefined);
            });
        }
        return { read: batch.length, failed };
    }
}
