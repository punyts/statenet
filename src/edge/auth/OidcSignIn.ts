import { randomBytes } from 'node:crypto';
import * as client from 'openid-client';
import type { Identity, Profile } from '../accounts/identity.js';
import { SecretBox } from './secrets.js';

/** One OpenID Connect provider people sign in with */
export interface OidcProvider {
    /** Its name in URLs (`/auth/<name>`) and identities (`<name>:<subject>`): small letters, digits and `-` */
    readonly name: string;
    /** The text of its button */
    readonly label: string;
    /** The issuer, whose `/.well-known/openid-configuration` describes it */
    readonly issuer: string;
    readonly clientId: string;
    readonly clientSecret: string;
    /** Default `openid profile email` */
    readonly scopes?: readonly string[];
    /** Sends a PKCE code challenge (S256) with the request and its verifier with the code; default true */
    readonly pkce?: boolean;
    /** Sends a nonce and checks the ID token carries it back; default true. Off for a provider whose ID token has none */
    readonly nonce?: boolean;
}

/**
 * LinkedIn's "Sign In with LinkedIn using OpenID Connect". Found against LinkedIn itself (docs/design/magnetic-hosting.md,
 * H3): it takes PKCE only from apps it enabled as native, and a web app's code exchange with a verifier fails with
 * `invalid_client`; and its ID token has no `nonce`, so none is sent. State and the client secret hold the flow
 */
export function linkedInProvider(clientId: string, clientSecret: string, options: { readonly pkce?: boolean } = {}): OidcProvider {
    return {
        name: 'linkedin',
        label: 'Sign in with LinkedIn',
        issuer: 'https://www.linkedin.com/oauth',
        clientId,
        clientSecret,
        scopes: ['openid', 'profile', 'email'],
        pkce: options.pkce ?? false,
        nonce: false
    };
}

export interface OidcSignInOptions {
    /** The origin people reach this server at; the redirect URI of a provider is `<origin>/auth/<name>/callback` */
    readonly publicOrigin: () => string;
    /** Allows providers over plain HTTP, for a mock provider in tests. Never for a real one */
    readonly allowHttp?: boolean;
    /** How long a sign-in may take at the provider; default 10 minutes */
    readonly pendingMs?: number;
    /**
     * The key that seals a sign-in in flight into its cookie: every server behind one name needs the same one
     * (`EDGE_SECRET_KEY`), so the callback may reach any of them. Default a random key of this process
     */
    readonly secretKey?: string;
    /** The provider of a sign-in started with `startWith`, found again at the callback by its tag, such as an org's own */
    readonly custom?: (tag: string) => Promise<Omit<OidcProvider, 'name'> | undefined>;
}

/** A sign-in that went to a provider and has not come back, sealed into the cookie of the browser that started it */
interface Pending {
    readonly provider: string;
    /** What the caller tagged a sign-in with a provider of its own with (`startWith`), such as the org's id */
    readonly tag?: string;
    readonly state: string;
    readonly nonce?: string;
    readonly verifier?: string;
    readonly next: string;
    readonly expires: number;
}

/** Why a sign-in did not finish; its message can be shown to the person */
export class SignInError extends Error {
    /** What the provider said, for the log only: its `error` and `error_description` */
    readonly detail: string | undefined;

    constructor(message: string, options: { readonly detail?: string; readonly cause?: unknown } = {}) {
        super(message, options.cause === undefined ? undefined : { cause: options.cause });
        this.detail = options.detail;
    }
}

export interface SignedIn {
    readonly identity: Identity;
    readonly profile: Profile;
    /** Where to send the person now: the path they set out for */
    readonly next: string;
    /** What a sign-in with a provider of the caller's own (`startWith`) was tagged with, such as the org's id */
    readonly tag?: string;
}

/** The name of the providers given per sign-in (`startWith`), such as each org's own; no configured provider has it */
export const CUSTOM_PROVIDER = 'sso';

const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const DEFAULT_SCOPES = ['openid', 'profile', 'email'];

/**
 * Signs people in with OpenID Connect providers by the authorization code flow. A sign-in in flight (its provider,
 * state, nonce, PKCE verifier and where to go after) is sealed with the server's key into a cookie of the browser that
 * started it, so any server that holds the key finishes it. The callback is accepted only with that cookie, within
 * the time allowed; the provider's code is good once, and the cookie is cleared after. The ID token is
 * checked by openid-client: its signature against the provider's published keys (`enableNonRepudiationChecks`,
 * which openid-client leaves off by default for tokens from the token endpoint), issuer, audience, expiry and nonce
 */
export class OidcSignIn {
    private readonly configurations = new Map<string, Promise<client.Configuration>>();
    private readonly box: SecretBox;
    private readonly byName: ReadonlyMap<string, OidcProvider>;

