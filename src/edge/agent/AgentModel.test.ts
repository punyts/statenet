import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { ClaudeModel, partialAnswerOf } from './AgentModel.js';
import type { ModelMessage, ModelRequest } from './AgentModel.js';

const USAGE = { input_tokens: 150_000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

/**
 * A client whose stream starts an answer on one model, then fails with the stream's message naming another, as the
 * SDK's stream does after a fallback block
 */
function failingClient(started: string, served: string): Anthropic {
    const handlers = new Map<string, ((...args: unknown[]) => void)[]>();
    const stream = {
        currentMessage: undefined as ModelMessage | undefined,
        on(name: string, handler: (...args: unknown[]) => void) {
            handlers.set(name, [...(handlers.get(name) ?? []), handler]);
            return stream;
        },
        async finalMessage(): Promise<ModelMessage> {
            const message = { id: 'msg_test', type: 'message', role: 'assistant', model: started, content: [], stop_reason: null, stop_sequence: null, usage: { ...USAGE } } as unknown as ModelMessage;
            for (const handler of handlers.get('streamEvent') ?? []) handler({ type: 'message_start', message }, message);
            stream.currentMessage = { ...message, model: served };
            throw new Error('aborted');
        }
    };
    return { beta: { messages: { stream: () => stream } } } as unknown as Anthropic;
}

const listener = { text: () => undefined, note: () => undefined };

describe('ClaudeModel', () => {
    it('should price a stopped answer that a fallback model took over at the dearer of the two models', async () => {
        // Arrange
        const model = new ClaudeModel(failingClient('claude-opus-5-5', 'claude-sonnet-5-5'));

        // Act
        const error = await model.request({} as ModelRequest, listener, new AbortController().signal).catch((caught: unknown) => caught);

        // Assert
        expect(partialAnswerOf(error)).toEqual({ model: 'claude-opus-5-5', usage: USAGE });
    });

    it('should price a stopped answer on the fallback model when it is the dearer one', async () => {
        // Arrange
        const model = new ClaudeModel(failingClient('claude-opus-5-5', 'claude-opus-4-8'));

        // Act
        const error = await model.request({} as ModelRequest, listener, new AbortController().signal).catch((caught: unknown) => caught);

        // Assert
        expect(partialAnswerOf(error)?.model).toBe('claude-opus-4-8');
    });
});
