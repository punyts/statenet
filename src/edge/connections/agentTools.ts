import { READ_ONLY, WRITES } from '../../stateui/index.js';
import type { UiToolDefinition } from '../../stateui/index.js';
import type { Connection, ConnectionStore, Endpoint, HookInput } from '../stores/connections.js';
import { paramsOf } from './facts.js';
import { CallRefused } from '@punyts/stateui-app/core';
import type { FeedRun } from './sync.js';
import { takeTemplate } from './templates.js';
import type { TemplateSource } from './templates.js';

/** The words of a text, lower-cased, for a plain match of a need against a template */
const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2);

/** What the agent's connection tools reach beyond the store: the templates, and a feed's run */
export interface ConnectionToolsOptions {
    readonly templates: TemplateSource;
    /** Reads a feed now (`Feeds.run`) and schedules its `every` job after a change; none on a server without feeds */
    readonly feeds?: { run(connection: Connection, endpoint: string): Promise<FeedRun>; schedule(connection: Connection | undefined): Promise<void> };
}

/** A refusal of the store as the tool's answer; anything else is thrown */
async function refusedAs(work: () => Promise<{ isError: boolean; body: object }>): Promise<{ isError: boolean; body: object }> {
    try {
        return await work();
    } catch (error) {
        if (error instanceof CallRefused) return { isError: true, body: { error: error.message, code: error.code, ...(error.status !== undefined && { status: error.status }) } };
        throw error;
    }
}

const ENDPOINT_HELP =
    'An endpoint: { name, method (GET, POST, PUT, PATCH, DELETE), path (with {param}s), query?, body? (JSON with {param}s, or { kind: form | text | media }), records? (where the list is in the answer), map? (field to expression over $), pages? ({ kind: cursor | page | offset | link, ... }), answer? (json | text | csv | media: the bytes kept in the media store, the value { media: record }), leave?, sync? }. A media body: { kind: "media", dataset, key (a {param} text), field } sends the stored file of that record. sync reads the endpoint as a feed: { cursor (where the next cursor is in the answer), param? (the query param it is sent in, default cursor), items (where the list is), key (the provider id field of an item), into (the dataset), map?, every? (cron text, at most once each 5 minutes) }: it follows pages, writes each item keyed by its provider id, and saves the cursor only once every record landed';
const HOOK_HELP =
    'A hook: { name, check, deliver, reply?, sync? }. check is { kind: "token", header } (the secret in a header or ?token=) or a signature scheme { kind: "hmac", header, algorithm (sha1 | sha256 | sha512), encoding (hex | base64), signs? (body | url-form | timestamp-body), prefix? (such as "sha256="), pairs? ({ timestamp, signature }: the names in a "t=...,v1=..." header), timestampHeader? (the header holding the time), base? (for timestamp-body: the text signed, default "{timestamp}.{body}"; Slack: "v0:{timestamp}:{body}"), window? (seconds a timestamp is good for, default 300) }. url-form signs the hook address followed by each form field name and value sorted by name (Twilio). deliver is { kind: "dataset", dataset, key?, map? } or { kind: "event", app, event }. reply answers the sender: { contentType, body (a text with {{ }} expressions over $.body, the form or JSON fields, $.headers, only the headers named in headers, and each record of reads), headers?, reads? ({ name: { dataset, key (an expression over $.body) } }) }; each {{ }} is escaped for the content type (XML for TwiML). sync names feed endpoints the hook nudges to read now';

/**
 * The agent's tools for a workspace's connections: `connection_templates` lists the templates of outside APIs (their
 * endpoints, params and hooks), `connection_take` makes a connection from one, `connection_endpoint_write` and
 * `connection_hook_write` set an endpoint (its media body or answer, its feed) or a hook (its signature scheme, delivery
 * and reply), and `connection_feed_run` reads a feed now. The person enters its key or presses Connect on the
 * Connections page: the agent never sees or sets a secret. `canTake` says whether the person may make the workspace's
 * connections (an org's admins); anyone may take or change a person's own one
 */
