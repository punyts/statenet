import { createHmac } from 'node:crypto';
import type { Hook } from '../stores/connections.js';
import { bodyValue, deliveredRecords, deliveryKey, passes } from './hooks.js';
import type { HookVerifier, InboundRequest } from './hooks.js';

const body = Buffer.from('{"id":"o1","amount":12}');
const request = (headers: Record<string, string>): InboundRequest => ({ method: 'POST', url: '/hooks/h1', headers, body });
const none = new Map<string, HookVerifier>();

describe('hooks', () => {
    it('should pass an HMAC signature over the raw body, with a prefix, and refuse a wrong one', async () => {
        // Arrange
        const signature = createHmac('sha256', 'shh').update(body).digest('hex');
        const check = { kind: 'hmac', header: 'X-Signature', algorithm: 'sha256', encoding: 'hex', prefix: 'sha256=' } as const;

        // Act
        const good = await passes(check, request({ 'x-signature': `sha256=${signature}` }), 'shh', none);
        const wrongKey = await passes(check, request({ 'x-signature': `sha256=${createHmac('sha256', 'other').update(body).digest('hex')}` }), 'shh', none);
        const noSecret = await passes(check, request({ 'x-signature': `sha256=${signature}` }), undefined, none);
        const missing = await passes(check, request({}), 'shh', none);

        // Assert
        expect(good).toBe(true);
        expect(wrongKey).toBe(false);
        expect(noSecret).toBe(false);
        expect(missing).toBe(false);
    });

    it('should pass a base64 HMAC and a token, and ask a named adapter', async () => {
        // Arrange
        const base64 = createHmac('sha512', 'k').update(body).digest('base64');
        const adapter: HookVerifier = { name: 'acme', verify: async (inbound, secret) => inbound.headers['x-acme'] === secret };

        // Act
        const hmac = await passes({ kind: 'hmac', header: 'Sig', algorithm: 'sha512', encoding: 'base64' }, request({ sig: base64 }), 'k', none);
        const token = await passes({ kind: 'token', header: 'X-Token' }, request({ 'x-token': 'abc' }), 'abc', none);
        const badToken = await passes({ kind: 'token', header: 'X-Token' }, request({ 'x-token': 'abd' }), 'abc', none);
        const adapted = await passes({ kind: 'adapter', adapter: 'acme' }, request({ 'x-acme': 's' }), 's', new Map([['acme', adapter]]));
        const unknown = await passes({ kind: 'adapter', adapter: 'nope' }, request({ 'x-acme': 's' }), 's', none);

        // Assert
        expect([hmac, token, badToken, adapted, unknown]).toEqual([true, true, false, true, false]);
    });

    it('should map delivered records with a key expression, and key them by the delivery without one', () => {
        // Arrange
        const hook: Hook = {
            id: 'h1',
            name: 'orders',
            check: { kind: 'token', header: 'X-Token' },
            deliver: { kind: 'dataset', dataset: 'orders', records: 'items', map: { total: '$.amount * 2' }, key: "'o' + $.id" },
            secretSet: true
        };
        const unkeyed: Hook = { ...hook, deliver: { kind: 'dataset', dataset: 'orders' } };

        // Act
        const keyed = deliveredRecords(hook, '7', { items: [{ id: 1, amount: 2 }, { id: 2, amount: 5 }] });
        const plain = deliveredRecords(unkeyed, '7', { id: 1 });

        // Assert
        expect(keyed).toEqual({ o1: { total: 4 }, o2: { total: 10 } });
        expect(plain).toEqual({ d7: { id: 1 } });
    });

    it('should read a JSON, form or text body as a value', () => {
        // Act
        const json = bodyValue('application/json', Buffer.from('{"a":1}'));
        const form = bodyValue('application/x-www-form-urlencoded', Buffer.from('a=1&b=two'));
        const text = bodyValue('text/plain', Buffer.from('hello'));

        // Assert
        expect(json).toEqual({ a: 1 });
        expect(form).toEqual({ a: '1', b: 'two' });
        expect(text).toEqual({ text: 'hello' });
    });

    it('should key a request by a provider delivery id, else by the hash of its body', () => {
        // Arrange
        const other = Buffer.from('{"id":"o2"}');

        // Act
        const github = deliveryKey({ 'x-github-delivery': 'abc-1' }, body);
        const sameId = deliveryKey({ 'x-github-delivery': 'abc-1' }, other);
        const hashed = deliveryKey({}, body);
        const again = deliveryKey({ 'content-type': 'application/json' }, body);
        const differs = deliveryKey({}, other);

        // Assert
        expect(github).toBe('id:abc-1');
        expect(sameId).toBe(github);
        expect(hashed).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(again).toBe(hashed);
        expect(differs).not.toBe(hashed);
    });
});
