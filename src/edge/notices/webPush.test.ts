import { createPublicKey, verify } from 'node:crypto';
import { generateVapidKeys, isPushService, pushEndpointProblem, vapidAuthorization, vapidSigningKey } from './webPush.js';

describe('VAPID', () => {
    it('should sign a JWT for the endpoint\'s origin that the public key verifies', () => {
        // Arrange
        const keys = { ...generateVapidKeys(), subject: 'mailto:ops@example.test' };
        const key = vapidSigningKey(keys);

        // Act
        const header = vapidAuthorization('https://push.example.test/send/abc', keys, key, 1_000_000_000);

        // Assert
        const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? [];
        expect(k).toBe(keys.publicKey);
        const [head, claims, signature] = (token as string).split('.');
        expect(JSON.parse(Buffer.from(claims as string, 'base64url').toString())).toEqual({ aud: 'https://push.example.test', exp: 1_000_000 + 12 * 3600, sub: 'mailto:ops@example.test' });
        const point = Buffer.from(keys.publicKey, 'base64url');
        const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
        expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature as string, 'base64url'))).toBe(true);
    });

    it('should refuse keys that are not a P-256 pair and a subject that is not mailto: or https:', () => {
        // Arrange
        const keys = generateVapidKeys();

        // Act
        const short = () => vapidSigningKey({ ...keys, privateKey: 'abc', subject: 'mailto:ops@example.test' });
        const subject = () => vapidSigningKey({ ...keys, subject: 'ops@example.test' });

        // Assert
        expect(short).toThrow('P-256');
        expect(subject).toThrow('subject');
    });
});

describe('pushEndpointProblem', () => {
    it('should take a public https endpoint and refuse http and private addresses', () => {
        // Arrange
        const endpoints = ['https://fcm.googleapis.com/fcm/send/abc', 'http://fcm.googleapis.com/fcm/send/abc', 'https://127.0.0.1/send', 'https://10.0.0.5/send'];

        // Act
        const problems = endpoints.map((endpoint) => pushEndpointProblem(endpoint));

        // Assert
        expect(problems[0]).toBeUndefined();
        expect(problems.slice(1).every((problem) => typeof problem === 'string')).toBe(true);
    });
});

describe('isPushService', () => {
    it('should take only the browsers\' push services, and refuse other hosts, look-alikes, ports and http', () => {
        // Arrange
        const taken = ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://wns2-par02p.notify.windows.com/w/?token=abc', 'https://web.push.apple.com/abc'];
        const refused = ['https://victim.example.com/hook', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.services.mozilla.com/x', 'https://fcm.googleapis.com:8443/x', 'http://fcm.googleapis.com/x', 'https://user@fcm.googleapis.com/x', 'not a url'];

        // Act
        const answers = [...taken, ...refused].map((endpoint) => isPushService(endpoint));

        // Assert
        expect(answers).toEqual([...taken.map(() => true), ...refused.map(() => false)]);
        expect(pushEndpointProblem('https://victim.example.com/hook')).toBe('The endpoint is not a known push service.');
    });
});
