import type { Clock } from '@punyts/stateui-app/core';

/** The longest wait one `setTimeout` holds; a later wake waits again */
const MAX_TIMEOUT = 2 ** 31 - 1;

/**
 * The edge's clock for the timer primitive: the process's time and wake-ups that never keep the process alive. The
 * server's logic holds its debounce timers on it, and the job runner (`edgeJobRunner`) its ticks
 */
export function edgeClock(): Clock {
    return {
        now: () => Date.now(),
        wake(at, run) {
            let timer: ReturnType<typeof setTimeout>;
            const wait = (): void => {
                const left = at - Date.now();
                timer = setTimeout(left > MAX_TIMEOUT ? wait : run, Math.min(Math.max(0, left), MAX_TIMEOUT));
                timer.unref?.();
            };
            wait();
            return () => clearTimeout(timer);
        }
    };
}
