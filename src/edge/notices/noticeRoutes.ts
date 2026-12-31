import type { IncomingMessage, ServerResponse } from 'node:http';
import type { User } from '../accounts/identity.js';
import type { AddressRules } from '@punyts/stateui-app/core';
import type { EdgeNotices } from './EdgeNotices.js';
import type { NoticePreferences } from './NoticeStore.js';
import { NOTICE_WORKER_JS, pushEndpointProblem } from './webPush.js';

export interface NoticeRouteContext {
    /** Absent when the server keeps no notices: every route answers 404 */
    readonly notices?: EdgeNotices;
    /** The VAPID public key the browser subscribes with; absent when the server sends no push */
    readonly vapidPublicKey?: string;
    readonly guard?: AddressRules;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    readonly readJson: (request: IncomingMessage) => Promise<unknown>;
    readonly wantsJson: (request: IncomingMessage) => boolean;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly redirect: (response: ServerResponse, location: string) => void;
}

/** The service worker's path; served at the root so it may show notifications for every page */
export const NOTICE_WORKER_PATH = '/notices-worker.js';

const NOTICE_ID = /^\/notices\/([A-Za-z0-9_-]{1,64})$/;
const SUBSCRIPTION_KEY = /^[A-Za-z0-9_=-]{8,200}$/;
const MAX_IDS = 500;

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** The preferences a body names, over the current ones; undefined when a named one is not a boolean */
export function preferencesOf(body: unknown, current: NoticePreferences): NoticePreferences | undefined {
    if (!isObject(body)) return undefined;
    const next = { ...current };
    for (const key of ['emailNotices', 'pushNotices', 'dailyDigest'] as const) {
        const value = body[key];
        if (value === undefined) continue;
        if (typeof value !== 'boolean') return undefined;
        next[key] = value;
    }
    return next;
}

/**
 * The notice routes: `GET /notices` (the person's notices, unread count, badges, preferences and the push key),
 * `GET /notices/latest` (the newest, for the service worker), `GET|POST /notices/<id>` (marks it read, writes its
 * state into the person's instance and goes to its page, `{ next }` for JSON), `POST /notices/read` (`{ ids? }`, all
 * when absent), `POST /notices/preferences`, `POST /notices/push` (a browser's push subscription, `off: true` removes
 * it) and the service worker at `/notices-worker.js`. Answers true when it handled the request
 */
