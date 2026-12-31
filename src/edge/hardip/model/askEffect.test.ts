import { describe, expect, it } from 'vitest';
import { MockModelProvider, ModelFailed } from '@punyts/stateui-app/core';
import type { LogicEffectFunction, ModelPrompt } from '@punyts/stateui-app/core';
import { CallLimits } from '@punyts/stateui-app/core';
import { askCatalog, askEffect, ASK_EFFECT } from './askEffect.js';
import type { AskBudget, AskEffectOptions } from './askEffect.js';

const BODIES: Record<string, Record<string, unknown>> = {
    'prompts/sort': { instructions: 'Give the parcel its size.', answer: 'parcel', model: 'balanced' },
    'prompts/loose': { instructions: 'Answer anything.' },
    'prompts/broken': { instructions: '' },
    'models/parcel': { fields: { title: { type: 'string', required: true }, size: { type: 'code', reference: 'sizes', required: true } } },
    'models/nested': { fields: { address: { type: 'object' } } },
    'references/sizes': { values: { small: { label: 'Small' }, large: { label: 'Large' } } }
};

const parts = {
    findByName: async (kind: string, name: string) => (BODIES[`${kind}/${name}`] === undefined ? undefined : { name, body: structuredClone(BODIES[`${kind}/${name}`]) }),
    list: async (kind: string) =>
        Object.keys(BODIES)
            .filter((key) => key.startsWith(`${kind}/`))
            .map((key) => ({ name: key.slice(kind.length + 1) }))
};

interface Harness {
    readonly effect: LogicEffectFunction;
    readonly model: MockModelProvider;
    readonly charges: { payer: string; dollars: number }[];
    readonly reports: Record<string, unknown>[];
}

function harness(answer: (question: ModelPrompt) => unknown, overrides: Partial<AskEffectOptions> & { refusal?: string; person?: string } = {}): Harness {
    const model = new MockModelProvider(answer as never, 'claude-sonnet-5-5');
    const charges: { payer: string; dollars: number }[] = [];
    const reports: Record<string, unknown>[] = [];
    const budget: AskBudget = {
        payer: (instance) => instance.person ?? 'w1',
        refusal: async () => overrides.refusal,
        charge: async (payer, dollars) => void charges.push({ payer, dollars })
    };
    const effect = askEffect({
        model,
        parts: () => parts as never,
        workspaceId: 'w1',
        instance: { appId: 'app1', person: overrides.person ?? 'p1' },
        limits: new CallLimits(20),
        budget,
        report: (_message, fields) => void reports.push(fields),
        ...overrides
    });
    return { effect, model, charges, reports };
}

const ask = (effect: LogicEffectFunction, request: unknown) => effect(request as never, { signal: new AbortController().signal } as never);

describe('askEffect', () => {
    it('should send the prompt, the input and the answer schema, and answer the checked record, charged to the payer', async () => {
        // Arrange
        const { effect, model, charges, reports } = harness(() => ({ title: 'Lamp', size: 'small' }));

        // Act
        const answer = await ask(effect, { prompt: 'sort', input: { text: 'a small lamp' } });

        // Assert
        expect(answer).toEqual({ value: { title: 'Lamp', size: 'small' } });
        expect(model.prompts).toEqual([
            {
                instructions: 'Give the parcel its size.',
                input: { text: 'a small lamp' },
                model: 'balanced',
                schema: { type: 'object', properties: { title: { type: 'string' }, size: { type: 'string', enum: ['small', 'large'] } }, required: ['title', 'size'], additionalProperties: false }
            }
        ]);
        expect(charges).toEqual([{ payer: 'p1', dollars: expect.any(Number) }]);
        expect(reports).toEqual([{ workspace: 'w1', app: 'app1', prompt: 'sort', model: 'claude-sonnet-5-5', outcome: 'answered', ms: expect.any(Number), dollars: expect.any(Number) }]);
        expect(JSON.stringify(reports)).not.toMatch(/lamp|Lamp|parcel its size/);
    });

    it('should refuse an answer that does not fit the model and one that is not JSON, both charged', async () => {
        // Arrange
        const wrong = harness(() => ({ title: 'Lamp', size: 'huge' }));
        const garbled = harness(() => 'not json at all');

        // Act
        const results = await Promise.allSettled([ask(wrong.effect, { prompt: 'sort', input: 'x' }), ask(garbled.effect, { prompt: 'sort', input: 'x' })]);

        // Assert
        expect(results.map((result) => (result.status === 'rejected' ? (result.reason as Error).message : 'answered'))).toEqual([
            expect.stringContaining('does not fit the model "parcel"'),
            "The model's answer does not fit: it is not JSON"
        ]);
        expect([wrong.charges.length, garbled.charges.length]).toEqual([1, 1]);
        expect([wrong.reports[0]?.['outcome'], garbled.reports[0]?.['outcome']]).toEqual(['not-fitting', 'not-json']);
    });

    it('should refuse before any call: no prompt, a broken prompt, no answer model, a model that cannot be answered, a spent budget', async () => {
        // Arrange
        const { effect, model } = harness(() => ({}));
        const spent = harness(() => ({}), { refusal: 'The budget is spent.' });

        // Act
        const results = await Promise.allSettled([
            ask(effect, { input: 1 }),
            ask(effect, { prompt: 'missing' }),
            ask(effect, { prompt: 'broken' }),
            ask(effect, { prompt: 'loose' }),
            ask(effect, { prompt: 'loose', answer: 'nested' }),
            ask(spent.effect, { prompt: 'sort' })
        ]);

        // Assert
        expect(results.map((result) => (result.status === 'rejected' ? (result.reason as Error).message : 'answered'))).toEqual([
            expect.stringContaining('names a prompt'),
            'The prompt "missing" cannot be asked: the owner has no such prompt',
            expect.stringContaining('has errors'),
            expect.stringContaining('names no answer model'),
            expect.stringContaining('"nested" cannot be the answer'),
            'The model budget of whoever pays for the app is spent'
        ]);
        expect([model.prompts.length, spent.model.prompts.length]).toEqual([0, 0]);
    });

    it('should refuse an app over its questions for the minute', async () => {
        // Arrange
        const { effect } = harness(() => ({ title: 'A', size: 'large' }), { limits: new CallLimits(1) });
        await ask(effect, { prompt: 'sort' });

        // Act
        const second = ask(effect, { prompt: 'sort' });

        // Assert
        await expect(second).rejects.toMatchObject({ code: 'SUI-RUN-RATE', message: expect.stringContaining('questions a minute') });
    });

    it('should charge a billed failure and refuse it with a plain message', async () => {
        // Arrange
        const { effect, charges } = harness(() => {
            throw new ModelFailed('refused', 'claude-sonnet-5-5', { input_tokens: 10, output_tokens: 2 } as never);
        });

        // Act
        const result = ask(effect, { prompt: 'sort' });

        // Assert
        await expect(result).rejects.toMatchObject({ code: 'SUI-ASK-FAILED', message: 'The model did not answer' });
        expect(charges).toEqual([{ payer: 'p1', dollars: expect.any(Number) }]);
    });

    it('should list the effect in a host catalog that runs on the server lane', () => {
        // Arrange
        const { model } = harness(() => ({}));

        // Act
        const catalog = askCatalog({ model, parts: () => parts as never, workspaceId: 'w1', limits: new CallLimits(), budget: {} as never, report: () => undefined });

        // Assert
        expect(catalog.entries).toEqual([expect.objectContaining({ path: ASK_EFFECT, kind: 'effect', runs: ['server'] })]);
    });
});
