import { describe, expect, it } from 'vitest';
import type { LogicEffectFunction } from '@punyts/stateui-app/core';
import { CallLimits } from '../connections/httpEffect.js';
import type { HookDeliveryEntry } from '../connections/hooks.js';
import type { Connection, ConnectionStore, FoundHook, Hook, HookDelivery } from '../stores/connections.js';
import { audioRoute, CALL_EFFECT, CHANNEL_EFFECT, channelHooks, communicationCatalog } from './communication.js';
import type { CommunicationContext, DataOperation } from './communication.js';
import { MockEdgeCall } from './EdgeCall.js';
import { advances, MockEdgeChannel } from './EdgeChannel.js';
import { MockEdgeSpeaker } from './EdgeSpeaker.js';
import { MockEdgeTranscriber } from './EdgeTranscriber.js';
import { MemoryChannelLedger } from './ledger.js';

const hook = (id: string, deliver: HookDelivery): Hook => ({ id, name: 'inbound', check: { kind: 'adapter', adapter: 'twilio' }, deliver, secretSet: true });

const connection = (id: string, name: string, template: string, hooks: Hook[] = []): Connection => ({
    id,
    workspaceId: 'w1',
    name,
    baseUrl: 'https://provider.example',
    auth: { kind: 'none' },
    template,
    endpoints: [],
    hooks,
    secretNames: [],
    keySet: false,
    clientSecretSet: false,
    connected: false,
    updatedAt: '2026-12-29T00:00:00Z'
});

const TEXTS = connection('c-texts', 'texts', 'mock-channel', [hook('h-texts', { kind: 'channel', messages: 'messages', deliveries: 'deliveries', app: 'inbox', event: 'received' })]);
const PHONE = connection('c-phone', 'phone', 'mock-call', [hook('h-phone', { kind: 'channel', messages: 'messages', threads: 'threads' })]);
const VOICE = connection('c-voice', 'voice', 'mock-speaker');
const EARS = connection('c-ears', 'ears', 'mock-transcriber');
const ALL = [TEXTS, PHONE, VOICE, EARS];

interface Harness {
    readonly context: CommunicationContext;
    readonly channel: MockEdgeChannel;
    readonly call: MockEdgeCall;
    readonly speaker: MockEdgeSpeaker;
    readonly transcriber: MockEdgeTranscriber;
    readonly data: Map<string, Record<string, Record<string, unknown>>>;
    readonly raised: Array<{ event: string; body: Record<string, unknown> }>;
    readonly reports: Record<string, unknown>[];
    effect(path: string): LogicEffectFunction;
}

function harness(fail?: boolean, writeFails?: (operations: readonly DataOperation[]) => boolean): Harness {
    const channel = new MockEdgeChannel('mock-channel', 'sms', fail === true ? () => true : undefined);
    const call = new MockEdgeCall();
    const speaker = new MockEdgeSpeaker();
    const transcriber = new MockEdgeTranscriber('mock-transcriber', () => [{ text: 'I would like a table', start: 0 }, { text: '  ' }]);
    const data = new Map<string, Record<string, Record<string, unknown>>>();
    const raised: Array<{ event: string; body: Record<string, unknown> }> = [];
    const reports: Record<string, unknown>[] = [];
    const connections = {
        get: async (_workspace: string, name: string) => ALL.find((each) => each.name === name),
        byId: async (id: string) => ALL.find((each) => each.id === id),
        secretsOf: async () => ({}),
        hookById: async (id: string) => {
            const owner = ALL.find((each) => each.hooks.some((one) => one.id === id));
            return owner === undefined ? undefined : { connection: owner, hook: owner.hooks.find((one) => one.id === id) as Hook, secret: 'hook-secret' };
        }
    } as unknown as ConnectionStore;
    const context: CommunicationContext = {
        adapters: { channels: [channel], calls: [call], speakers: [speaker], transcribers: [transcriber] },
        connections,
        ledger: new MemoryChannelLedger(),
        writeData: async (_workspace, dataset, operations: readonly DataOperation[]) => {
            if (writeFails?.(operations) === true) throw new Error('The write failed.');
            const records = data.get(dataset) ?? {};
            for (const operation of operations) {
                records[operation.path] = operation.op === 'merge' ? { ...records[operation.path], ...(operation.value as object) } : (operation.value as Record<string, unknown>);
            }
            data.set(dataset, records);
        },
        raiseEvent: async (_workspace, _app, event, payload) => void raised.push({ event, body: payload.body as Record<string, unknown> }),
        origin: () => 'https://edge.example',
        report: (_message, fields) => void reports.push(fields)
    };
    const catalog = communicationCatalog(context, 'w1', new CallLimits(60));
    return {
        context,
        channel,
        call,
        speaker,
        transcriber,
        data,
        raised,
        reports,
        effect: (path) => catalog.loadFor?.(catalog.entries.find((entry) => entry.path === path)?.id as string, { appId: 'inbox', namespace: 'w1' }) as LogicEffectFunction
    };
}

