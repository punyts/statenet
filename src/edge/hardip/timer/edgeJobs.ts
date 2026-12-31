import { JobRunner, MemoryJobStore } from '@punyts/stateui-app/core';
import type { Clock, JobFirer, JobRunnerOptions, JobStore } from '@punyts/stateui-app/core';
import { edgeClock } from './edgeClock.js';

/**
 * The edge's durable job store: the one the stores give (`PgJobStore` from statenet-pg over Postgres), or jobs in
 * memory for an edge on a data folder
 */
export function edgeJobStore(store: JobStore | undefined): JobStore {
    return store ?? new MemoryJobStore();
}

export interface EdgeJobRunnerOptions extends Omit<JobRunnerOptions, 'clock'> {
    /** Runs a due job in its app's server logic: `AppWake`, which raises it in the instance it belongs to */
    readonly firer: JobFirer;
    /** Default `edgeClock()` */
    readonly clock?: Clock;
}

/** Starts the job runner over the edge's job store and clock; stop it with `stop()` when the edge closes */
export function edgeJobRunner(options: EdgeJobRunnerOptions): JobRunner {
    const runner = new JobRunner({ ...options, clock: options.clock ?? edgeClock() });
    runner.start();
    return runner;
}
