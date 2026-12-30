import type { PromptModel } from '@punyts/stateui-app/core';
import type { JsonObject, JsonValue } from '../../stateui/domain/JsonValue.js';
import type { TokenUsage } from '../stores/agent.js';

/** One question to a model: what to do, with what, and the JSON schema the answer must fit */
export interface ModelQuestion {
    /** The prompt's instructions, never logged */
    readonly instructions: string;
    /** The input the app sent, never logged */
    readonly input: JsonValue;
    /** The JSON schema of the answer (`answerSchema`), for the model's structured output */
    readonly schema: JsonObject;
    /** How strong a model the prompt asks for; the adapter picks its model */
    readonly model: PromptModel;
}

/** A model's answer: its text (JSON when it kept to the schema), the model that answered and what it used, for pricing */
export interface ModelReply {
    readonly text: string;
    readonly model: string;
    readonly usage: TokenUsage;
}

/**
 * The model the server-lane `ask` effect sends prompts to (docs/design/stateui-hard-ip-gaps.md, G6). The provider's
 * adapter lives with the provider (statenet-server composes one over the Claude API), so statenet names no model
 * provider. An adapter throws `ModelFailed` when the call failed after the provider billed it, with what it used
 */
export interface EdgeModel {
    ask(question: ModelQuestion, signal: AbortSignal): Promise<ModelReply>;
}

/** A call the provider billed and that failed or was stopped: its usage is still charged */
export class ModelFailed extends Error {
    constructor(
        message: string,
        readonly model: string,
        readonly usage: TokenUsage
    ) {
        super(message);
    }
}

/**
 * A model for tests and for a server with no provider configured: it answers each question with what `answer` returns
 * (a value, written as JSON), and counts one input and one output token per call, so pricing and budgets run
 */
export class MockEdgeModel implements EdgeModel {
    readonly questions: ModelQuestion[] = [];

    constructor(
        private readonly answer: (question: ModelQuestion) => JsonValue | Promise<JsonValue>,
        private readonly modelId = 'claude-haiku-5-5'
    ) {}

    async ask(question: ModelQuestion, signal: AbortSignal): Promise<ModelReply> {
        if (signal.aborted) throw new Error('The question was stopped');
        this.questions.push(question);
        const value = await this.answer(question);
        return { text: typeof value === 'string' ? value : JSON.stringify(value), model: this.modelId, usage: { input_tokens: 1, output_tokens: 1 } };
    }
}
