import { createMemoryNamespaceStorage } from '@punyts/state-sync/authority';
import { describe, expect, it } from 'vitest';
import { defaultsPersonOf } from '../../domain/InstanceKey.js';
import type { UiDocument } from '../../domain/UiApp.js';
import { AppAuthorities } from './AppAuthorities.js';

const DOCUMENT = {
    app: { component: 'panel', title: { label: 'Orders' }, cursor: { at: 0 } },
    data: { orders: {} },
    ephemeral: ['$.app.cursor'],
    local: [],
    secret: []
} as unknown as UiDocument;

const submit = (authority: Awaited<ReturnType<AppAuthorities['instance']>>, id: string, path: string, value: unknown) =>
    authority.submit({ id, path, op: 'set', value: value as never, base: authority.revision() }, { clientId: 'builder' });

describe('AppAuthorities', () => {
    it("should run an org's defaults as values only: refusing data and marked paths, never storing the route", async () => {
        // Arrange
        const authorities = new AppAuthorities(() => undefined);
        const storage = createMemoryNamespaceStorage();
        const authority = await authorities.instance({ key: { person: defaultsPersonOf('org-1'), ownerId: 'org-1', appId: 'board' }, document: DOCUMENT, bindings: {} }, storage);

        // Act
        const title = submit(authority, 'c1', '$.app.title.label', 'Open orders');
        const data = submit(authority, 'c2', '$.data.orders.o1', { total: 1 });
        const cursor = submit(authority, 'c3', '$.app.cursor.at', 4);
        const route = submit(authority, 'c4', '$.route', { screen: 'list' });
        await authority.flush();

        // Assert
        expect([title.result, data.result, cursor.result, route.result]).toEqual(['applied', 'rejected', 'rejected', 'applied']);
        expect(authority.get('$.app.title.label')).toBe('Open orders');
        await authorities.close();
    });
});
