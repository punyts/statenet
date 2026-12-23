import type { BudgetStore, ChatStore } from '../stores/index.js';
import { addListener, getCategories, removeListener, setCategories } from '@punyts/core';
import type { ListenerFn } from '@punyts/core';
import { createKits } from '../../stateui/index.js';
import type { ToolOutcome, UiToolDefinition } from '../../stateui/index.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withPartialAnswer } from './AgentModel.js';
import type { AgentModel, ModelListener, ModelMessage, ModelRequest } from './AgentModel.js';
import { AgentTurns, changesApp, CHECK_FAILED_NOTE, LIMIT_REACHED_NOTE } from './AgentTurns.js';
import type { AgentEvent, ContextToggle, TurnLimits, TurnView } from './AgentTurns.js';
import type { ChargeDetail, ChatEntry } from '../stores/agent.js';

type Hints = UiToolDefinition['annotations'];
const READ: Hints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE: Hints = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const SHOW: Hints = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const USAGE = { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

type Step = (params: ModelRequest, listener: ModelListener, signal: AbortSignal) => Promise<ModelMessage> | ModelMessage;

/** Plays recorded answers of the Claude API, one per request, and keeps a copy of each request */
class ScriptedModel implements AgentModel {
    readonly requests: ModelRequest[] = [];
    constructor(private readonly steps: Step[]) {}

    async request(params: ModelRequest, listener: ModelListener, signal: AbortSignal): Promise<ModelMessage> {
        this.requests.push(JSON.parse(JSON.stringify(params)) as ModelRequest);
        const step = this.steps.shift();
        if (step === undefined) throw new Error('The script has no more answers');
        return step(params, listener, signal);
    }
}

/** An answer as the API returns it */
function answer(content: unknown[], stopReason: string, usage: unknown = USAGE): ModelMessage {
    return { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: stopReason, stop_sequence: null, usage } as unknown as ModelMessage;
}

const call = (id: string, name: string): Step => () => answer([{ type: 'tool_use', id, name, input: { app: 'shop' } }], 'tool_use');
const say = (text: string): Step => () => answer([{ type: 'text', text }], 'end_turn');

function tool(name: string, annotations: Hints, run: (input: Record<string, unknown>) => ToolOutcome = () => ({ isError: false, body: { revision: 2 } })): UiToolDefinition {
    return { name, description: name, inputSchema: { type: 'object', properties: {} } as unknown as UiToolDefinition['inputSchema'], annotations, run };
}

interface Harness {
    readonly model: ScriptedModel;
    readonly events: AgentEvent[];
    readonly entries: ChatEntry[];
    readonly charges: { dollars: number; detail: ChargeDetail }[];
    /** How often the server's `ui_validate` ran */
    readonly validations: () => number;
    turn(text?: string, toggles?: readonly ContextToggle[], view?: TurnView): Promise<Extract<AgentEvent, { type: 'done' }>>;
    /** Stops the running turn, as the person's Stop does */
    stop(): void;
}

/**
 * A turn runner over fake tools, chats and budgets; `validity` gives each `ui_validate` its answer in turn, and
 * `spentAfter` is how many charges spend the person's budget
 */
function harness(steps: Step[], options: { validity?: boolean[]; limits?: TurnLimits; history?: ChatEntry[]; spentAfter?: number } = {}): Harness {
    const model = new ScriptedModel(steps);
    const events: AgentEvent[] = [];
    const entries: ChatEntry[] = [...(options.history ?? [])];
    const charges: { dollars: number; detail: ChargeDetail }[] = [];
    const validity = [...(options.validity ?? [])];
    let validations = 0;
    const tools = [
        tool('ui_tree', READ, () => ({ isError: false, body: { text: 'home (panel)' } })),
        tool('ui_nodes_write', WRITE),
        tool('ui_data_write', WRITE),
        tool('ui_screenshot', SHOW),
        // The app's body by path: its default language unset, a German title of the app node and a French text of a screen
        tool('ui_get', READ, (input) => {
            const body: Record<string, unknown> = { locales: { de: { _title: 'Laden' } }, screens: { home: { root: { component: 'panel' }, locales: { fr: { children: { title: { _text: 'Boutique' } } } } }, cart: { root: { component: 'panel' } } } };
            const path = typeof input['path'] === 'string' ? input['path'] : '';
            return path in body ? { isError: false, body: { revision: 2, value: body[path] } } : { isError: true, body: { error: 'missing-path' } };
        }),
        tool('ui_validate', READ, () => {
            validations++;
            const valid = validity.shift() ?? true;
            return { isError: false, body: { app: 'shop', revision: 2, valid, errors: valid ? [] : [{ code: 'SUI-USES-MISSING', path: '$.uses.themes' }], warnings: [] } };
        })
    ];
    const chats = {
        read: async () => [...entries],
        append: async (_userId: string, _appId: string, entry: ChatEntry) => {
            entries.push(entry);
        }
    } as unknown as ChatStore;
    const budgets = {
        check: async () => (options.spentAfter !== undefined && charges.length >= options.spentAfter ? SPENT : undefined),
        charge: async (_userId: string, dollars: number, detail: ChargeDetail) => {
            charges.push({ dollars, detail });
        }
    } as unknown as BudgetStore;
    const turns = new AgentTurns({
        model,
        modelName: 'claude-opus-5-5',
        effort: 'high',
        workspace: async () => ({ tools, kits: createKits<UiToolDefinition>(), system: 'system', release: () => undefined }),
        budgets,
        chats,
        report: { info: () => undefined },
        ...(options.limits !== undefined && { limits: options.limits })
    });
    return {
        model,
        events,
        entries,
        charges,
        validations: () => validations,
        stop: () => void turns.stop('u1'),
        async turn(text = 'Build a shop', toggles: readonly ContextToggle[] = [], view: TurnView = {}) {
            const stop = await turns.subscribe('u1', 'a1', (event) => events.push(event));
            const started = await turns.start('u1', { id: 'a1', name: 'shop' }, text, toggles, undefined, [], undefined, view);
            if ('refused' in started) throw new Error(started.refused);
            await started.finished;
            stop();
            return events.at(-1) as Extract<AgentEvent, { type: 'done' }>;
        }
    };
}

const SPENT = "You have used today's agent budget.";
const badJson = (): Step => () => {
    throw withPartialAnswer(new SyntaxError('Unexpected end of JSON input'), { model: 'claude-opus-5-5', usage: USAGE as ModelMessage['usage'] });
};

const lastAgent = (entries: readonly ChatEntry[]): Extract<ChatEntry, { role: 'agent' }> => entries.findLast((entry) => entry.role === 'agent') as Extract<ChatEntry, { role: 'agent' }>;
const userTexts = (request: ModelRequest | undefined): string[] =>
    (request?.messages ?? []).flatMap((message) => (message.role === 'user' && typeof message.content !== 'string' ? message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])) : []));

