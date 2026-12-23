import type { Archetype } from '@punyts/stateui-app/core';
import type { Kit, StateUiServices, UiToolDefinition } from '../../stateui/index.js';
import type { BudgetStore, ChatEntry, ChatStore, TurnOutcome } from '../stores/agent.js';

/**
 * The port of the editor's agent (docs/design/magnetic-agent-repo.md). The edge holds the routes a person talks to it
 * through, the chat and the budgets; the agent itself (its loop, prompt and model) is a separate package that a
 * provider passes in, such as magnetic-agent in statenet-server. An edge given none has no agent: its chat says so
 */

/** The facts a person can add to a turn with the toggles above the chat box */
export const CONTEXT_TOGGLES = ['theme', 'layout', 'data', 'logic', 'screens', 'locale'] as const;
export type ContextToggle = (typeof CONTEXT_TOGGLES)[number];

/** What the view the person is in adds to a turn: in the Locale view, the language they translate into */
export interface TurnView {
    readonly translating?: string;
}

/** The app a turn works on, and the workspace it is in when that is not the user's own */
export interface TurnApp {
    readonly id: string;
    readonly name: string;
    readonly workspaceId?: string;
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

/** The Claude API's web tools the agent gets: none, `web_fetch`, or `web_fetch` and `web_search`. A closed list */
export const AGENT_WEB_MODES = ['off', 'fetch', 'search'] as const;
export type AgentWeb = (typeof AGENT_WEB_MODES)[number];

/** The web tools of one turn: the server's mode as the org narrows it, and the only hosts they may reach (none for any) */
export interface TurnWeb {
    readonly mode: AgentWeb;
    readonly domains?: readonly string[];
}

export const NO_WEB: TurnWeb = { mode: 'off' };

/** A model people may pick for their agent turns, with what the editor's menu says about it */
export interface AgentModelChoice {
    readonly id: string;
    readonly label: string;
}

/** The headless browser's tools, which an agent gets only from a server with a browser for it */
export const BROWSER_TOOLS: readonly string[] = ['ui_preview', 'ui_screenshot', 'ui_interact'];

/** Tools no agent gets: no logic waits for an agent, and the browser's tools on a server without one for it */
export function withheldTools(browser: boolean): ReadonlySet<string> {
    return new Set(['ui_call_answer', 'ui_effect_answer', ...(browser ? [] : BROWSER_TOOLS)]);
}

/**
 * How to use knowledge_search, which a server with a knowledge corpus adds (docs/design/magnetic-knowledge.md):
 * appended to the agent's prompt and to a remote stateui-mcp's instructions when the tool is there
 */
export const KNOWLEDGE_INSTRUCTIONS = `Knowledge: knowledge_search searches Magnetic's knowledge: how businesses of each industry run and the apps, screens, models and compliance they need (the catalog and its research), design practice (colour, type, layout, screens, forms, writing, charts and tables, accessibility, interaction, and the style of each industry), and the guide topics. Pass the app's archetype: knowledge_search then reads what that archetype has (research for an app; design and the guide for a deck, document or workbook; the guide for a diagram, game or model). Before you plan a new app of archetype app, search once for the business or need ("veterinary clinic appointments", "warehouse receiving screens"), and before you choose a theme or design a screen, search for its design ("colours for a dental practice", "design of an empty list"): a query in plain words or names; kinds narrows it (design for design practice), archetype any widens it. Follow what fits the request; the person's own words win.`;

/** What a turn works with in a workspace: its services, its tools, the archetype kits, and a hold released when the turn ends */
export interface AgentWorkspace {
    readonly services: StateUiServices;
    /** The workspace's tools and the server's search tools, none withheld yet */
    readonly tools: readonly UiToolDefinition[];
    readonly kits: Readonly<Record<Archetype, Kit<UiToolDefinition>>>;
    release(): void;
}

/** What the edge lends an agent */
export interface AgentHost {
    /** The ledger every request is charged to, and the person's limits */
    readonly budgets: BudgetStore;
    /** The chat of a person about an app */
    readonly chats: ChatStore;
    /** Whether the server has the headless browser for the agent (docs/design/magnetic-agent-browser.md) */
    readonly browser: boolean;
    readonly report: { info(message: string, details?: Record<string, unknown>): void };
    /** The workspace a turn works in: the user's own, or an org's for an app of the org */
    workspace(userId: string, workspaceId: string): Promise<AgentWorkspace>;
    /** Why a turn in a workspace may not run now, such as an org's spent monthly budget */
    workspaceRefusal(workspaceId: string): Promise<string | undefined>;
    /** What the agent is told of the outside APIs and shared datasets a workspace has (never a secret) */
    connectionFacts(workspaceId: string): Promise<string | undefined>;
}

/** The editor's agent as the edge's routes call it */
export interface EdgeAgent {
    /** The models a person may pick, the default first */
    readonly models: readonly AgentModelChoice[];
    /**
     * Starts a turn of `userId` in `app`, or says why not. `model` is one of `models`, checked by the edge against the
     * org's policy; `finished` settles when the turn has ended and its entry is stored
     */
    start(userId: string, app: TurnApp, text: string, toggles: readonly ContextToggle[], model?: string, focus?: readonly string[], web?: TurnWeb, view?: TurnView): Promise<{ refused: string } | { finished: Promise<void> }>;
    /** Why the person may not ask now in this app, for the line above the chat bar, or undefined */
    refusal(userId: string, app: TurnApp): Promise<string | undefined>;
    /** Stops the person's running turn; whether one ran */
    stop(userId: string): boolean;
    isRunning(userId: string): boolean;
    /** Listens to the events of a person's chat about an app; the first is `state`. Answers the function that stops it */
    subscribe(userId: string, appId: string, listener: (event: AgentEvent) => void, workspaceId?: string): Promise<() => void>;
    /** Stops every turn and waits for each to store its entry, at shutdown */
    stopAll(): Promise<void>;
}

/** Makes the agent once the edge has its stores */
export type EdgeAgentFactory = (host: AgentHost) => EdgeAgent;

/** Said when the server runs without an agent */
export const NO_AGENT_MESSAGE = 'This server has no agent. Everything else still works.';

/** The agent of an edge given none: no models, every turn refused, the chat as stored */
export function noAgent(host: Pick<AgentHost, 'chats'>): EdgeAgent {
    return {
        models: [],
        start: async () => ({ refused: NO_AGENT_MESSAGE }),
        refusal: async () => NO_AGENT_MESSAGE,
        stop: () => false,
        isRunning: () => false,
        subscribe: async (userId, appId, listener, workspaceId = userId) => {
            listener({ type: 'state', running: false, history: await host.chats.read(userId, appId, workspaceId) });
            return () => undefined;
        },
        stopAll: async () => undefined
    };
}
