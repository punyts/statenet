import { createHash, randomBytes } from 'node:crypto';
import type { FunctionCode, LogicEffectFunction } from '@punyts/stateui-app/core';
import type { InstanceCatalog, LogicInstance } from '../../stateui/index.js';
import { CallRefused } from '../connections/guard.js';
import type { GuardOptions } from '../connections/guard.js';
import type { CallLimits, CallReport } from '../connections/httpEffect.js';
import type { EventRaiser, HookDeliveryEntry, HookVerifier, InboundRequest } from '../connections/hooks.js';
import { mapRecord } from '../connections/mapping.js';
import type { Connection, ConnectionStore, FoundHook } from '../stores/connections.js';
import { providerAccess } from './access.js';
import type { ProviderAccess } from './access.js';
import type { EdgeCall } from './EdgeCall.js';
import { advances } from './EdgeChannel.js';
import type { ChannelEvent, EdgeChannel, HookReply } from './EdgeChannel.js';
import type { ChannelBatch } from './EdgeChannel.js';
import type { EdgeSpeaker } from './EdgeSpeaker.js';
import type { EdgeTranscriber } from './EdgeTranscriber.js';
import type { CallSettings, ChannelLedger, TrackedRecord } from './ledger.js';

/** The adapters a server installs, each serving the connections taken from the template of its name */
export interface CommunicationAdapters {
    readonly channels?: readonly EdgeChannel[];
    readonly calls?: readonly EdgeCall[];
    readonly transcribers?: readonly EdgeTranscriber[];
    readonly speakers?: readonly EdgeSpeaker[];
}

/** The verifiers the adapters bring, one per name, for the hooks */
export function adapterVerifiers(adapters: CommunicationAdapters): HookVerifier[] {
    const byName = new Map<string, HookVerifier>();
    for (const adapter of [...(adapters.channels ?? []), ...(adapters.calls ?? [])]) if (adapter.verifier !== undefined) byName.set(adapter.verifier.name, adapter.verifier);
    return [...byName.values()];
}

/** One change a write makes to a dataset of a workspace: a record set by key, or fields merged into one */
export interface DataOperation {
    readonly op: 'set' | 'merge';
    readonly path: string;
    readonly value: unknown;
}

/** Writes records of a workspace dataset, through the workspace's tools so they are checked against its model */
export type DataWriter = (workspaceId: string, dataset: string, operations: readonly DataOperation[]) => Promise<void>;

/** Its names in the host's catalog, and the paths apps run them by */
export const CHANNEL_EFFECT = '$.functions.host.channel';
export const CALL_EFFECT = '$.functions.host.call';
const CHANNEL_EFFECT_ID = '3f8e2b8c-7f0e-4f4e-9a65-0d6a3b9a51c2';
const CALL_EFFECT_ID = 'b6d1c4a7-2e5f-4b8e-8c39-5f1e7a0d92b4';

/** How many sends and call steps each app may make a minute */
export const CHANNEL_STEPS_PER_MINUTE = 60;
/** The longest message body, subject and spoken text */
export const MAX_BODY = 20_000;
export const MAX_SUBJECT = 300;
export const MAX_SPOKEN = 2_000;
/** The longest a call listens in one go, in seconds */
export const LISTEN_SECONDS = 30;
/** How long a played sound is served */
export const AUDIO_TTL_MS = 15 * 60_000;

const KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,119}$/;
const DATASET = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;

/** A record key from a value: the same value gives the same key, and the provider's id never shows */
const hashKey = (prefix: string, ...parts: string[]): string => `${prefix}-${createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 24)}`;
/** A new record key */
const newKey = (prefix: string): string => `${prefix}-${randomBytes(9).toString('hex')}`;

/** What the effects and the channel hooks share */
export interface CommunicationContext {
    readonly adapters: CommunicationAdapters;
    readonly connections: ConnectionStore;
    readonly ledger: ChannelLedger;
    readonly writeData: DataWriter;
    readonly raiseEvent?: EventRaiser;
    /** The public origin providers post to and fetch played sound from */
    readonly origin: () => string;
    readonly guard?: GuardOptions;
    /** One line each: workspace, app, connection, step and outcome; never a body, an address or a provider id */
    readonly report: CallReport;
}

