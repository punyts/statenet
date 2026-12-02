import type { ModelRequest } from '../agent/AgentModel.js';
import { MockAgentModel } from './mockAgentModel.js';

const silentListener = { text: () => undefined, note: () => undefined };

/** The first request of a turn, as the agent's loop sends it */
function firstRequest(text: string, tools: string[]): ModelRequest {
    return {
        model: 'claude-haiku-5-5',
        max_tokens: 1000,
        messages: [{ role: 'user', content: `The app being built is "notes".\n\n<request>\n${text}\n</request>` }],
        tools: tools.map((name) => (name === 'web_fetch' ? { type: 'web_fetch_20250910', name } : { name, input_schema: { type: 'object' } }))
    } as unknown as ModelRequest;
}

describe('MockAgentModel', () => {
    it('should cut off its last answer at the length limit when the request says keep going', async () => {
        // Arrange
        const model = new MockAgentModel(0);
        const last = (text: string): ModelRequest => {
            const request = firstRequest(text, ['ui_tree']);
            const user = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: '{"revision":3}' }] }] };
            const assistant = { role: 'assistant', content: [{ type: 'text', text: 'Writing.' }] };
            return { ...request, messages: [...request.messages, assistant, user, assistant, user] } as unknown as ModelRequest;
        };

        // Act
        const cut = await model.request(last('Add a footer and keep going'), silentListener, new AbortController().signal);
        const whole = await model.request(last('Add a footer'), silentListener, new AbortController().signal);

        // Assert
        expect(cut.stop_reason).toBe('max_tokens');
        expect(whole.stop_reason).toBe('end_turn');
    });

    it('should answer a request that holds a URL with a canned fetch of it when the turn has web_fetch, and without one otherwise', async () => {
        // Arrange
        const model = new MockAgentModel(0);
        const text = 'Copy the layout of https://docs.example.com/guide please';

        // Act
        const withWeb = await model.request(firstRequest(text, ['ui_tree', 'web_fetch']), silentListener, new AbortController().signal);
        const withoutWeb = await model.request(firstRequest(text, ['ui_tree']), silentListener, new AbortController().signal);

        // Assert
        const blocks = withWeb.content as unknown as { type: string; id?: string; tool_use_id?: string; name?: string; input?: { url?: string } }[];
        expect(blocks.map((block) => block.type)).toEqual(['server_tool_use', 'web_fetch_tool_result', 'tool_use']);
        expect(blocks[0]).toMatchObject({ name: 'web_fetch', input: { url: 'https://docs.example.com/guide' } });
        expect(blocks[1]?.tool_use_id).toBe(blocks[0]?.id);
        expect(withoutWeb.content.map((block) => block.type)).toEqual(['tool_use']);
    });

    it("should refuse a canned fetch of a site outside the turn's allowed domains, as the API does", async () => {
        // Arrange
        const model = new MockAgentModel(0);
        const narrowed = (text: string): ModelRequest => {
            const request = firstRequest(text, ['ui_tree', 'web_fetch']);
            (request.tools as { name?: string; allowed_domains?: string[] }[]).forEach((tool) => {
                if (tool.name === 'web_fetch') tool.allowed_domains = ['example.com'];
            });
            return request;
        };

        // Act
        const outside = await model.request(narrowed('Look at https://evil.example.net/x'), silentListener, new AbortController().signal);
        const subdomain = await model.request(narrowed('Look at https://docs.example.com/x'), silentListener, new AbortController().signal);

        // Assert
        const resultOf = (content: unknown): unknown => (content as { type: string; content?: unknown }[]).find((block) => block.type === 'web_fetch_tool_result')?.content;
        expect(resultOf(outside.content)).toEqual({ type: 'web_fetch_tool_result_error', error_code: 'url_not_allowed' });
        expect(resultOf(subdomain.content)).toMatchObject({ type: 'web_fetch_result', url: 'https://docs.example.com/x' });
    });
});
