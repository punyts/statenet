import type { Authority, ChangeContext, ChangeHandler } from '@punyts/state-sync/authority';
import type { JsonValue } from '@punyts/state-sync';
import { guardStreamRecords, STREAM_ADMISSION_MS, StreamAdmissions } from './streamGuard.js';

const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const RECORD = Object.freeze({ type: 'image/png', size: 40, source: `sha256:${HASH}`, name: 'plan.png' });

type RevisedChange = Parameters<Parameters<Authority['onChanges']>[0]>[0][number];

type Verdict = (change: Pick<ChangeContext['change'], 'path' | 'op' | 'value'>) => ReturnType<ChangeHandler>;

/** The guard over a state: a verdict for one change, and a way to tell it of changes applied */
function guarded(state: JsonValue, admissions?: StreamAdmissions): { verdict: Verdict; applied(changes: readonly Partial<RevisedChange>[]): void; reads: () => number } {
    let handler: ChangeHandler | undefined;
    let listener: ((changes: readonly RevisedChange[]) => void) | undefined;
    let reads = 0;
    guardStreamRecords(
        {
            onChange: (_path, made) => {
                handler = made;
                return () => undefined;
            },
            onChanges: (made) => {
                listener = made;
                return () => undefined;
            },
            state: () => {
                reads++;
                return state as never;
            }
        },
        admissions
    );
    return {
        verdict: (change) => (handler as ChangeHandler)({ change: change as ChangeContext['change'], clientId: 'c', get: () => state, stale: false, since: [] }),
        applied: (changes) => listener?.(changes as RevisedChange[]),
        reads: () => reads
    };
}

describe('guardStreamRecords', () => {
    it('should reject a change that brings a stream record the state does not hold', () => {
        // Arrange
        const { verdict } = guarded({ data: {} });

        // Act
        const made = verdict({ path: '$.data.photo', op: 'set', value: { ...RECORD } });
        const nested = verdict({ path: '$.data.album', op: 'set', value: [{ caption: 'x', file: { ...RECORD } }] });

        // Assert
        expect(made).toEqual({ result: 'reject', reason: 'a stream record is written only by an upload' });
        expect(nested).toMatchObject({ result: 'reject' });
    });

    it('should let a record the state holds move, and refuse one with its hash but another type or size', () => {
        // Arrange
        const { verdict } = guarded({ data: { photo: { ...RECORD } } });

        // Act
        const moved = verdict({ path: '$.data.cover', op: 'set', value: { ...RECORD, name: 'cover.png' } });
        const retyped = verdict({ path: '$.data.cover', op: 'set', value: { ...RECORD, type: 'application/pdf' } });
        const resized = verdict({ path: '$.data.cover', op: 'set', value: { ...RECORD, size: 4000 } });
        const other = verdict({ path: '$.data.cover', op: 'set', value: { ...RECORD, source: `sha256:${OTHER}` } });

        // Assert
        expect(moved).toBeUndefined();
        expect([retyped, resized, other].map((answer) => answer?.result)).toEqual(['reject', 'reject', 'reject']);
    });

    it('should apply a removal and a change that holds no stream record', () => {
        // Arrange
        const { verdict } = guarded({ data: {} });

        // Act
        const removed = verdict({ path: '$.data.photo', op: 'delete' });
        const plain = verdict({ path: '$.data.title', op: 'set', value: 'sha256:' + HASH });

        // Assert
        expect([removed, plain]).toEqual([undefined, undefined]);
    });

    it('should let a record the namespace held earlier come back (an undo), reading the state only once', () => {
        // Arrange
        const { verdict, applied, reads } = guarded({ data: {} });
        applied([{ path: '$.data.photo', op: 'set', value: { ...RECORD } }]);
        applied([{ path: '$.data.photo', op: 'delete' }]);

        // Act
        const restored = verdict({ path: '$.data.photo', op: 'set', value: { ...RECORD } });

        // Assert
        expect(restored).toBeUndefined();
        expect(reads()).toBe(1);
    });

    it('should accept a record the edge admitted for a few minutes, and no longer', () => {
        // Arrange
        let now = 1_000_000;
        const admissions = new StreamAdmissions(() => now);
        const { verdict } = guarded({ records: {} }, admissions);
        admissions.admit(RECORD);

        // Act
        const within = verdict({ path: '$.records.r1', op: 'set', value: { file: { ...RECORD } } });
        now += STREAM_ADMISSION_MS;
        const after = verdict({ path: '$.records.r2', op: 'set', value: { file: { ...RECORD } } });

        // Assert
        expect(within).toBeUndefined();
        expect(after).toMatchObject({ result: 'reject' });
    });
});