/** The ledger entry that finds a received message by its Message-ID, apart from its provider id */
const messageIdEntry = (messageId: string): string => `mid:${messageId}`;

/** The adapter of a connection's template, of one kind */
function adapterOf<T extends { readonly name: string }>(list: readonly T[] | undefined, connection: Connection, what: string): T {
    const adapter = (list ?? []).find((each) => each.name === connection.template);
    if (adapter === undefined) throw new CallRefused(`The connection "${connection.name}" is not ${what} this server has an adapter for.`);
    return adapter;
}

/** A connection of the workspace by name, the person's own first */
async function connectionNamed(context: CommunicationContext, workspaceId: string, name: unknown, person: string | undefined, what: string): Promise<Connection> {
    if (typeof name !== 'string' || name === '') throw new CallRefused(`Name the connection ${what}.`);
    const connection = await context.connections.get(workspaceId, name, person);
    if (connection === undefined) throw new CallRefused(`There is no connection "${name}".`);
    return connection;
}

const accessOf = (context: CommunicationContext, connection: Connection, signal?: AbortSignal): Promise<ProviderAccess> =>
    providerAccess({ connections: context.connections, connection, ledger: context.ledger, ...(context.guard !== undefined && { guard: context.guard }), origin: context.origin(), ...(signal !== undefined && { signal }) });

const text = (value: unknown, name: string, max: number, required = true): string | undefined => {
    if (value === undefined || value === null || value === '') {
        if (required) throw new CallRefused(`The request needs ${name}.`);
        return undefined;
    }
    if (typeof value !== 'string') throw new CallRefused(`${name} is text.`);
    if (value.length > max) throw new CallRefused(`${name} has at most ${max} characters.`);
    return value;
};

const keyOf = (value: unknown, name: string): string => {
    if (typeof value !== 'string' || !KEY.test(value)) throw new CallRefused(`${name} is a record key.`);
    return value;
};

const datasetOf = (value: unknown, name: string): string => {
    if (typeof value !== 'string' || !DATASET.test(value)) throw new CallRefused(`${name} names a dataset.`);
    return value;
};

/** The failure's own words when it is a refusal, else a plain one; never the provider's answer */
const reasonOf = (error: unknown): string => (error instanceof CallRefused ? error.message : 'The provider did not take it.');

/**
 * The `channel` effect: `{ op: 'send', connection, to, address, body, subject?, message, deliveries, answers? }` sends
 * a message through the connection's adapter. It adds a delivery record to `deliveries` (`message`, `contactMechanism`
 * the `to` key, `state` queued), sends, and moves it to sent with the provider's id, or to failed with the reason;
 * delivery reports move it on later. `answers` is the key of a message or delivery this answers (an email's thread).
 * `{ op: 'watch', connection, ...params }` starts the provider's pushes to the connection's channel hook. The value is
 * `{ delivery, state }` or `{ watching: true }`
 */
