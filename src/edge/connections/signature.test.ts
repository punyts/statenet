import { createHmac } from 'node:crypto';
import type { HookCheck } from '../stores/connections.js';
import { passes, urlFormText } from './signature.js';
import type { InboundRequest } from './signature.js';

const now = new Date('2026-12-29T10:00:00Z');
const seconds = Math.floor(now.getTime() / 1000);
const json = Buffer.from('{"id":"evt_1","type":"checkout.session.completed"}');
const inbound = (headers: Record<string, string>, body: Buffer = json, url = 'https://edge.example/hooks/h1'): InboundRequest => ({ method: 'POST', url, headers, body });
const hmac = (algorithm: string, secret: string, text: Buffer | string, encoding: 'hex' | 'base64' = 'hex'): string => createHmac(algorithm, secret).update(text).digest(encoding);

/** The four providers' schemes, each only data */
const STRIPE: HookCheck = { kind: 'hmac', header: 'Stripe-Signature', algorithm: 'sha256', encoding: 'hex', signs: 'timestamp-body', pairs: { timestamp: 't', signature: 'v1' } };
const TWILIO: HookCheck = { kind: 'hmac', header: 'X-Twilio-Signature', algorithm: 'sha1', encoding: 'base64', signs: 'url-form' };
const GITHUB: HookCheck = { kind: 'hmac', header: 'X-Hub-Signature-256', algorithm: 'sha256', encoding: 'hex', prefix: 'sha256=' };
const SLACK: HookCheck = { kind: 'hmac', header: 'X-Slack-Signature', algorithm: 'sha256', encoding: 'hex', signs: 'timestamp-body', prefix: 'v0=', timestampHeader: 'X-Slack-Request-Timestamp', base: 'v0:{timestamp}:{body}', window: 300 };

describe('signature schemes as data', () => {
    it('should pass a Stripe-style timestamped signature, a rotated one, and refuse a wrong secret or a replay outside the window', () => {
        // Arrange
        const signed = `t=${seconds},v1=${hmac('sha256', 'whsec_a', `${seconds}.${json.toString()}`)}`;
        const late = seconds - 301;
        const replayed = `t=${late},v1=${hmac('sha256', 'whsec_a', `${late}.${json.toString()}`)}`;

        // Act
        const good = passes(STRIPE, inbound({ 'stripe-signature': signed }), 'whsec_a', now);
        const rotated = passes(STRIPE, inbound({ 'stripe-signature': `t=${seconds},v1=${'0'.repeat(64)},${signed.split(',')[1]}` }), 'whsec_a', now);
        const wrongSecret = passes(STRIPE, inbound({ 'stripe-signature': signed }), 'whsec_b', now);
        const replay = passes(STRIPE, inbound({ 'stripe-signature': replayed }), 'whsec_a', now);
        const noTimestamp = passes(STRIPE, inbound({ 'stripe-signature': signed.split(',')[1] as string }), 'whsec_a', now);

        // Assert
        expect([good, rotated, wrongSecret, replay, noTimestamp]).toEqual([true, true, false, false, false]);
    });

    it('should pass a Twilio-style signature of the URL and the sorted form, and refuse a changed field or URL', () => {
        // Arrange
        const form = Buffer.from('To=%2B15550002&From=%2B15550001&Body=hello+there');
        const url = 'https://edge.example/hooks/h1?x=1';
        const signature = hmac('sha1', 'auth-token', `${url}Bodyhello thereFrom+15550001To+15550002`, 'base64');

        // Act
        const text = urlFormText(url, form);
        const good = passes(TWILIO, inbound({ 'x-twilio-signature': signature }, form, url), 'auth-token', now);
        const changed = passes(TWILIO, inbound({ 'x-twilio-signature': signature }, Buffer.from('To=%2B15550002&From=%2B15550009&Body=hello+there'), url), 'auth-token', now);
        const otherUrl = passes(TWILIO, inbound({ 'x-twilio-signature': signature }, form, 'https://edge.example/hooks/h2?x=1'), 'auth-token', now);

        // Assert
        expect(text).toBe(`${url}Bodyhello thereFrom+15550001To+15550002`);
        expect([good, changed, otherUrl]).toEqual([true, false, false]);
    });

    it('should pass a GitHub-style prefixed signature of the raw body and refuse one without the prefix', () => {
        // Arrange
        const signature = hmac('sha256', 'gh-secret', json);

        // Act
        const good = passes(GITHUB, inbound({ 'x-hub-signature-256': `sha256=${signature}` }), 'gh-secret', now);
        const bare = passes(GITHUB, inbound({ 'x-hub-signature-256': signature }), 'gh-secret', now);
        const noSecret = passes(GITHUB, inbound({ 'x-hub-signature-256': `sha256=${signature}` }), undefined, now);

        // Assert
        expect([good, bare, noSecret]).toEqual([true, false, false]);
    });

    it('should pass a Slack-style signature of its base text with the timestamp header, and refuse a replay outside the window', () => {
        // Arrange
        const form = Buffer.from('command=%2Fweather&text=94070');
        const sign = (at: number): string => `v0=${hmac('sha256', 'slack-secret', `v0:${at}:${form.toString()}`)}`;
        const old = seconds - 600;

        // Act
        const good = passes(SLACK, inbound({ 'x-slack-signature': sign(seconds), 'x-slack-request-timestamp': String(seconds) }, form), 'slack-secret', now);
        const replay = passes(SLACK, inbound({ 'x-slack-signature': sign(old), 'x-slack-request-timestamp': String(old) }, form), 'slack-secret', now);
        const shifted = passes(SLACK, inbound({ 'x-slack-signature': sign(seconds), 'x-slack-request-timestamp': String(seconds + 1) }, form), 'slack-secret', now);

        // Assert
        expect([good, replay, shifted]).toEqual([true, false, false]);
    });

    it('should pass a token in constant time and refuse another', () => {
        // Arrange
        const check: HookCheck = { kind: 'token', header: 'X-Token' };

        // Act
        const good = passes(check, inbound({ 'x-token': 'abc' }), 'abc', now);
        const bad = passes(check, inbound({ 'x-token': 'abd' }), 'abc', now);

        // Assert
        expect([good, bad]).toEqual([true, false]);
    });
});
