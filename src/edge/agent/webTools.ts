import type Anthropic from '@anthropic-ai/sdk';

/** The Claude API's web tools the agent gets: none, `web_fetch`, or `web_fetch` and `web_search`. A closed list */
export const AGENT_WEB_MODES = ['off', 'fetch', 'search'] as const;
export type AgentWeb = (typeof AGENT_WEB_MODES)[number];

/** The web tools of one turn: the server's mode as the org narrows it, and the only hosts they may reach (none for any) */
export interface TurnWeb {
    readonly mode: AgentWeb;
    readonly domains?: readonly string[];
}

export const NO_WEB: TurnWeb = { mode: 'off' };

/** The server tool versions a model takes */
interface WebToolVersions {
    readonly fetch: 'web_fetch_20250910' | 'web_fetch_20260209';
    readonly search: 'web_search_20250305' | 'web_search_20260209';
}

/** The basic versions, which every model with web tools takes */
const BASIC: WebToolVersions = { fetch: 'web_fetch_20250910', search: 'web_search_20250305' };

/**
 * The web tool versions by model. Anthropic's docs give dynamic filtering (the `_20260209` versions, which run in a
 * code execution container) to Claude 4.6 and later models, Haiku 5.5 included; Opus 5.5 and Sonnet 5.5 take them.
 * Haiku 5.5 keeps the basic versions by choice until the live check confirms the newer ones on it. A model not listed
 * gets the basic versions. The live check per model confirms each row before the server's default changes
 * (docs/design/magnetic-agent-orchestration.md)
 */
export const WEB_TOOL_VERSIONS: Readonly<Record<string, WebToolVersions>> = {
    'claude-opus-5-5': { fetch: 'web_fetch_20260209', search: 'web_search_20260209' },
    'claude-sonnet-5-5': { fetch: 'web_fetch_20260209', search: 'web_search_20260209' },
    'claude-haiku-5-5': BASIC
};

/**
 * Fetches per turn, and the most tokens of one fetched page. The API counts `max_uses` over the whole turn: a request
 * that resumes after `pause_turn` or sends only tool results continues it, so every request of an agent turn shares
 * the count. Calls that dynamic filtering's code makes are not counted across requests
 */
export const WEB_FETCH_LIMITS = { maxUses: 5, maxContentTokens: 20_000 } as const;
/** Searches per turn, counted as fetches are */
export const WEB_SEARCH_MAX_USES = 3;

/**
 * The server tool entries of a turn, after the client tools: `web_fetch` for `fetch`, both for `search`, narrowed to
 * the turn's hosts when it has any. They take no `eager_input_streaming`
 */
export function webTools(model: string, web: TurnWeb): Anthropic.Beta.Messages.BetaToolUnion[] {
    if (web.mode === 'off') return [];
    const versions = WEB_TOOL_VERSIONS[model] ?? BASIC;
    const domains = web.domains !== undefined && web.domains.length > 0 ? { allowed_domains: [...web.domains] } : {};
    const fetch = { type: versions.fetch, name: 'web_fetch', max_uses: WEB_FETCH_LIMITS.maxUses, max_content_tokens: WEB_FETCH_LIMITS.maxContentTokens, ...domains } as Anthropic.Beta.Messages.BetaToolUnion;
    if (web.mode === 'fetch') return [fetch];
    return [fetch, { type: versions.search, name: 'web_search', max_uses: WEB_SEARCH_MAX_USES, ...domains } as Anthropic.Beta.Messages.BetaToolUnion];
}

/** The web tools' names, the server tool calls the agent's loop shows and counts */
export const WEB_TOOL_NAMES: ReadonlySet<string> = new Set(['web_fetch', 'web_search']);

/** The host of a URL the agent fetched, the one part of it shown and reported; never its path or query */
export function hostOf(url: unknown): string | undefined {
    if (typeof url !== 'string') return undefined;
    try {
        return new URL(url).hostname || undefined;
    } catch {
        return undefined;
    }
}

/** The error code of a web tool's result, or undefined when it succeeded. Errors come with HTTP 200, as an object in `content` */
export function webErrorOf(content: unknown): string | undefined {
    if (typeof content !== 'object' || content === null || Array.isArray(content)) return undefined;
    const record = content as Record<string, unknown>;
    if (typeof record['error_code'] === 'string') return record['error_code'];
    return typeof record['type'] === 'string' && record['type'].endsWith('_error') ? 'error' : undefined;
}

/** A one-line description of a web tool's result for the drawer: the error code, the count of search results, or done */
export function describeWebResult(content: unknown): string {
    const error = webErrorOf(content);
    if (error !== undefined) return error;
    return Array.isArray(content) ? `${content.length} result${content.length === 1 ? '' : 's'}` : 'done';
}
