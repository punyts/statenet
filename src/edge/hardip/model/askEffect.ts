import { ModelFailed, answerSchema, localPartName, readAnswer, readPrompt, resolveModel } from '@punyts/stateui-app/core';
import type { FunctionCode, JsonValue as LibraryJsonValue, LogicEffectFunction, ModelPart, ModelProvider, ReferencePart } from '@punyts/stateui-app/core';
import type { InstanceCatalog, LogicInstance } from '../../../stateui/index.js';
import type { UiPartRepository } from '../../../stateui/application/ports/UiPartRepository.js';
import type { CallLimits } from '@punyts/stateui-app/core';
import type { CallReport } from '../../connections/httpEffect.js';
import { CallRefused } from '@punyts/stateui-app/core';
import { costOf } from '../../stores/agent.js';
import type { ChargeDetail, TokenUsage } from '../../stores/agent.js';

/**
 * The model primitive's provider on the edge: its answers report the Claude API's token usage, for pricing. The
 * provider's adapter lives with the provider (magnetic-agent's `ClaudeAskModel`), so statenet names no model provider
 */
export type EdgeModelProvider = ModelProvider<TokenUsage>;

/** Its name in the host's catalog */
const ASK_NAME = 'ask';
/** The path apps run it by: `logic.effects.<name>: { request, run: "$.functions.host.ask", value, ... }` */
export const ASK_EFFECT = `$.functions.host.${ASK_NAME}`;
/** Its GUID, kept for its life */
const ASK_EFFECT_ID = 'b0f3c6de-5b0a-4f69-9a52-3d6c41e7a2f8';

/** How many questions each app may ask a minute */
export const ASKS_PER_MINUTE = 20;
/** The most characters of an input, as JSON */
export const MAX_ASK_INPUT = 100_000;

/** What an app asks: a prompt of its workspace, the input, and optionally the model of the answer the prompt names */
export interface AskRequest {
    readonly prompt: string;
    readonly input?: LibraryJsonValue;
    readonly answer?: string;
}

/** Who pays for a question and whether they may ask now: the owner's agent budget */
export interface AskBudget {
    /** The person whose agent use pays: the workspace's owner in a person's own workspace, the person asking in an org's */
    payer(instance: Pick<LogicInstance, 'person'>): string;
    /** Why the payer may not ask now (their budget, or the org's), or undefined when they may */
    refusal(payer: string): Promise<string | undefined>;
    charge(payer: string, dollars: number, detail: ChargeDetail): Promise<void>;
}

/** Options of the ask effect of one running app */
export interface AskEffectOptions {
    readonly model: EdgeModelProvider;
    /** The workspace's parts, where its prompts, models and reference sets are */
    readonly parts: () => Pick<UiPartRepository, 'findByName' | 'list'>;
    readonly workspaceId: string;
    /** The app it runs for, and the person: an instance's, or the one signed in for a relayed call */
    readonly instance: Pick<LogicInstance, 'appId' | 'person'>;
    readonly limits: CallLimits;
    readonly budget: AskBudget;
    /** One line a question: workspace, app, prompt name, model, outcome, time and dollars; never the prompt, input or answer */
    readonly report: CallReport;
}

/** The owner's model of a name, resolved through its base, and every reference set it may name */
async function answerModel(parts: Pick<UiPartRepository, 'findByName' | 'list'>, name: string): Promise<{ model: ModelPart; references: Record<string, ReferencePart> }> {
    const found = await parts.findByName('models', name);
    if (found === undefined) throw new CallRefused('SUI-ASK-MODEL', { name, reason: 'the owner has no such model' });
    const bases = new Map<string, ModelPart>();
    // a base is read ahead, so the synchronous lookup finds it
    let base = found.body.extends;
    while (base !== undefined && !bases.has(base)) {
        const local = localPartName(base);
        const part = local === undefined ? undefined : await parts.findByName('models', local);
        if (part === undefined) break;
        bases.set(base, part.body);
        base = part.body.extends;
    }
    const resolved = resolveModel(found.body, (target) => bases.get(target));
    if (resolved.model === undefined) throw new CallRefused('SUI-ASK-MODEL', { name, reason: 'it cannot be resolved' });
    const references: Record<string, ReferencePart> = {};
    for (const summary of await parts.list('references')) {
        const part = await parts.findByName('references', summary.name);
        if (part !== undefined) references[summary.name] = part.body;
    }
    return { model: resolved.model, references };
}

/**
 * The host's catalog entry of the ask effect, the same for every app; its code is made for each running instance
 * (`loadFor`), bound to that app and to the person whose instance it is
 */