export function connectionTools(connections: ConnectionStore, workspaceId: string, userId: string, canTake: () => Promise<boolean>, options: ConnectionToolsOptions): UiToolDefinition[] {
    const { templates, feeds } = options;
    /** A connection of the workspace the person may change, by name */
    const changeable = async (name: unknown): Promise<Connection> => {
        const found = (await connections.list(workspaceId)).find((each) => each.name === name && (each.person === undefined || each.person === userId));
        if (found === undefined) throw new CallRefused('SUI-HTTP-MISSING', { target: 'connection: connection_take makes one, or the person makes it on the Connections page' });
        if (found.person === undefined && !(await canTake())) throw new CallRefused('SUI-HTTP-MANAGE', { reason: 'ask one to do it on the Connections page' });
        return found;
    };
    return [
        {
            name: 'connection_templates',
            description:
                "The connection templates of outside APIs, records of the library's universal.connection.templates, best match first: each one's endpoints with their params and whether they answer records, its hooks, and what the person enters after it is taken. Take one with connection_take, then call its endpoints with the http effect.",
            inputSchema: {
                type: 'object',
                properties: { need: { type: 'string', description: 'What the app needs from an outside service, in plain words; leave it out for every template' } }
            } as never,
            annotations: READ_ONLY,
            run: async (args) => {
                const need = words(typeof args['need'] === 'string' ? args['need'] : '');
                const scored = (await templates.all()).map((template) => {
                    const own = new Set(words([template.name, template.title, template.summary, ...template.purposes].join(' ')));
                    return { template, score: need.filter((word) => own.has(word)).length };
                }).filter((entry) => need.length === 0 || entry.score > 0);
                scored.sort((a, b) => b.score - a.score);
                return {
                    isError: false,
                    body: {
                        templates: scored.map(({ template }) => ({
                            name: template.name,
                            title: template.title,
                            summary: template.summary,
                            signIn: template.auth.kind,
                            personal: template.person === true,
                            endpoints: template.endpoints.map((endpoint) => ({ name: endpoint.name, method: endpoint.method, params: paramsOf(endpoint), answers: endpoint.records !== undefined || endpoint.pages !== undefined || endpoint.map !== undefined ? 'records' : 'a value', ...(endpoint.map !== undefined && { fields: Object.keys(endpoint.map) }), ...(endpoint.leave !== undefined && { leave: 'its value has leave, a page path of the provider (a checkout): navigate there' }) })),
                            hooks: (template.hooks ?? []).map((hook) => ({ name: hook.name, check: hook.check.kind, delivers: hook.deliver.kind === 'dataset' ? `records of the dataset ${hook.deliver.dataset}` : `the event ${hook.deliver.event}`, ...(hook.reply !== undefined && { replies: hook.reply.contentType }) })),
                            thePersonEnters: template.secret
                        }))
                    }
                };
            }
        },
        {
            name: 'connection_take',
            description:
                "Make a connection of this workspace from a template (connection_templates): its address, sign-in, endpoints and hooks. No key is set: tell the person to enter it on the Connections page (Settings, Connections), or to press Connect for an OAuth one. A template of a person's own (Gmail, a calendar) is made as theirs: each person who uses the app takes or connects their own. An OAuth template needs the client id of the person's app.",
            inputSchema: {
                type: 'object',
                properties: {
                    template: { type: 'string', description: 'The template name, such as github' },
                    name: { type: 'string', description: "The connection's name: the template's by default" },
                    clientId: { type: 'string', description: "An OAuth template only: the client id of the person's app at the provider" }
                },
                required: ['template']
            } as never,
            annotations: WRITES,
            run: async (args) => {
                const template = await templates.named(typeof args['template'] === 'string' ? args['template'] : '');
                if (template === undefined) return { isError: true, body: { error: 'No such template: connection_templates lists them.' } };
                try {
                    if (template.person !== true && !(await canTake())) throw new CallRefused('SUI-HTTP-MANAGE', { reason: 'ask one to take it on the Connections page' });
                    const made = await takeTemplate(connections, template, workspaceId, userId, {
                        ...(typeof args['name'] === 'string' && { name: args['name'] }),
                        ...(typeof args['clientId'] === 'string' && { clientId: args['clientId'] })
                    });
                    await feeds?.schedule(made);
                    return {
                        isError: false,
                        body: {
                            connection: made.name,
                            personal: made.person !== undefined,
                            endpoints: made.endpoints.map((endpoint) => endpoint.name),
                            hooks: made.hooks.map((hook) => hook.name),
                            next: `The person enters ${template.secret} on the Connections page${made.auth.kind === 'oauth-code' ? ', then presses Connect' : ''}${made.hooks.length > 0 ? '; the page shows each hook\'s address and takes its secret, to give the sender' : ''}.`
                        }
                    };
                } catch (error) {
                    if (error instanceof CallRefused) return { isError: true, body: { error: error.message, code: error.code, ...(error.status !== undefined && { status: error.status }) } };
                    throw error;
                }
            }
        },
        {
            name: 'connection_endpoint_write',
            description: `Set an endpoint of a connection of this workspace, by the connection's name: a new one, or one of the same name replaced. ${ENDPOINT_HELP}. A feed's every job is scheduled when it is set.`,
            inputSchema: {
                type: 'object',
                properties: {
                    connection: { type: 'string', description: "The connection's name" },
                    endpoint: { type: 'object', description: ENDPOINT_HELP }
                },
                required: ['connection', 'endpoint']
            } as never,
            annotations: WRITES,
            run: (args) =>
                refusedAs(async () => {
                    const connection = await changeable(args['connection']);
                    await connections.setEndpoint(connection.id, args['endpoint'] as Endpoint);
                    await feeds?.schedule(await connections.byId(connection.id));
                    return { isError: false, body: { connection: connection.name, endpoint: (args['endpoint'] as { name?: unknown }).name } };
                })
        },
        {
            name: 'connection_hook_write',
            description: `Set a hook of a connection of this workspace, by the connection's name: the address an outside service posts to, how its requests are checked, where they are delivered and what the sender is answered. ${HOOK_HELP}. The person gives the hook's secret on the Connections page; the agent never sees it.`,
            inputSchema: {
                type: 'object',
                properties: {
                    connection: { type: 'string', description: "The connection's name" },
                    hook: { type: 'object', description: HOOK_HELP }
                },
                required: ['connection', 'hook']
            } as never,
            annotations: WRITES,
            run: (args) =>
                refusedAs(async () => {
                    const connection = await changeable(args['connection']);
                    const hook = await connections.setHook(connection.id, args['hook'] as HookInput);
                    return { isError: false, body: { connection: connection.name, hook: hook.name, next: "The person copies the hook's address from the Connections page into the sender, and gives its secret there." } };
                })
        },
        {
            name: 'connection_feed_run',
            description: 'Read a feed endpoint of a connection now (one with sync): it follows the pages from the saved cursor, writes each item into its dataset by its provider id and saves the cursor once every record landed. Answers how many records and pages it read.',
            inputSchema: {
                type: 'object',
                properties: { connection: { type: 'string', description: "The connection's name" }, endpoint: { type: 'string', description: "The feed endpoint's name" } },
                required: ['connection', 'endpoint']
            } as never,
            annotations: WRITES,
            run: (args) =>
                refusedAs(async () => {
                    if (feeds === undefined) throw new CallRefused('SUI-HTTP-NODE', { reason: 'read feeds' });
                    const connection = await changeable(args['connection']);
                    const run = await feeds.run(connection, typeof args['endpoint'] === 'string' ? args['endpoint'] : '');
                    return { isError: false, body: { connection: connection.name, records: run.records, pages: run.pages } };
                })
        }
    ];
}
