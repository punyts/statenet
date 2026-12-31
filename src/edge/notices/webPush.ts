import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { checkUrl } from '@punyts/stateui-app/core';
import { pinnedTransport } from '../hardip/http/transport.js';
import type { AddressRules } from '@punyts/stateui-app/core';
import type { PushSubscriptionRecord } from './NoticeStore.js';

/**
 * The server's VAPID keys (RFC 8292): the public key as browsers take it (the uncompressed P-256 point, base64url) and
 * the private scalar (base64url), with the contact the push services may reach (`mailto:` or `https:`)
 */
export interface VapidKeys {
    readonly publicKey: string;
    readonly privateKey: string;
    readonly subject: string;
}

const B64URL = /^[A-Za-z0-9_-]+$/;

/** A new VAPID key pair, as `statenet-server vapid-keys` prints it */
export function generateVapidKeys(): { readonly publicKey: string; readonly privateKey: string } {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = privateKey.export({ format: 'jwk' });
    const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x as string, 'base64url'), Buffer.from(jwk.y as string, 'base64url')]);
    return { publicKey: point.toString('base64url'), privateKey: jwk.d as string };
}

/** The private key of VAPID keys; throws when they are not a P-256 key pair */
export function vapidSigningKey(keys: VapidKeys): KeyObject {
    if (!B64URL.test(keys.publicKey) || !B64URL.test(keys.privateKey)) throw new Error('The VAPID keys are not base64url');
    const point = Buffer.from(keys.publicKey, 'base64url');
    const scalar = Buffer.from(keys.privateKey, 'base64url');
    if (point.length !== 65 || point[0] !== 4 || scalar.length !== 32) throw new Error('The VAPID keys are not a P-256 key pair');
    if (!/^(mailto:|https:)/.test(keys.subject)) throw new Error('The VAPID subject is a mailto: or https: address');
    return createPrivateKey({
        format: 'jwk',
        key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'), d: keys.privateKey }
    });
}

/** The `Authorization` header of a push to `endpoint`: a VAPID JWT for its origin, valid for 12 hours */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, key: KeyObject, now = Date.now()): string {
    const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })}`;
    const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return `vapid t=${unsigned}.${signature}, k=${keys.publicKey}`;
}

/** What a push did: `gone` when the push service no longer knows the subscription (drop it) */
export type PushOutcome = 'sent' | 'gone' | 'failed';

/**
 * Sends a push with no payload: the service worker (`NOTICE_WORKER_JS`) asks the server for the person's latest notice
 * when it wakes, so no notice text passes through the push service
 */
export type PushSender = (subscription: PushSubscriptionRecord) => Promise<PushOutcome>;

/** Whether an endpoint is one a push may go to: https on the public internet */
export function pushEndpointProblem(endpoint: string, options: AddressRules = {}): string | undefined {
    if (endpoint.length > 1000) return 'The endpoint is too long.';
    if (!isPushService(endpoint)) return 'The endpoint is not a known push service.';
    try {
        checkUrl(endpoint, options);
        return undefined;
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
}

/**
 * The browsers' push services: exact hosts, and the domains whose subdomains are theirs. Only these take pushes, so a
 * subscription cannot turn the server's pushes on another address
 */
export const PUSH_SERVICE_HOSTS: readonly string[] = ['fcm.googleapis.com', 'web.push.apple.com'];
export const PUSH_SERVICE_DOMAINS: readonly string[] = ['push.services.mozilla.com', 'notify.windows.com'];

/** Whether an endpoint is https on a known push service, without a port or credentials */
export function isPushService(endpoint: string): boolean {
    let url: URL;
    try {
        url = new URL(endpoint);
    } catch {
        return false;
    }
    if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return false;
    const host = url.hostname.toLowerCase();
    return PUSH_SERVICE_HOSTS.includes(host) || PUSH_SERVICE_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}

/** Sends pushes with the server's VAPID keys through the http primitive's pinned transport (no private addresses, a timeout) */
export function webPushSender(keys: VapidKeys, options: AddressRules = {}): PushSender {
    const key = vapidSigningKey(keys);
    const transport = pinnedTransport(options);
    return async (subscription) => {
        // a subscription kept before the list of push services changed is dropped rather than called
        if (!isPushService(subscription.endpoint)) return 'gone';
        try {
            const answer = await transport.send({ method: 'POST', url: subscription.endpoint, headers: { Authorization: vapidAuthorization(subscription.endpoint, keys, key), TTL: '86400', Urgency: 'normal', 'Content-Length': '0' } });
            if (answer.status === 404 || answer.status === 410) return 'gone';
            return answer.status >= 200 && answer.status < 300 ? 'sent' : 'failed';
        } catch {
            return 'failed';
        }
    };
}

/**
 * The service worker the edge serves at `/notices-worker.js`. A push carries nothing: the worker asks
 * `/notices/latest` (with the person's cookies) for their newest unread notice and shows it; a press opens its link
 */
export const NOTICE_WORKER_JS = String.raw`self.addEventListener('push', (event) => {
    event.waitUntil(
        fetch('/notices/latest', { credentials: 'include', headers: { Accept: 'application/json' } })
            .then((response) => (response.ok ? response.json() : {}))
            .catch(() => ({}))
            .then((latest) => self.registration.showNotification(typeof latest.title === 'string' ? latest.title : 'New notice', {
                body: typeof latest.body === 'string' ? latest.body : '',
                tag: 'notice',
                data: { href: typeof latest.href === 'string' && latest.href.startsWith('/') ? latest.href : '/' }
            }))
    );
});
self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const href = event.notification.data && event.notification.data.href ? event.notification.data.href : '/';
    event.waitUntil(self.clients.openWindow(href));
});
`;
