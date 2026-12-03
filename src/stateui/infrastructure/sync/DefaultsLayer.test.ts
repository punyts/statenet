import { createAuthority, createAuthorityUpstream, createMemoryNamespaceStorage, createRelay } from '@punyts/state-sync/authority';
import type { Authority } from '@punyts/state-sync/authority';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultsPersonOf } from '../../domain/InstanceKey.js';
import { userStateAddress } from '../../domain/StateAddress.js';
import { DefaultsLayer } from './DefaultsLayer.js';

const ORG = 'org-1';
const KEY = { person: 'ada', ownerId: ORG, appId: 'board' };

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

let layer: DefaultsLayer | undefined;

afterEach(() => {
    layer?.detachAll();
    layer = undefined;
});

async function arrange(): Promise<{ defaults: Authority; member: Authority }> {
    const defaults = await createAuthority({
        namespace: 'instances.defaults.board',
        storage: createMemoryNamespaceStorage(),
        initial: { app: { title: { label: 'Orders' } }, screens: {}, route: { screen: 'home' } },
        createParents: true
    });
    const member = await createAuthority({ namespace: 'instances.ada.board', storage: createMemoryNamespaceStorage(), initial: { app: {} }, createParents: true });
    const address = userStateAddress(defaultsPersonOf(ORG), 'board');
    const relay = createRelay(createAuthorityUpstream(async (asked) => (asked === address ? defaults : undefined)), { sweep: false });
    layer = new DefaultsLayer(relay, (_key, authority, writes) => authority.writeAll(writes));
    layer.attach(KEY, member);
    await tick();
    return { defaults, member };
}

describe('DefaultsLayer', () => {
    it("should write the org's defaults of the app into a member's instance at $.defaults, without the route", async () => {
        // Arrange
        const { member } = await arrange();

        // Act
        const laid = member.get('$.defaults');

        // Assert
        expect(laid).toEqual({ app: { title: { label: 'Orders' } }, screens: {} });
    });

    it('should pass on a change of a default at once, and leave a change of the route out', async () => {
        // Arrange
        const { defaults, member } = await arrange();

        // Act
        defaults.write({ path: '$.app.title.label', op: 'set', value: 'Open orders' });
        defaults.write({ path: '$.route.screen', op: 'set', value: 'list' });
        await tick();

        // Assert
        expect(member.get('$.defaults.app.title.label')).toBe('Open orders');
        expect(member.get('$.defaults.route')).toBeUndefined();
    });

    it("should refuse a client's write to $.defaults, and stop following once detached", async () => {
        // Arrange
        const { defaults, member } = await arrange();

        // Act
        const ack = member.submit({ id: 'c1', path: '$.defaults.app.title.label', op: 'set', value: 'Mine', base: member.revision() }, { clientId: 'client-1' });
        layer?.detach(KEY);
        defaults.write({ path: '$.app.title.label', op: 'set', value: 'Later' });
        await tick();

        // Assert
        expect(ack.result).toBe('rejected');
        expect(member.get('$.defaults.app.title.label')).toBe('Orders');
    });
});