    constructor(
        readonly providers: readonly OidcProvider[],
        private readonly options: OidcSignInOptions
    ) {
        const byName = new Map<string, OidcProvider>();
        for (const provider of providers) {
            if (!NAME.test(provider.name) || provider.name === 'dev' || provider.name === CUSTOM_PROVIDER) throw new Error(`Invalid provider name: ${provider.name}`);
            if (byName.has(provider.name)) throw new Error(`Two providers are named ${provider.name}`);
            byName.set(provider.name, provider);
        }
        this.byName = byName;
        this.box = new SecretBox(options.secretKey ?? randomBytes(32).toString('base64url'));
    }

    has(name: string): boolean {
        return this.byName.has(name);
    }

    /** The redirect URI to register with a provider */
    redirectUri(name: string): string {
        return `${this.options.publicOrigin()}/auth/${name}/callback`;
    }

    /**
     * The provider's configuration, discovered once per issuer, client and secret (an org may change its own); a failed
     * discovery is tried again next time
     */
    private configuration(provider: OidcProvider): Promise<client.Configuration> {
        const cacheKey = [provider.name, provider.issuer, provider.clientId, provider.clientSecret].join('\n');
        let found = this.configurations.get(cacheKey);
        if (found === undefined) {
            found = client.discovery(new URL(provider.issuer), provider.clientId, undefined, client.ClientSecretPost(provider.clientSecret), {
                execute: [client.enableNonRepudiationChecks, ...(this.options.allowHttp === true ? [client.allowInsecureRequests] : [])]
            });
            found.catch(() => this.configurations.delete(cacheKey));
            this.configurations.set(cacheKey, found);
        }
        return found;
    }

    /**
     * Starts a sign-in: the provider's authorization URL to send the browser to, and the sealed sign-in for its cookie.
     * `next` is where to go afterwards, a path of this server
     */
    async start(name: string, next: string): Promise<{ url: string; key: string }> {
        const provider = this.byName.get(name);
        if (provider === undefined) throw new SignInError('No such provider');
        return this.begin(provider, next);
    }

    /**
     * Starts a sign-in with a provider of the caller's own, such as an org's: it comes back at
     * `/auth/sso/callback`, where `custom` finds the provider again by the tag, and `finish` answers the tag
     */
    startWith(provider: Omit<OidcProvider, 'name'>, next: string, tag: string): Promise<{ url: string; key: string }> {
        return this.begin({ ...provider, name: CUSTOM_PROVIDER }, next, tag);
    }

