import type { Audio } from './EdgeCall.js';
import type { DeliveryState } from './EdgeChannel.js';

/** What a ledger entry tracks: a delivery sent, a message received or a call */
export const TRACKED_KINDS = ['delivery', 'message', 'call'] as const;
export type TrackedKind = (typeof TRACKED_KINDS)[number];

/** Kept with an entry: a received message's Message-ID; where a call's lines go and how it listens */
export interface CallSettings {
    /** A received message's Message-ID, which an answer to it names in In-Reply-To */
    readonly messageId?: string;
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
    /** Runs `work` holding the connection's lock, on every server: a mailbox's pushes are read one at a time */
    exclusive<T>(connectionId: string, work: () => Promise<T>): Promise<T>;
    /** Keeps a sound a call plays until `until`, for any server to serve at its token */
    keepAudio(token: string, audio: Audio, until: Date): Promise<void>;
    /** A kept sound, while it is kept */
    audio(token: string): Promise<Audio | undefined>;
}

/** A ledger in memory, for tests and a server with no database */
export class MemoryChannelLedger implements ChannelLedger {
    private readonly entries = new Map<string, TrackedRecord>();
    private readonly cursors = new Map<string, string>();
    private readonly locks = new Map<string, Promise<unknown>>();
    private readonly sounds = new Map<string, { readonly audio: Audio; readonly until: number }>();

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

    exclusive<T>(connectionId: string, work: () => Promise<T>): Promise<T> {
        const run = (this.locks.get(connectionId) ?? Promise.resolve()).then(work);
        const tail = run.catch(() => undefined);
        this.locks.set(connectionId, tail);
        void tail.then(() => {
            if (this.locks.get(connectionId) === tail) this.locks.delete(connectionId);
        });
        return run;
    }

    async keepAudio(token: string, audio: Audio, until: Date): Promise<void> {
        const now = Date.now();
        for (const [kept, entry] of this.sounds) if (entry.until < now) this.sounds.delete(kept);
        this.sounds.set(token, { audio, until: until.getTime() });
    }

    async audio(token: string): Promise<Audio | undefined> {
        const entry = this.sounds.get(token);
        return entry === undefined || entry.until < Date.now() ? undefined : entry.audio;
    }
}
