import type { DeliveryState } from './EdgeChannel.js';

/** What a ledger entry tracks: a delivery sent, a message received or a call */
export const TRACKED_KINDS = ['delivery', 'message', 'call'] as const;
export type TrackedKind = (typeof TRACKED_KINDS)[number];

/** Where a call's lines go and how it listens: kept with the call */
export interface CallSettings {
    /** The dataset of the call's messages (its transcript lines and what it played) */
    readonly messages?: string;
    /** The connection that transcribes what it hears */
    readonly transcriber?: string;
    /** The language it transcribes */
    readonly language?: string;
    /** Whether it is listening */
    readonly listening?: boolean;
    /** The caller's address */
    readonly from?: string;
    /** The app and event the call's hook raises */
    readonly app?: string;
    readonly event?: string;
}

/** A provider id and the record that stands for it in a workspace dataset */
export interface TrackedRecord {
    readonly workspaceId: string;
    readonly connectionId: string;
    readonly kind: TrackedKind;
    readonly providerId: string;
    readonly dataset: string;
    readonly key: string;
    /** A delivery's state, or a call's: `ended` when it is over */
    readonly state?: DeliveryState | 'live' | 'ended';
    readonly settings?: CallSettings;
}

/**
 * The server's ledger of provider ids (statenet-pg's `channel_record` and `channel_cursor`): which delivery record a
 * delivery report updates, which message an email answers, which call a thread is, and each connection's cursor. Apps
 * never see it; provider ids stay here and in `delivery.providerId`
 */
export interface ChannelLedger {
    /** Keeps an entry, replacing the one of its connection, kind and provider id */
    track(entry: TrackedRecord): Promise<void>;
    byProvider(connectionId: string, kind: TrackedKind, providerId: string): Promise<TrackedRecord | undefined>;
    /** The entry of a record key, in any dataset of the workspace */
    byRecord(workspaceId: string, key: string): Promise<TrackedRecord | undefined>;
    cursor(connectionId: string): Promise<string | undefined>;
    keepCursor(connectionId: string, value: string): Promise<void>;
}

/** A ledger in memory, for tests and a server with no database */
export class MemoryChannelLedger implements ChannelLedger {
    private readonly entries = new Map<string, TrackedRecord>();
    private readonly cursors = new Map<string, string>();

    async track(entry: TrackedRecord): Promise<void> {
        this.entries.set(`${entry.connectionId}\u0000${entry.kind}\u0000${entry.providerId}`, entry);
    }

    async byProvider(connectionId: string, kind: TrackedKind, providerId: string): Promise<TrackedRecord | undefined> {
        return this.entries.get(`${connectionId}\u0000${kind}\u0000${providerId}`);
    }

    async byRecord(workspaceId: string, key: string): Promise<TrackedRecord | undefined> {
        return [...this.entries.values()].find((entry) => entry.workspaceId === workspaceId && entry.key === key);
    }

    async cursor(connectionId: string): Promise<string | undefined> {
        return this.cursors.get(connectionId);
    }

    async keepCursor(connectionId: string, value: string): Promise<void> {
        this.cursors.set(connectionId, value);
    }
}
