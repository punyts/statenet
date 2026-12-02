import { createMemoryEpochStorage } from '@punyts/state-sync/authority';
import { describe, expect, it } from 'vitest';
import type { UiPartBodies } from '../domain/UiPart.js';
import { createStatenetParts } from './statenetParts.js';

const app = (title: string) => ({ start: 'home', app: { component: 'app' }, screens: { home: { root: { component: 'panel', _title: title } } } }) as unknown as UiPartBodies['apps'];

describe('the actor of part writes', () => {
    it("should log a part write as by the agent acting at the moment, and as the owner's while none acts", async () => {
        // Arrange
        const storage = createMemoryEpochStorage();
        let agent: string | undefined = 'agent-7';
        const made = createStatenetParts({ storage, agent: () => agent });

        // Act
        const created = await made.parts.create({ kind: 'apps', name: 'notes', body: app('First') });
        agent = undefined;
        if (created.kind !== 'created') throw new Error('not created');
        await made.parts.write('apps', 'notes', app('Second'), created.part.revision);

        // Assert
        const [address] = (await storage.addresses('')).filter((each) => each.endsWith('/notes'));
        const owner = (address as string).split('/')[0];
        const log = (await storage.load(address as string))?.log ?? [];
        expect(log.map((change) => change.actor)).toEqual(['agent-7', owner]);
    });
});
