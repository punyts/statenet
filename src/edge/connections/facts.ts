import type { ConnectionStore } from '../stores/index.js';
import { HTTP_EFFECT } from './httpEffect.js';
import { type Connection, type Endpoint, templateNames } from '../stores/connections.js';

/** The params an endpoint takes: the `{names}` of its path, query, headers and body */
export function paramsOf(endpoint: Endpoint): string[] {
    return [
        ...new Set([
            ...templateNames(endpoint.path),
            ...Object.values(endpoint.query ?? {}).flatMap(templateNames),
            ...Object.values(endpoint.headers ?? {}).flatMap(templateNames),
            ...templateNames(typeof endpoint.body === 'string' ? endpoint.body : JSON.stringify(endpoint.body ?? ''))
        ])
    ];
}

/** What an endpoint answers, as the agent is told it */
function answers(endpoint: Endpoint): string {
    const fields = endpoint.map === undefined ? '' : `, fields ${Object.keys(endpoint.map).join(', ')}`;
    if (endpoint.records !== undefined || endpoint.pages !== undefined || endpoint.answer === 'csv') return `answers records${endpoint.records === undefined ? '' : ` (at ${endpoint.records})`}${endpoint.pages === undefined ? '' : `, ${endpoint.pages.kind} pages read in one call`}${fields}`;
    const leave = endpoint.leave === undefined ? '' : ', and leave: a page of the provider to navigate the person to';
    return `answers ${endpoint.answer === 'text' ? 'text' : endpoint.map === undefined ? 'a value' : 'a mapped value'}${fields}${leave}`;
}

/** One connection's lines: its name, host and scope, endpoints and hooks */
function linesOf(connection: Connection): string {
    const host = new URL(connection.baseUrl).host;
    const endpoints = connection.endpoints.map((endpoint) => {
        const params = paramsOf(endpoint);
        return `  - ${endpoint.name}: ${endpoint.method} ${endpoint.path}${params.length > 0 ? `, params ${params.join(', ')}` : ''}; ${answers(endpoint)}`;
    });
    const hooks = connection.hooks.map((hook) => `  - hook ${hook.name}: ${hook.deliver.kind === 'dataset' ? `requests become records of the dataset ${hook.deliver.dataset}` : hook.deliver.kind === 'channel' ? `a channel hook: messages received go into the dataset ${hook.deliver.messages}${hook.deliver.threads !== undefined ? `, calls into ${hook.deliver.threads}` : ''}${hook.deliver.event !== undefined ? `, each raising ${hook.deliver.event} on the app ${hook.deliver.app}` : ''}` : `requests raise ${hook.deliver.event} on the app ${hook.deliver.app}`}`);
    return [`- ${connection.name} (${host})${connection.person !== undefined ? ", the person's own: each person's logic uses theirs" : ''}${endpoints.length === 0 ? ': no endpoints yet' : ''}`, ...endpoints, ...hooks].join('\n');
}

/**
 * What the agent is told of a workspace's connections with each request, so it can write effects that call them:
 * each connection's name, host and scope, each endpoint's name, method, params and what it answers, and each hook's
 * dataset or event. Never a secret, a key, a token or a hook's address. A person's own connections are told only to
 * that person, and once per name
 */
export async function connectionFacts(connections: ConnectionStore, workspaceId: string, person?: string): Promise<string> {
    const seen = new Set<string>();
    const list = (await connections.list(workspaceId)).filter((connection) => {
        if (connection.person !== undefined && connection.person !== person) return false;
        if (seen.has(connection.name)) return false;
        seen.add(connection.name);
        return true;
    });
    return [
        '<context name="connections">',
        `The outside APIs this app's workspace has. An app calls one with a logic effect run by "${HTTP_EFFECT}": logic.effects.<name> = { request: "<state path>", run: "${HTTP_EFFECT}", status: "<state path>", and records: { into, key } (or window) for an endpoint that answers records, or value: "<state path>" for one that answers a value }. Writing { connection, endpoint, params } at the request path makes the call; status shows loading, ready or error with its reason. The server adds the sign-in and headers, reads the pages and maps the records; idempotent calls are retried. A hook's requests arrive as records of its dataset (bind that dataset to show them) or as an event at $.raised.app.event.<name> on the app's server logic. New connections come from templates: connection_templates lists them and connection_take makes one, whose key the person enters on the Connections page. Never invent a connection or endpoint that is not listed or taken.`,
        ...(list.length === 0 ? ['This workspace has no connections yet.'] : list.map(linesOf)),
        '</context>'
    ].join('\n');
}