function channelEffect(context: CommunicationContext, workspaceId: string, instance: LogicInstance, limits: CallLimits): LogicEffectFunction {
    return async (request, { signal }) => {
        const asked = (request ?? {}) as Record<string, unknown>;
        const op = asked['op'] ?? 'send';
        const connection = await connectionNamed(context, workspaceId, asked['connection'], instance.person, 'to send through');
        const adapter = adapterOf(context.adapters.channels, connection, 'a channel');
        if (!limits.take(`${workspaceId}/${instance.appId}`)) throw new CallRefused(`The app has made ${CHANNEL_STEPS_PER_MINUTE} sends and call steps this minute; try again in a moment.`);
        const started = Date.now();
        let outcome = 'failed';
        try {
            const access = await accessOf(context, connection, signal);
            if (op === 'watch') {
                if (adapter.watch === undefined) throw new CallRefused(`The connection "${connection.name}" needs no watch.`);
                const params: Record<string, string> = {};
                for (const [name, value] of Object.entries(asked)) if (name !== 'op' && name !== 'connection' && typeof value === 'string') params[name] = value;
                await adapter.watch(access, params, signal);
                outcome = 'watching';
                return { value: { watching: true } as never };
            }
            if (op !== 'send') throw new CallRefused('A channel request is { op: "send", connection, to, address, body, message, deliveries } or { op: "watch", connection }.');
            const to = keyOf(asked['to'], 'to (the contact mechanism)');
            const address = text(asked['address'], 'address', 320) as string;
            const body = text(asked['body'], 'body', MAX_BODY) as string;
            const subject = text(asked['subject'], 'subject', MAX_SUBJECT, false);
            const message = keyOf(asked['message'], 'message');
            const deliveries = datasetOf(asked['deliveries'], 'deliveries');
            let replyTo: string | undefined;
            if (asked['answers'] !== undefined) {
                const answered = await context.ledger.byRecord(workspaceId, keyOf(asked['answers'], 'answers'));
                // A received email is answered by its Message-ID; a delivery's provider id is the Message-ID it was sent with
                if (answered !== undefined && answered.connectionId === connection.id) replyTo = answered.settings?.messageId ?? answered.providerId;
            }
            const delivery = newKey('dl');
            await context.writeData(workspaceId, deliveries, [{ op: 'set', path: delivery, value: { message, contactMechanism: to, state: 'queued' } }]);
            try {
                const reportUrl = access.hookUrl();
                const sent = await adapter.send({ to: address, body, ...(subject !== undefined && { subject }), ...(replyTo !== undefined && { replyTo }), ...(reportUrl !== undefined && { reportUrl }) }, access, signal);
                await context.ledger.track({ workspaceId, connectionId: connection.id, kind: 'delivery', providerId: sent.providerId, dataset: deliveries, key: delivery, state: sent.state });
                await context.writeData(workspaceId, deliveries, [{ op: 'merge', path: delivery, value: { state: sent.state, providerId: sent.providerId } }]);
                outcome = sent.state;
                return { value: { delivery, state: sent.state } as never };
            } catch (error) {
                await context.writeData(workspaceId, deliveries, [{ op: 'merge', path: delivery, value: { state: 'failed', error: reasonOf(error) } }]);
                throw error instanceof CallRefused ? error : new CallRefused('The provider did not take the message.');
            }
        } finally {
            context.report('Channel step', { workspace: workspaceId, app: instance.appId, connection: connection.name, op: String(op), outcome, ms: Date.now() - started });
        }
    };
}

/** A live call of the workspace by its thread key, with its connection and adapter */
async function liveCall(context: CommunicationContext, workspaceId: string, call: unknown): Promise<{ tracked: TrackedRecord; connection: Connection; adapter: EdgeCall }> {
    const key = keyOf(call, 'call (the call\'s thread)');
    const tracked = await context.ledger.byRecord(workspaceId, key);
    if (tracked === undefined || tracked.kind !== 'call') throw new CallRefused(`There is no call "${key}".`);
    if (tracked.state === 'ended') throw new CallRefused('The call has ended.');
    const connection = await context.connections.byId(tracked.connectionId);
    if (connection === undefined) throw new CallRefused('The call\'s connection is gone.');
    return { tracked, connection, adapter: adapterOf(context.adapters.calls, connection, 'a phone line') };
}

/**
 * The `call` effect, on a call that came in through a phone connection's channel hook, named by its thread's key:
 * `{ op: 'answer', call }`; `{ op: 'play', call, text, speaker, voice? }` speaks the text through the speaker
 * connection and plays it, adding it to the call's messages; `{ op: 'listen', call, transcriber, language? }` records
 * what is said, and each recording's lines become messages of the call's thread; `{ op: 'hangup', call }` ends the
 * call and its thread (`endedAt`)
 */
