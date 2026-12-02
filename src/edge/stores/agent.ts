/** The tokens of one sampling of a request: the request itself, or one entry of its `usage.iterations` */
export interface IterationTokens {
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly cache_creation_input_tokens?: number | null;
    readonly cache_read_input_tokens?: number | null;
}

/** The tokens of one model request, as the Claude API reports them in `usage` */
export interface TokenUsage extends IterationTokens {
    /** The server tools the request ran; web searches are billed apart from tokens */
    readonly server_tool_use?: { readonly web_search_requests?: number | null } | null;
    /**
     * Each sampling the request billed, when it had more than the one that answered: a declined attempt and the
     * fallback model's answer (`fallback_message`), the turns of a server tool loop, a compaction. Each names its
     * model, or none for the request's own
     */
    readonly iterations?: ReadonlyArray<IterationTokens & { readonly type: string; readonly model?: string | null }> | null;
}

/** Dollars per million tokens */
export interface ModelPrice {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    /** A five-minute cache write */
    readonly cacheWrite: number;
    /** Prices for a prompt longer than `above` tokens (its input, cache reads and cache writes together), when they differ */
    readonly longPrompt?: { readonly above: number; readonly price: Omit<ModelPrice, 'longPrompt'> };
}

/**
 * The first-party prices of the models Magnetic offers and of the models `fallbacks: "default"` may answer with
 * (Opus 5 and Opus 4.8 for Opus 5.5, Sonnet 5 for Sonnet 5.5), from Anthropic's pricing page
 * (https://platform.claude.com/docs/en/about-claude/pricing, checked 2026-11-28). Only Haiku 5.5 has a long-prompt tier
 */
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
    'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
    'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
    'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
    'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, longPrompt: { above: 100_000, price: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 } } }
};

/**
 * The price of a model without a row: the highest figure of each column over every listed model and tier, so a model
 * the API answers with that is not listed is never priced below one that is
 */
export const UNLISTED_PRICE: Omit<ModelPrice, 'longPrompt'> = (() => {
    const prices = Object.values(MODEL_PRICES).flatMap((price) => [price, ...(price.longPrompt === undefined ? [] : [price.longPrompt.price])]);
    const most = (column: 'input' | 'output' | 'cacheRead' | 'cacheWrite'): number => Math.max(...prices.map((price) => price[column]));
    return { input: most('input'), output: most('output'), cacheRead: most('cacheRead'), cacheWrite: most('cacheWrite') };
})();

/** Dollars per web search (`web_search`), on top of the tokens its results add: $10 per 1,000 */
export const WEB_SEARCH_PRICE = 0.01;

/** What the tokens of one sampling cost on a model: a model without a row is priced at `UNLISTED_PRICE` */
function tokensCost(model: string, tokens: IterationTokens): number {
    const listed: ModelPrice = MODEL_PRICES[model] ?? UNLISTED_PRICE;
    const cacheWrite = tokens.cache_creation_input_tokens ?? 0;
    const cacheRead = tokens.cache_read_input_tokens ?? 0;
    const prompt = tokens.input_tokens + cacheWrite + cacheRead;
    const price = listed.longPrompt !== undefined && prompt > listed.longPrompt.above ? listed.longPrompt.price : listed;
    return (tokens.input_tokens * price.input + tokens.output_tokens * price.output + cacheWrite * price.cacheWrite + cacheRead * price.cacheRead) / 1_000_000;
}

/**
 * What one request cost, in dollars: its tokens, and its web searches. A request with `usage.iterations` is the sum of
 * its samplings, each at its own model's prices (a fallback: the declined attempt at the requested model's, the answer
 * at the fallback model's), since the top-level counts of a fallback cover only the attempt that answered. A model without a row
 * is priced at `UNLISTED_PRICE`, so a budget never runs long. Fetched pages are input tokens and cost nothing more
 */