const signal = new AbortController().signal;
const entry = (id: string, hookId: string): HookDeliveryEntry => ({ id, workspaceId: 'w1', hookId, contentType: 'application/json', body: Buffer.from(''), attempts: 0, receivedAt: new Date() });
const found = async (h: Harness, hookId: string): Promise<FoundHook> => (await h.context.connections.hookById(hookId)) as FoundHook;

describe('channel and call effects, and channel hooks', () => {
    it('should add a queued delivery and move it to sent with the provider id', async () => {
        // Arrange
        const h = harness();

        // Act
        const answer = await h.effect(CHANNEL_EFFECT)({ op: 'send', connection: 'texts', to: 'cm1', address: '+15550001', body: 'Your table is ready', message: 'm1', deliveries: 'deliveries' }, { signal } as never);

        // Assert
        const delivery = (answer as { value: { delivery: string } }).value.delivery;
        expect(h.data.get('deliveries')?.[delivery]).toEqual({ message: 'm1', contactMechanism: 'cm1', state: 'sent', providerId: 'mock-1' });
        expect(h.channel.sent[0]).toMatchObject({ to: '+15550001', body: 'Your table is ready', reportUrl: 'https://edge.example/hooks/h-texts' });
        expect(JSON.stringify(h.reports)).not.toContain('+15550001');
        expect(JSON.stringify(h.reports)).not.toContain('table is ready');
    });

    it('should mark the delivery failed when the provider refuses it', async () => {
        // Arrange
        const h = harness(true);

        // Act
        const sending = h.effect(CHANNEL_EFFECT)({ connection: 'texts', to: 'cm1', address: '+15550001', body: 'Hi', message: 'm1', deliveries: 'deliveries' }, { signal } as never);

        // Assert
        await expect(sending).rejects.toThrow('The provider did not take the message.');
        expect(Object.values(h.data.get('deliveries') ?? {})[0]).toMatchObject({ state: 'failed' });
    });

    it('should refuse a connection that no channel adapter serves', async () => {
        // Arrange
        const h = harness();

        // Act
        const sending = h.effect(CHANNEL_EFFECT)({ connection: 'voice', to: 'cm1', address: 'x', body: 'Hi', message: 'm1', deliveries: 'deliveries' }, { signal } as never);

        // Assert
        await expect(sending).rejects.toThrow('is not a channel this server has an adapter for');
    });

    it('should write a message received once, raise its event and move delivery reports forward only', async () => {
        // Arrange
        const h = harness();
        const hooks = channelHooks(h.context);
        const sent = await h.effect(CHANNEL_EFFECT)({ connection: 'texts', to: 'cm1', address: '+15550001', body: 'Hi', message: 'm1', deliveries: 'deliveries' }, { signal } as never);
        const delivery = (sent as { value: { delivery: string } }).value.delivery;
        const inbound = { kind: 'message', providerId: 'SM9', from: '+15550001', to: '+15550002', body: 'Thanks', sentAt: '2026-12-29T10:00:00Z', inReplyTo: 'mock-1' };

        // Act
        await hooks.deliver(entry('1', 'h-texts'), await found(h, 'h-texts'), { events: [inbound] });
        await hooks.deliver(entry('2', 'h-texts'), await found(h, 'h-texts'), { events: [inbound] });
        await hooks.deliver(entry('3', 'h-texts'), await found(h, 'h-texts'), { events: [{ kind: 'report', providerId: 'mock-1', state: 'read' }, { kind: 'report', providerId: 'mock-1', state: 'delivered' }] });

        // Assert
        const messages = Object.entries(h.data.get('messages') ?? {});
        expect(messages).toHaveLength(1);
        expect(messages[0]?.[0]).toMatch(/^in-[0-9a-f]{24}$/);
        expect(messages[0]?.[1]).toEqual({ channel: 'sms', direction: 'inbound', contentKind: 'text', from: '+15550001', to: '+15550002', body: 'Thanks', sentAt: '2026-12-29T10:00:00Z', answers: delivery });
        expect(h.raised[0]).toMatchObject({ event: 'received', body: { kind: 'message', message: messages[0]?.[0] } });
        expect(h.data.get('deliveries')?.[delivery]?.['state']).toBe('read');
        expect(advances('failed', 'delivered')).toBe(false);
        expect(advances('delivered', 'failed')).toBe(true);
    });

    it('should make a ringing call a thread, play speech, write what it hears and end it on hang-up', async () => {
        // Arrange
        const h = harness();
        const hooks = channelHooks(h.context);
        await hooks.deliver(entry('1', 'h-phone'), await found(h, 'h-phone'), { events: [{ kind: 'ringing', providerId: 'CA1', from: '+15550001', to: '+15550002', at: '2026-12-29T10:00:00Z' }] });
        const call = Object.keys(h.data.get('threads') ?? {})[0] as string;
        const run = h.effect(CALL_EFFECT);

        // Act
        await run({ op: 'answer', call }, { signal } as never);
        await run({ op: 'listen', call, transcriber: 'ears' }, { signal } as never);
        await run({ op: 'play', call, text: 'Welcome', speaker: 'voice' }, { signal } as never);
        await hooks.deliver(entry('2', 'h-phone'), await found(h, 'h-phone'), { events: [{ kind: 'heard', providerId: 'CA1', recording: 'RE1', at: '2026-12-29T10:00:05Z' }] });
        await run({ op: 'hangup', call }, { signal } as never);

        // Assert
        expect(call).toMatch(/^call-/);
        expect(h.data.get('threads')?.[call]).toMatchObject({ kind: 'call', startedAt: '2026-12-29T10:00:00Z', endedAt: expect.any(String) });
        expect(h.call.steps.map((step) => step.step)).toEqual(['answer', 'listen', 'play', 'hangUp']);
        const played = h.call.steps[2]?.url as string;
        const token = played.split('/').pop() as string;
        expect((await h.context.ledger.audio(token))?.bytes.toString()).toBe('Welcome');
        const lines = Object.values(h.data.get('messages') ?? {});
        expect(lines).toContainEqual(expect.objectContaining({ thread: call, contentKind: 'speech', direction: 'outbound', body: 'Welcome' }));
        expect(lines).toContainEqual(expect.objectContaining({ thread: call, contentKind: 'transcript', direction: 'inbound', body: 'I would like a table', from: '+15550001' }));
        expect(lines).toHaveLength(2);
        await expect(run({ op: 'play', call, text: 'Again', speaker: 'voice' }, { signal } as never)).rejects.toThrow('The call has ended.');
    });

    it('should keep the cursor only after every event landed, so a failed write reads the batch again', async () => {
        // Arrange
        let failing = true;
        const h = harness(false, (operations) => failing && operations.some((operation) => (operation.value as { body?: string }).body === 'second'));
        const hooks = channelHooks(h.context);
        const message = (id: string, body: string) => ({ kind: 'message', providerId: id, from: 'a@example.com', to: 'b@example.com', body, sentAt: '2026-12-29T10:00:00Z' });
        const batch = { events: [message('g1', 'first'), message('g2', 'second')], cursor: 'history-2' };

        // Act
        const failed = await hooks.deliver(entry('1', 'h-texts'), await found(h, 'h-texts'), batch).then(() => 'landed', () => 'failed');
        const cursorAfterFailure = await h.context.ledger.cursor('c-texts');
        failing = false;
        await hooks.deliver(entry('2', 'h-texts'), await found(h, 'h-texts'), batch);

        // Assert
        expect(failed).toBe('failed');
        expect(cursorAfterFailure).toBeUndefined();
        expect(await h.context.ledger.cursor('c-texts')).toBe('history-2');
        expect(Object.values(h.data.get('messages') ?? {}).map((record) => record['body'])).toEqual(['first', 'second']);
        expect(new Set(h.raised.map((each) => JSON.stringify(each.body['message']))).size).toBe(2);
    });

    it('should key a received email on its provider id and thread its answer by Message-ID, which a forger cannot take over', async () => {
        // Arrange
        const h = harness();
        const hooks = channelHooks(h.context);
        const email = (id: string, body: string, extra: Record<string, string> = {}) => ({ kind: 'message', providerId: id, from: 'bo@example.com', to: 'ana@example.com', body, sentAt: '2026-12-29T10:00:00Z', ...extra });
        await hooks.deliver(entry('1', 'h-texts'), await found(h, 'h-texts'), { events: [email('g1', 'Original', { messageId: '<m1@mail.example>' })] });
        const original = Object.keys(h.data.get('messages') ?? {})[0] as string;

        // Act
        await hooks.deliver(entry('2', 'h-texts'), await found(h, 'h-texts'), { events: [email('g2', 'Forged', { messageId: '<m1@mail.example>' })] });
        await hooks.deliver(entry('3', 'h-texts'), await found(h, 'h-texts'), { events: [email('g3', 'Answer', { inReplyTo: '<m1@mail.example>' })] });
        await h.effect(CHANNEL_EFFECT)({ connection: 'texts', to: 'cm1', address: 'bo@example.com', body: 'Reply', message: 'm9', deliveries: 'deliveries', answers: original }, { signal } as never);

        // Assert
        const records = h.data.get('messages') ?? {};
        expect(records[original]?.['body']).toBe('Original');
        expect(Object.keys(records)).toHaveLength(3);
        expect(Object.values(records).find((record) => record['body'] === 'Answer')?.['answers']).toBe(original);
        expect(h.channel.sent[0]?.replyTo).toBe('<m1@mail.example>');
    });

    it('should serve a played sound by its token and nothing else', async () => {
        // Arrange
        const ledger = new MemoryChannelLedger();
        const token = 'kept-sound-token-1';
        await ledger.keepAudio(token, { bytes: Buffer.from('sound'), contentType: 'audio/mpeg' }, new Date(Date.now() + 60_000));
        await ledger.keepAudio('gone-sound-token-1', { bytes: Buffer.from('old'), contentType: 'audio/mpeg' }, new Date(Date.now() - 1));
        const route = audioRoute(ledger);
        const written: Array<{ status: number; body?: unknown }> = [];
        const response = { writeHead: (status: number) => ({ end: (body?: unknown) => void written.push({ status, body }) }) } as never;

        // Act
        await route(response, 'GET', `/channels/audio/${token}`);
        await route(response, 'GET', '/channels/audio/not-a-kept-token');
        await route(response, 'GET', '/channels/audio/gone-sound-token-1');

        // Assert
        expect(written.map((each) => each.status)).toEqual([200, 404, 404]);
        expect(String(written[0]?.body)).toBe('sound');
    });
});
