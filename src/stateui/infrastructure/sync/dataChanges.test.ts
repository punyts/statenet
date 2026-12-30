import { describe, expect, it } from 'vitest';
import { DataChangeRecorder, MemoryDataChangeLog, RecordChanges, toggledBy, withSubjects } from './dataChanges.js';

const BASE = '$.data.records';
const AT = '2026-12-29T10:00:00.000Z';

describe('RecordChanges', () => {
    it('should tell an added record, each changed field and a deleted record, naming the last writer of each', () => {
        // Arrange
        const records: Record<string, Record<string, unknown>> = { a: { name: 'A', price: 1 }, b: { name: 'B' } };
        const seen = new RecordChanges(records as never);
        records['a'] = { name: 'A', price: 2, note: 'x' };
        delete records['b'];
        records['c'] = { name: 'C' };

        // Act
        const changes = seen.changesOf(
            'items',
            BASE,
            [
                { path: `${BASE}.a.price`, op: 'set', actor: '7' },
                { path: `${BASE}.a`, op: 'set', actor: '8' },
                { path: `${BASE}.b`, op: 'delete', actor: '7' },
                { path: `${BASE}.c`, op: 'set' },
                { path: '$.model', op: 'set', actor: '7' }
            ],
            (key) => records[key] as never,
            () => records as never,
            AT
        );

        // Assert
        expect(changes).toEqual([
            { dataset: 'items', key: 'a', field: 'price', kind: 'changed', actor: '8', at: AT },
            { dataset: 'items', key: 'a', field: 'note', kind: 'changed', actor: '8', at: AT },
            { dataset: 'items', key: 'b', kind: 'deleted', actor: '7', at: AT },
            { dataset: 'items', key: 'c', kind: 'added', at: AT }
        ]);
    });

    it('should compare every record for a write of the whole map, and nothing for a record written unchanged', () => {
        // Arrange
        const seen = new RecordChanges({ a: { name: 'A' }, b: { name: 'B' } });
        const after = { a: { name: 'A' }, c: { name: 'C' } };

        // Act
        const whole = seen.changesOf('items', BASE, [{ path: '$', op: 'set', actor: '9' }], () => undefined, () => after as never, AT);
        const same = seen.changesOf('items', BASE, [{ path: `${BASE}.a`, op: 'set', actor: '9' }], (key) => (after as unknown as Record<string, never>)[key], () => after as never, AT);

        // Assert
        expect(whole.map((change) => [change.key, change.kind, change.actor])).toEqual([
            ['b', 'deleted', '9'],
            ['c', 'added', '9']
        ]);
        expect(same).toEqual([]);
    });
});

describe('withSubjects', () => {
    it("should credit an agent's write to the person it acts for, matched in order by path and agent", () => {
        // Arrange
        const batch = [
            { path: `${BASE}.a`, op: 'set', actor: 'agent-1' },
            { path: `${BASE}.b`, op: 'set', actor: '7' },
            { path: `${BASE}.a`, op: 'set', actor: 'agent-1' },
            { path: `${BASE}.c`, op: 'set', actor: 'agent-1' }
        ];
        const acting = [
            { path: `${BASE}.a`, actor: 'agent-1', subject: '41' },
            { path: `${BASE}.a`, actor: 'agent-1', subject: '42' }
        ];

        // Act
        const credited = withSubjects(batch, acting);

        // Assert
        expect(credited.map((change) => change.actor)).toEqual(['41', '7', '42', 'agent-1']);
    });

    it('should name who turned the log on or off by the last write of the body or its audit flag', () => {
        // Arrange
        const batch = [
            { path: '$', op: 'set', actor: '7' },
            { path: `${BASE}.a`, op: 'set', actor: '8' },
            { path: '$.audit', op: 'delete', actor: '9' }
        ];

        // Act
        const by = toggledBy(batch);

        // Assert
        expect(by).toEqual({ actor: '9' });
        expect(toggledBy([{ path: '$', op: 'set' }])).toEqual({});
    });
});

describe('DataChangeRecorder', () => {
    it("should append each change with its writer's party, read when not known yet, and null without an actor", async () => {
        // Arrange
        const log = new MemoryDataChangeLog();
        const known = new Map<string, string | null>();
        const parties = { party: (person: string) => known.get(person), load: async (person: string) => void known.set(person, `party-${person}`) };
        const recorder = new DataChangeRecorder(log, 'w1', parties, () => undefined);

        // Act
        recorder.record([
            { dataset: 'items', key: 'a', kind: 'added', actor: '7', at: AT },
            { dataset: 'items', key: 'b', kind: 'deleted', at: AT }
        ]);
        await recorder.settled();

        // Assert
        expect((await log.read('w1', { dataset: 'items', limit: 10 })).map((change) => [change.key, change.party])).toEqual([
            ['b', null],
            ['a', 'party-7']
        ]);
    });

    it('should report a failed append with the dataset and the count only', async () => {
        // Arrange
        const reports: string[] = [];
        const failing = { append: () => Promise.reject(new Error('down')) };
        const recorder = new DataChangeRecorder(failing, 'w1', undefined, (message, fields) => reports.push(`${message} ${JSON.stringify(fields)}`));

        // Act
        recorder.record([{ dataset: 'items', key: 'secret-key', kind: 'added', actor: '7', at: AT }]);
        await recorder.settled();

        // Assert
        expect(reports).toEqual(['A dataset change was not logged {"dataset":"items","count":1,"error":"down"}']);
    });
});

describe('MemoryDataChangeLog', () => {
    it("should purge entries past each workspace's retention", async () => {
        // Arrange
        const log = new MemoryDataChangeLog();
        await log.setRetention('w1', 10);
        await log.append('w1', [
            { dataset: 'items', key: 'old', kind: 'added', party: null, at: '2026-12-01T00:00:00.000Z' },
            { dataset: 'items', key: 'new', kind: 'added', party: null, at: '2026-12-25T00:00:00.000Z' }
        ]);

        // Act
        const removed = await log.purge(new Date(AT));

        // Assert
        expect(removed).toBe(1);
        expect((await log.read('w1', { dataset: 'items', limit: 10 })).map((change) => change.key)).toEqual(['new']);
    });
});
