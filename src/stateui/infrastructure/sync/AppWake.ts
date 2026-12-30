import type { JsonValue } from '../../domain/JsonValue.js';
import type { UiPartRepository } from '../../application/ports/UiPartRepository.js';
import type { AuthorityInstanceStates } from './AuthorityInstanceStates.js';

/** Where an event raised from outside the app is written: `$.raised.app.event.<name>`, which a rule triggers on */
export const WAKE_EVENT_ROOT = '$.raised.app.event';

/** An event name: one path step, a letter first, then letters, digits, `_` and `-` */
const EVENT_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** The state path an event of this name is written at */
export function wakeEventPath(name: string): string {
    return `${WAKE_EVENT_ROOT}.${name}`;
}

/** What AppWake needs of a workspace: the app parts and the running instances */
export interface WakeServices {
    readonly parts: Pick<UiPartRepository, 'findById'>;
    readonly instanceStates: Pick<AuthorityInstanceStates, 'raise'>;
}

/**
 * How AppWake reaches a workspace: opened when it is not open, and held open while an event is raised (`retain`), so
 * the idle sweep does not close it in the middle. Released, the workspace closes again when it is idle (`Workspaces`)
 */
export interface WakeWorkspaces {
    get(workspaceId: string): Promise<WakeServices>;
    retain?(workspaceId: string): () => void;
}

/** The instance an event is raised in: an app of a workspace, and the person whose instance it is (the workspace's own when absent) */
export interface WakeTarget {
    readonly workspaceId: string;
    readonly appId: string;
    readonly person?: string;
}

/**
 * What a raise did: `raised` once the event and what the logic wrote at once are durable; `refused` when a guard rule
 * refused the write; `missing` when the workspace has no such app
 */
export type WakeResult = { readonly status: 'raised' } | { readonly status: 'refused'; readonly reason: string } | { readonly status: 'missing' };

/**
 * Wakes an app's server logic to raise a named event (docs/design/stateui-hard-ip-gaps.md, G2 and G3). The person's
 * instance of the app (the workspace's own by default) is started when it is not running, its logic awaited, and the
 * payload written at `$.raised.app.event.<name>` as a person's write: guard rules ask, and the units that trigger on
 * that path run, each time, even when the payload repeats. The event branch is never stored. The workspace is held
 * open only while the event is raised; the instance then stops with its workspace once that is idle.
 *
 * The payload is the event's value (`true` when there is none). A caller that may raise the same event more than once
 * (a job's retry, a webhook delivered twice) puts its idempotency key in the payload, so the logic can tell
 */
export class AppWake {
    constructor(private readonly workspaces: WakeWorkspaces) {}

    async raise(target: WakeTarget, name: string, payload?: JsonValue): Promise<WakeResult> {
        if (!EVENT_NAME.test(name)) throw new Error(`"${name}" is not an event name: a letter, then letters, digits, _ and -`);
        const services = await this.workspaces.get(target.workspaceId);
        const release = this.workspaces.retain?.(target.workspaceId);
        try {
            const app = await services.parts.findById('apps', target.appId);
            if (app === undefined) return { status: 'missing' };
            const value = payload === undefined || payload === null ? true : payload;
            const refused = await services.instanceStates.raise(app, target.person ?? target.workspaceId, wakeEventPath(name), value);
            return refused === undefined ? { status: 'raised' } : { status: 'refused', reason: refused };
        } finally {
            release?.();
        }
    }
}
