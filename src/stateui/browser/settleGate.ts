/** The live view page's wait for its changes to reach the server (`host.ts` bundles it) */

/** How long an export waits for the view's changes to reach the server before it is sent anyway, in milliseconds */
export const SETTLE_MS = 5000;

/**
 * Holds a request back until the sync client has no change waiting for the authority's ack: an export right after an
 * edit goes over HTTP while the edit goes over the socket, and would otherwise build its file without the edit.
 * `update` takes every status report of the sync client; `settled` resolves once nothing is waiting, at once when the
 * client is not online (nothing would be acknowledged), and after `timeoutMs` at the latest
 */
export interface SettleGate {
    update(status: string, waiting: number): void;
    settled(timeoutMs?: number): Promise<void>;
}

export function createSettleGate(): SettleGate {
    let status = 'connecting';
    let waiting = 0;
    const waiters = new Set<() => void>();
    const open = (): boolean => status !== 'online' || waiting === 0;
    return {
        update(nextStatus, nextWaiting) {
            status = nextStatus;
            waiting = nextWaiting;
            if (open()) for (const done of [...waiters]) done();
        },
        settled(timeoutMs = SETTLE_MS) {
            if (open()) return Promise.resolve();
            return new Promise((resolve) => {
                const done = (): void => {
                    clearTimeout(timer);
                    waiters.delete(done);
                    resolve();
                };
                const timer = setTimeout(done, timeoutMs);
                waiters.add(done);
            });
        }
    };
}
