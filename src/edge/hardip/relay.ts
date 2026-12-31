import type { IncomingMessage, ServerResponse } from 'node:http';
import { CallRefused } from '@punyts/stateui-app/core';
import type { JsonValue, LogicEffectAnswer } from '@punyts/stateui-app/core';

/** Who a relayed call runs for: the app's workspace, the app, the person signed in, and a signal that stops it */
export interface RelayCall {
    readonly workspaceId: string;
    readonly appId: string;
    readonly person: string;
    readonly signal: AbortSignal;
}

/** The edge's primitive as the relay runs it: its own rights, limits, secrets and logging, as for an edge call */
export type RelayedPrimitive = (request: JsonValue, call: RelayCall) => Promise<LogicEffectAnswer>;

/** The hard IP primitives the relay runs, by name (`http`, and the others as they register) */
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
    /** The app's workspace and whether the person may use it; undefined when they cannot reach it */
    readonly reach: (userId: string, appId: string) => Promise<{ readonly workspaceId: string; readonly use: boolean } | undefined>;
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
            const running = context.relay.run(primitive, (body?.request ?? null) as JsonValue, { workspaceId: place.workspaceId, appId, person: who.user.id, signal: stop.signal });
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
