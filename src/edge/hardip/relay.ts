import type { IncomingMessage, ServerResponse } from 'node:http';
import { CallRefused } from '@punyts/stateui-app/core';
import type { JsonValue, LogicEffectAnswer } from '@punyts/stateui-app/core';
import { callsOf } from '../inspector/viewInfo.js';

/** Who a relayed call runs for: the app's workspace, the app, the person signed in, and a signal that stops it */
export interface RelayCall {
    readonly workspaceId: string;
    readonly appId: string;
    readonly person: string;
    readonly signal: AbortSignal;
    /** The app's assembled document, as the edge holds it: what its logic names */
    readonly document: () => Promise<Record<string, unknown>>;
}

/** The edge's primitive as the relay runs it: its own rights, limits, secrets and logging, as for an edge call */
export type RelayedPrimitive = (request: JsonValue, call: RelayCall) => Promise<LogicEffectAnswer>;

/**
 * The relay's `http`, bound to the app: a request runs only when its connection and endpoint are a pair the app's
 * client-lane logic names (an `http` effect with `runs: "client"`, its request written in the document: `callsOf`);
 * any other is refused with `SUI-HTTP-UNBOUND` before `run` sees it. The params stay the caller's
 */
export function boundHttp(run: RelayedPrimitive): RelayedPrimitive {
    return async (request, call) => {
        const asked = (request ?? {}) as { connection?: unknown; endpoint?: unknown };
        if (typeof asked.connection !== 'string' || typeof asked.endpoint !== 'string') throw new CallRefused('SUI-HTTP-REQUEST', { reason: 'an http request names a connection and an endpoint: { connection, endpoint, params }' });
        const named = callsOf(await call.document(), 'client').some((each) => each.connection === asked.connection && each.endpoint === asked.endpoint);
        if (!named) throw new CallRefused('SUI-HTTP-UNBOUND', { target: asked.connection.slice(0, 80), name: asked.endpoint.slice(0, 80) });
        return run(request, call);
    };
}

/** The hard IP primitives the relay runs, by name (only `http`, bound to the app: `boundHttp`) */
export class HardIpRelay {
    private readonly primitives = new Map<string, RelayedPrimitive>();

    /** Registers a primitive under its name; a name registered twice is an error */
    register(name: string, run: RelayedPrimitive): void {
        if (this.primitives.has(name)) throw new Error(`The primitive ${name} is registered already`);
        this.primitives.set(name, run);
    }

    /** The names registered */
    names(): string[] {
        return [...this.primitives.keys()];
    }

    /** Runs a registered primitive; undefined when none has the name */
    run(name: string, request: JsonValue, call: RelayCall): Promise<LogicEffectAnswer> | undefined {
        return this.primitives.get(name)?.(request, call);
    }
}

/** Where the relay route finds the person and their place in an app */
export interface RelayRouteContext {
    readonly relay: HardIpRelay;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: { readonly id: string } } | undefined>;
    /** The app's workspace, whether the person may use it and its document; undefined when they cannot reach it */
    readonly reach: (userId: string, appId: string) => Promise<{ readonly workspaceId: string; readonly use: boolean; readonly document: () => Promise<Record<string, unknown>> } | undefined>;
    readonly readJson: (request: IncomingMessage) => Promise<unknown>;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly report: (message: string, fields: Record<string, unknown>) => void;
}

/**
 * The relay route, `POST /apps/<app>/hardip` with `{ primitive, request }`: the browser's calls of the hard IP
 * primitives, run on the edge for the person signed in, in the app's workspace, only when they may use the app. The
 * answer is the primitive's (200), or `{ message }`: 401 signed out, 404 an app they cannot reach, 403 one they may
 * not use, 400 a primitive not registered or a call the primitive refused. Each call is reported with its primitive,
 * workspace, app, status and time, never its request or answer
 */
export function relayRoute(context: RelayRouteContext) {
    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        const match = /^\/apps\/([^/]+)\/hardip$/.exec(path);
        if (match === null || method !== 'POST') return false;
        const appId = decodeURIComponent(match[1] as string);
        const who = await context.signedIn(request);
        if (who === undefined) {
            context.sendJson(response, 401, { message: 'Sign in first.' });
            return true;
        }
        const place = await context.reach(who.user.id, appId);
        if (place === undefined) {
            context.sendJson(response, 404, { message: 'No app with this id.' });
            return true;
        }
        if (!place.use) {
            context.sendJson(response, 403, { message: 'Your access to this app does not include using it.' });
            return true;
        }
        const body = (await context.readJson(request)) as { primitive?: unknown; request?: unknown } | undefined;
        const primitive = typeof body?.primitive === 'string' ? body.primitive : '';
        const started = Date.now();
        const stop = new AbortController();
        response.on('close', () => {
            if (!response.writableFinished) stop.abort();
        });
        let status = 200;
        try {
            const running = context.relay.run(primitive, (body?.request ?? null) as JsonValue, { workspaceId: place.workspaceId, appId, person: who.user.id, signal: stop.signal, document: place.document });
            if (running === undefined) {
                status = 400;
                context.sendJson(response, 400, { message: 'The edge relays no such primitive.' });
                return true;
            }
            context.sendJson(response, 200, await running);
        } catch (error) {
            status = error instanceof CallRefused ? 400 : 500;
            context.sendJson(response, status, error instanceof CallRefused ? error.shown() : { message: 'The call failed.' });
        } finally {
            context.report('Relayed call', { primitive: primitive.slice(0, 40), workspace: place.workspaceId, app: appId, status, ms: Date.now() - started });
        }
        return true;
    };
}
