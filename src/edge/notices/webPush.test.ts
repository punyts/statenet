import { generateVapidKeys } from '@punyts/stateui-app/core';
import { edgeCrypto } from '../hardip/crypto/index.js';
import { isPushService, pushEndpointProblem, webPushSender } from './webPush.js';

describe('webPushSender', () => {
    it('should refuse VAPID keys that are not a P-256 pair or a subject that is not mailto: or https:', async () => {
        // Arrange
        const keys = await generateVapidKeys(edgeCrypto());

        // Act
        const good = () => webPushSender({ ...keys, subject: 'mailto:ops@example.test' });
        const short = () => webPushSender({ ...keys, privateKey: 'abc', subject: 'mailto:ops@example.test' });
        const subject = () => webPushSender({ ...keys, subject: 'ops@example.test' });

        // Assert
        expect(good).not.toThrow();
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
