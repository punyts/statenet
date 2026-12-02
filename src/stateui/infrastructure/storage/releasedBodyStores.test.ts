import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReleasedBody } from '../../application/ports/ReleasedBodies.js';
import { FileReleasedBodies } from './releasedBodyStores.js';

const ID = 'a0000000-0000-4000-8000-000000000001';
const body = (version: string, fields: Record<string, unknown>): ReleasedBody => ({ kind: 'models', id: ID, name: 'party', version, hash: `sha256:${version}`, body: { fields } as never });

let dir: string;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'released-'));
});

afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
});

describe('FileReleasedBodies', () => {
    it('should keep each version once, never replace it, and read the kept versions after a restart', async () => {
        // Arrange
        const store = new FileReleasedBodies(dir);
        await store.keep('owner', [body('1.0.0', { name: { type: 'string' } }), body('1.1.0+acme.1', { name: { type: 'string' }, email: { type: 'string' } })]);
        await store.keep('owner', [body('1.0.0', { replaced: { type: 'string' } })]);

        // Act
        const restarted = new FileReleasedBodies(dir);
        const entries = await restarted.entries('owner', { kinds: ['models'], id: ID });
        const [first] = await restarted.bodies('owner', [{ kind: 'models', id: ID, version: '1.0.0' }]);
        const other = await restarted.entries('someone else');

        // Assert
        expect(entries.map((entry) => entry.version).sort()).toEqual(['1.0.0', '1.1.0+acme.1']);
        expect(first?.body).toEqual({ fields: { name: { type: 'string' } } });
        expect(other).toEqual([]);
    });
});
