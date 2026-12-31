import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMockOidcProvider } from '../testing/mockOidcProvider.js';
import type { MockOidcProvider } from '../testing/mockOidcProvider.js';
import { CUSTOM_PROVIDER, OidcSignIn, SignInError } from './OidcSignIn.js';
import type { OidcProvider } from './OidcSignIn.js';

const SECRET_KEY = 'a secret key of the servers, long enough';

describe('A sign-in sealed in its cookie', () => {
    let mock: MockOidcProvider;
    let provider: OidcProvider;

    beforeAll(async () => {
        mock = await startMockOidcProvider();
        provider = { name: 'mock', label: 'Sign in with Mock', issuer: mock.issuer, clientId: mock.clientId, clientSecret: mock.clientSecret };
    });

    afterAll(async () => {
        await mock.stop();
    });

    const server = (options: { secretKey?: string; custom?: (tag: string) => Promise<Omit<OidcProvider, 'name'> | undefined> } = {}): OidcSignIn =>
        new OidcSignIn([provider], { publicOrigin: () => 'https://magnetic.example', allowHttp: true, secretKey: SECRET_KEY, ...options });

    /** The query the provider sends the browser back to the callback with */
    async function authorize(url: string): Promise<string> {
        const answer = await fetch(url, { redirect: 'manual' });
        return new URL(answer.headers.get('location') as string).search;
    }

    it('should be finished by another server that holds the same key', async () => {
        // Arrange
        mock.person = { sub: 'member-ada', name: 'Ada Lovelace', email: 'ada@example.com', email_verified: true };
        const started = await server().start('mock', '/apps/some-app');
        const search = await authorize(started.url);

        // Act
        const done = await server().finish('mock', started.key, search);

        // Assert
        expect(done.identity).toEqual({ provider: 'mock', subject: 'member-ada' });
        expect(done.next).toBe('/apps/some-app');
        expect(started.key).not.toContain(mock.clientSecret);
    });

    it('should refuse a cookie sealed with another key, or changed', async () => {
        // Arrange
        const started = await server().start('mock', '/');
        const search = await authorize(started.url);
        const changed = `${started.key.slice(0, -2)}${started.key.endsWith('AA') ? 'BB' : 'AA'}`;

        // Act
        const otherKey = server({ secretKey: 'another secret key, also long enough' }).finish('mock', started.key, search);
        const tampered = server().finish('mock', changed, search);

        // Assert
        await expect(otherKey).rejects.toThrow(SignInError);
        await expect(tampered).rejects.toThrow('another browser');
    });

    it('should find a provider of the caller\'s own again by its tag, and answer the tag', async () => {
        // Arrange
        mock.person = { sub: 'member-grace', name: 'Grace Hopper' };
        const orgs = new Map([['org-1', { label: 'Example Org', issuer: mock.issuer, clientId: mock.clientId, clientSecret: mock.clientSecret }]]);
        const started = await server().startWith(orgs.get('org-1') as Omit<OidcProvider, 'name'>, '/', 'org-1');
        const search = await authorize(started.url);

        // Act
        const done = await server({ custom: async (tag) => orgs.get(tag) }).finish(CUSTOM_PROVIDER, started.key, search);

        // Assert
        expect(done.tag).toBe('org-1');
        expect(done.identity.subject).toBe('member-grace');
        expect(started.key).not.toContain(mock.clientSecret);
    });
});
