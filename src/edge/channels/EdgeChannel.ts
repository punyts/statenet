import type { HookVerifier, InboundRequest } from '../connections/hooks.js';
import type { ProviderAccess } from './access.js';

/** How a message travels: values of the library's `common.communication.channel` reference */
export const CHANNEL_KINDS = ['email', 'sms', 'phone', 'chat'] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

/** Where one send to one address stands: queued, then sent, then delivered and read, or failed */
export const DELIVERY_STATES = ['queued', 'sent', 'delivered', 'read', 'failed'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

/** Whether a delivery report moves a delivery on: states only advance, and failed is final */
export function advances(from: DeliveryState | undefined, to: DeliveryState): boolean {
    if (from === undefined) return true;
    if (from === 'failed') return false;
    if (to === 'failed') return true;
    return DELIVERY_STATES.indexOf(to) > DELIVERY_STATES.indexOf(from);
}

/** One message to one address */
export interface OutboundMessage {
    /** The address: an email address, a phone number in E.164 */
    readonly to: string;
    readonly subject?: string;
    readonly body: string;
    /** The provider id of the message this answers, for the provider's threading (an email's In-Reply-To) */
    readonly replyTo?: string;
    /** Where the provider posts delivery reports: the connection's channel hook, when it has one */
    readonly reportUrl?: string;
}

/** What the provider said to a send: its id of the message and where it stands */
export interface SentMessage {
    readonly providerId: string;
    readonly state: DeliveryState;
}

/** What an inbound request carries, as the adapter read it */
export type ChannelEvent =
    | {
          readonly kind: 'message';
          readonly providerId: string;
          readonly from: string;
          readonly to: string;
          readonly subject?: string;
          readonly body: string;
          /** ISO time it was sent */
          readonly sentAt: string;
          /** The provider id of the message it answers, when the provider says */
          readonly inReplyTo?: string;
      }
    | { readonly kind: 'report'; readonly providerId: string; readonly state: DeliveryState };

/** What a hook answers a provider that waits for instructions in the answer (TwiML) */
export interface HookReply {
    readonly contentType: string;
    readonly body: string;
}

/**
 * An outside channel (docs/design/communication.md, Ports): send a message, read what a provider posts to the
 * connection's channel hook (messages received, delivery reports), and optionally start the provider's pushes. An
 * adapter serves the connections taken from the template of its `name`; its credentials are the connection's, reached
 * through `ProviderAccess`. Provider names and ids stay inside the adapter, except a delivery's `providerId`; it never
 * logs a body or an address
 */
export interface EdgeChannel {
    /** The connection template it serves, such as gmail */
    readonly name: string;
    readonly channel: ChannelKind;
    send(message: OutboundMessage, access: ProviderAccess, signal?: AbortSignal): Promise<SentMessage>;
    /** The events of a request the hook took (its body read as JSON, a form's fields or `{ text }`) */
    receive(body: unknown, access: ProviderAccess, signal?: AbortSignal): Promise<ChannelEvent[]>;
    /** Starts the provider's pushes to the channel hook (a mailbox watch), with the request's params */
    watch?(access: ProviderAccess, params: Readonly<Record<string, string>>, signal?: AbortSignal): Promise<void>;
    /** The answer a request gets at once, when the provider reads it */
    reply?(request: InboundRequest): HookReply | undefined;
    /** The provider's own check of its requests, registered with the hooks by its name */
    readonly verifier?: HookVerifier;
}

/** A channel for tests and for a server with no provider: it keeps what it sends and reads `{ events }` bodies as they are */
export class MockEdgeChannel implements EdgeChannel {
    readonly sent: OutboundMessage[] = [];
    readonly watched: Array<Readonly<Record<string, string>>> = [];
    private count = 0;

    constructor(
        readonly name = 'mock-channel',
        readonly channel: ChannelKind = 'sms',
        private readonly fail?: (message: OutboundMessage) => boolean
    ) {}

    async send(message: OutboundMessage): Promise<SentMessage> {
        if (this.fail?.(message) === true) throw new Error('The provider refused the message.');
        this.sent.push(message);
        this.count += 1;
        return { providerId: `mock-${this.count}`, state: 'sent' };
    }

    async receive(body: unknown): Promise<ChannelEvent[]> {
        const events = (body as { events?: unknown } | null)?.events;
        return Array.isArray(events) ? (events as ChannelEvent[]) : [];
    }

    async watch(_access: ProviderAccess, params: Readonly<Record<string, string>>): Promise<void> {
        this.watched.push(params);
    }
}
