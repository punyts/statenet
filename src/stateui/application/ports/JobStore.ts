import type { LogicJob } from '@punyts/stateui-app/core';

/** The instance a job belongs to: a person's instance of an app of a workspace */
export interface JobInstance {
    readonly workspaceId: string;
    readonly appId: string;
    readonly person: string;
}

/** A job as the store keeps it */
export interface StoredJob extends LogicJob {
    readonly instance: JobInstance;
    /** `pending` until it ran out of retries (`failed`; a run that completes is removed, an `every` stays pending) */
    readonly status: 'pending' | 'done' | 'failed';
    /** Failed tries of the current run */
    readonly attempts: number;
    /** Why the last try failed: a reason, never a value */
    readonly reason?: string;
    /** Moves on with each `set`, so a run that finishes after its job was set again leaves the new one alone */
    readonly version: number;
    /** When the current run was due: its retries keep it, so they share its idempotency key */
    readonly runDue: number;
}

/** A job claimed to run: leased to one server until it finishes or the lease runs out */
export interface ClaimedJob extends StoredJob {
    /** The run's idempotency key, the same on every try of one run: `<job id>/<run due, epoch ms>` */
    readonly run: string;
}

/** The idempotency key of a run */
export function jobRunKey(id: string, runDue: number): string {
    return `${id}/${runDue}`;
}

/**
 * The durable jobs of the apps' server logic (docs/design/stateui-hard-ip-gaps.md, G2): the `after`, `at` and `every`
 * timers each running instance gives (`LogicJobs`), kept across restarts and fired by the job runner on any server.
 * `sync`, `set` and `drop` are the logic's; `claim` and what follows are the runner's. `complete`, `retry`, `remove` and
 * `fail` change a job only while its version is the claimed one
 */
export interface JobStore {
    /** The instance's jobs at its logic's start: same id and spec kept as they are, others added or replaced, the rest dropped */
    sync(instance: JobInstance, jobs: readonly LogicJob[]): Promise<void>;
    /** Adds a pending job, or replaces the one with its id (moving its version on) */
    set(instance: JobInstance, job: LogicJob): Promise<void>;
    drop(instance: JobInstance, id: string): Promise<void>;
    /**
     * Up to `limit` pending jobs whose due time has come, oldest first, leased for `leaseMs` (their due time moved on by
     * it, so a server that stops mid-run leaves them to be claimed again). Safe across servers: one claim per job
     */
    claim(limit: number, leaseMs: number): Promise<ClaimedJob[]>;
    /** The run is complete: removed, or with `next` (an `every`) pending again at that time as a new run */
    complete(job: ClaimedJob, next?: number): Promise<void>;
    /** The run failed and is tried again at `at`, with the same run key */
    retry(job: ClaimedJob, at: number, reason: string): Promise<void>;
    /** The run ran out of tries: `failed`, or with `next` (an `every`) pending at its next time, the reason kept */
    fail(job: ClaimedJob, reason: string, next?: number): Promise<void>;
    /** The logic no longer has the job, or the app is gone: it is removed */
    remove(job: ClaimedJob): Promise<void>;
    /** The instance's jobs, for the tools and tests */
    list(instance: JobInstance): Promise<StoredJob[]>;
}
