import type { BudgetStore, ChatStore } from '../stores/index.js';
import Anthropic from '@anthropic-ai/sdk';
import { report as reportCategory } from '@punyts/core';
import { archetypeLoadedBy, KitSession, kitNotLoaded } from '../../stateui/index.js';
import type { Kit, ToolOutcome, UiToolDefinition } from '../../stateui/index.js';
import { DEFAULT_ARCHETYPE, isArchetype } from '@punyts/stateui-app/core';
import type { Archetype } from '@punyts/stateui-app/core';
import { partialAnswerOf } from './AgentModel.js';
import type { AgentModel, ModelMessage, ModelRequest } from './AgentModel.js';
import { type ChatEntry, costOf, type TokenUsage, type ToolLine, type TurnOutcome } from '../stores/agent.js';
import { msSince } from '../http/reporting.js';
import { CHECKED_TOOLS, TurnImageHosts, emptyImageHostMemory, imageHostRefusal, namedHosts } from './imageHosts.js';
import type { ImageHostMemory } from './imageHosts.js';
import { WEB_INSTRUCTIONS } from './instructions.js';
import { describeWebResult, hostOf, NO_WEB, WEB_TOOL_NAMES, webErrorOf, webTools } from './webTools.js';
import type { TurnWeb } from './webTools.js';
import { asAgent, MAGNETIC_AGENT_ID } from './acting.js';

/** The facts a person can add to a turn with the toggles above the chat box */
export const CONTEXT_TOGGLES = ['theme', 'layout', 'data', 'logic', 'screens', 'locale'] as const;
export type ContextToggle = (typeof CONTEXT_TOGGLES)[number];

/** What the view the person is in adds to a turn: in the Locale view, the language they translate into */
export interface TurnView {
    readonly translating?: string;
}

/** What the shell is told while a turn runs, over its event stream */
export type AgentEvent =
    | { readonly type: 'state'; readonly running: boolean; readonly history: readonly ChatEntry[] }
    | { readonly type: 'person'; readonly text: string; readonly at: string }
    | { readonly type: 'say'; readonly delta: string }
    | { readonly type: 'note'; readonly delta: string }
    | { readonly type: 'tool'; readonly id: string; readonly name: string; readonly summary: string }
    | { readonly type: 'toolDone'; readonly id: string; readonly ok: boolean; readonly result: string }
    | { readonly type: 'done'; readonly outcome: TurnOutcome; readonly message?: string; readonly cost: number };

export interface TurnLimits {
    /** Tool calls in one turn */
    readonly toolCalls: number;
    /** Wall-clock time of one turn */
    readonly ms: number;
    /** `max_tokens` of each request */
    readonly maxTokens: number;
}

export const DEFAULT_TURN_LIMITS: TurnLimits = { toolCalls: 40, ms: 5 * 60_000, maxTokens: 32_000 };

/** The app a turn works on, and the workspace it is in when that is not the user's own */
export interface TurnApp {
    readonly id: string;
    readonly name: string;
    readonly workspaceId?: string;
}

/** What a turn works with: the tools of the user's workspace, the system prompt, and a hold on the workspace released when the turn ends */
export interface TurnWorkspace {
    readonly tools: readonly UiToolDefinition[];
    /** The archetype kits: a turn adds the kit of the app's archetype to the tools and the system prompt */
    readonly kits: Readonly<Record<Archetype, Kit<UiToolDefinition>>>;
    /** The same for every turn, so it is cached */
    readonly system: string;
    release(): void;
}

export interface AgentTurnsOptions {
    readonly model: AgentModel;
    /** The model id of a turn that names none, such as `claude-haiku-5-5` */
    readonly modelName: string;
    /** The model ids a turn may name; default only `modelName` */
    readonly models?: readonly string[];
    readonly effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    /** The workspace a turn works in: the user's own, or an org's for an app of the org */
    readonly workspace: (userId: string, workspaceId: string) => Promise<TurnWorkspace>;
    readonly budgets: BudgetStore;
    /** Why a turn in a workspace other than the person's own (an org's) may not run now, such as its spent monthly budget */
    readonly workspaceRefusal?: (workspaceId: string) => Promise<string | undefined>;
    /** What the agent is told of the outside APIs an app's workspace has (names, endpoints, params, never a secret) */
    readonly connectionFacts?: (workspaceId: string) => Promise<string | undefined>;
    readonly chats: ChatStore;
    /** Whether the agent gets the headless browser's tools (docs/design/magnetic-agent-browser.md); default not */
    readonly browser?: boolean;
    readonly limits?: TurnLimits;
    readonly report: { info(message: string, details?: Record<string, unknown>): void };
}

/** The headless browser's tools, which the agent gets only from a server with a browser for it */
export const BROWSER_TOOLS: readonly string[] = ['ui_preview', 'ui_screenshot', 'ui_interact'];

/** Tools the agent does not get: no logic waits for an agent, and the browser's tools on a server without one for it */
export function withheldTools(browser: boolean): ReadonlySet<string> {
    return new Set(['ui_call_answer', 'ui_effect_answer', ...(browser ? [] : BROWSER_TOOLS)]);
}

/** The models that take the server-side `fallbacks: "default"` on the Claude API */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);
const BETAS_FALLBACK = 'server-side-fallback-2026-07-01';
const BETAS_UPDATES = 'thinking-display-updates-2026-08-18';