function callEffect(context: CommunicationContext, workspaceId: string, instance: LogicInstance, limits: CallLimits): LogicEffectFunction {
    return async (request, { signal }) => {
        const asked = (request ?? {}) as Record<string, unknown>;
        const op = String(asked['op'] ?? '');
        const { tracked, connection, adapter } = await liveCall(context, workspaceId, asked['call']);
        if (!limits.take(`${workspaceId}/${instance.appId}`)) throw new CallRefused(`The app has made ${CHANNEL_STEPS_PER_MINUTE} sends and call steps this minute; try again in a moment.`);
        const started = Date.now();
        let outcome = 'failed';
        const settings: CallSettings = tracked.settings ?? {};
        try {
            const access = await accessOf(context, connection, signal);
            const hookUrl = access.hookUrl();
            const listening = settings.listening === true && hookUrl !== undefined ? { hookUrl, maxSeconds: LISTEN_SECONDS } : undefined;
            switch (op) {
                case 'answer':
                    await adapter.answer(tracked.providerId, access, signal);
                    break;
                case 'play': {
                    const spoken = text(asked['text'], 'text', MAX_SPOKEN) as string;
                    const speakerConnection = await connectionNamed(context, workspaceId, asked['speaker'], instance.person, 'that speaks (speaker)');
                    const speaker = adapterOf(context.adapters.speakers, speakerConnection, 'a speaker');
                    const voice = text(asked['voice'], 'voice', 100, false);
                    const audio = await speaker.speak(spoken, voice === undefined ? {} : { voice }, await accessOf(context, speakerConnection, signal), signal);
                    // Kept in the ledger, so whichever server the provider reaches serves it
                    const token = randomBytes(18).toString('base64url');
                    await context.ledger.keepAudio(token, audio, new Date(Date.now() + AUDIO_TTL_MS));
                    await adapter.play(tracked.providerId, new URL(`/channels/audio/${token}`, context.origin()).toString(), access, listening, signal);
                    if (settings.messages !== undefined) {
                        await context.writeData(workspaceId, settings.messages, [
                            { op: 'set', path: newKey('sp'), value: { thread: tracked.key, channel: 'phone', direction: 'outbound', contentKind: 'speech', body: spoken, sentAt: new Date().toISOString() } }
                        ]);
                    }
                    break;
                }
                case 'listen': {
                    if (hookUrl === undefined) throw new CallRefused(`The connection "${connection.name}" has no channel hook to hear the call through.`);
                    const transcriber = await connectionNamed(context, workspaceId, asked['transcriber'], instance.person, 'that transcribes (transcriber)');
                    adapterOf(context.adapters.transcribers, transcriber, 'a transcriber');
                    const language = text(asked['language'], 'language', 20, false);
                    await adapter.listen(tracked.providerId, { hookUrl, maxSeconds: LISTEN_SECONDS }, access, signal);
                    await context.ledger.track({ ...tracked, settings: { ...settings, listening: true, transcriber: transcriber.name, ...(language !== undefined && { language }) } });
                    break;
                }
                case 'hangup':
                    await adapter.hangUp(tracked.providerId, access, signal);
                    await endCall(context, tracked);
                    break;
                default:
                    throw new CallRefused('A call request is { op: "answer" | "play" | "listen" | "hangup", call }.');
            }
            outcome = 'done';
            return { value: { call: tracked.key, op } };
        } finally {
            context.report('Call step', { workspace: workspaceId, app: instance.appId, connection: connection.name, op, outcome, ms: Date.now() - started });
        }
    };
}

/** Ends a call once: its thread gets `endedAt`, the ledger marks it ended */
async function endCall(context: CommunicationContext, tracked: TrackedRecord, at = new Date().toISOString()): Promise<boolean> {
    const latest = (await context.ledger.byProvider(tracked.connectionId, 'call', tracked.providerId)) ?? tracked;
    if (latest.state === 'ended') return false;
    await context.ledger.track({ ...latest, state: 'ended', settings: { ...latest.settings, listening: false } });
    await context.writeData(tracked.workspaceId, tracked.dataset, [{ op: 'merge', path: tracked.key, value: { endedAt: at } }]);
    return true;
}

