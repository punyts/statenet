import type { EpochStorage, StoredNamespace } from '@punyts/state-sync/authority';
import { PersonSettingsNamespaces, PersonSettingsStore, SettingsRefused } from './PersonSettingsNamespaces.js';
import type { PersonSettings } from './settings.js';
import { personSettingsModel } from './settings.js';
import { TEST_SYSTEM_SEED } from '../testing/systemSeed.js';

/** Storage in memory, by address */
function memory(): { storage: EpochStorage; saved: Map<string, StoredNamespace> } {
    const saved = new Map<string, StoredNamespace>();
    return {
        saved,
        storage: {
            load: async (address) => saved.get(address),
            save: async (address, stored) => {
                saved.set(address, stored);
            }
        }
    };
}

describe("people's settings namespaces", () => {
    let namespaces: PersonSettingsNamespaces;
    let store: PersonSettingsStore;
    let saved: Map<string, StoredNamespace>;

    beforeEach(() => {
        const kept = memory();
        saved = kept.saved;
        namespaces = new PersonSettingsNamespaces(async () => kept.storage, personSettingsModel(TEST_SYSTEM_SEED));
        store = new PersonSettingsStore(async (address) => (namespaces.holds(address) ? namespaces.hosted(address, 1) : undefined));
    });

    afterEach(async () => {
        await namespaces.close();
    });

    it('should hold only settings addresses, and write, save and read a change of the settings', async () => {
        // Act
        const written = await store.write('4242', { mode: 'dark', personas: { work: { mode: 'light' } } });
        const read = await store.read('4242');

        // Assert
        expect(namespaces.holds('4242/settings')).toBe(true);
        expect(namespaces.holds('4242/instance/app')).toBe(false);
        expect(written).toEqual({ base: { mode: 'dark' }, personas: { work: { mode: 'light' } } });
        expect(read).toEqual(written);
        expect(saved.has('4242/settings')).toBe(true);
    });

    it('should refuse at the authority a change the model does not take, and keep the settings it had', async () => {
        // Arrange
        await store.write('4242', { language: 'de' });
        const authority = await namespaces.hosted('4242/settings', 1);

        // Act
        const refused = store.write('4242', { mode: 'sepia' });
        const partial = authority.submit({ id: 'one', path: '$.mode', op: 'set', value: 'dark', base: authority.revision() }, { clientId: 'device' });
        const local = authority.submit({ id: 'two', path: '$', op: 'replace', value: { persona: 'work' }, base: authority.revision() }, { clientId: 'device' });

        // Assert
        await expect(refused).rejects.toBeInstanceOf(SettingsRefused);
        expect(partial.result).toBe('rejected');
        expect(local.result).toBe('rejected');
        expect(await store.read('4242')).toEqual({ base: { language: 'de' }, personas: {} });
    });

    it('should tell a listener of each change until it stops, and say when the namespace is let go', async () => {
        // Arrange
        const heard: PersonSettings[] = [];
        let ended = 0;
        const stop = await store.listen('4242', (settings) => heard.push(settings), () => ended++);

        // Act
        await store.write('4242', { motion: 'reduced' });
        await namespaces.release('4242/settings');
        stop?.();

        // Assert
        expect(heard.at(-1)).toEqual({ base: { motion: 'reduced' }, personas: {} });
        expect(ended).toBe(1);
    });
});