/** The most characters of a tool result sent back to the model */
const MAX_RESULT_CHARS = 60_000;
/** How many times a turn's end may be checked by the server's own `ui_validate` (docs/design/magnetic-agent-orchestration.md, decision 8) */
const SERVER_CHECKS = 2;
/** The message that sends the errors the server's check found back to the model */
export const CHECK_FAILED_NOTE = 'The app has these errors; fix them, then answer the person.';

/**
 * Whether a tool changes the app, so its success leaves the app unchecked: any tool not marked read-only, except one
 * that only shows the app (idempotent and not destructive, as `ui_preview` and `ui_screenshot`)
 */
export function changesApp(tool: UiToolDefinition): boolean {
    const hints = tool.annotations;
    return hints.readOnlyHint !== true && !(hints.idempotentHint === true && hints.destructiveHint === false);
}

/** The model is reminded of the limits after the tool results once this few tool calls are left, or this few seconds */
const REMIND_CALLS_LEFT = 5;
const REMIND_SECONDS_LEFT = 45;
/** How long past its time limit a turn's last answer may take before the turn is stopped */
const LAST_ANSWER_GRACE_MS = 60_000;
/** Said to the model after the tool results that reach a limit: its next answer ends the turn, and no tool call in it runs */
export const LIMIT_REACHED_NOTE = 'This turn has reached its limit, so no more tools can run. Tell the person what is done and what is left, so they can continue in their next turn.';

/** The earlier exchanges of the chat given to each turn, as text */
const RECALL = 6;

interface Running {
    readonly appId: string;
    readonly abort: AbortController;
}

const key = (userId: string, appId: string): string => `${userId}:${appId}`;
/** Where an app is, `<workspaceId>:<appId>`: one turn at a time works on it, whoever starts it */
const placeOf = (app: TurnApp, userId: string): string => `${app.workspaceId ?? userId}:${app.id}`;
/** Said to a person whose app is being changed by someone else's agent */
export const APP_BUSY = "Someone else's agent is changing this app right now. Try again when it has finished.";
const clip = (text: string, size: number): string => (text.length <= size ? text : `${text.slice(0, size)}…`);

/** The note added to the last message when a tool input was not JSON, before the request is sent again */
export const SMALLER_INPUTS_NOTE = 'Your last tool call was not valid JSON, so it was not run. Write it again with shallower inputs: set the root with empty children, then each section as its own set operation at "root.children.<key>".';

/**
 * A tool input the model streamed that is not JSON: the SDK rejects the stream with a SyntaxError, or with its own
 * error naming the tool parameter JSON. Never an API error
 */
export function isBadToolJson(error: unknown): boolean {
    if (error instanceof Anthropic.APIError || !(error instanceof Error)) return false;
    return error instanceof SyntaxError || /tool parameter JSON/i.test(error.message);
}

/** No usable API key: an authentication error from the API, or the SDK finding no key. The message is not searched further, as it may quote the model's text */
export function isMissingKey(error: unknown): boolean {
    if (error instanceof Anthropic.AuthenticationError) return true;
    return !(error instanceof Anthropic.APIError) && error instanceof Error && !isBadToolJson(error) && error.message.startsWith('Could not resolve authentication method');
}

/** Adds the note asking for smaller inputs to the last message, once */
function askForSmallerInputs(messages: Anthropic.Beta.Messages.BetaMessageParam[]): void {
    const last = messages[messages.length - 1];
    if (last === undefined || last.role !== 'user') return;
    const content = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : [...last.content];
    if (content.some((block) => block.type === 'text' && block.text === SMALLER_INPUTS_NOTE)) return;
    content.push({ type: 'text', text: SMALLER_INPUTS_NOTE });
    messages[messages.length - 1] = { role: 'user', content };
}

/** A one-line description of a tool call, from the arguments that say what it touches */
export function describeCall(input: unknown): string {
    if (typeof input !== 'object' || input === null) return '';
    const args = input as Record<string, unknown>;
    const parts: string[] = [];
    for (const name of ['app', 'kind', 'name', 'screen', 'path', 'topic', 'query', 'group']) {
        const value = args[name];
        if (typeof value === 'string' && value !== '') parts.push(`${name} ${clip(value, 60)}`);
    }
    for (const [name, value] of Object.entries(args)) if (Array.isArray(value)) parts.push(`${value.length} ${name}`);
    return parts.join(', ');
}

/** A one-line description of a tool's outcome */
export function describeOutcome(outcome: ToolOutcome): string {
    const body = outcome.body as Record<string, unknown>;
    if (outcome.isError) return clip(typeof body['message'] === 'string' ? body['message'] : String(body['error'] ?? 'failed'), 200);
    const parts: string[] = [];
    if (typeof body['revision'] === 'number') parts.push(`revision ${body['revision']}`);
    if (typeof body['count'] === 'number') parts.push(`${body['count']} items`);
    if (Array.isArray(body['warnings']) && body['warnings'].length > 0) parts.push(`${body['warnings'].length} warnings`);
    if (outcome.images !== undefined && outcome.images.length > 0) parts.push(`${outcome.images.length} images`);
    return parts.length > 0 ? parts.join(', ') : 'done';
}

/** Blocks of a declined partial the API takes back before a `fallback` block: text, and server tool calls with their results */
const MODEL_INTERNAL = new Set(['thinking', 'redacted_thinking', 'tool_use', 'server_tool_use']);

/**
 * An answer's content as it is sent back and acted on. After a fallback mid-answer, what the declined model left before
 * the last `fallback` block goes, but its text and its server tool calls that have their result: thinking, client tool
 * calls (never run), server tool calls without a result and any other model-internal block. The `fallback` block stays
 * where it is, as the API checks the thinking around it by its place
 */
