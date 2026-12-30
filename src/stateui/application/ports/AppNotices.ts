import type { LogicBadge, LogicNotice } from '@punyts/stateui-app/core';

/** The instance whose logic sent a notice or set a badge: an app of a workspace, and the person it runs for */
export interface NoticeInstance {
    readonly workspaceId: string;
    readonly appId: string;
    readonly person: string;
}

/**
 * Where the server-lane `notice` and `badge` commands go (docs/design/stateui-hard-ip-gaps.md, G5): the host keeps the
 * notices for the members the parties name and delivers them by each person's preference. Each call returns at once;
 * the host reports what fails, never into the logic
 */
export interface AppNotices {
    notice(instance: NoticeInstance, notice: LogicNotice): void;
    badge(instance: NoticeInstance, badge: LogicBadge): void;
}
