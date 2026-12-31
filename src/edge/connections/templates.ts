import type { Connection, ConnectionAuth, ConnectionStore, Endpoint, HookInput } from '../stores/connections.js';
import { CallRefused } from '@punyts/stateui-app/core';

/** The library dataset the connection templates are records of (statenet's seed, owner 4, from stateui-mcp's `library:build`) */
export const TEMPLATES_DATASET = 'universal.connection.templates';
/** How long the templates read are used before they are read again */
export const TEMPLATES_TTL_MS = 60_000;

/**
 * A connection ready to take for an outside API, a record of `TEMPLATES_DATASET` keyed by its name: its base URL, how
 * it signs in, its headers, endpoints (with their maps, pages, media bodies and answers, and feeds) and its hooks (each
 * with its signature scheme, delivery and reply). Taking one makes the connection; the person then enters its key or
 * client secret, or presses Connect. Providers are configuration, never code
 */
export interface ConnectionTemplate {
    readonly name: string;
    readonly title: string;
    readonly summary: string;
    /** What it is used for, for search */
    readonly purposes: readonly string[];
    readonly baseUrl: string;
    /** An OAuth template's client id is empty: whoever takes it gives their app's */
    readonly auth: ConnectionAuth;
    readonly headers?: Readonly<Record<string, string>>;
    readonly endpoints: readonly Endpoint[];
    readonly hooks?: readonly HookInput[];
    /** The only hosts an endpoint's `leave` may send a person to (a hosted checkout); a connection of no template sends no one */
    readonly leaveHosts?: readonly string[];
    /** Made as each person's own (their mailbox, their calendar) */
    readonly person?: boolean;
    /** What the person enters after taking it, and where they get it */
    readonly secret: string;
}

const NAME = /^[a-z][a-z0-9-]{0,39}$/;
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []);

/**
 * A record as a template, or undefined when it is not one: a name, a title, an https base URL, a sign-in and a list of
 * endpoints. Its endpoints and hooks are checked again when it is taken, by the store
 */
export function templateOf(record: unknown): ConnectionTemplate | undefined {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) return undefined;
    const r = record as Record<string, unknown>;
    const auth = r['auth'] as ConnectionAuth | undefined;
    if (typeof r['name'] !== 'string' || !NAME.test(r['name']) || typeof r['title'] !== 'string' || typeof r['baseUrl'] !== 'string' || !r['baseUrl'].startsWith('https://')) return undefined;
    if (auth === undefined || auth === null || typeof auth !== 'object' || typeof auth.kind !== 'string' || !Array.isArray(r['endpoints'])) return undefined;
    const headers = r['headers'];
    return {
        name: r['name'],
        title: r['title'],
        summary: typeof r['summary'] === 'string' ? r['summary'] : '',
        purposes: texts(r['purposes']),
        baseUrl: r['baseUrl'],
        auth,
        ...(headers !== null && typeof headers === 'object' && !Array.isArray(headers) && { headers: headers as Record<string, string> }),
        endpoints: r['endpoints'] as Endpoint[],
        ...(Array.isArray(r['hooks']) && { hooks: r['hooks'] as HookInput[] }),
        ...(Array.isArray(r['leaveHosts']) && { leaveHosts: texts(r['leaveHosts']).map((host) => host.toLowerCase()) }),
        ...(r['person'] === true && { person: true }),
        secret: typeof r['secret'] === 'string' ? r['secret'] : ''
    };
}

/** Where the templates come from: the records of the library's `TEMPLATES_DATASET` */
export interface TemplateSource {
    all(): Promise<readonly ConnectionTemplate[]>;
    named(name: string): Promise<ConnectionTemplate | undefined>;
}

/**
 * The templates read from the library's dataset (`read` answers its records), kept for `TEMPLATES_TTL_MS`. A read that
 * fails answers the templates read before, or none
 */
export class LibraryTemplates implements TemplateSource {
    private cached: { readonly at: number; readonly templates: readonly ConnectionTemplate[] } | undefined;
    private reading: Promise<readonly ConnectionTemplate[]> | undefined;

    constructor(
        private readonly read: () => Promise<readonly unknown[]>,
        private readonly report: (message: string, fields: Record<string, unknown>) => void = () => undefined,
        private readonly now: () => number = () => Date.now()
    ) {}

    async all(): Promise<readonly ConnectionTemplate[]> {
        if (this.cached !== undefined && this.now() - this.cached.at < TEMPLATES_TTL_MS) return this.cached.templates;
        this.reading ??= this.read()
            .then((records) => {
                const templates = records.map(templateOf).filter((template): template is ConnectionTemplate => template !== undefined).sort((a, b) => a.name.localeCompare(b.name));
                this.cached = { at: this.now(), templates };
                return templates;
            })
            .catch((error: unknown) => {
                this.report('Connection templates not read', { reason: error instanceof Error ? error.message.slice(0, 200) : 'failed' });
                return this.cached?.templates ?? [];
            })
            .finally(() => {
                this.reading = undefined;
            });
        return this.reading;
    }

    async named(name: string): Promise<ConnectionTemplate | undefined> {
        return (await this.all()).find((template) => template.name === name);
    }
}

/** Templates given as they are: for tests and a server with no library */
export const fixedTemplates = (templates: readonly ConnectionTemplate[]): TemplateSource => ({
    all: async () => templates,
    named: async (name) => templates.find((template) => template.name === name)
});

/** What taking a template may set: the connection's name (the template's by default), a person's own, an OAuth client id */
export interface TakeOptions {
    readonly name?: string;
    /** Made as this person's own: required for a template that is a person's own */
    readonly person?: string;
    readonly clientId?: string;
}

/**
 * Makes a connection of a workspace from a template: its sign-in, headers, endpoints and hooks. No secret is set: the
 * person enters it on the Connections page. A template of a person's own is made as theirs
 */
export async function takeTemplate(connections: ConnectionStore, template: ConnectionTemplate, workspaceId: string, userId: string, options: TakeOptions = {}): Promise<Connection> {
    let auth = template.auth;
    if (auth.kind === 'oauth-client' || auth.kind === 'oauth-code') {
        const clientId = (options.clientId ?? '').trim();
        if (clientId === '') throw new CallRefused('SUI-HTTP-CONNECTION', { reason: `${template.title} signs in with OAuth; give your app's client id` });
        auth = { ...auth, clientId };
    }
    const person = template.person === true ? (options.person ?? userId) : options.person;
    const made = await connections.create(workspaceId, userId, {
        name: (options.name ?? '').trim() || template.name,
        baseUrl: template.baseUrl,
        auth,
        ...(template.headers !== undefined && { headers: template.headers }),
        ...(person !== undefined && { person }),
        template: template.name
    });
    for (const endpoint of template.endpoints) await connections.setEndpoint(made.id, endpoint);
    for (const hook of template.hooks ?? []) await connections.setHook(made.id, hook);
    return (await connections.byId(made.id)) ?? made;
}
