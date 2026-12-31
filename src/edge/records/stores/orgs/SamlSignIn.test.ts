import { randomUUID } from 'node:crypto';
import { SYSTEM_RECORDS } from '../../layout.js';
import { collection, MemoryEdgeRecords } from '../../records.js';
import { parseIdpMetadata } from '../../../auth/samlMetadata.js';
import { SignInError } from '../../../auth/OidcSignIn.js';
import { startMockSamlProvider } from '../../../testing/mockSamlProvider.js';
import type { MockSamlProvider } from '../../../testing/mockSamlProvider.js';
import type { SamlProvider } from '../../../stores/orgs.js';
import { SamlSignIn } from './SamlSignIn.js';

let idp: MockSamlProvider;

beforeAll(async () => {
    idp = await startMockSamlProvider();
});

afterAll(async () => {
    await idp.stop();
});

describe('SamlSignIn', () => {
    it('should sign in once in the browser that started it, and refuse the same answer again', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const signIn = new SamlSignIn(records, () => 'https://magnetic.test');
        const orgId = randomUUID();
        const provider: SamlProvider = parseIdpMetadata(idp.metadata(), { allowHttp: true, allowPrivate: true });
        idp.person = { nameId: 'ana-1', attributes: { email: 'ana@acme.test', displayName: 'Ana' } };
        const started = await signIn.start(orgId, provider, '/apps');
        await fetch(started.url, { redirect: 'manual' });
        const { samlResponse } = idp.answer();

        // Act
        const requestId = await signIn.answer(orgId, provider, samlResponse);
        const replayed = await signIn.answer(orgId, provider, samlResponse).catch((error: unknown) => error);
        const otherBrowser = await signIn.finish(orgId, requestId, 'another key').catch((error: unknown) => error);
        const signedIn = await signIn.finish(orgId, requestId, started.key);
        const twice = await signIn.finish(orgId, requestId, started.key).catch((error: unknown) => error);

        // Assert
        expect(signedIn).toEqual({ subject: 'ana-1', profile: { name: 'Ana', email: 'ana@acme.test' }, next: '/apps' });
        expect(replayed).toBeInstanceOf(SignInError);
        expect(otherBrowser).toBeInstanceOf(SignInError);
        expect(twice).toBeInstanceOf(SignInError);
        expect(Object.keys(collection(await records.read(orgId), 'samlRequests'))).toEqual([]);
        expect(Object.keys(collection(await records.read(SYSTEM_RECORDS), 'samlAssertions'))).toHaveLength(1);
    });

    it('should refuse an answer signed with another key', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const signIn = new SamlSignIn(records, () => 'https://magnetic.test');
        const orgId = randomUUID();
        const provider: SamlProvider = parseIdpMetadata(idp.metadata(), { allowHttp: true, allowPrivate: true });
        const started = await signIn.start(orgId, provider, '/');
        await fetch(started.url, { redirect: 'manual' });

        // Act
        const refused = await signIn.answer(orgId, provider, idp.answer('otherKey').samlResponse).catch((error: unknown) => error);

        // Assert
        expect(refused).toBeInstanceOf(SignInError);
    });
});
