import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connection } from '../stores/connections.js';
import { CallRefused } from '@punyts/stateui-app/core';
import type { TemplateSource } from './templates.js';

/** How long a leave path works after the call that made it */
export const LEAVE_TTL_MS = 60 * 60_000;
/** The longest provider page a leave path holds */
const MAX_LEAVE_URL = 2048;

/** What seals and opens a leave path's target: the server's `SecretBox` */
export interface LeaveSeal {
    seal(plain: string): string;
    open(sealed: string): string;
}

/**
 * The hosts a connection's `leave` may send a person to: its template's `leaveHosts`, from the library's templates
 * (the server's seed, which no workspace writes); none for a connection of no template
 */
export async function leaveHostsOf(templates: Pick<TemplateSource, 'named'>, connection: Pick<Connection, 'template'>): Promise<readonly string[]> {
    return connection.template === undefined ? [] : ((await templates.named(connection.template))?.leaveHosts ?? []);
}

/**
 * The pages of a provider a person is sent to (a hosted checkout), by an endpoint's `leave`: an app's page never leaves
 * its origin, so the http effect answers a path of the server, `/leave/<sealed>`, and `GET` of it redirects to the
 * provider's page. The sealed target is an https URL on a host its template names (`leaveHosts`: Stripe's checkout), sealed
 * with the server's key and good for `LEAVE_TTL_MS`: an app, or a connection someone made, cannot send a person anywhere else
 */
export class LeavePages {
    constructor(
        private readonly box: LeaveSeal,
        private readonly templates: Pick<TemplateSource, 'named'>,
        private readonly now: () => number = () => Date.now()
    ) {}

    /** The path of the server that sends a person to `target`, a page the connection's provider answered; refused for any other */
    async pathFor(target: unknown, connection: Pick<Connection, 'name' | 'template'>): Promise<string> {
        if (typeof target !== 'string' || target.length > MAX_LEAVE_URL) throw new CallRefused('SUI-HTTP-LEAVE', { name: connection.name, reason: 'it has no page to send the person to' });
        let url: URL;
        try {
            url = new URL(target);
        } catch {
            throw new CallRefused('SUI-HTTP-LEAVE', { name: connection.name, reason: 'it has no page to send the person to' });
        }
        const hosts = await leaveHostsOf(this.templates, connection);
        if (hosts.length === 0) throw new CallRefused('SUI-HTTP-LEAVE', { name: connection.name, reason: "only a template's connection, such as stripe, sends a person to another site" });
        if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '' || !hosts.includes(url.hostname.toLowerCase())) {
            throw new CallRefused('SUI-HTTP-LEAVE', { name: connection.name, reason: `its page is not an https page of ${hosts.join(' or ')}` });
        }
        return `/leave/${this.box.seal(JSON.stringify({ u: url.href, e: this.now() + LEAVE_TTL_MS }))}`;
    }

    /** `GET /leave/<sealed>`: a redirect (303) to the provider's page; 410 when it is spoiled or too old */
    route = async (_request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        const match = /^\/leave\/([A-Za-z0-9._-]{1,4096})$/.exec(path);
        if (match === null) return false;
        if (method !== 'GET') {
            response.writeHead(405, { Allow: 'GET' }).end();
            return true;
        }
        const target = this.opened(match[1] as string);
        if (target === undefined) {
            response.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('This link has expired. Go back to the app and try again.');
            return true;
        }
        response.writeHead(303, { Location: target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).end();
        return true;
    };

    private opened(sealed: string): string | undefined {
        try {
            const { u, e } = JSON.parse(this.box.open(sealed)) as { u?: unknown; e?: unknown };
            if (typeof u !== 'string' || typeof e !== 'number' || e < this.now()) return undefined;
            return new URL(u).protocol === 'https:' ? u : undefined;
        } catch {
            return undefined;
        }
    }
}
