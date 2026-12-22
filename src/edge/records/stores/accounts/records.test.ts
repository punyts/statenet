import type { PermissionFilter } from '../../../stores/permissions.js';
import { SYSTEM_RECORDS } from '../../layout.js';
import { MemoryEdgeRecords, collection } from '../../records.js';
import { StateEditorViews } from './StateEditorViews.js';
import { PublishedPages } from './PublishedPages.js';
import { ShareAnswers } from './ShareAnswers.js';
import { Stamps } from './Stamps.js';

describe('PublishedPages', () => {
    it('should publish a page with a new stamp each time, and remove it', async () => {
        // Arrange
        const now = new Date('2026-12-22T09:00:00.000Z');
        const records = new MemoryEdgeRecords(() => now);
        const pages = new PublishedPages(records, () => now);
        const input = { base: 'b1', document: { screens: { home: { component: 'panel' } } }, icons: { star: '<svg/>' }, parts: [{ kind: 'theme' }], english: { title: 'Home' }, by: 'u1' };

        // Act
        await pages.publish('home', input);
        const first = await pages.stampOf('home');
        await pages.publish('home', { ...input, base: 'b2' });
        const page = await pages.get('home');
        await pages.remove('home');

        // Assert
        expect(page).toEqual({ stamp: expect.any(String), base: 'b2', document: input.document, icons: input.icons, parts: input.parts, by: 'u1', at: now });
        expect(page?.stamp).not.toBe(first);
        expect(await pages.get('home')).toBeUndefined();
        expect(await pages.stampOf('home')).toBeUndefined();
        expect(collection(await records.read(SYSTEM_RECORDS), 'pages')).toEqual({});
    });
});

describe('StateEditorViews', () => {
    it('should keep where a person left each view of each app, the last one kept', async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        const views = new StateEditorViews(records);

        // Act
        await views.keep('u1', 'notes', 'statenet', { x: 1, zoom: 2 }, new Date('2026-12-22T09:00:00.000Z'));
        await views.keep('u1', 'notes', 'statenet', { x: 3, zoom: 1 }, new Date('2026-12-22T10:00:00.000Z'));
        await views.keep('u1', 'notes', 'screens', { open: ['home'] }, new Date('2026-12-22T10:00:00.000Z'));

        // Assert
        expect(await views.of('u1', 'notes', 'statenet')).toEqual({ x: 3, zoom: 1 });
        expect(await views.of('u1', 'notes', 'screens')).toEqual({ open: ['home'] });
        expect(await views.of('u1', 'other', 'statenet')).toBeUndefined();
        expect(await views.of('u2', 'notes', 'statenet')).toBeUndefined();
    });
});

describe('ShareAnswers', () => {
    it("should keep a person's answers by app, and revoke their openings of an app's links when they reject it", async () => {
        // Arrange
        const now = new Date('2026-12-22T09:00:00.000Z');
        const records = new MemoryEdgeRecords(() => now);
        const revoked: Array<{ filter: PermissionFilter; by: string | undefined }> = [];
        const permissions = {
            revokeAll: async (filter: PermissionFilter, by: string | undefined): Promise<string[]> => {
                revoked.push({ filter, by });
                return [];
            }
        };
        const answers = new ShareAnswers(records, permissions, () => now);

        // Act
        await answers.accept('u1', 'App-One');
        await answers.reject('u1', 'starter');
        await answers.reject('u1', 'App-One');

        // Assert
        expect(await answers.of('u1')).toEqual(new Map([['App-One', 'rejected'], ['starter', 'rejected']]));
        expect(await answers.of('u2')).toEqual(new Map());
        expect(revoked).toEqual([
            { filter: { kinds: ['opened'], madeBy: 'u1', pattern: '$.instance.starter' }, by: 'u1' },
            { filter: { kinds: ['opened'], madeBy: 'u1', pattern: '$.instance.app-one' }, by: 'u1' }
        ]);
    });
});

describe('Stamps', () => {
    it("should keep each name's stamp in its workspace's owner, an org's by its workspace id", async () => {
        // Arrange
        const records = new MemoryEdgeRecords();
        await records.register('org', 'o1', 'w1');
        const stamps = new Stamps(records);

        // Act
        await stamps.set('w1', 'your-apps', { stamp: 's1', revision: 3 });
        await stamps.set('w1', 'your-apps', { stamp: 's2', revision: 4 });
        await stamps.set('u1', 'editor', { stamp: 'e1' });

        // Assert
        expect(await stamps.get('w1', 'your-apps')).toEqual({ stamp: 's2', revision: 4 });
        expect(await stamps.get('o1', 'your-apps')).toEqual({ stamp: 's2', revision: 4 });
        expect(await stamps.get('u1', 'editor')).toEqual({ stamp: 'e1' });
        expect(await stamps.get('u1', 'your-apps')).toBeUndefined();
        expect(await stamps.get('w2', 'editor')).toBeUndefined();
    });
});