export function costOf(model: string, usage: TokenUsage): number {
    const iterations = usage.iterations ?? [];
    const tokens = iterations.length === 0 ? tokensCost(model, usage) : iterations.reduce((sum, iteration) => sum + tokensCost(iteration.model ?? model, iteration), 0);
    return tokens + (usage.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_PRICE;
}

/**
 * The tokens a request billed, for the ledger: the top-level counts, or with `usage.iterations` the sum of its
 * iterations, since the top-level counts of a fallback cover only the attempt that answered
 */
export function ledgerTokens(usage: TokenUsage): Required<IterationTokens> {
    const iterations = usage.iterations ?? [];
    const samplings: readonly IterationTokens[] = iterations.length === 0 ? [usage] : iterations;
    const sum = (count: (tokens: IterationTokens) => number | null | undefined): number => samplings.reduce((total, tokens) => total + (count(tokens) ?? 0), 0);
    return {
        input_tokens: sum((tokens) => tokens.input_tokens),
        output_tokens: sum((tokens) => tokens.output_tokens),
        cache_creation_input_tokens: sum((tokens) => tokens.cache_creation_input_tokens),
        cache_read_input_tokens: sum((tokens) => tokens.cache_read_input_tokens)
    };
}

export interface BudgetLimits {
    /** Dollars each user may spend on agent turns per UTC day; undefined for no daily limit */
    readonly dailyPerUser?: number | undefined;
    /** Dollars each user may spend on agent turns ever, such as a beta's one-time allowance; undefined for none */
    readonly perUserTotal?: number | undefined;
    /**
     * Only the first this many people (by when they first signed in) get `perUserTotal`; the others start with none and
     * may buy agent use. Undefined for everyone
     */
    readonly allowanceUsers?: number | undefined;
    /**
     * The slug of the beta org (docs/design/magnetic-beta.md): only those holding one of its first `allowanceUsers`
     * places get `perUserTotal`, instead of the first people to sign in
     */
    readonly betaOrg?: string | undefined;
    /** Dollars the whole server may spend per UTC month */
    readonly monthly: number;
    /** True when people can buy more agent use (Agent use on Your apps): the refusals say where */
    readonly canBuy?: boolean | undefined;
}

export const DEFAULT_BUDGETS: BudgetLimits = { dailyPerUser: 1, monthly: 100 };

/** Why a turn may not start, said to the person; or `undefined` when it may */
export type BudgetRefusal = string | undefined;

/** Where a request was spent, for the spend ledger */
export interface ChargeDetail {
    readonly workspaceId?: string;
    readonly appId?: string;
    readonly model?: string;
    readonly usage?: TokenUsage;
}

/** One tool call of an agent turn, as the activity drawer lists it */
export interface ToolLine {
    readonly name: string;
    readonly summary: string;
    readonly ok: boolean;
    readonly result: string;
}

/** How a turn ended */
export type TurnOutcome = 'finished' | 'stopped' | 'limit' | 'refused' | 'failed' | 'budget';

export type ChatEntry =
    | { readonly role: 'person'; readonly text: string; readonly at: string }
    | { readonly role: 'agent'; readonly text: string; readonly at: string; readonly tools: readonly ToolLine[]; readonly outcome: TurnOutcome; readonly message?: string };

/** The source kind of chat entries in the embedding index; an entry's source id is its id */
export const CHAT_SOURCE = 'chat';

/** What agent turns have cost, as a ledger of requests, and the limits a turn must be under to start */
export interface BudgetStore {
    readonly limits: BudgetLimits;
    /** A person's spend today, in total and this month, and what they bought */
    spent(userId: string): Promise<{ today: number; total: number; month: number; bought: number }>;
    /** The one-time allowance the person gets, or undefined for none */
    allowanceOf(userId: string): Promise<number | undefined>;
    /** Why a turn may not start, or undefined when it may */
    check(userId: string): Promise<BudgetRefusal>;
    /** Whether every allowance place is taken */
    allowanceFull(): Promise<boolean>;
    /** What the agent spent in a workspace this UTC month */
    workspaceSpent(workspaceId: string): Promise<number>;
    /** A workspace's spend this UTC month by person and app */
    workspaceSpend(workspaceId: string): Promise<Array<{ readonly userId: string; readonly appId: string | null; readonly dollars: number; readonly requests: number }>>;
    /** Adds one request to the ledger */
    charge(userId: string, dollars: number, detail?: ChargeDetail): Promise<void>;
}

/** The chat of each person with the agent about each app of a workspace */
export interface ChatStore {
    /** The last entries, oldest first; the workspace is the person's own unless given */
    read(userId: string, appId: string, workspaceId?: string): Promise<readonly ChatEntry[]>;
    append(userId: string, appId: string, entry: ChatEntry, workspaceId?: string): Promise<void>;
}