/**
 * The host's catalog entries of the `channel` and `call` effects, the same for every app; their code is made for each
 * running instance, bound to its app and person (a person's own mailbox connection is theirs)
 */
export function communicationCatalog(context: CommunicationContext, workspaceId: string, limits: CallLimits): InstanceCatalog {
    return {
        name: 'host',
        entries: [
            {
                id: CHANNEL_EFFECT_ID,
                path: CHANNEL_EFFECT,
                kind: 'effect',
                runs: ['server'],
                summary:
                    'Sends a message through a channel connection (email, texts): { op: "send", connection, to (contact mechanism key), address, body, subject?, message (message key), deliveries (dataset), answers? (key of the message answered) } adds a delivery record that moves queued, sent, delivered, read or failed; { op: "watch", connection } starts a mailbox\'s pushes',
                inputs: {
                    type: 'object',
                    properties: {
                        op: { type: 'string', enum: ['send', 'watch'] },
                        connection: { type: 'string' },
                        to: { type: 'string' },
                        address: { type: 'string' },
                        body: { type: 'string' },
                        subject: { type: 'string' },
                        message: { type: 'string' },
                        deliveries: { type: 'string' },
                        answers: { type: 'string' }
                    },
                    required: ['connection']
                },
                outputs: {}
            },
            {
                id: CALL_EFFECT_ID,
                path: CALL_EFFECT,
                kind: 'effect',
                runs: ['server'],
                summary:
                    'Handles a phone call that came in through a phone connection\'s hook, named by its thread key: { op: "answer", call }, { op: "play", call, text, speaker (connection), voice? }, { op: "listen", call, transcriber (connection), language? } (each thing said becomes a message of the call\'s thread), { op: "hangup", call } (sets the thread\'s endedAt)',
                inputs: {
                    type: 'object',
                    properties: {
                        op: { type: 'string', enum: ['answer', 'play', 'listen', 'hangup'] },
                        call: { type: 'string' },
                        text: { type: 'string' },
                        speaker: { type: 'string' },
                        voice: { type: 'string' },
                        transcriber: { type: 'string' },
                        language: { type: 'string' }
                    },
                    required: ['op', 'call']
                },
                outputs: {}
            }
        ],
        load: () => {
            throw new Error('The channel and call effects run only for an app');
        },
        loadFor: (id: string, instance: LogicInstance) => (id === CALL_EFFECT_ID ? callEffect(context, workspaceId, instance, limits) : channelEffect(context, workspaceId, instance, limits)) as FunctionCode
    };
}

/** What a channel hook delivers into: a message's dataset, a delivery's, a call's thread's, and the app event it raises */
interface ChannelTargets {
    readonly messages: string;
    readonly deliveries?: string;
    readonly threads?: string;
    readonly map?: Readonly<Record<string, string>>;
    readonly app?: string;
    readonly event?: string;
}

/**
 * The channel hooks: a request a channel hook kept is read by the adapter of its connection's template, and each
 * event lands in the workspace's datasets. A message received becomes a record of `messages` (keyed by its provider id,
 * so a request delivered twice writes it once; `map` reshapes it); a delivery report moves its delivery record on; a call
 * that rings becomes a thread of `threads` (kind call, startedAt), what it hears becomes transcript lines of `messages`,
 * and its end sets the thread's `endedAt`. Each message, ringing call, line heard and end raises the hook's `event` on
 * its `app`, when it names one, with `{ kind, ... }`
 */
