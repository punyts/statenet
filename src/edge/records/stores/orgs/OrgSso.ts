import { recordAt } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import type { SecretBox } from '../../../auth/secrets.js';
import type { OidcProvider } from '../../../auth/OidcSignIn.js';
import { OrgError, SSO_PROVIDER } from '../../../stores/orgs.js';
import type { OrgSsoSettings, OrgSsoStore, OrgStore } from '../../../stores/orgs.js';
import { Draft } from './orgRecords.js';
import type { SamlRecord, SsoRecord } from './orgRecords.js';

/**
 * Each org's own OpenID Connect provider (`sso` of the org's namespace): its issuer, client id and secret, the secret
 * sealed with the server's key. Owners set it; admins see it without the secret. Without a server key there is nowhere
 * safe for a secret, so it cannot be set
 */
export class OrgSso implements OrgSsoStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly orgs: Pick<OrgStore, 'require'>,
        private readonly box: SecretBox | undefined,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** Whether this server can keep an org's provider (it has a secret key) */
    get available(): boolean {
        return this.box !== undefined;
    }

    async get(actorId: string, orgId: string): Promise<OrgSsoSettings | undefined> {
        await this.orgs.require(orgId, actorId, 'admin');
        const sso = recordAt(await this.records.read(orgId), 'sso') as SsoRecord | undefined;
        return sso === undefined ? undefined : { issuer: sso.issuer, clientId: sso.clientId, enabled: sso.enabled };
    }

    /** Sets the org's provider; an empty secret keeps the one stored. Owners */
    async set(actorId: string, orgId: string, input: { readonly issuer: string; readonly clientId: string; readonly clientSecret: string; readonly enabled: boolean }): Promise<void> {
        if (this.box === undefined) throw new OrgError(409, "This server has no secret key (EDGE_SECRET_KEY), so it cannot keep an org's sign-in secret.");
        await this.orgs.require(orgId, actorId, 'owner');
        const issuer = input.issuer.trim();
        const clientId = input.clientId.trim();
        let url: URL;
        try {
            url = new URL(issuer);
        } catch {
            throw new OrgError(400, "The issuer is the provider's https:// address.");
        }
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw new OrgError(400, "The issuer is the provider's https:// address.");
        if (clientId === '' || clientId.length > 500) throw new OrgError(400, 'Give the client id the provider made for Magnetic.');
        const box = this.box;
        const given = input.clientSecret.trim();
        const sealed = given !== '' ? box.seal(given) : undefined;
        await this.records.change(orgId, (records) => {
            const stored = recordAt(records, 'sso') as SsoRecord | undefined;
            const secret = sealed ?? stored?.clientSecret;
            if (secret === undefined) throw new OrgError(400, 'Give the client secret the provider made for Magnetic.');
            const draft = new Draft(records, this.now());
            const sso: SsoRecord = { issuer, clientId, clientSecret: secret, enabled: input.enabled, updatedBy: actorId, updatedAt: draft.now.toISOString() };
            draft.set(sso, 'sso');
            // One kind of org sign-in at a time: switching this on switches the org's SAML provider off
            const saml = recordAt(records, 'saml') as SamlRecord | undefined;
            if (input.enabled && saml !== undefined && saml.enabled) draft.set({ ...saml, enabled: false }, 'saml');
            draft.audit({ orgId, actorId, action: 'sso.changed', targetKind: 'org', targetId: orgId, detail: { issuer, clientId, enabled: input.enabled, secretChanged: given !== '' } });
            return draft.done(undefined);
        });
    }

    /** The org's provider to sign in with, when it has one switched on */
    async provider(orgId: string): Promise<OidcProvider | undefined> {
        if (this.box === undefined) return undefined;
        const sso = recordAt(await this.records.read(orgId), 'sso') as SsoRecord | undefined;
        if (sso === undefined || !sso.enabled) return undefined;
        return { name: SSO_PROVIDER, label: 'Sign in with your work account', issuer: sso.issuer, clientId: sso.clientId, clientSecret: this.box.open(sso.clientSecret) };
    }
}