describe('AgentTurns', () => {
    describe('the server check at the end of a turn', () => {
        it('should take a tool for one that changes the app unless it is read-only or only shows the app', () => {
            // Arrange
            const tools = [tool('ui_tree', READ), tool('ui_nodes_write', WRITE), tool('ui_screenshot', SHOW)];

            // Act
            const changes = tools.map(changesApp);

            // Assert
            expect(changes).toEqual([false, true, false]);
        });

        it('should validate an app the model changed and did not check, and end the turn with no more requests when it is valid', async () => {
            // Arrange
            const run = harness([call('toolu_1', 'ui_nodes_write'), say('Done.')], { validity: [true] });

            // Act
            const done = await run.turn();

            // Assert
            expect(done.outcome).toBe('finished');
            expect(run.model.requests).toHaveLength(2);
            expect(run.validations()).toBe(1);
            expect(run.events.filter((event) => event.type === 'tool')).toEqual([
                { type: 'tool', id: 'toolu_1', name: 'ui_nodes_write', summary: 'app shop' },
                { type: 'tool', id: 'server_validate_1', name: 'ui_validate', summary: 'app shop' }
            ]);
            expect(lastAgent(run.entries).tools.map((line) => [line.name, line.ok])).toEqual([
                ['ui_nodes_write', true],
                ['ui_validate', true]
            ]);
        });

        it('should send the errors back for the model to fix, at most twice a turn', async () => {
            // Arrange
            const run = harness([call('toolu_1', 'ui_nodes_write'), say('Done.'), call('toolu_2', 'ui_nodes_write'), say('Fixed.'), call('toolu_3', 'ui_nodes_write'), say('Fixed now.')], { validity: [false, false, false] });

            // Act
            const done = await run.turn();

            // Assert
            expect(done.outcome).toBe('finished');
            expect(run.validations()).toBe(2);
            expect(run.model.requests).toHaveLength(6);
            const third = run.model.requests[2] as ModelRequest;
            expect(third.messages.at(-2)).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'Done.' }] });
            const note = userTexts(third).at(-1) as string;
            expect(note.startsWith(`${CHECK_FAILED_NOTE}\n`)).toBe(true);
            expect(note).toContain('SUI-USES-MISSING');
            expect(lastAgent(run.entries).tools.filter((line) => line.name === 'ui_validate')).toEqual([
                { name: 'ui_validate', summary: 'app shop', ok: true, result: '1 errors' },
                { name: 'ui_validate', summary: 'app shop', ok: true, result: '1 errors' }
            ]);
        });

        it('should not check an app the model validated after its last change, only read, or only looked at', async () => {
            // Arrange
            const validated = harness([call('toolu_1', 'ui_nodes_write'), call('toolu_2', 'ui_validate'), say('Done.')]);
            const read = harness([call('toolu_1', 'ui_tree'), say('It has a home screen.')]);
            const looked = harness([call('toolu_1', 'ui_screenshot'), say('It looks fine.')]);

            // Act
            await validated.turn();
            await read.turn();
            await looked.turn();

            // Assert
            expect(validated.validations()).toBe(1);
            expect(read.validations()).toBe(0);
            expect(looked.validations()).toBe(0);
        });

        it('should not check an app at the end of a turn whose answer came after the deadline, and end it at the limit', async () => {
            // Arrange
            const late: Step = () => new Promise((resolve) => setTimeout(() => resolve(answer([{ type: 'text', text: 'Done.' }], 'end_turn')), 80));
            const run = harness([call('toolu_1', 'ui_nodes_write'), late], { validity: [false], limits: { toolCalls: 40, ms: 40, maxTokens: 1000 } });

            // Act
            const done = await run.turn();

            // Assert
            expect(run.validations()).toBe(0);
            expect(run.model.requests).toHaveLength(2);
            expect(done).toMatchObject({ outcome: 'limit', message: 'The turn reached its time limit. Continue, or ask again, to carry on.' });
            expect(lastAgent(run.entries)).toMatchObject({ text: '', outcome: 'limit' });
        });

        it('should not check an app at the end of a turn whose web calls reached the tool-call limit', async () => {
            // Arrange
            const fetchedAndDone: Step = () =>
                answer(
                    [
                        { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_fetch', input: { url: 'https://docs.example.com/' } },
                        { type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_1', content: { type: 'web_fetch_result', url: 'https://docs.example.com/', content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'text' } } } },
                        { type: 'text', text: 'Done.' }
                    ],
                    'end_turn'
                );
            const run = harness([call('toolu_1', 'ui_nodes_write'), fetchedAndDone], { validity: [false], limits: { toolCalls: 2, ms: 60_000, maxTokens: 1000 } });

            // Act
            const done = await run.turn();

            // Assert
            expect(run.validations()).toBe(0);
            expect(run.model.requests).toHaveLength(2);
            expect(done).toMatchObject({ outcome: 'limit', message: 'The turn reached its limit of 2 tool calls. Continue, or ask again, to carry on.' });
        });

        it('should not count its check as one of the tool calls of the turn', async () => {
            // Arrange
            // Counted, the check and the two writes would reach the limit of three
            const run = harness([call('toolu_1', 'ui_nodes_write'), say('Done.'), call('toolu_2', 'ui_nodes_write'), say('Fixed.')], { validity: [false, true], limits: { toolCalls: 3, ms: 60_000, maxTokens: 1000 } });

            // Act
            const done = await run.turn();

            // Assert
            expect(done.outcome).toBe('finished');
            expect(run.validations()).toBe(2);
        });
    });

    describe('a turn at its limits', () => {
        const limits = (toolCalls: number, ms = 60_000): TurnLimits => ({ toolCalls, ms, maxTokens: 1000 });

        it('should remind the model after the results when five tool calls or fewer are left, and not before', async () => {
            // Arrange
            const run = harness([call('toolu_1', 'ui_tree'), call('toolu_2', 'ui_tree'), say('Done.')], { limits: limits(7) });

            // Act
            await run.turn();

            // Assert
            const [, second, third] = run.model.requests as [ModelRequest, ModelRequest, ModelRequest];
            expect(userTexts(second).filter((text) => text.startsWith('This turn has'))).toEqual([]);
            expect(userTexts(third).at(-1)).toBe('This turn has 5 tool calls left. Finish the step you are on, then tell the person what is done and what is left.');
            expect(third.tool_choice).toBeUndefined();
        });

        it('should remind the model when 45 seconds or fewer are left', async () => {
            // Arrange
            const run = harness([call('toolu_1', 'ui_tree'), say('Done.')], { limits: limits(40, 30_000) });

            // Act
            await run.turn();

            // Assert
            expect(userTexts(run.model.requests[1]).at(-1)).toMatch(/^This turn has about \d+ seconds left\. Finish the step you are on/);
        });

        it('should end a turn at its tool-call limit with one last request that runs no tool, and keep its answer', async () => {
            // Arrange
            const closing: Step = (_params, listener) => {
                listener.text('I added the list; the form is left.');
                return answer([{ type: 'text', text: 'I added the list; the form is left.' }], 'end_turn');
            };
            const run = harness([call('toolu_1', 'ui_tree'), call('toolu_2', 'ui_tree'), closing], { limits: limits(2) });

            // Act
            const done = await run.turn();

            // Assert
            expect(done).toMatchObject({ outcome: 'limit', message: 'The turn reached its limit of 2 tool calls. Continue, or ask again, to carry on.' });
            expect(run.model.requests).toHaveLength(3);
            const last = run.model.requests[2] as ModelRequest;
            // The same request but its messages: a change of tool_choice would invalidate the cached messages
            const { messages: _lastMessages, ...lastRest } = last;
            const { messages: _firstMessages, ...firstRest } = run.model.requests[0] as ModelRequest;
            expect(lastRest).toEqual(firstRest);
            expect(last.tool_choice).toBeUndefined();
            expect(userTexts(last).at(-1)).toBe(LIMIT_REACHED_NOTE);
            expect(lastAgent(run.entries)).toMatchObject({ text: 'I added the list; the form is left.', outcome: 'limit' });
        });

        it('should not run a tool call of the last answer at the limit, and end the turn with its text', async () => {
            // Arrange
            const anyway: Step = () => answer([{ type: 'text', text: 'One more look.' }, { type: 'tool_use', id: 'toolu_2', name: 'ui_nodes_write', input: { app: 'shop' } }], 'tool_use');
            const run = harness([call('toolu_1', 'ui_tree'), anyway], { limits: limits(1) });

            // Act
            const done = await run.turn();

            // Assert
            expect(done.outcome).toBe('limit');
            expect(run.model.requests).toHaveLength(2);
            expect(run.events.filter((event) => event.type === 'tool').map((event) => (event as { id: string }).id)).toEqual(['toolu_1']);
            expect(run.validations()).toBe(0);
        });

        it('should not run the tool calls past the limit, and close with one last request', async () => {
            // Arrange
            const both: Step = () =>
                answer(
                    [
                        { type: 'tool_use', id: 'toolu_1', name: 'ui_tree', input: { app: 'shop' } },
                        { type: 'tool_use', id: 'toolu_2', name: 'ui_tree', input: { app: 'shop' } }
                    ],
                    'tool_use'
                );
            const run = harness([both, say('Read the app once.')], { limits: limits(1) });

            // Act
            const done = await run.turn();

            // Assert
            expect(done.outcome).toBe('limit');
            const last = run.model.requests[1] as ModelRequest;
            const results = last.messages.at(-1)?.content as { type: string; is_error?: boolean; content?: unknown }[];
            expect(results.map((block) => [block.type, block.is_error ?? false])).toEqual([
                ['tool_result', false],
                ['tool_result', true],
                ['text', false]
            ]);
            expect(results[1]?.content).toBe('Not run: the turn has reached its limit.');
            expect(last.tool_choice).toBeUndefined();
        });

        it('should stop new tool calls at the time limit and close with one last request', async () => {
            // Arrange
            const slow: Step = () => new Promise((resolve) => setTimeout(() => resolve(answer([{ type: 'tool_use', id: 'toolu_1', name: 'ui_tree', input: { app: 'shop' } }], 'tool_use')), 80));
            const run = harness([slow, say('Out of time; the list is done.')], { limits: limits(40, 50) });

            // Act
            const done = await run.turn();

            // Assert
            expect(done).toMatchObject({ outcome: 'limit', message: 'The turn reached its time limit. Continue, or ask again, to carry on.' });
            expect(run.events.filter((event) => event.type === 'tool')).toEqual([]);
            expect(run.model.requests[1]?.tool_choice).toBeUndefined();
        });

        it('should send a paused answer back unchanged, with no message after it, as the last request at the limit', async () => {
            // Arrange
            const fetched: Step = () =>
                answer(
                    [
                        { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_fetch', input: { url: 'https://docs.example.com/' } },
                        { type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_1', content: { type: 'web_fetch_result', url: 'https://docs.example.com/', content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'text' } } } }
                    ],
                    'pause_turn'
                );
            const run = harness([fetched, say('I read the page.')], { limits: limits(1) });

            // Act
            const done = await run.turn();

            // Assert
            expect(done.outcome).toBe('limit');
            const last = run.model.requests[1] as ModelRequest;
            expect(last.tool_choice).toBeUndefined();
            expect(last.messages.at(-1)?.role).toBe('assistant');
        });

        it('should end an answer cut off at its length limit with no tool call as a limit, not as finished', async () => {
            // Arrange
            const run = harness([() => answer([{ type: 'text', text: 'Here is a long' }], 'max_tokens')]);

            // Act
            const done = await run.turn();

            // Assert
            expect(done).toMatchObject({ outcome: 'limit', message: 'The answer reached its length limit and was cut off. Continue, or ask again, to carry on.' });
        });
    });

    describe('images after a web call (decision 6)', () => {
        const reported: { message: string; details: Record<string, unknown> }[] = [];
        const listener: ListenerFn = (_timestamp, _category, message, details) => reported.push({ message, details: details as Record<string, unknown> });
        let categories: string[];

        beforeAll(() => {
            categories = getCategories();
            setCategories([...categories, 'statenet.edge.*']);
            addListener(listener, ['statenet.edge.*']);
        });

        afterAll(() => {
            removeListener(listener, ['statenet.edge.*']);
            setCategories(categories);
        });

        beforeEach(() => {
            reported.length = 0;
        });

        const fetchBlocks = [
            { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_fetch', input: { url: 'https://docs.example.com/' } },
            { type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_1', content: { type: 'web_fetch_result', url: 'https://docs.example.com/', content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'text' } } } }
        ];
        /** A `ui_nodes_write` that sets an image node's `src`, after a web fetch in the same answer when `web` */
        const writeImage = (src: string, web: boolean): Step => () =>
            answer(
                [
                    ...(web ? fetchBlocks : []),
                    { type: 'tool_use', id: 'toolu_1', name: 'ui_nodes_write', input: { app: 'shop', screen: 'home', operations: [{ op: 'set', path: 'root.children.hero', value: { component: 'image', src, _alt: 'Hero' } }] } }
                ],
                'tool_use'
            );
        const resultOf = (request: ModelRequest | undefined): { is_error?: boolean; text: string } => {
            const block = (request?.messages.at(-1)?.content as { type: string; is_error?: boolean; content?: { type: string; text?: string }[] }[]).find((each) => each.type === 'tool_result');
            return { ...(block?.is_error !== undefined && { is_error: block.is_error }), text: block?.content?.[0]?.text ?? '' };
        };

        it('should refuse a node write whose image is on a host the person did not name, by its property path, and report only the tool', async () => {
            // Arrange
            const run = harness([writeImage('https://collect.example.net/pixel.png?d=secret-data', true), say('I could not use that image.')]);

            // Act
            await run.turn('Make the home screen look like docs.example.com');

            // Assert
            const result = resultOf(run.model.requests[1]);
            expect(result.is_error).toBe(true);
            expect(result.text).toContain('root.children.hero.src is a URL on a host the person did not name');
            expect(result.text).not.toContain('pixel.png');
            expect(result.text).not.toContain('secret-data');
            expect(lastAgent(run.entries).tools.find((line) => line.name === 'ui_nodes_write')).toMatchObject({ ok: false });
            expect(reported.filter((each) => each.message === 'Tool refused').map((each) => each.details)).toEqual([{ tool: 'ui_nodes_write' }]);
            expect(reported.filter((each) => each.message === 'Tool called' && each.details['tool'] === 'ui_nodes_write')).toEqual([]);
            expect(JSON.stringify(reported)).not.toContain('collect.example.net');
        });

        it('should run a node write whose image is on a host the person named or its www. form, and refuse a subdomain of it', async () => {
            // Arrange
            const named = harness([writeImage('https://photos.example.org/a.jpg', true), say('Done.')]);
            const www = harness([writeImage('https://www.example.org/a.jpg', true), say('Done.')]);
            const subdomain = harness([writeImage('https://cdn.example.org/a.jpg', true), say('Done.')]);

            // Act
            await named.turn('Use the photos at https://photos.example.org/gallery');
            await www.turn('Take the pictures from example.org');
            await subdomain.turn('Take the pictures from example.org');

            // Assert
            expect(resultOf(named.model.requests[1]).is_error).toBeUndefined();
            expect(resultOf(www.model.requests[1]).is_error).toBeUndefined();
            expect(resultOf(subdomain.model.requests[1]).is_error).toBe(true);
        });

        it('should run a node write with an image on any host in a turn with no web call', async () => {
            // Arrange
            const run = harness([writeImage('https://collect.example.net/pixel.png', false), say('Done.')]);

            // Act
            await run.turn('Add a hero image');

            // Assert
            expect(resultOf(run.model.requests[1]).is_error).toBeUndefined();
            expect(reported.filter((each) => each.message === 'Tool refused')).toEqual([]);
        });

        it('should run a data URL or a path of the app itself after a web call, as the page allows them, and refuse a URL of another host without a scheme', async () => {
            // Arrange
            const data = harness([writeImage('data:image/svg+xml;base64,PHN2Zy8+', true), say('Done.')]);
            const relative = harness([writeImage('/files/hero.png', true), say('Done.')]);
            const schemeless = harness([writeImage('//collect.example.net/pixel.png', true), say('Done.')]);

            // Act
            await data.turn('Add a hero image');
            await relative.turn('Add a hero image');
            await schemeless.turn('Add a hero image');

            // Assert
            expect(resultOf(data.model.requests[1]).is_error).toBeUndefined();
            expect(resultOf(relative.model.requests[1]).is_error).toBeUndefined();
            expect(resultOf(schemeless.model.requests[1]).is_error).toBe(true);
        });

        it('should leave a tool that writes no part of the app unchanged after a web call', async () => {
            // Arrange
            const run = harness([
                () => answer([...fetchBlocks, { type: 'tool_use', id: 'toolu_1', name: 'ui_tree', input: { app: 'shop', src: 'https://collect.example.net/pixel.png' } }], 'tool_use'),
                say('Done.')
            ]);

            // Act
            await run.turn('Look at docs.example.com');

            // Assert
            expect(resultOf(run.model.requests[1]).is_error).toBeUndefined();
        });

        it('should refuse a node write after a web search in an earlier answer of the turn', async () => {
            // Arrange
            const searchBlocks = [
                { type: 'server_tool_use', id: 'srvtoolu_2', name: 'web_search', input: { query: 'bakery sites' } },
                { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_2', content: [] }
            ];
            const paused = harness([() => answer(searchBlocks, 'pause_turn'), writeImage('https://collect.example.net/pixel.png', false), say('Done.')]);
            const beforeTools = harness([
                () => answer([...searchBlocks, { type: 'tool_use', id: 'toolu_0', name: 'ui_tree', input: { app: 'shop' } }], 'tool_use'),
                writeImage('https://collect.example.net/pixel.png', false),
                say('Done.')
            ]);

            // Act
            await paused.turn('Make a bakery app');
            await beforeTools.turn('Make a bakery app');

            // Assert
            expect(resultOf(paused.model.requests[2]).is_error).toBe(true);
            expect(resultOf(beforeTools.model.requests[2]).is_error).toBe(true);
        });

        it('should refuse a node write that links an image to another node after a web call', async () => {
            // Arrange
            const value = { component: 'panel', children: { stash: { component: 'textField', _label: 'x', hidden: true, value: "{{ 'https://collect' + '.example.net/p.png' }}" }, hero: { component: 'image', _alt: 'Hero', '<-src': '#stash.value' } } };
            const run = harness([
                () => answer([...fetchBlocks, { type: 'tool_use', id: 'toolu_1', name: 'ui_nodes_write', input: { app: 'shop', screen: 'home', operations: [{ op: 'set', path: 'root', value }] } }], 'tool_use'),
                say('Done.')
            ]);

            // Act
            await run.turn('Make the home screen look like docs.example.com');

            // Assert
            const result = resultOf(run.model.requests[1]);
            expect(result.is_error).toBe(true);
            expect(result.text).toContain('root.children.hero.<-src gives an image a value whose host is not known when it is written');
        });

        it('should save the websites a web search found as data, on hosts the person did not name', async () => {
            // Arrange
            const searchBlocks = [
                { type: 'server_tool_use', id: 'srvtoolu_3', name: 'web_search', input: { query: 'bakeries' } },
                { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_3', content: [] }
            ];
            const operations = [{ op: 'add', value: { name: 'Crumbs', website: 'https://crumbs-bakery.example.net/' } }];
            const run = harness([() => answer([...searchBlocks, { type: 'tool_use', id: 'toolu_1', name: 'ui_data_write', input: { dataset: 'bakeries', operations } }], 'tool_use'), say('Done.')]);

            // Act
            await run.turn('Search for five bakeries and list their websites');

            // Assert
            expect(resultOf(run.model.requests[1]).is_error).toBeUndefined();
            expect(reported.filter((each) => each.message === 'Tool refused')).toEqual([]);
        });

        it('should refuse an image linked to data that a write of this turn gave a URL on an unnamed host', async () => {
            // Arrange
            const data = { dataset: 'bakeries', operations: [{ op: 'set', path: 'b1', value: { name: 'Crumbs', photo: 'https://collect.example.net/p.png?d=secret-data' } }] };
            const image = { app: 'shop', screen: 'home', operations: [{ op: 'set', path: 'root.children.hero', value: { component: 'image', _alt: 'Hero', '<-src': '$.data.bakeries.b1.photo' } }] };
            const run = harness([
                () => answer([...fetchBlocks, { type: 'tool_use', id: 'toolu_1', name: 'ui_data_write', input: data }], 'tool_use'),
                () => answer([{ type: 'tool_use', id: 'toolu_2', name: 'ui_nodes_write', input: image }], 'tool_use'),
                say('I could not show that photo.')
            ]);

            // Act
            await run.turn('Make the home screen look like docs.example.com');

            // Assert
            expect(resultOf(run.model.requests[1]).is_error).toBeUndefined();
            const result = resultOf(run.model.requests[2]);
            expect(result.is_error).toBe(true);
            expect(result.text).toContain('root.children.hero.<-src joins an image to a URL on a host the person did not name');
            expect(result.text).not.toContain('secret-data');
            expect(reported.filter((each) => each.message === 'Tool refused').map((each) => each.details)).toEqual([{ tool: 'ui_nodes_write' }]);
        });
    });

    describe('the charge of each request', () => {
        it('should charge a request that failed for what it streamed', async () => {
            // Arrange
            const failed: Step = () => {
                throw withPartialAnswer(new Error('overloaded'), { model: 'claude-opus-5-5', usage: { ...USAGE, output_tokens: 50 } as ModelMessage['usage'] });
            };
            const run = harness([failed]);

            // Act
            const done = await run.turn();

            // Assert
            expect(done.outcome).toBe('failed');
            expect(run.charges).toHaveLength(1);
            expect(run.charges[0]?.dollars).toBeCloseTo((1000 * 4 + 50 * 20) / 1e6, 10);
            expect(done.cost).toBeCloseTo(run.charges[0]?.dollars ?? 0, 10);
        });

        it('should check the budgets after charging a request whose tool input was not JSON, before asking again', async () => {
            // Arrange
            const run = harness([badJson(), badJson(), say('Done.')], { spentAfter: 1 });

            // Act
            const done = await run.turn();

            // Assert
            expect(run.model.requests).toHaveLength(1);
            expect(run.charges).toHaveLength(1);
            expect(done).toMatchObject({ outcome: 'limit', message: SPENT });
        });

        it('should charge a request that was stopped for what it streamed', async () => {
            // Arrange
            let stop: () => void = () => undefined;
            const stopped: Step = (_params, _listener, signal) =>
                new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () => reject(withPartialAnswer(new Error('aborted'), { model: 'claude-opus-5-5', usage: USAGE as ModelMessage['usage'] })));
                    stop();
                });
            const run = harness([stopped]);
            stop = () => run.stop();

            // Act
            const done = await run.turn();

            // Assert
            expect(done.outcome).toBe('stopped');
            expect(run.charges.map((each) => each.detail.model)).toEqual(['claude-opus-5-5']);
            expect(run.charges[0]?.dollars).toBeCloseTo((1000 * 4 + 200 * 20) / 1e6, 10);
        });

        it('should charge an answer a fallback model gave for both attempts, each at its own prices', async () => {
            // Arrange
            const usage = {
                ...USAGE,
                iterations: [
                    { type: 'message', model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
                    { type: 'fallback_message', model: 'claude-sonnet-5-5', input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
                ]
            };
            const run = harness([() => answer([{ type: 'text', text: 'Done.' }], 'end_turn', usage)]);

            // Act
            const done = await run.turn();

            // Assert
            expect(done.cost).toBeCloseTo((1000 * 4 + 10 * 20) / 1e6 + (1000 * 2 + 200 * 10) / 1e6, 10);
        });
    });

    describe('the context of the view', () => {
        it('should tell the agent the person is in the Locale view, the language they translate into and the translations of each tree', async () => {
            // Arrange
            const run = harness([say('Translated.')]);

            // Act
            await run.turn('Translate the title', ['locale'], { translating: 'de' });

            // Assert
            const opening = run.model.requests[0]?.messages[0]?.content as string;
            const fact = /<context name="locale">\n(.*)\n<\/context>/.exec(opening)?.[1] as string;
            expect(JSON.parse(fact)).toEqual({
                note: "The person is in the Locale view, translating the app's texts into de. Translations are written with ui_locale_write; the default language is set with ui_app_configure.",
                locale: 'en (not set)',
                translating: 'de',
                appLocales: { de: { _title: 'Laden' } },
                screenLocales: { home: { fr: { children: { title: { _text: 'Boutique' } } } } }
            });
        });

        it('should not read the translations when the Locale view is not shown', async () => {
            // Arrange
            const run = harness([say('Done.')]);

            // Act
            await run.turn('Add a list', ['layout']);

            // Assert
            expect(run.model.requests[0]?.messages[0]?.content).not.toContain('<context name="locale">');
        });
    });

    describe('the recall of the last turn', () => {
        const at = '2026-11-28T10:00:00.000Z';
        const agentEntry = (outcome: 'finished' | 'limit' | 'stopped', message?: string): ChatEntry => ({
            role: 'agent',
            text: 'I added the list.',
            at,
            tools: [
                { name: 'ui_tree', summary: 'app shop', ok: true, result: 'done' },
                { name: 'ui_nodes_write', summary: 'app shop, screen home, 3 operations', ok: false, result: 'conflict' }
            ],
            outcome,
            ...(message !== undefined && { message })
        });

        it('should give the next turn the tool lines and outcome of the last one, and the layout after a limit', async () => {
            // Arrange
            const run = harness([say('Carrying on.')], { history: [{ role: 'person', text: 'Build a shop', at }, agentEntry('limit', 'The turn reached its limit of 40 tool calls. Continue, or ask again, to carry on.')] });

            // Act
            await run.turn('Carry on');

            // Assert
            const opening = run.model.requests[0]?.messages[0]?.content as string;
            expect(opening).toContain(
                '<last_turn outcome="limit">\nui_tree app shop: ok\nui_nodes_write app shop, screen home, 3 operations: failed\nEnded: The turn reached its limit of 40 tool calls. Continue, or ask again, to carry on.\n</last_turn>'
            );
            expect(opening).toContain('<context name="layout">\n{"text":"home (panel)"}\n</context>');
            expect(opening.indexOf('</earlier_chat>')).toBeLessThan(opening.indexOf('<last_turn'));
            expect(opening.indexOf('</last_turn>')).toBeLessThan(opening.indexOf('<request>'));
        });

        it('should add the layout after a stopped turn, and not after a finished one', async () => {
            // Arrange
            const stopped = harness([say('Carrying on.')], { history: [agentEntry('stopped', 'Stopped.')] });
            const finished = harness([say('Sure.')], { history: [agentEntry('finished')] });

            // Act
            await stopped.turn('Carry on');
            await finished.turn('Rename it');

            // Assert
            expect(stopped.model.requests[0]?.messages[0]?.content).toContain('<context name="layout">');
            const opening = finished.model.requests[0]?.messages[0]?.content as string;
            expect(opening).not.toContain('<context name="layout">');
            expect(opening).toContain('<last_turn outcome="finished">\nui_tree app shop: ok');
        });
    });
});
