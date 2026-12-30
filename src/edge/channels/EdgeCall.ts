import type { HookVerifier, InboundRequest } from '../connections/hooks.js';
import type { ProviderAccess } from './access.js';
import type { HookReply } from './EdgeChannel.js';

/** Sound: its bytes and their type (audio/mpeg, audio/wav) */
export interface Audio {
    readonly bytes: Buffer;
    readonly contentType: string;
}

/** What a call's request carries, as the adapter read it; `providerId` is the provider's id of the call */
export type CallEvent =
    /** A call came in */
    | { readonly kind: 'ringing'; readonly providerId: string; readonly from: string; readonly to: string; readonly at: string }
    /** What the caller said while the call listened is recorded; `recording` is the adapter's reference to fetch it with `audio` */
    | { readonly kind: 'heard'; readonly providerId: string; readonly recording: string; readonly at: string }
    /** The call ended: hung up, busy, not answered or failed */
    | { readonly kind: 'ended'; readonly providerId: string; readonly at: string };

/** How a call listens: where the provider posts each recording, and the longest one */
export interface ListenOptions {
    readonly hookUrl: string;
    readonly maxSeconds: number;
}

/**
 * A phone call (docs/design/communication.md, Ports): a call comes in through the connection's channel hook, and the
 * app answers it, plays sound to it, listens (each thing said is recorded and posted to the hook) and hangs up. An
 * adapter serves the connections taken from the template of its `name`. Provider ids of calls stay inside the adapter
 * and the server's ledger; nothing logs what is said
 */
export interface EdgeCall {
    readonly name: string;
    /** The events of a request the hook took */
    receive(body: unknown, access: ProviderAccess, signal?: AbortSignal): Promise<CallEvent[]>;
    /** The answer a request gets at once: what the call does while the app decides */
    reply?(request: InboundRequest): HookReply | undefined;
    answer(call: string, access: ProviderAccess, signal?: AbortSignal): Promise<void>;
    /** Plays sound at a public URL, then listens again when `listen` is given, else waits */
    play(call: string, audioUrl: string, access: ProviderAccess, listen?: ListenOptions, signal?: AbortSignal): Promise<void>;
    listen(call: string, options: ListenOptions, access: ProviderAccess, signal?: AbortSignal): Promise<void>;
    /** The sound of a recording a `heard` event names */
    audio(recording: string, access: ProviderAccess, signal?: AbortSignal): Promise<Audio>;
    hangUp(call: string, access: ProviderAccess, signal?: AbortSignal): Promise<void>;
    readonly verifier?: HookVerifier;
}

/** A call for tests: it keeps each step it was asked for, reads `{ events }` bodies as they are, and answers silence */
export class MockEdgeCall implements EdgeCall {
    readonly steps: Array<{ readonly step: 'answer' | 'play' | 'listen' | 'hangUp'; readonly call: string; readonly url?: string }> = [];

    constructor(readonly name = 'mock-call') {}

    async receive(body: unknown): Promise<CallEvent[]> {
        const events = (body as { events?: unknown } | null)?.events;
        return Array.isArray(events) ? (events as CallEvent[]) : [];
    }

    async answer(call: string): Promise<void> {
        this.steps.push({ step: 'answer', call });
    }

    async play(call: string, audioUrl: string): Promise<void> {
        this.steps.push({ step: 'play', call, url: audioUrl });
    }

    async listen(call: string, options: ListenOptions): Promise<void> {
        this.steps.push({ step: 'listen', call, url: options.hookUrl });
    }

    async audio(): Promise<Audio> {
        return { bytes: Buffer.from('mock-audio'), contentType: 'audio/wav' };
    }

    async hangUp(call: string): Promise<void> {
        this.steps.push({ step: 'hangUp', call });
    }
}
