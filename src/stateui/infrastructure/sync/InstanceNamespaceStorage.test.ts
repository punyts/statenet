import type { StoredNamespace } from '@punyts/state-sync/authority';
import type { UiInstanceRepository } from '../../application/ports/UiInstanceRepository.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import type { UiDocument } from '../../domain/UiApp.js';
import { appNamespace, InstanceNamespaceStorage } from './FileNamespaceStorage.js';
import type { InstanceStart } from './InstanceStart.js';

const KEY = { person: 'person-1', ownerId: 'owner-1', appId: 'app-1' };

describe('InstanceNamespaceStorage', () => {
    it('should save only the roots of an instance, never the events the pages raised', async () => {
        // Arrange
        const written: JsonObject[] = [];
        const instances = {
            get: async () => ({ value: {} }),
            write: async (_appId: string, _definition: JsonObject, current: JsonObject) => {
                written.push(current);
                return current;
            },
            getData: async () => ({ value: undefined }),
            writeData: async () => undefined,
            reset: async () => undefined
        } as UiInstanceRepository;
        const start: InstanceStart = { key: KEY, document: { app: {}, screens: { home: {} } } as unknown as UiDocument, bindings: {} };
        const storage = new InstanceNamespaceStorage(start, instances, () => undefined);
        const state = {
            app: {},
            screens: { home: { children: { title: { _text: 'Kept' } } } },
            theme: { active: { color: 'dark' } },
            data: {},
            raised: { screens: { home: { children: { reset: { press: true } } } } },
            server: { secret: 'never' }
        };

        // Act
        await storage.save(appNamespace(KEY), { state, revision: 1, log: [], applied: [] } as unknown as StoredNamespace);

        // Assert
        expect(Object.keys(written[0] ?? {}).sort()).toEqual(['app', 'data', 'screens', 'theme']);
    });
});
