import { randomBytes } from 'node:crypto';
import { SAML, ValidateInResponseTo } from '@node-saml/node-saml';
import type { CacheProvider, Profile as SamlProfile } from '@node-saml/node-saml';
import { SYSTEM_RECORDS } from '../../layout.js';
import { collection, expiredIn, hashKey } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import type { Profile } from '../../../accounts/identity.js';
import { safeNext, SignInError } from '../../../auth/OidcSignIn.js';
import type { SamlProvider, SamlSignedIn, SamlSignInStore } from '../../../stores/orgs.js';
import { Draft, hashOf } from './orgRecords.js';
import type { SamlRequestRecord } from './orgRecords.js';

/** How long a person has at their org's provider */
export const SAML_PENDING_MINUTES = 10;
/** The clock difference allowed between Magnetic and a provider */
const CLOCK_SKEW_MS = 60_000;

const TRANSIENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient';
const EMAIL_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';

/** The first text value of an attribute, which a provider may send as a list */
function valueOf(profile: SamlProfile, name: string): string | undefined {
    const raw = profile[name];
    const value = Array.isArray(raw) ? raw.find((item) => typeof item === 'string') : raw;
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

const first = (profile: SamlProfile, names: readonly string[]): string | undefined => {
    for (const name of names) {
        const value = valueOf(profile, name);
        if (value !== undefined) return value;
    }
    return undefined;
};

const EMAIL_ATTRIBUTES = ['email', 'mail', 'emailAddress', 'urn:oid:0.9.2342.19200300.100.1.3', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'];
const NAME_ATTRIBUTES = ['displayName', 'name', 'urn:oid:2.16.840.1.113730.3.1.241', 'http://schemas.microsoft.com/identity/claims/displayname'];
const GIVEN_ATTRIBUTES = ['givenName', 'firstName', 'urn:oid:2.5.4.42', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname'];
const FAMILY_ATTRIBUTES = ['sn', 'surname', 'lastName', 'urn:oid:2.5.4.4', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname'];

/** The name and email an assertion gives; whether the email counts as verified is the org's to say */
export function samlProfileOf(profile: SamlProfile, emailAttribute: string | undefined): Profile {
    const fromNameId = profile.nameIDFormat === EMAIL_FORMAT && profile.nameID.includes('@') ? profile.nameID : undefined;
    const email = emailAttribute !== undefined ? valueOf(profile, emailAttribute) : (first(profile, EMAIL_ATTRIBUTES) ?? fromNameId);
    const given = [first(profile, GIVEN_ATTRIBUTES), first(profile, FAMILY_ATTRIBUTES)].filter((part) => part !== undefined).join(' ');
    return {
        name: (first(profile, NAME_ATTRIBUTES) ?? (given !== '' ? given : undefined) ?? email ?? 'Someone').slice(0, 200),
        ...(email !== undefined && email.includes('@') && { email: email.slice(0, 320) })
    };
}

/** The requests of an org's records, by id */
const requestsIn = (records: Parameters<typeof collection>[0]): Record<string, SamlRequestRecord> => collection(records, 'samlRequests') as unknown as Record<string, SamlRequestRecord>;

/**
 * Signs people in through their org's SAML 2.0 identity provider (docs/design/statenet-network.md, S12), with
 * `@node-saml/node-saml` checking the answers. Service-provider-initiated only: the request goes by the HTTP-Redirect
 * binding and the answer comes back by HTTP-POST to `<origin>/auth/saml/<orgId>`, which is also Magnetic's entity id
 * and audience for that org. The assertion must be signed by one of the provider's certificates and name the provider
 * as its issuer, this org's audience and recipient, a request this server sent and has not seen answered, and times
 * that hold; each assertion is taken once.
 *
 * The provider's answer is a post from another site, which carries none of Magnetic's cookies, so it is checked and
 * kept on the request, and the browser is sent on to `/auth/saml/<orgId>/finish`, where the key of the browser that
 * started the sign-in (its cookie) must match the request's. A request is kept in the org's records
 * (`samlRequests.<id>`, with `expiresAt`), so any server takes its answer; the assertions taken are kept in the system
 * owner's (`samlAssertions.<hashKey>`) until they would have expired
 */
export class SamlSignIn implements SamlSignInStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly publicOrigin: () => string,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** Magnetic's entity id, audience and assertion consumer URL for an org */
    entityIdOf(orgId: string): string {
        return `${this.publicOrigin()}/auth/saml/${orgId}`;
    }

    /** One checker per request or answer, so its cache provider knows which org and request it works for */
    private samlFor(orgId: string, provider: SamlProvider, cache: CacheProvider, requestId?: string): SAML {
        const entityId = this.entityIdOf(orgId);
        return new SAML({
            callbackUrl: entityId,
            entryPoint: provider.ssoUrl,
            issuer: entityId,
            audience: entityId,
            idpCert: [...provider.certificates],
            idpIssuer: provider.entityId,
            wantAssertionsSigned: true,
            wantAuthnResponseSigned: false,
            validateInResponseTo: ValidateInResponseTo.always,
            rejectReplayedAssertions: true,
            requestIdExpirationPeriodMs: SAML_PENDING_MINUTES * 60_000,
            acceptedClockSkewMs: CLOCK_SKEW_MS,
            identifierFormat: null,
            disableRequestedAuthnContext: true,
            cacheProvider: cache,
            ...(requestId !== undefined && { generateUniqueId: () => requestId })
        });
    }

    /** Starts a sign-in: the provider's URL to send the browser to, and the key for its cookie */
    async start(orgId: string, provider: SamlProvider, next: string): Promise<{ readonly url: string; readonly key: string }> {
        const key = randomBytes(32).toString('base64url');
        const id = `_${randomBytes(20).toString('hex')}`;
        await this.records.change(orgId, (records) => {
            const draft = new Draft(records, this.now());
            for (const write of expiredIn(records, 'expiresAt', draft.now, 'samlRequests')) draft.remove('samlRequests', write.path.slice('$.samlRequests.'.length));
            const request: SamlRequestRecord = { browserHash: hashOf(key), next: safeNext(next), expiresAt: new Date(draft.now.getTime() + SAML_PENDING_MINUTES * 60_000).toISOString() };
            draft.set(request, 'samlRequests', id);
            return draft.done(undefined);
        });
        const url = await this.samlFor(orgId, provider, this.cache(orgId, () => undefined), id).getAuthorizeUrlAsync('', {});
        return { url, key };
    }

    /**
     * Checks the provider's answer, posted to the org's assertion consumer URL, and keeps who it signed in on the request
     * it answers; that request's id, for the browser to finish with
     */
    async answer(orgId: string, provider: SamlProvider, samlResponse: string | undefined): Promise<string> {
        if (samlResponse === undefined || samlResponse === '') throw new SignInError("Your organisation's sign-in sent no answer.");
        let answered: string | undefined;
        let checked;
        try {
            checked = await this.samlFor(orgId, provider, this.cache(orgId, (id) => (answered = id))).validatePostResponseAsync({ SAMLResponse: samlResponse });
        } catch (error) {
            throw new SignInError("Your organisation's sign-in could not be checked. Please try again.", { detail: (error instanceof Error ? error.message : String(error)).slice(0, 300), cause: error });
        }
        const profile = checked.profile;
        const requestId = answered;
        if (profile === null || requestId === undefined) throw new SignInError("Your organisation's sign-in could not be checked. Please try again.", { detail: 'no profile or no request answered' });
        if (profile.nameIDFormat === TRANSIENT || profile.nameID.trim() === '' || profile.nameID.length > 1024) {
            throw new SignInError(
                "Your organisation's sign-in sends a temporary name for you, so Magnetic cannot know you again. Ask its administrator to send a persistent NameID or the email.",
                { detail: `NameID format ${profile.nameIDFormat}` }
            );
        }
        const signedIn = samlProfileOf(profile, provider.emailAttribute);
        await this.records.change(orgId, (records) => {
            const draft = new Draft(records, this.now());
            const request = requestsIn(records)[requestId];
            if (request !== undefined) draft.set({ ...request, subject: profile.nameID, profile: signedIn }, 'samlRequests', requestId);
            return draft.done(undefined);
        });
        return requestId;
    }

    /** Finishes a sign-in in the browser that started it: `key` from its cookie. Once */
    async finish(orgId: string, requestId: string | null, key: string | undefined): Promise<SamlSignedIn> {
        const found =
            requestId === null || key === undefined
                ? undefined
                : await this.records.change(orgId, (records) => {
                      const draft = new Draft(records, this.now());
                      const request = requestsIn(records)[requestId];
                      if (request === undefined || request.browserHash !== hashOf(key) || request.subject === undefined || request.profile === undefined || request.expiresAt <= draft.now.toISOString()) return draft.done(undefined);
                      draft.remove('samlRequests', requestId);
                      return draft.done({ subject: request.subject, profile: request.profile as Profile, next: request.next });
                  });
        if (found === undefined) throw new SignInError('This sign-in has expired or was started in another browser. Please try again.');
        return found;
    }

    /**
     * Requests and assertions as node-saml keeps them: a request is one this server sent for this org, answered once
     * (`answered` hears its id); an assertion is kept until it would expire, and taken once
     */
    private cache(orgId: string, answered: (requestId: string) => void): CacheProvider {
        return {
            // The request is written before node-saml makes it (`start`)
            saveAsync: async (_key, value) => ({ value, createdAt: Date.now() }),
            // node-saml reads the answer as the instant the request was made
            getAsync: async (key) => {
                const request = requestsIn(await this.records.read(orgId))[key];
                if (request === undefined || request.answeredAt !== undefined || request.expiresAt <= this.now().toISOString()) return null;
                return new Date(Date.parse(request.expiresAt) - SAML_PENDING_MINUTES * 60_000).toISOString();
            },
            removeAsync: async () => null,
            consumeAsync: async (key) => {
                const taken = await this.records.change(orgId, (records) => {
                    const draft = new Draft(records, this.now());
                    const request = requestsIn(records)[key];
                    if (request === undefined || request.answeredAt !== undefined || request.expiresAt <= draft.now.toISOString()) return draft.done(false);
                    draft.set({ ...request, answeredAt: draft.now.toISOString() }, 'samlRequests', key);
                    return draft.done(true);
                });
                if (!taken) return null;
                answered(key);
                return key;
            },
            saveIfAbsentAsync: async (key, _value, expiresAtMs) =>
                this.records.change(SYSTEM_RECORDS, (records) => {
                    const draft = new Draft(records, this.now());
                    for (const write of expiredIn(records, 'expiresAt', draft.now, 'samlAssertions')) draft.remove('samlAssertions', write.path.slice('$.samlAssertions.'.length));
                    const assertion = hashKey(hashOf(key));
                    if (collection(draft.records, 'samlAssertions')[assertion] !== undefined) return draft.done(false);
                    draft.set({ expiresAt: new Date(expiresAtMs).toISOString() }, 'samlAssertions', assertion);
                    return draft.done(true);
                })
        };
    }
}
