import { createMemoryNamespaceStorage } from '@punyts/state-sync/authority';
import { libraryFromCatalog } from '@punyts/stateui-app/core';
import type { CatalogSource } from '@punyts/stateui-app/core';
import { describe, expect, it } from 'vitest';
import { defaultsPersonOf } from '../../domain/InstanceKey.js';
import type { UiDocument } from '../../domain/UiApp.js';
import { testCatalog } from '../../testing/library.js';
import { AppAuthorities } from './AppAuthorities.js';

const library = libraryFromCatalog((await testCatalog()) as unknown as CatalogSource);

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
    it('should show two people in one shared-dataset app what the other shares on the same thread: who is typing', async () => {
        // Arrange
        const chat = {
            app: { component: 'panel' },
            data: { messages: {} },
            share: [{ path: '$.screens.chat.typing', by: '$.screens.chat.thread' }],
            ephemeral: ['$.screens.chat.typing', '$.peers'],
            local: [],
            secret: []
        } as unknown as UiDocument;
        const authorities = new AppAuthorities(() => undefined);
        const bindings = { messages: { scope: 'shared' as const, dataset: 'messages' } };
        const ana = await authorities.instance({ key: { person: 'ana', ownerId: 'org-1', appId: 'chat' }, document: chat, bindings }, createMemoryNamespaceStorage());
        const ben = await authorities.instance({ key: { person: 'ben', ownerId: 'org-1', appId: 'chat' }, document: chat, bindings }, createMemoryNamespaceStorage());
        const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
        // each opens thread t1
        submit(ana, 'c0', '$.screens.chat.thread', 't1');
        submit(ben, 'c00', '$.screens.chat.thread', 't1');
        await settle();

        // Act
        submit(ana, 'c1', '$.screens.chat.typing', true);
        await settle();
        const seen = ben.get('$.peers.screens__chat__typing');
        submit(ben, 'c2', '$.screens.chat.thread', 't2');
        await settle();
        const apart = ana.get('$.peers.screens__chat__typing');

        // Assert
        expect(seen).toEqual({ ana: true });
        expect(apart).toEqual({});
        await authorities.close();
    });

    it('should give the logic $.runtime.me before the rules derive at start', async () => {
        // Arrange
        const notes = {
            app: { component: 'page' },
            data: { notes: {} },
            logic: { rules: { lastBy: { when: { path: '$.data.notes.{id}' }, onLoad: true, do: [{ command: 'set', target: '$.data.lastBy', value: '{{ $.runtime.me.party }}' }] } } },
            local: [],
            secret: []
        } as unknown as UiDocument;
        const authorities = new AppAuthorities(() => undefined, undefined, {
            library,
            report: { info: () => undefined },
            me: async () => ({ owner: '7', party: 'p-ana', name: 'Ana', workspace: '7', role: 'member' })
        });

        const storage = createMemoryNamespaceStorage();
        const key = { person: 'ana', ownerId: 'org-1', appId: 'notes' };
        // the note is there before the logic starts: written by an instance of the app without its rules
        const plain = new AppAuthorities(() => undefined);
        const before = await plain.instance({ key, document: { ...notes, logic: undefined } as unknown as UiDocument, bindings: {} }, storage);
        submit(before, 'c1', '$.data.notes.n1', { text: 'Hi' });
        await before.flush();
        await plain.close();

        // Act
        const authority = await authorities.instance({ key, document: notes, bindings: {} }, storage);
        await new Promise((resolve) => setTimeout(resolve, 20));

        // Assert
        expect(authority.get('$.data.lastBy')).toBe('p-ana');
        await authorities.close();
    });
});