    private async begin(provider: OidcProvider, next: string, tag?: string): Promise<{ url: string; key: string }> {
        const name = provider.name;
        const configuration = await this.configuration(provider);
        const state = client.randomState();
        const nonce = provider.nonce === false ? undefined : client.randomNonce();
        const verifier = provider.pkce === false ? undefined : client.randomPKCECodeVerifier();
        const parameters: Record<string, string> = {
            redirect_uri: this.redirectUri(name),
            scope: (provider.scopes ?? DEFAULT_SCOPES).join(' '),
            state,
            ...(nonce !== undefined && { nonce }),
            ...(verifier !== undefined && { code_challenge: await client.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256' })
        };
        const pending: Pending = {
            provider: name,
            ...(tag !== undefined && { tag }),
            state,
            ...(nonce !== undefined && { nonce }),
            ...(verifier !== undefined && { verifier }),
            next: safeNext(next),
            expires: Date.now() + (this.options.pendingMs ?? 10 * 60_000)
        };
        return { url: client.buildAuthorizationUrl(configuration, parameters).href, key: this.box.seal(JSON.stringify(pending)) };
    }

    /**
     * Finishes a sign-in at the callback: `key` the sealed sign-in from the browser's cookie, `search` the query of the callback. The
     * code is exchanged for tokens, the ID token checked, and the profile read from its claims and the userinfo
     * endpoint
     */
    async finish(name: string, key: string | undefined, search: string): Promise<SignedIn> {
        const pending = this.opened(key);
        if (pending === undefined || pending.provider !== name || pending.expires < Date.now()) throw new SignInError('This sign-in has expired or was started in another browser. Please try again.');
        const provider = await this.providerOf(pending);
        if (provider === undefined) throw new SignInError('This sign-in\'s provider is no longer set up. Please try again.');
        const configuration = await this.configuration(provider);
        const callback = new URL(this.redirectUri(name));
        callback.search = search;
        if (callback.searchParams.has('error')) {
            const code = callback.searchParams.get('error') ?? '';
            const description = callback.searchParams.get('error_description');
            throw new SignInError(`${provider.label.replace(/^Sign in with /, '')} did not sign you in${code === 'access_denied' ? ': access was declined' : ''}.`, { detail: `${code.slice(0, 100)}${description === null ? '' : `: ${description.slice(0, 300)}`}` });
        }
        let tokens;
        try {
            tokens = await client.authorizationCodeGrant(configuration, callback, {
                expectedState: pending.state,
                ...(pending.nonce !== undefined && { expectedNonce: pending.nonce }),
                idTokenExpected: true,
                ...(pending.verifier !== undefined && { pkceCodeVerifier: pending.verifier })
            });
        } catch (error) {
            // For the log: openid-client's ResponseBodyError carries the provider's own error and description; its other
            // errors carry a code and, under `cause`, which check of the response failed (such as an ID token claim)
            const said = error as { error?: unknown; error_description?: unknown; code?: unknown; cause?: unknown };
            const causeText = (cause: unknown): string | undefined => {
                if (cause instanceof Error) return cause.message;
                if (cause !== undefined && cause !== null && typeof cause === 'object') {
                    // Never the response body, which may hold the tokens: only which claim failed
                    const { claim, expected } = cause as { claim?: unknown; expected?: unknown };
                    if (claim !== undefined) return `claim ${String(claim)}, expected ${JSON.stringify(expected)}`;
                }
                return undefined;
            };
            const parts = [
                typeof said.error === 'string' ? `${said.error}${typeof said.error_description === 'string' ? `: ${said.error_description}` : ''}` : undefined,
                typeof said.code === 'string' ? said.code : undefined,
                causeText(said.cause)
            ].filter((part): part is string => part !== undefined);
            const detail = parts.length === 0 ? undefined : parts.join(' | ').slice(0, 500);
            throw new SignInError(`The sign-in could not be checked (${error instanceof Error ? error.message : String(error)}).`, { cause: error, ...(detail !== undefined && { detail }) });
        }
        const claims = tokens.claims();
        if (claims === undefined) throw new SignInError('The provider sent no ID token.');
        let info: Record<string, unknown> = {};
        if (configuration.serverMetadata().userinfo_endpoint !== undefined) {
            try {
                info = await client.fetchUserInfo(configuration, tokens.access_token, claims.sub);
            } catch {
                // The ID token's claims are enough to sign in
            }
        }
        return { identity: { provider: name, subject: claims.sub }, profile: profileOf({ ...claims, ...info }), next: pending.next, ...(pending.tag !== undefined && { tag: pending.tag }) };
    }

    /** The sign-in sealed in a cookie, or `undefined` for none, one sealed with another key, or one changed */
    private opened(key: string | undefined): Pending | undefined {
        if (key === undefined || key === '') return undefined;
        try {
            const value = JSON.parse(this.box.open(key)) as Partial<Pending>;
            if (typeof value.provider !== 'string' || typeof value.state !== 'string' || typeof value.next !== 'string' || typeof value.expires !== 'number') return undefined;
            return value as Pending;
        } catch {
            return undefined;
        }
    }

    /** The provider of a sign-in: a configured one by name, or the caller's own found again by its tag */
    private async providerOf(pending: Pending): Promise<OidcProvider | undefined> {
        if (pending.provider !== CUSTOM_PROVIDER) return this.byName.get(pending.provider);
        if (pending.tag === undefined || this.options.custom === undefined) return undefined;
        const found = await this.options.custom(pending.tag);
        return found === undefined ? undefined : { ...found, name: CUSTOM_PROVIDER };
    }
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);

/** The name, email and picture a provider gives, by the standard OIDC claims */
export function profileOf(claims: Record<string, unknown>): Profile {
    const given = [text(claims['given_name']), text(claims['family_name'])].filter((part) => part !== undefined).join(' ');
    const email = claims['email_verified'] === false ? undefined : text(claims['email']);
    const picture = text(claims['picture']);
    return {
        name: (text(claims['name']) ?? (given !== '' ? given : undefined) ?? email ?? 'Someone').slice(0, 200),
        ...(email !== undefined && { email: email.slice(0, 320) }),
        // Only an email the provider says it checked may accept an invite or join an org by its domain
        ...(email !== undefined && (claims['email_verified'] === true || claims['email_verified'] === 'true') && { emailVerified: true }),
        ...(picture !== undefined && picture.startsWith('https://') && picture.length <= 2048 && { picture })
    };
}

/**
 * A path of this server to go to after signing in, or `/`. Only a plain path: not another site (`//host`, `/\host`),
 * and not the sign-in routes themselves
 */
export function safeNext(next: string | null | undefined): string {
    if (next === null || next === undefined || next.length > 2048) return '/';
    if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\') || /[\s\u0000-\u001f\\]/.test(next)) return '/';
    if (/^\/(signin|signout|auth)(\/|\?|$)/.test(next)) return '/';
    return next;
}
