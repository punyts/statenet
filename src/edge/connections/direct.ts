import { directProblems } from '@punyts/stateui-app/core';
import type { Endpoint, HttpConnection } from '@punyts/stateui-app/core';
import type { Connection } from '../stores/connections.js';

/** True when a template text names a secret (`{secret.<name>}`) */
const namesSecret = (value: unknown): boolean => JSON.stringify(value ?? null).includes('{secret.');

/**
 * Whether the browser may call an endpoint itself: it says `direct`, reads no secret, sends no header of its own, and
 * needs nothing only the edge has (a stored file sent or kept, a provider page to leave for)
 */
function deliverable(connection: Connection, endpoint: Endpoint): boolean {
    if (endpoint.direct !== true) return false;
    if (Object.keys(endpoint.headers ?? {}).length > 0) return false;
    if (endpoint.bodyKind === 'media' || endpoint.answer === 'media' || endpoint.leave !== undefined) return false;
    if (namesSecret([endpoint.path, endpoint.query, endpoint.body])) return false;
    return directProblems({ name: connection.name, auth: connection.auth, endpoints: [endpoint] }).length === 0;
}

/** An endpoint as the page gets it: only what the browser's call reads, rebuilt field by field */
function pageEndpoint(endpoint: Endpoint): Endpoint {
    return {
        name: endpoint.name,
        method: endpoint.method,
        path: endpoint.path,
        ...(endpoint.query !== undefined && { query: endpoint.query }),
        ...(endpoint.body !== undefined && { body: endpoint.body }),
        ...(endpoint.bodyKind !== undefined && { bodyKind: endpoint.bodyKind }),
        ...(endpoint.answer !== undefined && { answer: endpoint.answer }),
        ...(endpoint.records !== undefined && { records: endpoint.records }),
        ...(endpoint.map !== undefined && { map: endpoint.map }),
        ...(endpoint.pages !== undefined && { pages: endpoint.pages }),
        direct: true
    };
}

/**
 * The connections of an app's workspace as its page gets them, for the browser's `http` (`MountOptions.hardIp`): for
 * each name the person's own connection before the workspace's (another person's never), and of each only the `direct`
 * endpoints the browser may call itself. A connection that signs in (a key or OAuth) or sends headers of its own gives
 * none, so no secret, header value or sign-in data reaches the page; the store refuses `direct` on an endpoint that
 * reads a secret, and this filters again at delivery. Every other call is relayed to the edge
 */
export function directConnections(connections: readonly Connection[], person: string | undefined): HttpConnection[] {
    const byName = new Map<string, Connection>();
    for (const connection of connections) {
        if (connection.person !== undefined && connection.person !== person) continue;
        const held = byName.get(connection.name);
        if (held === undefined || (held.person === undefined && connection.person !== undefined)) byName.set(connection.name, connection);
    }
    const delivered: HttpConnection[] = [];
    for (const connection of byName.values()) {
        if (connection.auth.kind !== 'none' || Object.keys(connection.headers ?? {}).length > 0) continue;
        const endpoints = connection.endpoints.filter((endpoint) => deliverable(connection, endpoint)).map(pageEndpoint);
        if (endpoints.length > 0) delivered.push({ name: connection.name, baseUrl: connection.baseUrl, auth: { kind: 'none' }, endpoints });
    }
    return delivered;
}

/** The origins the page's direct calls go to, for its `connect-src`: each connection's base URL over `https:` */
export function directOrigins(connections: readonly HttpConnection[]): string[] {
    const origins = new Set<string>();
    for (const connection of connections) {
        try {
            const url = new URL(connection.baseUrl);
            if (url.protocol === 'https:') origins.add(url.origin);
        } catch {
            // a base URL that does not parse is never called
        }
    }
    return [...origins];
}