export function echoable(content: readonly Anthropic.Beta.Messages.BetaContentBlock[]): Anthropic.Beta.Messages.BetaContentBlock[] {
    const boundary = content.findLastIndex((block) => block.type === 'fallback');
    if (boundary < 0) return [...content];
    const before = content.slice(0, boundary);
    const answered = new Set(before.flatMap((block) => ('tool_use_id' in block && typeof block.tool_use_id === 'string' ? [block.tool_use_id] : [])));
    const kept = before.filter((block) => {
        if (block.type === 'text') return true;
        if (block.type === 'server_tool_use') return answered.has(block.id);
        if (MODEL_INTERNAL.has(block.type)) return false;
        // A server tool's result, kept with its call
        return 'tool_use_id' in block && before.some((use) => use.type === 'server_tool_use' && use.id === block.tool_use_id);
    });
    return [...kept, ...content.slice(boundary)];
}

/** A tool outcome as the content of a `tool_result` block */
function resultContent(outcome: ToolOutcome): Anthropic.Beta.Messages.BetaToolResultBlockParam['content'] {
    const text = clip(JSON.stringify(outcome.body), MAX_RESULT_CHARS);
    return [{ type: 'text', text }, ...(outcome.images ?? []).map((image) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: image.mimeType, data: image.data } }))];
}

async function runTool(tool: UiToolDefinition | undefined, name: string, input: unknown): Promise<ToolOutcome> {
    if (tool === undefined) return { isError: true, body: { error: 'unknown-tool', message: `There is no tool ${name}` } };
    try {
        return await tool.run((typeof input === 'object' && input !== null ? input : {}) as Readonly<Record<string, unknown>>);
    } catch (error) {
        return { isError: true, body: { error: 'internal-error', message: error instanceof Error ? error.message : String(error) } };
    }
}

/**
 * The agent's turns: one at a time per user, and one at a time per app, so two people of an org never have their agents
 * change one app at once (each would write over the other's revisions). A turn reads the facts the person asked for, then runs the model over the
 * user's own StateUI tools until it answers, is stopped, or reaches a limit. Each request is charged to the user's
 * budget. Everything the agent says and does is sent to the app's listeners as it happens and kept in the app's chat
 */
export class AgentTurns {
    private readonly running = new Map<string, Running>();
    /** The user whose turn works on each app now, by `<workspaceId>:<appId>` */
    private readonly busy = new Map<string, string>();
    private readonly finishing = new Set<Promise<void>>();
    /** What each app's turns gave URLs on unnamed hosts after a web call, and linked images to, kept from turn to turn (docs/design/magnetic-agent-orchestration.md, decision 6) */
    private readonly imageMemory = new Map<string, ImageHostMemory>();
    private readonly listeners = new Map<string, Set<(event: AgentEvent) => void>>();
    private readonly limits: TurnLimits;

    constructor(private readonly options: AgentTurnsOptions) {
        this.limits = options.limits ?? DEFAULT_TURN_LIMITS;
    }

    /** Listens to an app's turns; the listener is first sent the chat so far. Returns the function that stops it */
    async subscribe(userId: string, appId: string, listener: (event: AgentEvent) => void, workspaceId: string = userId): Promise<() => void> {
        const set = this.listeners.get(key(userId, appId)) ?? new Set();
        set.add(listener);
        this.listeners.set(key(userId, appId), set);
        listener({ type: 'state', running: this.running.get(userId)?.appId === appId, history: await this.options.chats.read(userId, appId, workspaceId) });
        return () => {
            set.delete(listener);
            if (set.size === 0) this.listeners.delete(key(userId, appId));
        };
    }

    private emit(userId: string, appId: string, event: AgentEvent): void {
        for (const listener of this.listeners.get(key(userId, appId)) ?? []) listener(event);
    }

    /** Stops every running turn and waits until each has ended, for a server that stops */
    async stopAll(): Promise<void> {
        for (const running of this.running.values()) running.abort.abort();
        await Promise.all([...this.finishing]);
    }

    isRunning(userId: string): boolean {
        return this.running.has(userId);
    }

    /** Stops the user's running turn, if any */
    stop(userId: string): boolean {
        const running = this.running.get(userId);
        running?.abort.abort();
        return running !== undefined;
    }

    /**
     * Starts a turn on an app. Refused, with a reason for the person, when a turn of the user is already running or
     * the budget is spent. The turn runs on; its end is the `done` event. `finished` resolves when it has ended
     */
    async start(userId: string, app: TurnApp, text: string, toggles: readonly ContextToggle[], model: string = this.options.modelName, focus: readonly string[] = [], web: TurnWeb = NO_WEB, view: TurnView = {}): Promise<{ refused: string } | { finished: Promise<void> }> {
        if (!this.models.includes(model)) return { refused: 'That model is not offered on this server.' };
        const place = placeOf(app, userId);
        const taken = (): { refused: string } | undefined =>
            this.running.has(userId) ? { refused: 'The agent is still working on your last request.' } : this.busy.has(place) ? { refused: APP_BUSY } : undefined;
        const before = taken();
        if (before !== undefined) return before;
        const refusal = (await this.options.budgets.check(userId, app.workspaceId ?? userId)) ?? (await this.workspaceRefusal(userId, app));
        if (refusal !== undefined) return { refused: refusal };
        // Again after the await: another turn may have taken the person or the app meanwhile
        const after = taken();
        if (after !== undefined) return after;
        const abort = new AbortController();
        this.running.set(userId, { appId: app.id, abort });
        this.busy.set(place, userId);
        const free = (): void => {
            this.running.delete(userId);
            this.busy.delete(place);
        };
        let workspace: TurnWorkspace;
        try {
            workspace = await this.options.workspace(userId, app.workspaceId ?? userId);
        } catch (error) {
            free();
            throw error;
        }
        // Every write the turn makes names Magnetic's agent as its actor
        const finished = asAgent(MAGNETIC_AGENT_ID, () => this.run(userId, workspace, app, text, toggles, model, abort.signal, focus, web, view))
            .catch((error: unknown) => this.options.report.info('Agent turn could not be recorded', { userId, appId: app.id, error: error instanceof Error ? error.message : String(error) }))
            .finally(() => {
                workspace.release();
                free();
            });
        this.finishing.add(finished);
        void finished.then(() => this.finishing.delete(finished));
        return { finished };
    }

