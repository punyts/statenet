import { checkUrl, vapidAuthorization, vapidPrivateJwk } from '@punyts/stateui-app/core';
import type { AddressRules, VapidKeys } from '@punyts/stateui-app/core';
import { edgeCrypto } from '../hardip/crypto/index.js';
import { pinnedTransport } from '../hardip/http/transport.js';
import type { PushSubscriptionRecord } from './NoticeStore.js';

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

/**
 * Sends pushes with the server's VAPID keys, each signed by the crypto primitive, through the http primitive's pinned
 * transport (no private addresses, a timeout). Throws when the keys are not a P-256 pair with a contact
 */
export function webPushSender(keys: VapidKeys, options: AddressRules = {}): PushSender {
    vapidPrivateJwk(keys);
    const crypto = edgeCrypto();
    const transport = pinnedTransport(options);
    return async (subscription) => {
        // a subscription kept before the list of push services changed is dropped rather than called
        if (!isPushService(subscription.endpoint)) return 'gone';
        try {
            const answer = await transport.send({ method: 'POST', url: subscription.endpoint, headers: { Authorization: await vapidAuthorization(crypto, subscription.endpoint, keys), TTL: '86400', Urgency: 'normal', 'Content-Length': '0' } });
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
