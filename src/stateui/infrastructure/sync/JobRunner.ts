import type { Report } from '@punyts/core';
import { nextCronText } from '@punyts/stateui-app/core';
import type { ClaimedJob, JobStore } from '../../application/ports/JobStore.js';
import type { AppWake, WakeFireResult } from './AppWake.js';

/** The event a job's last failed try records in the app's events (`ui_events_read`) */
export const JOB_FAILED_EVENT = 'job.failed';

export interface JobRunnerOptions {
    readonly store: JobStore;
    readonly wake: Pick<AppWake, 'fire' | 'record'>;
    readonly report: Pick<Report, 'info'>;
    /** How often due jobs are claimed. Default 1 s */
    readonly intervalMs?: number;
    /** The most jobs one tick claims. Default 20 */
    readonly batch?: number;
    /** How long a claimed job is this server's before another may claim it again. Default 5 min */
    readonly leaseMs?: number;
    /** Tries of one run before it fails. Default 5 */
    readonly maxAttempts?: number;
    /** The wait before the first retry, doubled for each later one up to `maxBackoffMs`. Default 30 s */
    readonly backoffMs?: number;
    /** Default 1 h */
    readonly maxBackoffMs?: number;
    readonly now?: () => number;
    /**
     * The host's own jobs by the app id they are kept under, one no app has (the daily notice digest): run by the
     * handler instead of an app's logic, retried and completed like any job
     */
    readonly system?: Readonly<Record<string, (job: ClaimedJob) => Promise<WakeFireResult>>>;
}

/**
 * Fires the apps' durable jobs when they are due (docs/design/stateui-hard-ip-gaps.md, G2). Each tick claims due jobs
 * from the store (one server per job, `FOR UPDATE SKIP LOCKED` over Postgres) and fires each through `AppWake`, which
 * starts the instance's logic when it is not running. At least once: a server that stops mid-run leaves the job to be
 * claimed again when its lease runs out, with the same run key (`$trigger.run`), so the logic can tell a repeat.
 *
 * A run the logic fired or skipped is complete (an `every` moves on to its next time); a job the logic no longer has,
 * or of an app that is gone, is removed; a run that failed is tried again after a backoff and, after `maxAttempts`
 * tries, is failed and recorded as a `job.failed` event of the app
 */
export class JobRunner {
    private timer: ReturnType<typeof setInterval> | undefined;
    private running: Promise<void> | undefined;
    private readonly now: () => number;

    constructor(private readonly options: JobRunnerOptions) {
        this.now = options.now ?? Date.now;
    }

    start(): void {
        if (this.timer !== undefined) return;
        this.timer = setInterval(() => void this.tick(), this.options.intervalMs ?? 1000);
        this.timer.unref?.();
    }

    /** Stops claiming; resolves once the tick in progress has finished */
    async stop(): Promise<void> {
        if (this.timer !== undefined) clearInterval(this.timer);
        this.timer = undefined;
        await this.running;
    }

    /** Claims the due jobs and fires them, one tick at a time: a tick while one runs waits for it */
    tick(): Promise<void> {
        if (this.running !== undefined) return this.running;
        this.running = this.claimAndRun().finally(() => {
            this.running = undefined;
        });
        return this.running;
    }

    private async claimAndRun(): Promise<void> {
        let jobs: ClaimedJob[];
        try {
            jobs = await this.options.store.claim(this.options.batch ?? 20, this.options.leaseMs ?? 5 * 60_000);
        } catch (error) {
            this.options.report.info('Jobs were not claimed', { reason: reasonOf(error) });
            return;
        }
        await Promise.all(jobs.map((job) => this.run(job)));
    }

    private async run(job: ClaimedJob): Promise<void> {
        const target = { workspaceId: job.instance.workspaceId, appId: job.instance.appId, person: job.instance.person };
        let outcome: WakeFireResult;
        try {
            const handler = this.options.system?.[job.instance.appId];
            outcome = handler === undefined ? await this.options.wake.fire(target, job.id, job.run, job.runDue) : await handler(job);
        } catch (error) {
            await this.failed(job, reasonOf(error));
            return;
        }
        try {
            if (outcome === 'fired' || outcome === 'skipped') await this.options.store.complete(job, this.next(job));
            else if (outcome === 'unknown' || outcome === 'missing') await this.options.store.remove(job);
            else await this.failed(job, 'the logic failed');
        } catch (error) {
            this.options.report.info('A job was not updated', { app: job.instance.appId, job: unitOf(job), reason: reasonOf(error) });
        }
    }

    /** An `every` job's next time after this run (never in the past, so a server that was down does not catch up run by run) */
    private next(job: ClaimedJob): number | undefined {
        if (job.every === undefined) return undefined;
        const next = nextCronText(job.every, Math.max(this.now(), job.runDue));
        return typeof next === 'number' ? next : undefined;
    }

    private async failed(job: ClaimedJob, reason: string): Promise<void> {
        const attempts = job.attempts + 1;
        const report = { app: job.instance.appId, job: unitOf(job), attempts, reason };
        try {
            if (attempts < (this.options.maxAttempts ?? 5)) {
                const wait = Math.min((this.options.backoffMs ?? 30_000) * 2 ** job.attempts, this.options.maxBackoffMs ?? 3_600_000);
                await this.options.store.retry(job, this.now() + wait, reason);
                this.options.report.info('A job failed and is tried again', report);
                return;
            }
            await this.options.store.fail(job, reason, this.next(job));
            this.options.report.info('A job failed', report);
            await this.options.wake.record(job.instance, JOB_FAILED_EVENT, { job: unitOf(job), kind: job.kind, run: job.run, attempts, reason });
        } catch (error) {
            this.options.report.info('A failed job was not updated', { app: job.instance.appId, job: unitOf(job), reason: reasonOf(error) });
        }
    }
}

/** A job's unit and transition, without the record values it captured: what reports name */
function unitOf(job: ClaimedJob): string {
    const at = job.id.indexOf('@');
    return at < 0 ? job.id : job.id.slice(0, at);
}

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
