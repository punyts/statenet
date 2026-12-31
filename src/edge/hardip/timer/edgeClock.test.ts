import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { edgeClock } from './edgeClock.js';

describe('edgeClock', () => {
    beforeEach(() => vi.useFakeTimers({ now: Date.parse('2027-01-04T08:00:00Z') }));
    afterEach(() => vi.useRealTimers());

    it('should run a wake-up at its time, past the longest timeout too, and not one that was cancelled', () => {
        // Arrange
        const clock = edgeClock();
        const ran: string[] = [];
        clock.wake(clock.now() + 40 * 86_400_000, () => ran.push('far'));
        const cancel = clock.wake(clock.now() + 1000, () => ran.push('cancelled'));
        cancel();

        // Act
        vi.advanceTimersByTime(39 * 86_400_000);
        const early = [...ran];
        vi.advanceTimersByTime(86_400_000);

        // Assert
        expect(early).toEqual([]);
        expect(ran).toEqual(['far']);
    });
});
