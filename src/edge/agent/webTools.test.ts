import { describeWebResult, hostOf, webErrorOf, webTools } from './webTools.js';
import { isWebDomain } from '../stores/orgs.js';

describe('webTools', () => {
    it('should give no web tools when off, web_fetch for fetch, both for search, and the basic versions to a model not in the table', () => {
        // Act
        const off = webTools('claude-opus-5-5', { mode: 'off' });
        const fetchOnly = webTools('claude-sonnet-5-5', { mode: 'fetch' });
        const unknown = webTools('claude-unknown-1', { mode: 'search', domains: ['docs.example.com'] });

        // Assert
        expect(off).toEqual([]);
        expect(fetchOnly).toEqual([{ type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 5, max_content_tokens: 20_000 }]);
        expect(unknown).toEqual([
            { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 5, max_content_tokens: 20_000, allowed_domains: ['docs.example.com'] },
            { type: 'web_search_20250305', name: 'web_search', max_uses: 3, allowed_domains: ['docs.example.com'] }
        ]);
    });

    it("should take only a URL's host, and read a web result's error code or its count", () => {
        // Act
        const hosts = [hostOf('https://docs.example.com/private/path?q=words'), hostOf('not a url'), hostOf(42)];
        const outcomes = [
            describeWebResult({ type: 'web_fetch_tool_result_error', error_code: 'url_not_accessible' }),
            describeWebResult([{ type: 'web_search_result' }]),
            describeWebResult({ type: 'web_fetch_result' })
        ];

        // Assert
        expect(hosts).toEqual(['docs.example.com', undefined, undefined]);
        expect(outcomes).toEqual(['url_not_accessible', '1 result', 'done']);
        expect(webErrorOf({ type: 'web_search_tool_result_error' })).toBe('error');
        expect(webErrorOf([])).toBeUndefined();
    });

    it('should take a public host name for an org site and refuse a scheme, a path, an IP address or a local name', () => {
        // Act
        const taken = ['docs.example.com', 'example.org', 'a-b.example.co.uk', 'xn--80ak6aa92e.xn--p1ai', 'shop.xn--fiqs8s'].map(isWebDomain);
        const refused = ['https://example.com', 'example.com/path', '10.0.0.1', 'localhost', 'printer.local', 'db.internal', 'app.localhost', 'Example.com', '*.example.com', 'example'].map(isWebDomain);

        // Assert
        expect(taken).toEqual([true, true, true, true, true]);
        expect(refused.every((ok) => !ok)).toBe(true);
    });
});
