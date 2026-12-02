/** How a connection signs in to its API; the secret parts are kept apart, sealed */
export type ConnectionAuth =
    | { readonly kind: 'none' }
    /** A static key, in a header (such as Authorization with a "Bearer " prefix, or X-API-Key) or in the query */
    | { readonly kind: 'key'; readonly in: 'header' | 'query'; readonly name: string; readonly prefix?: string }
    /** OAuth 2 client credentials: the server gets a token with the client id and secret */
    | { readonly kind: 'oauth-client'; readonly tokenUrl: string; readonly clientId: string; readonly scope?: string }
    /** OAuth 2 authorization code with refresh: someone signs in at the provider once, with Connect */
    | { readonly kind: 'oauth-code'; readonly authorizeUrl: string; readonly tokenUrl: string; readonly clientId: string; readonly scope?: string };

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type Method = (typeof METHODS)[number];

/** One call a connection offers apps, by name: `{param}` in the path, query values and body strings is filled from the request's params */
export interface Endpoint {
    readonly name: string;
    readonly method: Method;
    /** From the base URL's path on, such as /forecast/{city} */
    readonly path: string;
    readonly query?: Readonly<Record<string, string>>;
    /** A JSON body for POST, PUT and PATCH */
    readonly body?: unknown;
    /** Where the records are in the answer, as a dotted path (`data.items`); the answer is the value without one */
    readonly records?: string;
}

/** A connection as the page and the agent see it: no secret, only whether each is set */
export interface Connection {
    readonly id: string;
    readonly workspaceId: string;
    readonly name: string;
    readonly baseUrl: string;
    readonly auth: ConnectionAuth;
    readonly endpoints: readonly Endpoint[];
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
}

const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** A connection or endpoint name: lower-case letters, digits and dashes, starting with a letter */
export function isConnectionName(name: string): boolean {
    return NAME.test(name);
}

/** The `{param}` names in a template */
export function templateNames(template: string): string[] {
    return [...template.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1] as string);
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
    list(workspaceId: string): Promise<Connection[]>;
    get(workspaceId: string, name: string): Promise<Connection | undefined>;
    byId(id: string): Promise<Connection | undefined>;
    secretsOf(id: string): Promise<ConnectionSecrets>;
    create(workspaceId: string, userId: string, input: { readonly name: string; readonly baseUrl: string; readonly auth: ConnectionAuth }): Promise<Connection>;
    update(id: string, input: { readonly baseUrl: string; readonly auth: ConnectionAuth }): Promise<void>;
    setSecret(id: string, field: 'key' | 'clientSecret', value: string): Promise<void>;
    saveTokens(id: string, tokens: { readonly accessToken: string; readonly refreshToken?: string; readonly expiresAt?: string }): Promise<void>;
    setEndpoint(id: string, endpoint: Endpoint): Promise<void>;
    removeEndpoint(id: string, name: string): Promise<void>;
    remove(id: string): Promise<void>;
    /** Keeps a Connect sign-in under its `state` (only the state's hash is kept), dropping the expired ones */
    pendOAuth(state: string, pending: PendingOAuth): Promise<void>;
    /** Takes the Connect sign-in of a `state`, once */
    takeOAuth(state: string): Promise<PendingOAuth | undefined>;
}
