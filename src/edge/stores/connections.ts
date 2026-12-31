import type { ConnectionAuth, Endpoint, RequestCheck, HookReplyTemplate } from '@punyts/stateui-app/core';

export { ANSWER_KINDS, APP_PAGE, BODY_KINDS, MAX_PAGES, METHODS, PAGE_KINDS, templateNames } from '@punyts/stateui-app/core';
export type { AnswerKind, BodyKind, ConnectionAuth, Endpoint, EndpointSync, RequestCheck, HookReplyTemplate, MediaBody, Method, PageKind, Paging, SignatureScheme } from '@punyts/stateui-app/core';

/** What a hook does with a request that passed: maps it into records of a workspace dataset, or raises an event on an app's server logic */
export type HookDelivery =
    | {
          readonly kind: 'dataset';
          readonly dataset: string;
          /** An expression over each item: only items it is true for are delivered (an event of the types the app keeps) */
          readonly when?: string;
          /** Where the records are in the body, as a dotted path; the body is one record without one */
          readonly records?: string;
          /** Each record mapped: field name to an expression over the item (`$.name`); the item as it is without one */
          readonly map?: Readonly<Record<string, string>>;
          /** An expression giving each record's key; the delivery's own key without one */
          readonly key?: string;
      }
    | { readonly kind: 'event'; readonly app: string; readonly event: string };

/** An inbound hook of a connection: posted to `/hooks/<id>`, the id unguessable */
export interface Hook {
    readonly id: string;
    readonly name: string;
    readonly check: RequestCheck;
    readonly deliver: HookDelivery;
    readonly reply?: HookReplyTemplate;
    /** Endpoints of the connection to run as feeds (`sync`) after each delivery: the request nudges them */
    readonly sync?: readonly string[];
    /** Whether its secret (the HMAC key or the token) is set */
    readonly secretSet: boolean;
}

/** A connection as the page and the agent see it: no secret, only whether each is set */
export interface Connection {
    readonly id: string;
    readonly workspaceId: string;
    readonly name: string;
    readonly baseUrl: string;
    readonly auth: ConnectionAuth;
    /** Headers of every call, `{secret.<name>}` naming a named secret */
    readonly headers?: Readonly<Record<string, string>>;
    /** A person's own connection (their user id): only logic running for that person uses it, and only they see it */
    readonly person?: string;
    /** The template it was made from */
    readonly template?: string;
    readonly endpoints: readonly Endpoint[];
    readonly hooks: readonly Hook[];
    /** The names of its named secrets that are set */
    readonly secretNames: readonly string[];
    readonly keySet: boolean;
    readonly clientSecretSet: boolean;
    /** An oauth-code connection someone has signed in for */
    readonly connected: boolean;
    readonly updatedAt: string;
}

/** The secrets of a connection, opened only on the server */
export interface ConnectionSecrets {
    key?: string;
    clientSecret?: string;
    accessToken?: string;
    refreshToken?: string;
    /** ISO time the access token stops working */
    expiresAt?: string;
    /** Named secrets, which header templates name as `{secret.<name>}` */
    named?: Record<string, string>;
}

const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** A connection or endpoint name: lower-case letters, digits and dashes, starting with a letter */
export function isConnectionName(name: string): boolean {
    return NAME.test(name);
}

/** What making a connection takes */
export interface ConnectionInput {
    readonly name: string;
    readonly baseUrl: string;
    readonly auth: ConnectionAuth;
    readonly headers?: Readonly<Record<string, string>>;
    /** Made as this person's own */
    readonly person?: string;
    readonly template?: string;
}

/** A hook as it is set: an id is made for a new one */
export interface HookInput {
    readonly name: string;
    readonly check: RequestCheck;
    readonly deliver: HookDelivery;
    readonly reply?: HookReplyTemplate;
    readonly sync?: readonly string[];
}

/** A hook found by its id, with its connection and secret: for the server's hook route only */
export interface FoundHook {
    readonly connection: Connection;
    readonly hook: Hook;
    readonly secret?: string;
}

/** A Connect sign-in at an oauth-code provider, waiting for the provider to send the person back */
export interface PendingOAuth {
    readonly connectionId: string;
    readonly userId: string;
    /** The PKCE verifier of the sign-in */
    readonly verifier: string;
    readonly expiresAt: Date;
}

/** The connections of each workspace; their secrets are sealed with the server's key */
export interface ConnectionStore {
    /** Every connection of a workspace, a person's own ones included: callers show a person only their own */
    list(workspaceId: string): Promise<Connection[]>;
    /** A connection by name: the person's own of that name first, then the workspace's; never another person's */
    get(workspaceId: string, name: string, person?: string): Promise<Connection | undefined>;
    byId(id: string): Promise<Connection | undefined>;
    secretsOf(id: string): Promise<ConnectionSecrets>;
    create(workspaceId: string, userId: string, input: ConnectionInput): Promise<Connection>;
    /** Changes the base URL, the sign-in and, when given, the headers */
    update(id: string, input: { readonly baseUrl: string; readonly auth: ConnectionAuth; readonly headers?: Readonly<Record<string, string>> }): Promise<void>;
    setSecret(id: string, field: 'key' | 'clientSecret', value: string): Promise<void>;
    /** Keeps a named secret, sealed; an empty value takes it out */
    setNamedSecret(id: string, name: string, value: string): Promise<void>;
    /** Adds a hook, or replaces the one of the same name (keeping its id and secret) */
    setHook(id: string, hook: HookInput): Promise<Hook>;
    removeHook(id: string, hookId: string): Promise<void>;
    /** Keeps a hook's secret (its HMAC key or token), sealed */
    setHookSecret(id: string, hookId: string, value: string): Promise<void>;
    /** A hook by its id, with its connection and opened secret */
    hookById(hookId: string): Promise<FoundHook | undefined>;
    saveTokens(id: string, tokens: { readonly accessToken: string; readonly refreshToken?: string; readonly expiresAt?: string }): Promise<void>;
    setEndpoint(id: string, endpoint: Endpoint): Promise<void>;
    /** The saved cursor of a feed endpoint (`sync`); undefined before its first run finished */
    cursorOf(id: string, endpoint: string): Promise<string | undefined>;
    /** Saves a feed endpoint's cursor, once every record of its run landed */
    saveCursor(id: string, endpoint: string, cursor: string): Promise<void>;
    removeEndpoint(id: string, name: string): Promise<void>;
    remove(id: string): Promise<void>;
    /** Keeps a Connect sign-in under its `state` (only the state's hash is kept), dropping the expired ones */
    pendOAuth(state: string, pending: PendingOAuth): Promise<void>;
    /** Takes the Connect sign-in of a `state`, once */
    takeOAuth(state: string): Promise<PendingOAuth | undefined>;
}
