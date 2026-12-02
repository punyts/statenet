import type { PreviewHub } from './PreviewHub.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiErrorLog } from '../../application/ports/UiErrorLog.js';
import type { UiPreviewLog, UiPreviewStatus, UiViewLoad } from '../../application/ports/UiPreviewLog.js';

/**
 * The preview log over the live views. Presence is real: an app is attached while a view holds its event stream
 * open (the browser tab of a person or the headless page), so there is no heartbeat window to expire. The error
 * log is the stored one (`UiErrorLog`), so it outlives the views and the process
 */
export class LivePreviewLog implements UiPreviewLog {
    constructor(
        private readonly hub: PreviewHub,
        private readonly errors: UiErrorLog,
        /** Whether the owner has an app part with this id */
        private readonly appExists: (appId: string) => Promise<boolean>
    ) {}

    async recordHeartbeat(appId: string, _revision: number | undefined, _seenAt: Date): Promise<boolean> {
        return this.appExists(appId);
    }

    async appendError(appId: string, error: UiBuildError, source: UiViewLoad | undefined, _occurredAt: Date): Promise<boolean> {
        return this.errors.append(appId, error, source);
    }

    async recordLoad(appId: string, source: UiViewLoad): Promise<boolean> {
        return this.errors.keepFrom(appId, source);
    }

    async status(appId: string, _now: Date): Promise<UiPreviewStatus> {
        const presence = this.hub.presence(appId);
        return {
            attached: presence.attached,
            lastSeenAt: presence.lastSeenAt,
            revision: presence.revision,
            errors: await this.errors.list(appId)
        };
    }
}