export function noticeRoutes(context: NoticeRouteContext) {
    const { notices, sendJson } = context;

    const person = async (request: IncomingMessage, response: ServerResponse): Promise<string | undefined> => {
        const session = await context.signedIn(request);
        if (session === undefined) {
            sendJson(response, 401, { message: 'Sign in first.' });
            return undefined;
        }
        return session.user.id;
    };

    const body = async (request: IncomingMessage, response: ServerResponse): Promise<Record<string, unknown> | undefined> => {
        let value: unknown;
        try {
            value = await context.readJson(request);
        } catch {
            value = undefined;
        }
        if (isObject(value)) return value;
        sendJson(response, 400, { message: 'Send a JSON object.' });
        return undefined;
    };

    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        if (path === NOTICE_WORKER_PATH && method === 'GET') {
            if (notices === undefined || context.vapidPublicKey === undefined) return false;
            response.writeHead(200, {
                'Content-Type': 'text/javascript; charset=utf-8',
                'Cache-Control': 'no-cache',
                'Service-Worker-Allowed': '/',
            });
            response.end(NOTICE_WORKER_JS);
            return true;
        }
        if (path !== '/notices' && !path.startsWith('/notices/')) return false;
        if (notices === undefined) return false;

        if (path === '/notices' && method === 'GET') {
            const userId = await person(request, response);
            if (userId === undefined) return true;
            const [list, unread, badges, preferences] = await Promise.all([
                notices.list(userId), notices.unread(userId), notices.badges(userId), notices.preferences(userId),
            ]);
            sendJson(response, 200, {
                notices: list, unread, preferences,
                badges: badges.map((badge) => ({ workspaceId: badge.workspaceId, appId: badge.appId, count: badge.count })),
                ...(context.vapidPublicKey !== undefined && { push: { key: context.vapidPublicKey, worker: NOTICE_WORKER_PATH } }),
            });
            return true;
        }
        if (path === '/notices/latest' && method === 'GET') {
            const userId = await person(request, response);
            if (userId === undefined) return true;
            const latest = await notices.latest(userId);
            sendJson(response, 200, latest === undefined ? {} : { title: latest.title, body: latest.body, app: latest.app, href: latest.href });
            return true;
        }
        if (path === '/notices/read' && method === 'POST') {
            const userId = await person(request, response);
            if (userId === undefined) return true;
            const read = await body(request, response);
            if (read === undefined) return true;
            const ids = read['ids'];
            if (ids !== undefined && (!Array.isArray(ids) || ids.length > MAX_IDS || !ids.every((id) => typeof id === 'string'))) {
                sendJson(response, 400, { message: 'ids is a list of notice ids.' });
                return true;
            }
            const marked = await notices.markRead(userId, ids as string[] | undefined);
            sendJson(response, 200, { marked, unread: await notices.unread(userId) });
            return true;
        }
        if (path === '/notices/preferences' && method === 'POST') {
            const userId = await person(request, response);
            if (userId === undefined) return true;
            const sent = await body(request, response);
            if (sent === undefined) return true;
            const next = preferencesOf(sent, await notices.preferences(userId));
            if (next === undefined) {
                sendJson(response, 400, { message: 'emailNotices, pushNotices and dailyDigest are true or false.' });
                return true;
            }
            await notices.setPreferences(userId, next);
            sendJson(response, 200, { preferences: next });
            return true;
        }
        if (path === '/notices/push' && method === 'POST') {
            const userId = await person(request, response);
            if (userId === undefined) return true;
            if (context.vapidPublicKey === undefined) {
                sendJson(response, 404, { message: 'This server sends no push notifications.' });
                return true;
            }
            const sent = await body(request, response);
            if (sent === undefined) return true;
            const endpoint = sent['endpoint'];
            if (typeof endpoint !== 'string' || pushEndpointProblem(endpoint, context.guard) !== undefined) {
                sendJson(response, 400, { message: 'The push endpoint is not a public https address.' });
                return true;
            }
            if (sent['off'] === true) {
                await notices.unsubscribe(userId, endpoint);
                sendJson(response, 200, { subscribed: false });
                return true;
            }
            const keys = sent['keys'];
            const p256dh = isObject(keys) ? keys['p256dh'] : undefined;
            const auth = isObject(keys) ? keys['auth'] : undefined;
            if (typeof p256dh !== 'string' || typeof auth !== 'string' || !SUBSCRIPTION_KEY.test(p256dh) || !SUBSCRIPTION_KEY.test(auth)) {
                sendJson(response, 400, { message: 'The subscription needs its keys p256dh and auth.' });
                return true;
            }
            await notices.subscribe(userId, { endpoint, p256dh, auth });
            sendJson(response, 200, { subscribed: true });
            return true;
        }
        const opened = NOTICE_ID.exec(path);
        if (opened !== null && (method === 'GET' || method === 'POST')) {
            const session = await context.signedIn(request);
            if (session === undefined) {
                if (method === 'GET' && !context.wantsJson(request)) context.redirect(response, `/signin?next=${encodeURIComponent(path)}`);
                else sendJson(response, 401, { message: 'Sign in first.' });
                return true;
            }
            const href = await notices.open(session.user.id, opened[1] as string);
            if (href === undefined) {
                sendJson(response, 404, { message: 'No such notice.' });
                return true;
            }
            if (method === 'POST' || context.wantsJson(request)) sendJson(response, 200, { next: href });
            else context.redirect(response, href);
            return true;
        }
        return false;
    };
}
