import { describe, expect, it } from 'vitest';
import { MemoryDataChangeLog } from '../../stateui/infrastructure/sync/dataChanges.js';
import { CallLimits } from '@punyts/stateui-app/core';
import { historyEffect } from './historyEffect.js';

const AT = '2026-12-29T10:00:00.000Z';

async function setup(): Promise<{ run: (request: unknown) => Promise<unknown>; reports: string[] }> {
    const log = new MemoryDataChangeLog();
    await log.append('w1', [
        { dataset: 'orders', key: 'o1', kind: 'added', actor: '7', party: 'p-ann', at: AT },
        { dataset: 'orders', key: 'o1', field: 'total', kind: 'changed', actor: '8', party: 'p-bob', at: AT },
        { dataset: 'orders', key: 'o2', kind: 'deleted', party: null, at: AT },
        { dataset: 'secrets', key: 's1', kind: 'added', party: null, at: AT },
        { dataset: 'room--r1', key: 'm1', kind: 'added', party: null, at: AT }
    ]);
    const app = { body: { uses: { data: { sales: { dataset: 'orders' }, rooms: { dataset: 'room', each: '$.data.at' }, room1: { dataset: 'room--r1' } } } } };
    const reports: string[] = [];
    const effect = historyEffect({
        log,
        parts: () => ({ findById: async () => app as never, findByName: async () => undefined }),
        workspaceId: 'w1',
        instance: { appId: 'app1', person: 'bob', namespace: 'n' },
        limits: new CallLimits(),
        report: (message, fields) => void reports.push(`${message} ${JSON.stringify(fields)}`)
    });
    return { run: async (request) => (await effect(request as never, { signal: new AbortController().signal } as never)) as unknown, reports };
}

describe('historyEffect', () => {
    it("should read the log of a dataset the app binds by its binding's name, newest first, ready for a timeline, a page at a time", async () => {
        // Arrange
        const { run, reports } = await setup();

        // Act
        const first = (await run({ data: 'sales', limit: 2 })) as { value: { entries: Record<string, Record<string, unknown>>; next: number | null } };
        const rest = (await run({ data: 'sales', limit: 2, before: first.value.next })) as { value: { entries: Record<string, Record<string, unknown>>; next: number | null } };
        const bob = (await run({ data: 'sales', party: 'p-bob' })) as { value: { entries: Record<string, Record<string, unknown>> } };

        // Assert
        expect(Object.keys(first.value.entries)).toEqual(['c3', 'c2']);
        expect(first.value.entries['c2']).toMatchObject({ key: 'o1', field: 'total', kind: 'changed', party: 'p-bob', title: 'o1.total', time: AT, text: 'changed', tone: 'info' });
        expect(first.value.next).toBe(2);
        expect(Object.keys(rest.value.entries)).toEqual(['c1']);
        expect(rest.value.next).toBeNull();
        expect(Object.keys(bob.value.entries)).toEqual(['c2']);
        expect(reports[0]).toMatch(/^Dataset history read \{"workspace":"w1","app":"app1","dataset":"orders","entries":2,"ms":\d+\}$/);
        expect(reports.join(' ')).not.toContain('p-bob');
    });

    it('should refuse a dataset the app does not bind, a family, a member of one and a bad filter', async () => {
        // Arrange
        const { run } = await setup();

        // Act and Assert
        await expect(run({ data: 'secrets' })).rejects.toMatchObject({ code: 'SUI-HISTORY-DATA', message: 'The binding "secrets" has no history apps read: the app binds no dataset by that name' });
        await expect(run({ data: 'rooms' })).rejects.toThrow('dataset family');
        await expect(run({ data: 'room1' })).rejects.toThrow('member of a dataset family');
        await expect(run({ data: 'sales', from: 'yesterday' })).rejects.toThrow('from is a date-time');
        await expect(run({ data: 'sales', limit: 501 })).rejects.toThrow('limit is 1 to 500');
    });
});