    /** Why the app's workspace refuses a turn now, when it is not the person's own */
    /** Why the person may not start a turn in the app now (their budget or their org's), or undefined when they may */
    async refusal(userId: string, app: TurnApp): Promise<string | undefined> {
        return (await this.options.budgets.check(userId, app.workspaceId ?? userId)) ?? (await this.workspaceRefusal(userId, app));
    }

    private async workspaceRefusal(userId: string, app: TurnApp): Promise<string | undefined> {
        if (app.workspaceId === undefined || app.workspaceId === userId || this.options.workspaceRefusal === undefined) return undefined;
        return this.options.workspaceRefusal(app.workspaceId);
    }

    /** The model ids a turn may name, the default first */
    get models(): readonly string[] {
        const { modelName, models = [] } = this.options;
        return [modelName, ...models.filter((model) => model !== modelName)];
    }

    private async run(userId: string, workspace: TurnWorkspace, app: TurnApp, text: string, toggles: readonly ContextToggle[], model: string, signal: AbortSignal, focus: readonly string[], web: TurnWeb, view: TurnView): Promise<void> {
        const { chats, budgets, report } = this.options;
        // Stopped by the person or by the deadline; wired before the first await, so a stop that comes early is not lost
        const turnAbort = new AbortController();
        const stopTurn = (): void => turnAbort.abort();
        if (signal.aborted) stopTurn();
        else signal.addEventListener('abort', stopTurn, { once: true });
        let outcome: TurnOutcome = 'finished';
        let message: string | undefined;
        const deadline = Date.now() + this.limits.ms;
        // The deadline stops new tool calls and leaves time for the last answer; past the grace too, the turn is stopped
        let timeUp = false;
        const timer = setTimeout(() => (timeUp = true), this.limits.ms);
        const hardTimer = setTimeout(() => {
            outcome = 'limit';
            message = 'The turn took too long and was stopped.';
            stopTurn();
        }, this.limits.ms + LAST_ANSWER_GRACE_MS);
        const turnStarted = performance.now();
        reportCategory('statenet.edge.agent', 'Turn started', { appId: app.id, model });
        const at = new Date().toISOString();
        const history = await chats.read(userId, app.id, app.workspaceId ?? userId);
        await chats.append(userId, app.id, { role: 'person', text, at }, app.workspaceId ?? userId);
        this.emit(userId, app.id, { type: 'person', text, at });

        const withheld = withheldTools(this.options.browser === true);
        const tools = workspace.tools.filter((tool) => !withheld.has(tool.name));
        const byName = new Map(tools.map((tool) => [tool.name, tool]));
        // The kit of the app's archetype (docs/design/mcp-archetype-kits.md): its tools after the core's and its
        // instructions after the system prompt. A call that sets another archetype loads that kit for the next request
        const kits = new KitSession(tools, workspace.kits);
        const archetypeRead = await runTool(byName.get('ui_get'), 'ui_get', { kind: 'apps', name: app.name, path: 'archetype' });
        const appArchetype = archetypeRead.isError ? undefined : (archetypeRead.body as { value?: unknown }).value;
        kits.load(isArchetype(appArchetype) ? appArchetype : DEFAULT_ARCHETYPE);
        const kitSystem = (): string => `${workspace.system}\n\n${workspace.kits[kits.loaded ?? DEFAULT_ARCHETYPE].instructions}`;
        const lines: ToolLine[] = [];
        const said: string[] = [];
        let cost = 0;
        let toolCalls = 0;
        // A tool that changes the app succeeded after the last `ui_validate`; and how often the server checked
        let unchecked = false;
        let serverChecks = 0;
        /** The limit the turn has reached, said to the person, or undefined while it has none */
        const reached = (): string | undefined =>
            toolCalls >= this.limits.toolCalls ? `The turn reached its limit of ${this.limits.toolCalls} tool calls. Continue, or ask again, to carry on.` : timeUp ? 'The turn reached its time limit. Continue, or ask again, to carry on.' : undefined;
        /** Said to the model after the tool results near a limit, so it can finish the step it is on and say where it stands */
        const reminder = (): string | undefined => {
            const left = this.limits.toolCalls - toolCalls;
            const seconds = Math.ceil((deadline - Date.now()) / 1000);
            if (left > REMIND_CALLS_LEFT && seconds > REMIND_SECONDS_LEFT) return undefined;
            const what = left <= REMIND_CALLS_LEFT ? `${left} tool call${left === 1 ? '' : 's'} left` : `about ${Math.max(seconds, 0)} seconds left`;
            return `This turn has ${what}. Finish the step you are on, then tell the person what is done and what is left.`;
        };
        // Set once the turn has reached a limit: the next request is its last, for the closing answer, and runs no tool
        let closing: string | undefined;
        // The web calls the API ran in its answers, by id: a call and its result may come in different answers (a
        // call beside client tool calls runs only after their results go back)
        const webCalls = new Map<string, { readonly name: string; readonly summary: string; readonly host: string | undefined }>();
        const webSeen = new Set<string>();
        // The hosts the person named in this turn's request: after a web call, the only hosts an image may load from;
        // the writes are noted, in this turn and the app's later ones, so that an image linked to data a web turn gave a
        // URL on another host is refused too
        let memory = this.imageMemory.get(app.id);
        if (memory === undefined) this.imageMemory.set(app.id, (memory = emptyImageHostMemory()));
        const imageHosts = new TurnImageHosts(namedHosts(text), memory);
        // The app's own image links are read once, at the first checked write after a web call
        let appLinksRead = false;
        const webDone = (id: string, ok: boolean, result: string): void => {
            const call = webCalls.get(id);
            if (call === undefined) return;
            webCalls.delete(id);
            // The tool, the outcome and a fetch's host only: never the URL's path or query, the search words or the result
            reportCategory('statenet.edge.agent', 'Tool called', { appId: app.id, tool: call.name, ok, ...(call.host !== undefined && { host: call.host }) });
            lines.push({ name: call.name, summary: call.summary, ok, result });
            this.emit(userId, app.id, { type: 'toolDone', id, ok, result });
        };
        /** Shows and counts the web calls of an answer, and ends each whose result it holds; an error result is a failed line */
        const serverBlocks = (content: readonly Anthropic.Beta.Messages.BetaContentBlock[]): void => {
            for (const block of content) {
                if (block.type === 'server_tool_use' && WEB_TOOL_NAMES.has(block.name) && !webSeen.has(block.id)) {
                    webSeen.add(block.id);
                    const host = block.name === 'web_fetch' ? hostOf(block.input['url']) : undefined;
                    const summary = block.name === 'web_fetch' ? (host ?? '') : describeCall(block.input);
                    // Counted once the API has run it: the answer that reaches the limit may pass it by what the
                    // turn's max_uses still allow (5 fetches and 3 searches a turn at most)
                    toolCalls++;
                    webCalls.set(block.id, { name: block.name, summary, host });
                    this.emit(userId, app.id, { type: 'tool', id: block.id, name: block.name, summary });
                } else if (block.type === 'web_fetch_tool_result' || block.type === 'web_search_tool_result') {
                    webDone(block.tool_use_id, webErrorOf(block.content) === undefined, describeWebResult(block.content));
                }
            }
        };

        /** Prices a request from its usage and charges it to the person, in the ledger of the app's workspace */
        const charge = async (model: string, usage: TokenUsage): Promise<void> => {
            const spent = costOf(model, usage);
            cost += spent;
            await budgets.charge(userId, spent, { workspaceId: app.workspaceId ?? userId, appId: app.id, model, usage });
        };
        /** Why the turn may not send another request after a charge: the person's budget, or the workspace's */
        const spentOut = async (): Promise<string | undefined> => (await budgets.check(userId, app.workspaceId ?? userId)) ?? (await this.workspaceRefusal(userId, app));

        try {
            const connections = this.options.connectionFacts === undefined ? undefined : await this.options.connectionFacts(app.workspaceId ?? userId).catch(() => undefined);
            // After a turn that reached a limit or was stopped, the app's layout as it was left, whether or not it was asked for
            const left = history.findLast((entry) => entry.role === 'agent')?.outcome;
            const factToggles = (left === 'limit' || left === 'stopped') && !toggles.includes('layout') ? [...toggles, 'layout' as const] : toggles;
            const facts = [...(await this.facts(byName, app.name, factToggles, view)), ...(await this.focusFacts(byName, app.name, focus)), ...(connections === undefined ? [] : [connections])];
            const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: this.firstMessage(history, app.name, facts, text) }];
            let jsonRetries = 0;
            // The code execution container the API ran this turn's dynamic filtering in: every later request of the
            // turn names it, or the paused or waiting code would resume in a new container without its files
            let container: string | undefined;
            for (;;) {
                if (turnAbort.signal.aborted) break;
                let response: ModelMessage;
                let spoken = '';
                const requestStarted = performance.now();
                try {
                    response = await this.options.model.request(
                        this.request(model, kitSystem(), kits.tools(), messages, web, container),
                        {
                            text: (delta) => {
                                spoken += delta;
                                this.emit(userId, app.id, { type: 'say', delta });
                            },
                            note: (delta) => this.emit(userId, app.id, { type: 'note', delta })
                        },
                        turnAbort.signal
                    );
                    jsonRetries = 0;
                    reportCategory('statenet.edge.agent', 'Model answered', { appId: app.id, model: response.model, stop: response.stop_reason, ms: msSince(requestStarted) });
                } catch (error) {
                    // A request that failed or was stopped is billed for what it streamed
                    const partial = partialAnswerOf(error);
                    if (partial !== undefined) await charge(partial.model, partial.usage);
                    if (turnAbort.signal.aborted) break;
                    // With eager input streaming a tool input that is not JSON rejects the stream; that alone is retried,
                    // with a note asking for smaller inputs, as a large node tree is where a model breaks its JSON
                    if (isBadToolJson(error) && jsonRetries++ < 2) {
                        // The failed request was charged, so the budgets are checked before it is sent again
                        const refusal = partial === undefined ? undefined : await spentOut();
                        if (refusal !== undefined) {
                            outcome = 'limit';
                            message = refusal;
                            break;
                        }
                        reportCategory('statenet.edge.agent', 'Asked again after a tool input that was not JSON', { appId: app.id, retry: jsonRetries });
                        askForSmallerInputs(messages);
                        continue;
                    }
                    throw error;
                }
                if (response.container?.id !== undefined) container = response.container.id;
                const content = echoable(response.content);
                await charge(response.model, response.usage);
                if (spoken !== '') said.push(spoken);
                serverBlocks(content);
                // A spent budget ends the turn at once, so a hard limit is passed by one request at most
                const refusal = await spentOut();
                if (refusal !== undefined) {
                    outcome = 'limit';
                    message = refusal;
                    break;
                }

                if (response.stop_reason === 'refusal') {
                    outcome = 'refused';
                    message = 'The model declined this request.';
                    break;
                }
                if (closing !== undefined) {
                    // The last request of a turn at its limit: whatever it answered, the turn ends here, and a tool
                    // call it made anyway is not run
                    outcome = 'limit';
                    message = closing;
                    break;
                }
                if (response.stop_reason === 'pause_turn') {
                    // The API paused its own loop (web calls run inside the request): the answer goes back unchanged to
                    // continue, with no message after it, also when the next request is the last one
                    messages.push({ role: 'assistant', content });
                    closing = reached();
                    continue;
                }
                const uses = content.filter((block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === 'tool_use');
                if (uses.length === 0 && response.stop_reason === 'max_tokens') {
                    outcome = 'limit';
                    message = 'The answer reached its length limit and was cut off. Continue, or ask again, to carry on.';
                    break;
                }
                if (uses.length === 0) {
                    // The model ends the turn: an app it changed and did not check is checked by the server, which
                    // sends errors back for the model to fix, at most twice a turn and never as one of its tool calls.
                    // A turn already at a limit is not checked, as the model could not act on the errors: it ends at
                    // that limit when the app is unchecked, so the next turn gets the layout and the editor Continue
                    const limit = reached();
                    if (limit !== undefined && unchecked) {
                        outcome = 'limit';
                        message = limit;
                        break;
                    }
                    const validate = byName.get('ui_validate');
                    if (!unchecked || serverChecks >= SERVER_CHECKS || validate === undefined) break;
                    serverChecks++;
                    unchecked = false;
                    const errors = await this.serverCheck(userId, app, validate, serverChecks, lines);
                    if (errors === undefined || turnAbort.signal.aborted) break;
                    messages.push({ role: 'assistant', content });
                    messages.push({ role: 'user', content: [{ type: 'text', text: `${CHECK_FAILED_NOTE}\n${clip(JSON.stringify(errors), MAX_RESULT_CHARS)}` }] });
                    continue;
                }
                if (response.stop_reason === 'max_tokens') {
                    outcome = 'failed';
                    message = 'The answer was cut off before a tool call was complete.';
                    break;
                }
                messages.push({ role: 'assistant', content });
                const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
                for (const use of uses) {
                    if (toolCalls >= this.limits.toolCalls || timeUp || turnAbort.signal.aborted) {
                        results.push({ type: 'tool_result', tool_use_id: use.id, is_error: true, content: 'Not run: the turn has reached its limit.' });
                        continue;
                    }
                    toolCalls++;
                    const summary = describeCall(use.input);
                    this.emit(userId, app.id, { type: 'tool', id: use.id, name: use.name, summary });
                    const toolStarted = performance.now();
                    // After a web call in this turn, a write whose image loads from a host the person did not name, or
                    // whose image's host cannot be known, is refused (docs/design/magnetic-agent-orchestration.md,
                    // decision 6); in any turn, one whose image links to data a web turn gave such a URL. Reported by
                    // the tool's name only
                    const web = webSeen.size > 0;
                    if (web && !appLinksRead && CHECKED_TOOLS.has(use.name)) {
                        appLinksRead = true;
                        const read = await runTool(byName.get('ui_get'), 'ui_get', { kind: 'apps', name: app.name, resolved: true });
                        if (!read.isError) imageHosts.noteLinks((read.body as { value?: unknown }).value);
                    }
                    const refusedAt = imageHosts.refusal(use.name, use.input, web);
                    const found = kits.find(use.name);
                    const result = refusedAt !== undefined ? imageHostRefusal(refusedAt) : found !== undefined && 'notLoaded' in found ? kitNotLoaded(use.name, found.notLoaded) : await runTool(found?.tool, use.name, use.input);
                    const loads = result.isError ? undefined : archetypeLoadedBy(use.name, (typeof use.input === 'object' && use.input !== null ? use.input : {}) as Readonly<Record<string, unknown>>);
                    if (loads !== undefined) kits.load(loads);
                    if (refusedAt === undefined && !result.isError) imageHosts.record(use.name, use.input, web);
                    if (refusedAt !== undefined) reportCategory('statenet.edge.agent', 'Tool refused', { tool: use.name });
                    else reportCategory('statenet.edge.agent', 'Tool called', { appId: app.id, tool: use.name, ok: !result.isError, ms: msSince(toolStarted) });
                    const line: ToolLine = { name: use.name, summary, ok: !result.isError, result: describeOutcome(result) };
                    lines.push(line);
                    this.emit(userId, app.id, { type: 'toolDone', id: use.id, ok: line.ok, result: line.result });
                    results.push({ type: 'tool_result', tool_use_id: use.id, content: resultContent(result), ...(result.isError && { is_error: true }) });
                    const tool = byName.get(use.name);
                    if (use.name === 'ui_validate') unchecked = false;
                    else if (!result.isError && tool !== undefined && changesApp(tool)) unchecked = true;
                }
                // Near a limit the model is told so after the results; at one, the next request is the last, and runs no tool
                closing = reached();
                const note = closing !== undefined ? LIMIT_REACHED_NOTE : reminder();
                messages.push({ role: 'user', content: note === undefined ? results : [...results, { type: 'text', text: note }] });
            }
            if (signal.aborted) {
                outcome = 'stopped';
                message = 'Stopped.';
            }
        } catch (error) {
            outcome = signal.aborted ? 'stopped' : outcome === 'limit' ? 'limit' : 'failed';
            if (outcome === 'failed') {
                message = isMissingKey(error) ? 'The agent is not set up on this server (no valid API key).' : error instanceof Anthropic.RateLimitError ? 'The agent is busy right now. Please try again in a minute.' : 'The agent ran into a problem and stopped.';
                report.info('Agent turn failed', { userId, appId: app.id, error: error instanceof Error ? error.message : String(error) });
            } else if (outcome === 'stopped') message = 'Stopped.';
        } finally {
            clearTimeout(timer);
            clearTimeout(hardTimer);
            signal.removeEventListener('abort', stopTurn);
        }
        // A web call whose result never came, as the turn ended first
        for (const id of [...webCalls.keys()]) webDone(id, false, 'no result');
        const entry: ChatEntry = { role: 'agent', text: said.join('\n\n'), at: new Date().toISOString(), tools: lines, outcome, ...(message !== undefined && { message }) };
        await chats.append(userId, app.id, entry, app.workspaceId ?? userId);
        this.emit(userId, app.id, { type: 'done', outcome, ...(message !== undefined && { message }), cost });
        // Tool calls by name only: never the request, the inputs or what the agent said
        reportCategory('statenet.edge.agent', 'Turn ended', { appId: app.id, model, outcome, toolCalls: lines.map((line) => line.name), ms: msSince(turnStarted) });
        report.info('Agent turn', { userId, appId: app.id, model, outcome, toolCalls: lines.length, cost: Number(cost.toFixed(4)) });
    }

    /**
     * The server's own `ui_validate` of the app at the end of a turn, shown and kept as a tool line. Returns the errors
     * when the app is not valid; undefined when it is, or when the check itself failed (the turn ends as it would)
     */
    private async serverCheck(userId: string, app: TurnApp, validate: UiToolDefinition, round: number, lines: ToolLine[]): Promise<unknown> {
        const id = `server_validate_${round}`;
        const input = { app: app.name };
        const summary = describeCall(input);
        this.emit(userId, app.id, { type: 'tool', id, name: validate.name, summary });
        const started = performance.now();
        const result = await runTool(validate, validate.name, input);
        const body = result.body as { valid?: unknown; errors?: unknown };
        const invalid = !result.isError && body.valid === false;
        reportCategory('statenet.edge.agent', 'Server checked the app', { appId: app.id, ok: !result.isError, valid: !invalid, round, ms: msSince(started) });
        const line: ToolLine = { name: validate.name, summary, ok: !result.isError, result: invalid ? `${Array.isArray(body.errors) ? body.errors.length : 0} errors` : describeOutcome(result) };
        lines.push(line);
        this.emit(userId, app.id, { type: 'toolDone', id, ok: line.ok, result: line.result });
        return invalid ? (body.errors ?? []) : undefined;
    }

    /**
     * One request of the loop: the cached system prompt and tools, then the turn's messages. With web access the
     * system prompt gains the web rules and the tools the API's web tools, after the client tools, so each form (web
     * on, web off) keeps a cached prefix of its own. The tools stay the same bytes for the whole turn, `max_uses`
     * included, even near its tool-call limit: an edit to them would invalidate the thinking blocks sent back. A
     * request after the first names the turn's code execution container, when the API made one. The last request of a
     * turn at its limit is the same request: a change of `tool_choice` would invalidate the cached messages, so the
     * whole history of the turn would be written to the cache again; the note after the results asks for the answer,
     * and a tool call in it is not run
     */
    private request(modelName: string, system: string, tools: readonly UiToolDefinition[], messages: Anthropic.Beta.Messages.BetaMessageParam[], web: TurnWeb, container: string | undefined): ModelRequest {
        const { effort } = this.options;
        const fallback = FALLBACK_MODELS.has(modelName);
        return {
            model: modelName,
            max_tokens: this.limits.maxTokens,
            betas: [BETAS_UPDATES, ...(fallback ? [BETAS_FALLBACK] : [])],
            ...(fallback && { fallbacks: 'default' as const }),
            thinking: { type: 'adaptive', display: 'updates' },
            output_config: { effort },
            system: [{ type: 'text', text: web.mode === 'off' ? system : `${system}\n\n${WEB_INSTRUCTIONS}`, cache_control: { type: 'ephemeral' } }],
            tools: [
                ...tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema as unknown as Anthropic.Beta.Messages.BetaTool.InputSchema, eager_input_streaming: true })),
                ...webTools(modelName, web)
            ],
            cache_control: { type: 'ephemeral' },
            ...(container !== undefined && { container }),
            messages
        };
    }

    /**
     * The turn's first message: the chat so far, what the last turn did (each tool call as a line, and how it ended),
     * the facts asked for, and the request
     */
    private firstMessage(history: readonly ChatEntry[], appName: string, facts: readonly string[], text: string): string {
        const last = history.findLast((entry): entry is Extract<ChatEntry, { role: 'agent' }> => entry.role === 'agent');
        const lastTurn =
            last === undefined
                ? ''
                : [
                      `<last_turn outcome="${last.outcome}">`,
                      ...last.tools.map((line) => `${line.name}${line.summary === '' ? '' : ` ${clip(line.summary, 120)}`}: ${line.ok ? 'ok' : 'failed'}`),
                      ...(last.message === undefined ? [] : [`Ended: ${clip(last.message, 300)}`]),
                      '</last_turn>'
                  ].join('\n');
        const recall = history
            .slice(-RECALL * 2)
            .map((entry) => (entry.role === 'person' ? `Person: ${clip(entry.text, 600)}` : `You: ${clip(entry.text === '' ? (entry.message ?? '(no reply)') : entry.text, 600)}`))
            .join('\n');
        return [
            `The app being built is "${appName}". Work on it unless the person names another of their apps.`,
            recall === '' ? '' : `<earlier_chat>\n${recall}\n</earlier_chat>`,
            lastTurn,
            ...facts,
            `<request>\n${text}\n</request>`
        ]
            .filter((part) => part !== '')
            .join('\n\n');
    }

    /**
     * The paths the person points at: a state path ("Ask the agent" in the State tab) with its value, read with
     * `ui_state_get`, or a node they selected and added to the chat, read with `ui_get` as the app mounts it, two
     * levels deep, so the agent sees which component it is, its settings and what it holds
     */
    private async focusFacts(tools: ReadonlyMap<string, UiToolDefinition>, app: string, focus: readonly string[]): Promise<string[]> {
        const facts: string[] = [];
        for (const path of focus) {
            let body: unknown = { note: 'The person points at this node of the app.' };
            try {
                if (path.startsWith('$.data')) body = (await runTool(tools.get('ui_state_get'), 'ui_state_get', { app, path })).body;
                else body = { note: 'The person selected this node of the app and added it to the chat: the request is about it.', node: (await runTool(tools.get('ui_get'), 'ui_get', { kind: 'apps', name: app, path, depth: 2, resolved: true })).body };
            } catch (error) {
                body = { ...(path.startsWith('$.data') ? {} : { note: 'The person points at this node of the app.' }), error: error instanceof Error ? error.message : String(error) };
            }
            facts.push(`<context name="focus" path="${path}">\n${clip(JSON.stringify(body), 4000)}\n</context>`);
        }
        return facts;
    }

    /** The facts of the toggles, each read with a read-only tool; a fact that cannot be read says so */
    private async facts(tools: ReadonlyMap<string, UiToolDefinition>, app: string, toggles: readonly ContextToggle[], view: TurnView = {}): Promise<string[]> {
        /** A value of the app's body, or undefined where it has none */
        const appValue = async (path: string): Promise<unknown> => {
            const outcome = await runTool(tools.get('ui_get'), 'ui_get', { kind: 'apps', name: app, path });
            return outcome.isError ? undefined : (outcome.body as { value?: unknown }).value;
        };
        const reads: Record<ContextToggle, () => Promise<unknown>> = {
            layout: async () => (await runTool(tools.get('ui_tree'), 'ui_tree', { app })).body,
            logic: async () => (await runTool(tools.get('ui_tree'), 'ui_tree', { app, logic: true, depth: 0 })).body,
            data: async () => (await runTool(tools.get('ui_state_get'), 'ui_state_get', { app, path: '$.data' })).body,
            screens: async () => (await runTool(tools.get('ui_list'), 'ui_list', { kind: 'screens', app })).body,
            theme: async () => {
                // An app's themes are a list; the first is the one it opens with
                const uses = (await runTool(tools.get('ui_get'), 'ui_get', { kind: 'apps', name: app, path: 'uses' })).body as { value?: { themes?: unknown } };
                const listed = uses.value?.themes;
                const themes = Array.isArray(listed) ? listed.filter((name): name is string => typeof name === 'string') : [];
                const theme = themes[0];
                if (theme === undefined) return { note: 'The app uses the default theme.' };
                return { themes, default: (await runTool(tools.get('ui_get'), 'ui_get', { kind: 'themes', name: theme })).body };
            },
            locale: async () => {
                // The app node's translations are its body's `locales`, each screen's its own
                const locale = await appValue('locale');
                const screens = await appValue('screens');
                const screenLocales = Object.fromEntries(
                    Object.entries(typeof screens === 'object' && screens !== null ? screens : {}).flatMap(([name, screen]) => {
                        const locales = typeof screen === 'object' && screen !== null ? (screen as { locales?: unknown }).locales : undefined;
                        return locales === undefined ? [] : [[name, locales]];
                    })
                );
                return {
                    note:
                        'The person is in the Locale view, translating the app\'s texts' +
                        (view.translating === undefined ? '' : ` into ${view.translating}`) +
                        '. Translations are written with ui_locale_write; the default language is set with ui_app_configure.',
                    locale: typeof locale === 'string' ? locale : 'en (not set)',
                    ...(view.translating !== undefined && { translating: view.translating }),
                    appLocales: (await appValue('locales')) ?? {},
                    screenLocales
                };
            }
        };
        const facts: string[] = [];
        for (const toggle of CONTEXT_TOGGLES) {
            if (!toggles.includes(toggle)) continue;
            let body: unknown;
            try {
                body = await reads[toggle]();
            } catch (error) {
                body = { error: error instanceof Error ? error.message : String(error) };
            }
            facts.push(`<context name="${toggle}">\n${clip(JSON.stringify(body), 20_000)}\n</context>`);
        }
        return facts;
    }
}
