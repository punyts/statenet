import type { IncomingMessage, ServerResponse } from 'node:http';
import { SecretBox } from '../auth/secrets.js';
import { CallRefused } from '@punyts/stateui-app/core';
import { LEAVE_TTL_MS, LeavePages, leaveHostsOf } from './leave.js';
import { fixedTemplates } from './templates.js';

const stripe = { name: 'stripe', template: 'stripe' };
/** A template that leaves to a checkout host, as a template record says */
const templates = fixedTemplates([{ name: 'stripe', title: 'Stripe', summary: '', purposes: [], baseUrl: 'https://api.stripe.com', auth: { kind: 'none' }, endpoints: [], leaveHosts: ['checkout.stripe.com'], secret: '' }]);

function answer(): { response: ServerResponse; status: () => number; headers: () => Record<string, unknown> } {
    let status = 0;
    let headers: Record<string, unknown> = {};
    const response = {
        writeHead(code: number, given?: Record<string, unknown>) {
            status = code;
            headers = given ?? {};
            return response;
        },
        end() {
            return response;
        }
    };
    return { response: response as unknown as ServerResponse, status: () => status, headers: () => headers };
}

describe('LeavePages', () => {
    it("should seal a page on its template's host into a path that redirects to it", async () => {
        // Arrange
        const pages = new LeavePages(new SecretBox('a-test-secret-key-of-length'), templates);
        const path = await pages.pathFor('https://checkout.stripe.com/c/pay/cs_1#frag', stripe);
        const sent = answer();

        // Act
        const handled = await pages.route({} as IncomingMessage, sent.response, 'GET', path);

        // Assert
        expect(await leaveHostsOf(templates, stripe)).toEqual(['checkout.stripe.com']);
        expect(path).toMatch(/^\/leave\/[A-Za-z0-9._-]+$/);
        expect(path).not.toContain('cs_1');
        expect(handled).toBe(true);
        expect(sent.status()).toBe(303);
        expect(sent.headers()).toMatchObject({ Location: 'https://checkout.stripe.com/c/pay/cs_1#frag', 'Referrer-Policy': 'no-referrer' });
    });

    it("should refuse a page off the template's hosts, over http, with a user or a port, not a URL, or of a connection with no template", async () => {
        // Arrange
        const pages = new LeavePages(new SecretBox('a-test-secret-key-of-length'), templates);

        // Act
        const refused = await Promise.all(['https://stripe.com.evil.example/pay', 'https://dashboard.stripe.com/', 'https://evil.stripe.com/', 'http://checkout.stripe.com/pay', 'https://me:pw@checkout.stripe.com/', 'https://checkout.stripe.com:8443/', 'not a url', 42].map(async (target) => {
            try {
                await pages.pathFor(target, stripe);
                return false;
            } catch (error) {
                return error instanceof CallRefused;
            }
        }));

        const custom = await (async () => {
            try {
                await pages.pathFor('https://evil.example/', { name: 'mine' });
                return false;
            } catch (error) {
                return error instanceof CallRefused;
            }
        })();

        // Assert
        expect(refused).toEqual([true, true, true, true, true, true, true, true]);
        expect(custom).toBe(true);
    });

    it('should answer 410 to a tampered or expired path, 405 to a POST, and leave other paths alone', async () => {
        // Arrange
        let now = 1_000;
        const pages = new LeavePages(new SecretBox('a-test-secret-key-of-length'), templates, () => now);
        const path = await pages.pathFor('https://checkout.stripe.com/pay', stripe);
        const tampered = answer();
        const posted = answer();
        const expired = answer();

        // Act
        await pages.route({} as IncomingMessage, tampered.response, 'GET', `${path.slice(0, -2)}xx`);
        await pages.route({} as IncomingMessage, posted.response, 'POST', path);
        now += LEAVE_TTL_MS + 1;
        await pages.route({} as IncomingMessage, expired.response, 'GET', path);
        const other = await pages.route({} as IncomingMessage, answer().response, 'GET', '/hooks/h1');

        // Assert
        expect(tampered.status()).toBe(410);
        expect(posted.status()).toBe(405);
        expect(expired.status()).toBe(410);
        expect(other).toBe(false);
    });
});