export function channelHooks(context: CommunicationContext) {
    const raise = async (workspaceId: string, targets: ChannelTargets, delivery: string, body: Record<string, unknown>, person?: string): Promise<void> => {
        if (targets.app === undefined || targets.event === undefined || context.raiseEvent === undefined) return;
        await context.raiseEvent(workspaceId, targets.app, targets.event, { delivery, body }, person);
    };

    async function channelEvent(entry: HookDeliveryEntry, found: FoundHook, targets: ChannelTargets, event: ChannelEvent, channel: EdgeChannel['channel']): Promise<void> {
        const { connection } = found;
        if (event.kind === 'report') {
            const tracked = await context.ledger.byProvider(connection.id, 'delivery', event.providerId);
            if (tracked === undefined || !advances(tracked.state as never, event.state)) return;
            await context.ledger.track({ ...tracked, state: event.state });
            await context.writeData(tracked.workspaceId, tracked.dataset, [{ op: 'merge', path: tracked.key, value: { state: event.state } }]);
            return;
        }
        // Keyed by the provider's own id, never the sender-chosen Message-ID, which only links answers
        const key = hashKey('in', connection.id, event.providerId);
        const answered =
            event.inReplyTo === undefined
                ? undefined
                : ((await context.ledger.byProvider(connection.id, 'delivery', event.inReplyTo)) ?? (await context.ledger.byProvider(connection.id, 'message', messageIdEntry(event.inReplyTo))));
        const record = {
            channel,
            direction: 'inbound',
            contentKind: 'text',
            from: event.from,
            to: event.to,
            ...(event.subject !== undefined && { subject: event.subject }),
            body: event.body,
            sentAt: event.sentAt,
            ...(answered !== undefined && { answers: answered.key })
        };
        await context.writeData(entry.workspaceId, targets.messages, [{ op: 'set', path: key, value: mapRecord(targets.map, record) }]);
        const settings = event.messageId === undefined ? undefined : { messageId: event.messageId };
        await context.ledger.track({ workspaceId: entry.workspaceId, connectionId: connection.id, kind: 'message', providerId: event.providerId, dataset: targets.messages, key, ...(settings !== undefined && { settings }) });
        // The Message-ID finds this message for its answers; the first message to claim one keeps it
        if (settings !== undefined && (await context.ledger.byProvider(connection.id, 'message', messageIdEntry(settings.messageId))) === undefined) {
            await context.ledger.track({ workspaceId: entry.workspaceId, connectionId: connection.id, kind: 'message', providerId: messageIdEntry(settings.messageId), dataset: targets.messages, key, settings });
        }
        await raise(entry.workspaceId, targets, key, { kind: 'message', message: key, ...record }, connection.person);
    }

    async function callEvent(entry: HookDeliveryEntry, found: FoundHook, targets: ChannelTargets, adapter: EdgeCall, event: Awaited<ReturnType<EdgeCall['receive']>>[number], access: ProviderAccess): Promise<void> {
        const { connection } = found;
        if (event.kind === 'ringing') {
            if ((await context.ledger.byProvider(connection.id, 'call', event.providerId)) !== undefined) return;
            if (targets.threads === undefined) throw new Error('The phone hook names no threads dataset for its calls.');
            const key = hashKey('call', connection.id, event.providerId);
            await context.writeData(entry.workspaceId, targets.threads, [{ op: 'set', path: key, value: { kind: 'call', subject: '', startedAt: event.at } }]);
            await context.ledger.track({
                workspaceId: entry.workspaceId,
                connectionId: connection.id,
                kind: 'call',
                providerId: event.providerId,
                dataset: targets.threads,
                key,
                state: 'live',
                settings: { messages: targets.messages, from: event.from, ...(targets.app !== undefined && { app: targets.app }), ...(targets.event !== undefined && { event: targets.event }) }
            });
            await raise(entry.workspaceId, targets, key, { kind: 'ringing', call: key, from: event.from, to: event.to, at: event.at }, connection.person);
            return;
        }
        const tracked = await context.ledger.byProvider(connection.id, 'call', event.providerId);
        if (tracked === undefined) return;
        if (event.kind === 'ended') {
            if (await endCall(context, tracked, event.at)) await raise(entry.workspaceId, targets, `${tracked.key}-end`, { kind: 'ended', call: tracked.key, at: event.at }, connection.person);
            return;
        }
        const settings = tracked.settings ?? {};
        if (settings.transcriber === undefined || settings.messages === undefined) return;
        const transcriberConnection = await context.connections.get(entry.workspaceId, settings.transcriber, connection.person);
        if (transcriberConnection === undefined) throw new Error('The call\'s transcriber connection is gone.');
        const transcriber = adapterOf(context.adapters.transcribers, transcriberConnection, 'a transcriber');
        const audio = await adapter.audio(event.recording, access);
        const lines = await transcriber.transcribe(audio, settings.language === undefined ? {} : { language: settings.language }, await accessOf(context, transcriberConnection));
        const operations = lines
            .filter((line) => line.text.trim() !== '')
            .map((line, index) => ({
                op: 'set' as const,
                path: hashKey('ln', tracked.key, event.recording, String(index)),
                value: { thread: tracked.key, channel: 'phone', direction: 'inbound', contentKind: 'transcript', body: line.text, sentAt: event.at, ...(settings.from !== undefined && { from: settings.from }) }
            }));
        if (operations.length === 0) return;
        await context.writeData(entry.workspaceId, settings.messages, operations);
        for (const operation of operations) await raise(entry.workspaceId, targets, operation.path, { kind: 'heard', call: tracked.key, message: operation.path, body: operation.value.body }, connection.person);
    }

    return {
        /** Handles one request a channel hook kept: the adapter reads it, and each event lands */
        async deliver(entry: HookDeliveryEntry, found: FoundHook, value: unknown): Promise<void> {
            const deliver = found.hook.deliver;
            if (deliver.kind !== 'channel') return;
            const targets: ChannelTargets = deliver;
            const access = await accessOf(context, found.connection);
            const channel = (context.adapters.channels ?? []).find((each) => each.name === found.connection.template);
            if (channel !== undefined) {
                // One request of a connection at a time on every server: read from the cursor, land every event, then
                // keep the new cursor; a failed write leaves the cursor, so the next push reads the same changes again
                await context.ledger.exclusive(found.connection.id, async () => {
                    const batch: ChannelBatch = await channel.receive(value, access);
                    for (const event of batch.events) await channelEvent(entry, found, targets, event, channel.channel);
                    if (batch.cursor !== undefined) await access.keepCursor(batch.cursor);
                });
                return;
            }
            const call = adapterOf(context.adapters.calls, found.connection, 'a channel or a phone line');
            for (const event of await call.receive(value, access)) await callEvent(entry, found, targets, call, event, access);
        },
        /** The answer a channel hook's request gets at once, from its adapter (TwiML to a phone line), or none */
        reply(found: FoundHook, request: InboundRequest): HookReply | undefined {
            if (found.hook.deliver.kind !== 'channel') return undefined;
            const template = found.connection.template;
            const adapter = [...(context.adapters.channels ?? []), ...(context.adapters.calls ?? [])].find((each) => each.name === template);
            return adapter?.reply?.(request);
        }
    };
}

export type ChannelHooks = ReturnType<typeof channelHooks>;

/** `GET /channels/audio/<token>`: a sound a call plays, for the provider to fetch while it is kept */
export function audioRoute(ledger: ChannelLedger) {
    return async (response: import('node:http').ServerResponse, method: string, path: string): Promise<boolean> => {
        const match = /^\/channels\/audio\/([A-Za-z0-9_-]{10,60})$/.exec(path);
        if (match === null) return false;
        const audio = method === 'GET' || method === 'HEAD' ? await ledger.audio(match[1] as string) : undefined;
        if (audio === undefined) {
            response.writeHead(method === 'GET' || method === 'HEAD' ? 404 : 405).end();
            return true;
        }
        response.writeHead(200, { 'Content-Type': audio.contentType, 'Content-Length': String(audio.bytes.length), 'Cache-Control': 'no-store' }).end(method === 'HEAD' ? undefined : audio.bytes);
        return true;
    };
}
