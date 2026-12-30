import { READ_ONLY, WRITES } from '../../stateui/index.js';
import type { UiToolDefinition } from '../../stateui/index.js';
import type { ConnectionStore } from '../stores/connections.js';
import { paramsOf } from './facts.js';
import { CallRefused } from './guard.js';
import { CONNECTION_TEMPLATES, takeTemplate, templateNamed } from './templates.js';

/** The words of a text, lower-cased, for a plain match of a need against a template */
const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2);

/**
 * The agent's tools for a workspace's connections: `connection_templates` lists the templates of common APIs (their
 * endpoints, params and hooks), `connection_take` makes a connection from one. The person enters its key or presses
 * Connect on the Connections page: the agent never sees or sets a secret. `canTake` says whether the person may make
 * the workspace's connections (an org's admins); anyone may take a person's own one
 */
export function connectionTools(connections: ConnectionStore, workspaceId: string, userId: string, canTake: () => Promise<boolean>): UiToolDefinition[] {
    return [
        {
            name: 'connection_templates',
            description:
                "The connection templates of common APIs (GitHub, weather, geocoding, payments on the provider's own checkout page, a person's own Gmail or calendar, Slack, mail sending, forms; email, texts and phone calls as channels, speech to text and text to speech), best match first: each one's endpoints with their params and whether they answer records, its hooks, and what the person enters after it is taken. Take one with connection_take, then call its endpoints with the http effect.",
            inputSchema: {
                type: 'object',
                properties: { need: { type: 'string', description: 'What the app needs from an outside service, in plain words; leave it out for every template' } }
            } as never,
            annotations: READ_ONLY,
            run: (args) => {
                const need = words(typeof args['need'] === 'string' ? args['need'] : '');
                const scored = CONNECTION_TEMPLATES.map((template) => {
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
                            hooks: (template.hooks ?? []).map((hook) => ({ name: hook.name, delivers: hook.deliver.kind === 'dataset' ? `records of the dataset ${hook.deliver.dataset}` : hook.deliver.kind === 'channel' ? `messages into ${hook.deliver.messages}${hook.deliver.deliveries !== undefined ? `, delivery reports into ${hook.deliver.deliveries}` : ''}${hook.deliver.threads !== undefined ? `, calls into ${hook.deliver.threads}` : ''}` : `the event ${hook.deliver.event}` })),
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
                    clientId: { type: 'string', description: "An OAuth template only: the client id of the person's app at the provider" },
                    channel: {
                        type: 'object',
                        description:
                            'A channel or phone template only: where its hook delivers. messages, deliveries and threads name the app\'s datasets; map reshapes each message received (field to expression over channel, direction, contentKind, from, to, subject, body, sentAt, answers); app and event raise an event on the app\'s server logic with { kind: message | ringing | heard | ended, ... }',
                        properties: { messages: { type: 'string' }, deliveries: { type: 'string' }, threads: { type: 'string' }, map: { type: 'object' }, app: { type: 'string' }, event: { type: 'string' } }
                    }
                },
                required: ['template']
            } as never,
            annotations: WRITES,
            run: async (args) => {
                const template = templateNamed(typeof args['template'] === 'string' ? args['template'] : '');
                if (template === undefined) return { isError: true, body: { error: 'No such template: connection_templates lists them.' } };
                try {
                    if (template.person !== true && !(await canTake())) throw new CallRefused("Only the workspace's admins make its connections: ask one to take it on the Connections page.");
                    const made = await takeTemplate(connections, template, workspaceId, userId, {
                        ...(typeof args['name'] === 'string' && { name: args['name'] }),
                        ...(typeof args['clientId'] === 'string' && { clientId: args['clientId'] }),
                        ...(args['channel'] !== null && typeof args['channel'] === 'object' && { channel: args['channel'] as never })
                    });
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
                    if (error instanceof CallRefused) return { isError: true, body: { error: error.message } };
                    throw error;
                }
            }
        }
    ];
}