export function askCatalog(options: Omit<AskEffectOptions, 'instance'>): InstanceCatalog {
    return {
        name: 'host',
        entries: [
            {
                id: ASK_EFFECT_ID,
                path: ASK_EFFECT,
                kind: 'effect',
                runs: ['server'],
                summary: 'Asks a model with a prompt of the workspace (ui_prompt_write) and the input; the answer, a record of the prompt\'s answer model, is the effect\'s value',
                inputs: {
                    type: 'object',
                    properties: { prompt: { type: 'string' }, input: {}, answer: { type: 'string' } },
                    required: ['prompt']
                },
                outputs: {}
            }
        ],
        load: () => {
            throw new Error('The ask effect runs only for an app');
        },
        loadFor: (_id: string, instance: LogicInstance) => askEffect({ ...options, instance }) as FunctionCode
    };
}

/**
 * The `ask` effect of one app: the request names a prompt of the workspace and gives the input. The prompt's
 * instructions go to the model with the input and the JSON schema of its answer model (`answerSchema`), and the
 * answer is parsed and checked against that model (`checkRecord`) before it is the effect's value. Refused before any
 * call: an unknown prompt or model, a model with fields a model cannot answer, an input over `MAX_ASK_INPUT`, an app
 * over its questions for the minute, or a payer whose agent budget is spent. Each call is charged to the payer's agent
 * budget, a failed one too when the provider billed it. The report names the prompt, never its text, the input or the
 * answer
 */
export function askEffect(options: AskEffectOptions): LogicEffectFunction {
    const { workspaceId, instance } = options;
    return async (request, { signal }) => {
        const asked = (request ?? {}) as Partial<AskRequest>;
        if (typeof asked.prompt !== 'string') throw new CallRefused('SUI-ASK-REQUEST', { reason: 'an ask request names a prompt: { prompt, input, answer? }' });
        const parts = options.parts();
        const found = await parts.findByName('prompts', asked.prompt);
        if (found === undefined) throw new CallRefused('SUI-ASK-PROMPT', { name: asked.prompt, reason: 'the owner has no such prompt' });
        const prompt = readPrompt(found.body as unknown as LibraryJsonValue).prompt;
        if (prompt === undefined) throw new CallRefused('SUI-ASK-PROMPT', { name: asked.prompt, reason: 'it has errors; check it with ui_validate' });
        const answerName = asked.answer ?? prompt.answer;
        if (answerName === undefined) throw new CallRefused('SUI-ASK-PROMPT', { name: asked.prompt, reason: 'it names no answer model, and the request gives none' });
        const { model, references } = await answerModel(parts, answerName);
        const schema = answerSchema(model, references);
        if (schema.schema === undefined) throw new CallRefused('SUI-ASK-MODEL', { name: answerName, reason: schema.errors.map((error) => error.code).join(', ') });
        const input = asked.input ?? null;
        if (JSON.stringify(input).length > MAX_ASK_INPUT) throw new CallRefused('SUI-ASK-REQUEST', { reason: `the input is over ${MAX_ASK_INPUT} characters` });
        if (!options.limits.take(`${workspaceId}/${instance.appId}`)) throw new CallRefused('SUI-RUN-RATE', { limit: ASKS_PER_MINUTE, name: 'questions' });
        const payer = options.budget.payer(instance);
        const refusal = await options.budget.refusal(payer);
        if (refusal !== undefined) throw new CallRefused('SUI-ASK-BUDGET');
        const started = Date.now();
        let outcome = 'failed';
        let served: string | undefined;
        let dollars = 0;
        const charge = async (used: string, usage: Parameters<typeof costOf>[1]): Promise<void> => {
            served = used;
            dollars = costOf(used, usage);
            await options.budget.charge(payer, dollars, { workspaceId, appId: instance.appId, model: used, usage });
        };
        try {
            let reply;
            try {
                reply = await options.model.ask({ instructions: prompt.instructions, input: input as never, schema: schema.schema as never, model: prompt.model ?? 'fast' }, signal);
            } catch (error) {
                if (error instanceof ModelFailed) await charge(error.model, error.usage);
                throw error instanceof CallRefused ? error : new CallRefused('SUI-ASK-FAILED');
            }
            await charge(reply.model, reply.usage);
            const read = readAnswer(reply.text, model, references);
            if ('outcome' in read) {
                outcome = read.outcome;
                throw new CallRefused('SUI-ASK-ANSWER', { reason: read.outcome === 'not-json' ? 'it is not JSON' : `it does not fit the model "${answerName}" (${read.errors.map((error) => error.code).join(', ')})` });
            }
            outcome = 'answered';
            return { value: read.value as never };
        } finally {
            options.report('Model ask', { workspace: workspaceId, app: instance.appId, prompt: found.name, model: served ?? prompt.model ?? 'fast', outcome, ms: Date.now() - started, dollars });
        }
    };
}

