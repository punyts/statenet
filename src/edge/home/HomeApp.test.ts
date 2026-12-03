import { describe, expect, it } from 'vitest';
import { appPage } from '../http/appPage.js';
import type { PersonDataset, UiInstanceRepository } from '../../stateui/index.js';
import { homeData, homeOfPage, keepTab, keptTab } from './HomeApp.js';

/** A person's instances in memory: only the person bindings' records */
function memoryInstances(): UiInstanceRepository {
    const data = new Map<string, PersonDataset>();
    return {
        get: async () => ({ value: {} }),
        write: async () => ({}),
        getData: async (appId, binding) => ({ value: data.get(`${appId} ${binding}`) }),
        writeData: async (appId, binding, dataset) => void data.set(`${appId} ${binding}`, dataset),
        reset: async () => undefined
    };
}

describe('Your apps', () => {
    it("should write the person's lists keyed by id in their order, what waits for them, and their personas with what each sets", () => {
        // Act
        const data = homeData(
            {
                apps: [
                    { id: 'app-two', name: 'Shared', note: 'Alice · use', own: false, answered: false },
                    { id: 'app-one', name: 'Mine', note: 'Changed today', own: true, answered: true }
                ],
                invites: [{ id: 'invite-one', name: 'Join Acme', note: 'As builder' }],
                admin: true,
                makeOrgs: false,
                requests: 2,
                usage: { line: 'You have used $1.20 of $5.00.', today: 'Today: $0.20', usedCents: 120, totalCents: 0, tone: 'warning' },
                person: { name: 'Bob', email: 'bob@example.com' },
                personas: { work: { mode: 'dark', motion: 'reduced', language: 'de' }, home: {} },
                persona: 'work'
            },
            { mode: 'dark', language: 'de' }
        );

        // Assert
        expect(Object.keys(data['$.data.apps'] as object)).toEqual(['app-two', 'app-one']);
        expect(data['$.data.orgs']).toEqual({});
        expect(data['$.data.invites']).toEqual({ 'invite-one': { id: 'invite-one', name: 'Join Acme', note: 'As builder' } });
        expect(data['$.data.home']).toMatchObject({ admin: true, makeOrg: false, persona: 'work', personas: { '-': { _label: 'Die Grundeinstellungen' }, work: { _label: 'work' }, home: { _label: 'home' } }, noPersonas: false, name: 'Bob', totalCents: 1, usageTone: 'warning' });
        expect((data['$.data.home'] as { personaSets: object }).personaSets).toEqual({
            work: { id: 'work', name: 'work', note: 'Darstellung: Dunkel · Bewegung: Reduziert · Deutsch', mode: 'dark', motion: 'reduced', language: 'de' },
            home: { id: 'home', name: 'home', note: 'Legt noch nichts fest: Es gelten die Grundeinstellungen.', mode: '-', motion: '-', language: '-' }
        });
        expect(data['$.data.home']).not.toHaveProperty('mode');
        expect((data['$.data.home'] as { requestsLine: string }).requestsLine).toMatch(/^2 /);
    });

    it('should show nothing waiting to a person with no requests, and read the lists back from the page', () => {
        // Arrange
        const data = homeData({ apps: [{ id: 'app-one', name: 'Mine', note: '', own: true, answered: true }] }, { mode: 'system', language: 'en' });
        const html = appPage({ look: { mode: 'system', language: 'en' }, title: 'Your apps', runtimeUrl: 'http://127.0.0.1:1/runtime/x.html', pageBundle: 'x', app: { document: {}, icons: {} }, data });

        // Act
        const read = homeOfPage(html);

        // Assert
        expect((data['$.data.home'] as { requestsLine: string; admin: boolean }).requestsLine).toBe('');
        expect((data['$.data.home'] as { admin: boolean }).admin).toBe(false);
        expect(read).toEqual({ apps: [{ id: 'app-one', name: 'Mine', note: '', own: true, answered: true }], orgs: [], invites: [] });
    });

    it('should open on the tab the person kept in their instance, and on the first tab before they kept one', async () => {
        // Arrange
        const instances = memoryInstances();
        const appId = '00000000-0000-4000-8000-000000000001';
        const before = await keptTab(instances, appId);

        // Act
        await keepTab(instances, appId, 'usage');
        const data = homeData({ apps: [] }, { mode: 'system', language: 'en' }, await keptTab(instances, appId));

        // Assert
        expect(before).toBe('apps');
        expect(data['$.data.home']).toMatchObject({ tab: 'usage', tabNow: 'usage' });
        expect(await keptTab(instances, '00000000-0000-4000-8000-000000000002')).toBe('apps');
    });
});
