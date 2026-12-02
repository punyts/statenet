import type { AgentModel, ModelListener, ModelMessage, ModelRequest } from '../agent/AgentModel.js';
import type { TokenUsage } from '../stores/agent.js';

const USAGE = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

function message(content: unknown[], stopReason: string): ModelMessage {
    return { id: `msg_mock_${Date.now()}`, type: 'message', role: 'assistant', model: 'mock-agent', content, stop_reason: stopReason, stop_sequence: null, usage: USAGE } as unknown as ModelMessage;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(new Error('aborted'));
            return;
        }
        const timer = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
        }, { once: true });
    });
}

/** The first URL of a request, as a person writes it */
const URL_IN_TEXT = /https?:\/\/[^\s<>"]+/;

/** Whether the turn's `allowed_domains` (none for any) let a fetch reach a URL: its host is one of them or under one */
function allowed(url: string, domains: readonly string[] | undefined): boolean {
    if (domains === undefined || domains.length === 0) return true;
    let host: string;
    try {
        host = new URL(url).hostname;
    } catch {
        return false;
    }
    return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * A canned `web_fetch` call and its result, as the API returns them inside an answer: no request leaves the machine.
 * A URL outside the turn's allowed domains gets the API's `url_not_allowed` error instead
 */
function fetchPair(url: string, domains: readonly string[] | undefined): unknown[] {
    const id = `srvtoolu_mock_fetch_${Date.now()}`;
    return [
        { type: 'server_tool_use', id, name: 'web_fetch', input: { url } },
        {
            type: 'web_fetch_tool_result',
            tool_use_id: id,
            content: allowed(url, domains)
                ? { type: 'web_fetch_result', url, content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'The mock agent fetched nothing: this is a stand-in for the page.' }, title: 'Mock page' }, retrieved_at: new Date().toISOString() }
                : { type: 'web_fetch_tool_result_error', error_code: 'url_not_allowed' }
        }
    ];
}

/** Says a few words a piece at a time */
async function say(text: string, listener: ModelListener, signal: AbortSignal): Promise<void> {
    for (const word of text.split(/(?<= )/)) {
        listener.text(word);
        await wait(40, signal);
    }
}

/**
 * A stand-in for the Claude API on a development server, so the editor can be tried without an API key and at no
 * cost. Each turn reads the app with `ui_tree`, then adds the person's request as a text on the app's first screen,
 * pausing between steps so the activity drawer can be watched. When the turn has `web_fetch` and the request holds a
 * URL, the first answer also holds a canned fetch of it, made without the network, refused as the API refuses a site
 * outside the turn's allowed domains. A request that says "keep going" ends cut off at its length limit, so the turn
 * ends at a limit and the editor offers Continue. Costs nothing unless given
 * `usage`, so budgets are not spent
 */
export class MockAgentModel implements AgentModel {
    /**
     * @param usage The tokens each request reports, priced as the dearest model, so the budgets move as on the host;
     * none by default
     */
    constructor(
        private readonly pauseMs = 700,
        private readonly usage?: TokenUsage
    ) {}

    async request(params: ModelRequest, listener: ModelListener, signal: AbortSignal): Promise<ModelMessage> {
        const response = await this.play(params, listener, signal);
        return this.usage === undefined ? response : ({ ...response, usage: this.usage } as unknown as ModelMessage);
    }

    private async play(params: ModelRequest, listener: ModelListener, signal: AbortSignal): Promise<ModelMessage> {
        const opening = String(params.messages[0]?.content ?? '');
        const app = /The app being built is "([^"]+)"/.exec(opening)?.[1] ?? '';
        const request = /<request>\n([\s\S]*)\n<\/request>/.exec(opening)?.[1] ?? '';
        const last = params.messages.at(-1);
        const results = Array.isArray(last?.content) ? (last.content as { type: string; content?: { type: string; text?: string }[] }[]).filter((block) => block.type === 'tool_result') : [];
        const step = (params.messages.length - 1) / 2;
        await wait(this.pauseMs, signal);
        listener.note('Reading the app before changing it');

        if (step === 0) {
            await say('I am the mock agent: I will add your words to the first screen. ', listener, signal);
            const url = URL_IN_TEXT.exec(request)?.[0];
            const fetch = (params.tools ?? []).find((tool) => (tool as { name?: string }).name === 'web_fetch') as { allowed_domains?: string[] } | undefined;
            return message([...(url !== undefined && fetch !== undefined ? fetchPair(url, fetch.allowed_domains) : []),{ type: 'tool_use', id: `toolu_mock_tree_${Date.now()}`, name: 'ui_tree', input: { app } }], 'tool_use');
        }
        if (step === 1) {
            const tree = JSON.parse(results[0]?.content?.[0]?.text ?? '{}') as { revision?: number; screens?: string[]; text?: string };
            const screen = tree.screens?.[0];
            if (screen === undefined || tree.revision === undefined) {
                await say('I could not read this app.', listener, signal);
                return message([{ type: 'text', text: 'I could not read this app.' }], 'end_turn');
            }
            // A starter screen (header, body, footer) takes the words in its body, where they show at the top
            const into = tree.text?.includes(`$.screens.${screen}.children.body`) === true ? 'root.children.body' : 'root';
            return message(
                [
                    {
                        type: 'tool_use',
                        id: `toolu_mock_write_${Date.now()}`,
                        name: 'ui_nodes_write',
                        input: { app, screen, expectedRevision: tree.revision, operations: [{ op: 'add', path: into, key: `note${Date.now().toString(36)}`, value: { component: 'text', _text: request.slice(0, 200) } }] }
                    }
                ],
                'tool_use'
            );
        }
        if (/keep going/i.test(request)) {
            const cut = 'Your words are on the first screen, and I was going to add';
            await say(cut, listener, signal);
            return message([{ type: 'text', text: cut }], 'max_tokens');
        }
        const ok = results.length > 0 && !(results[0]?.content?.[0]?.text ?? '').includes('"error"');
        const text = ok ? 'Done: your words are on the first screen.' : 'The change did not go through.';
        await say(text, listener, signal);
        return message([{ type: 'text', text }], 'end_turn');
    }
}
