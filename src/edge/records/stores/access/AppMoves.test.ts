import type { AppMoveInput } from '../../../stores/apps.js';
import { collection } from '../../records.js';
import { AppMoves, type AppMoveRows } from './AppMoves.js';
import { Grants } from './Grants.js';
import { Permissions } from './Permissions.js';
import { accessFixture, type AccessFixture } from './testing.js';

const APP = '00000000-0000-4000-8000-0000000000c1';

describe('AppMoves', () => {
    let fixture: AccessFixture;
    let now: Date;
    let ann: string;
    let bob: string;
    let org: { readonly id: string; readonly workspaceId: string };
    let steps: string[];
    let rows: AppMoveRows;

    beforeEach(async () => {
        now = new Date('2026-12-01T10:00:00Z');
        fixture = accessFixture(() => now);
        ann = await fixture.person('Ann');
        bob = await fixture.person('Bob');
        org = await fixture.org();
        steps = [];
        rows = {
            copyStreams: async (input) => void steps.push(`streams ${input.partHashes.join(',')}`),
            moveAppRows: async () => void steps.push('rows')
        };
    });

    const inputOf = async (): Promise<AppMoveInput> => ({
        userId: ann,
        appId: APP,
        orgId: org.id,
        from: ann,
        into: org.workspaceId,
        fromNumber: await fixture.number(ann),
        intoNumber: await fixture.number(org.id),
        partHashes: ['h1'],
        detail: { name: 'notes' }
    });

    it("should keep a move's progress in the person's records until it is forgotten", async () => {
        // Arrange
        const moves = new AppMoves(fixture.records, rows, () => now);

        // Act
        await moves.start(ann, APP, org.id);
        await moves.start(ann, APP, 'another org');
        await moves.copied(ann, APP, { appId: APP, name: 'notes', parts: [] });
        const pending = await moves.pending(ann, APP);
        await moves.forget(ann, APP);

        // Assert
        expect(pending).toEqual({ orgId: org.id, moved: false, copied: { appId: APP, name: 'notes', parts: [] } });
        expect(await moves.pending(ann, APP)).toBeUndefined();
    });

    it("should move the app's links and openings to the org, make the mover its creator, and audit it once when tried again", async () => {
        // Arrange: Ann's link to the app, which Bob opened, and a share of hers that stays
        const grants = new Grants(fixture.records, fixture.numbers, () => now);
        const permissions = new Permissions(fixture.records, fixture.numbers, () => now);
        const link = await grants.create(ann, { id: APP, name: 'notes' }, 'use', ann);
        await grants.join(link.id, bob);
        const share = await permissions.make({ owner: await fixture.number(ann), pattern: '$.instance.other', subject: 'everyone', rights: ['read'], kind: 'share' });
        const moves = new AppMoves(fixture.records, rows, () => now);
        await moves.start(ann, APP, org.id);
        const input = await inputOf();

        // Act
        await moves.move(input);
        await moves.move(input);

        // Assert
        const moved = await grants.byToken(link.token);
        const orgRecords = await fixture.records.read(org.id);
        expect(steps).toEqual(['streams h1', 'rows', 'streams h1', 'rows']);
        expect(moved).toMatchObject({ id: link.id, ownerId: org.workspaceId, members: { [bob]: expect.any(String) } });
        expect(Object.keys(collection(await fixture.records.read(ann), 'permissions'))).toEqual([share.id]);
        expect(await permissions.allows(ann, input.intoNumber, `$.instance.${APP}.app`, 'share')).toBe(true);
        expect(Object.values(collection(orgRecords, 'audit')).map((entry) => entry['action'])).toEqual(['app.moved_in']);
        expect(await moves.pending(ann, APP)).toMatchObject({ moved: true });
        expect(await grants.access(APP, bob)).toMatchObject({ live: { id: link.id, ownerId: org.workspaceId } });
    });
});
