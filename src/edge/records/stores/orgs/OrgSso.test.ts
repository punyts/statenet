import { randomUUID } from 'node:crypto';
import { recordAt } from '../../records.js';
import { SecretBox } from '../../../auth/secrets.js';
import { MetadataError } from '../../../auth/samlMetadata.js';
import type { Org } from '../../../stores/orgs.js';
import { OrgSaml } from './OrgSaml.js';
import { OrgSso } from './OrgSso.js';
import { Orgs } from './Orgs.js';
import { FakePermissions, status, TestRecords, tickingClock } from './testing.js';

let records: TestRecords;
let clock: ReturnType<typeof tickingClock>;
let orgs: Orgs;
let box: SecretBox;
let sso: OrgSso;
let fetched: string[];
let failing: boolean;
let saml: OrgSaml;
let ana: string;
let org: Org;

const metadata = { entityId: 'https://idp.acme.test/', ssoUrl: 'https://idp.acme.test/sso', certificates: ['-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----'] };

beforeEach(async () => {
    clock = tickingClock();
    records = new TestRecords(clock.now);
    orgs = new Orgs(records, new FakePermissions(records).store, clock.now);
    box = new SecretBox('a secret key of the server');
    sso = new OrgSso(records, orgs, box, clock.now);
    fetched = [];
    failing = false;
    saml = new OrgSaml(
        records,
        orgs,
        {},
        async (url) => {
            fetched.push(url);
            if (failing) throw new MetadataError('The metadata URL answered 500.');
            return { xml: '<md:EntityDescriptor/>', metadata };
        },
        clock.now
    );
    ana = await records.person(randomUUID(), 'Ana', 'ana@acme.test');
    org = await orgs.create(ana, { name: 'Acme', slug: 'acme' });
});

describe('OrgSso', () => {
    it('should keep the secret sealed, keep it when none is given, and open it for sign-in', async () => {
        // Arrange
        await sso.set(ana, org.id, { issuer: 'https://login.acme.test', clientId: 'magnetic', clientSecret: 'shh', enabled: true });

        // Act
        await sso.set(ana, org.id, { issuer: 'https://login.acme.test', clientId: 'magnetic-2', clientSecret: '', enabled: true });
        const stored = recordAt(await records.read(org.id), 'sso', 'clientSecret');
        const provider = await sso.provider(org.id);

        // Assert
        expect(stored).not.toBe('shh');
        expect(provider).toMatchObject({ issuer: 'https://login.acme.test', clientId: 'magnetic-2', clientSecret: 'shh' });
        expect(await sso.get(ana, org.id)).toEqual({ issuer: 'https://login.acme.test', clientId: 'magnetic-2', enabled: true });
    });

    it('should refuse a first provider with no secret, an issuer that is not https, and a server with no key', async () => {
        // Act
        const noSecret = await status(sso.set(ana, org.id, { issuer: 'https://login.acme.test', clientId: 'magnetic', clientSecret: '', enabled: true }));
        const http = await status(sso.set(ana, org.id, { issuer: 'http://login.acme.test', clientId: 'magnetic', clientSecret: 'shh', enabled: true }));
        const keyless = await status(new OrgSso(records, orgs, undefined).set(ana, org.id, { issuer: 'https://login.acme.test', clientId: 'magnetic', clientSecret: 'shh', enabled: true }));

        // Assert
        expect([noSecret, http, keyless]).toEqual([400, 400, 409]);
    });
});

describe('OrgSaml', () => {
    it('should read the metadata URL when set, and switch the OpenID Connect provider off when switched on', async () => {
        // Arrange
        await sso.set(ana, org.id, { issuer: 'https://login.acme.test', clientId: 'magnetic', clientSecret: 'shh', enabled: true });

        // Act
        await saml.set(ana, org.id, { metadataUrl: 'https://idp.acme.test/metadata', metadataXml: '', emailAttribute: 'mail', enabled: true });

        // Assert
        expect(fetched).toEqual(['https://idp.acme.test/metadata']);
        expect(await saml.provider(org.id)).toEqual({ ...metadata, emailAttribute: 'mail' });
        expect(await sso.provider(org.id)).toBeUndefined();
        expect(await saml.get(ana, org.id)).toMatchObject({ metadataUrl: 'https://idp.acme.test/metadata', certificates: 1, enabled: true });
    });

    it('should keep the metadata when only the email attribute and switch change, and refuse a first setting without metadata', async () => {
        // Arrange
        const first = await status(saml.set(ana, org.id, { metadataUrl: '', metadataXml: '', emailAttribute: '', enabled: true }));
        await saml.set(ana, org.id, { metadataUrl: 'https://idp.acme.test/metadata', metadataXml: '', emailAttribute: 'mail', enabled: true });

        // Act
        await saml.set(ana, org.id, { metadataUrl: '', metadataXml: '', emailAttribute: '', enabled: false });

        // Assert
        expect(first).toBe(400);
        expect(await saml.provider(org.id)).toBeUndefined();
        expect(await saml.get(ana, org.id)).toMatchObject({ entityId: metadata.entityId, enabled: false });
        expect((await saml.get(ana, org.id))?.emailAttribute).toBeUndefined();
    });

    it('should read again only metadata due a day later, and keep the last good copy when a read fails', async () => {
        // Arrange
        await saml.set(ana, org.id, { metadataUrl: 'https://idp.acme.test/metadata', metadataXml: '', emailAttribute: '', enabled: true });
        const soon = await saml.refreshDue();
        clock.advance(25 * 3_600_000);
        failing = true;

        // Act
        const due = await saml.refreshDue();

        // Assert
        expect(soon).toEqual({ read: 0, failed: 0 });
        expect(due).toEqual({ read: 1, failed: 1 });
        expect(await saml.get(ana, org.id)).toMatchObject({ entityId: metadata.entityId, fetchError: 'The metadata URL answered 500.' });
    });
});
