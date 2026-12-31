import { SecretBox } from '../../../auth/secrets.js';
import { CallRefused } from '@punyts/stateui-app/core';
import { collection } from '../../records.js';
import { Connections } from './Connections.js';
import { accessFixture, type AccessFixture } from './testing.js';

describe('Connections', () => {
    let fixture: AccessFixture;
    let now: Date;
    let connections: Connections;
    let ann: string;
    const box = new SecretBox('a secret key for the tests');

    beforeEach(async () => {
        now = new Date('2026-12-01T10:00:00Z');
        fixture = accessFixture(() => now);
        connections = new Connections(fixture.records, box, {}, () => now);
        ann = await fixture.person('Ann');
    });

    it("should make a connection in the workspace's records, find it by id, and refuse a second of its name", async () => {
        // Arrange
        const org = await fixture.org();

        // Act
        const made = await connections.create(org.workspaceId, ann, { name: 'weather', baseUrl: 'https://api.example.com/v1/', auth: { kind: 'none' } });
        const again = await connections.create(org.workspaceId, ann, { name: 'weather', baseUrl: 'https://api.example.com', auth: { kind: 'none' } }).catch((error: unknown) => error);
        const elsewhere = await connections.create(ann, ann, { name: 'weather', baseUrl: 'https://api.example.com', auth: { kind: 'none' } });

        // Assert
        expect(made).toMatchObject({ workspaceId: org.workspaceId, name: 'weather', baseUrl: 'https://api.example.com/v1', keySet: false, connected: false });
        expect(again).toBeInstanceOf(CallRefused);
        expect(await connections.byId(made.id)).toEqual(made);
        expect((await connections.list(org.workspaceId)).map((each) => each.id)).toEqual([made.id]);
        expect(await connections.get(ann, 'weather')).toEqual(elsewhere);
    });

    it('should keep secrets sealed, forget them with a change of sign-in kind, and drop tokens with a new client secret', async () => {
        // Arrange
        const made = await connections.create(ann, ann, { name: 'crm', baseUrl: 'https://crm.example.com', auth: { kind: 'oauth-code', authorizeUrl: 'https://crm.example.com/a', tokenUrl: 'https://crm.example.com/t', clientId: 'id' } });

        // Act
        await connections.setSecret(made.id, 'clientSecret', ' shh ');
        await connections.saveTokens(made.id, { accessToken: 'at', refreshToken: 'rt' });
        const signedIn = await connections.byId(made.id);
        const stored = JSON.stringify(collection(await fixture.records.read(ann), 'connections'));
        await connections.setSecret(made.id, 'clientSecret', 'new');
        const resecret = await connections.secretsOf(made.id);
        await connections.update(made.id, { baseUrl: 'https://crm.example.com', auth: { kind: 'key', in: 'header', name: 'Authorization', prefix: 'Bearer ' } });

        // Assert
        expect(signedIn).toMatchObject({ clientSecretSet: true, connected: true });
        expect(stored).not.toContain('shh');
        expect(stored).not.toContain('"rt"');
        expect(resecret).toEqual({ clientSecret: 'new' });
        expect(await connections.secretsOf(made.id)).toEqual({});
        expect((await connections.byId(made.id))?.auth).toEqual({ kind: 'key', in: 'header', name: 'Authorization', prefix: 'Bearer ' });
    });

    it('should keep endpoints by name, in order, and take a connection away with its sign-ins in flight', async () => {
        // Arrange
        const made = await connections.create(ann, ann, { name: 'api', baseUrl: 'https://api.example.com', auth: { kind: 'none' } });
        await connections.setEndpoint(made.id, { name: 'zeta', method: 'GET', path: '/z' });
        await connections.setEndpoint(made.id, { name: 'alpha', method: 'POST', path: '/a/{id}', body: { x: 1 } });
        await connections.setEndpoint(made.id, { name: 'zeta', method: 'GET', path: '/z2' });
        await connections.removeEndpoint(made.id, 'alpha');
        await connections.pendOAuth('state-1', { connectionId: made.id, userId: ann, verifier: 'v', expiresAt: new Date(now.getTime() + 600_000) });

        // Act
        const endpoints = (await connections.byId(made.id))?.endpoints;
        await connections.remove(made.id);

        // Assert
        expect(endpoints).toEqual([{ name: 'zeta', method: 'GET', path: '/z2' }]);
        expect(await connections.byId(made.id)).toBeUndefined();
        expect(await connections.takeOAuth('state-1')).toBeUndefined();
        const left = await fixture.records.read(ann);
        expect([collection(left, 'connections'), collection(left, 'oauthStates')]).toEqual([{}, {}]);
    });

    it('should take a Connect sign-in once by its state, keep only its hash, and sweep the expired', async () => {
        // Arrange
        const made = await connections.create(ann, ann, { name: 'api', baseUrl: 'https://api.example.com', auth: { kind: 'none' } });
        await connections.pendOAuth('old', { connectionId: made.id, userId: ann, verifier: 'v0', expiresAt: new Date(now.getTime() + 60_000) });
        now = new Date(now.getTime() + 120_000);
        const expiresAt = new Date(now.getTime() + 600_000);

        // Act
        await connections.pendOAuth('state-2', { connectionId: made.id, userId: ann, verifier: 'v', expiresAt });
        const kept = JSON.stringify(collection(await fixture.records.read(ann), 'oauthStates'));
        const taken = await connections.takeOAuth('state-2');
        const twice = await connections.takeOAuth('state-2');

        // Assert
        expect(kept).not.toContain('state-2');
        expect(Object.keys(JSON.parse(kept) as object)).toHaveLength(1);
        expect(taken).toEqual({ connectionId: made.id, userId: ann, verifier: 'v', expiresAt });
        expect(twice).toBeUndefined();
    });

    it('should refuse a timed signature scheme that does not sign its timestamp, and keep one that does', async () => {
        // Arrange
        const made = await connections.create(ann, ann, { name: 'shop', baseUrl: 'https://shop.example.com', auth: { kind: 'none' } });
        const deliver = { kind: 'dataset', dataset: 'orders' } as const;
        const hmac = { kind: 'hmac', header: 'Shop-Signature', algorithm: 'sha256', encoding: 'hex' } as const;

        // Act
        const paired = await connections.setHook(made.id, { name: 'paired', check: { ...hmac, signs: 'body', pairs: { timestamp: 't', signature: 'v1' } }, deliver }).catch((error: unknown) => error);
        const headed = await connections.setHook(made.id, { name: 'headed', check: { ...hmac, timestampHeader: 'Shop-Timestamp' }, deliver }).catch((error: unknown) => error);
        const signed = await connections.setHook(made.id, { name: 'signed', check: { ...hmac, signs: 'timestamp-body', pairs: { timestamp: 't', signature: 'v1' } }, deliver });

        // Assert
        expect(paired).toBeInstanceOf(CallRefused);
        expect((paired as CallRefused).code).toBe('SUI-HTTP-HOOK');
        expect((headed as CallRefused).code).toBe('SUI-HTTP-HOOK');
        expect(signed.check).toMatchObject({ signs: 'timestamp-body', pairs: { timestamp: 't', signature: 'v1' } });
    });
});
