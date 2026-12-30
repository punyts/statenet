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

/**
 * How an endpoint's body is sent: JSON, form-encoded (the body template is an object of fields), text (a string
 * template), or media: the bytes of a stored file, the body naming where it is (`MediaBody`)
 */
export const BODY_KINDS = ['json', 'form', 'text', 'media'] as const;
export type BodyKind = (typeof BODY_KINDS)[number];

/**
 * How an endpoint's answer is read: JSON (the default; text that is not JSON stays text), text, CSV (records by its
 * header row), or media: the bytes are stored in the workspace's media store and the value is `{ media }`, a media
 * record whose `@bytes` hashes name the stored bytes
 */
export const ANSWER_KINDS = ['json', 'text', 'csv', 'media'] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

/** How an endpoint's records come in pages */
export const PAGE_KINDS = ['cursor', 'page', 'offset', 'link'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

/** The most pages one call reads, whatever an endpoint asks */
export const MAX_PAGES = 20;

/**
 * An endpoint's pages, read in one call until the last page or `max` pages:
 * - `cursor`: the answer's `next` (a dotted path) is sent as the query param `param` of the next call; none ends it;
 * - `page`: `param` counts pages from `start` (default 1); a page with no records ends it;
 * - `offset`: `param` is the number of records read so far; a page with no records ends it;
 * - `link`: the next page is the `Link` header's `rel="next"`, on the connection's own host
 */
export interface Paging {
    readonly kind: PageKind;
    /** The query param that carries the cursor, page or offset (not for link) */
    readonly param?: string;
    /** cursor: where the next cursor is in the answer, as a dotted path */
    readonly next?: string;
    /** page: the first page's number; default 1 */
    readonly start?: number;
    /** At most this many pages a call; default 5, never above `MAX_PAGES` */
    readonly max?: number;
}

/**
 * Where a media body's file is: the field `field` of the record `key` (filled from the params) of the workspace's
 * dataset `dataset`, a media record (an upload, a recording, a media answer kept there)
 */
export interface MediaBody {
    readonly dataset: string;
    readonly key: string;
    readonly field: string;
}

/**
 * An endpoint read as a feed (P4): each run follows the pages from the saved cursor, writes each item into the
 * dataset `into` keyed by its provider id, and saves the new cursor only after every record landed
 */
export interface EndpointSync {
    /** Where the next cursor is in each answer, as a dotted path; none (or an empty one) ends the run */
    readonly cursor: string;
    /** The query param the saved cursor is sent in; default `cursor` */
    readonly param?: string;
    /** Where the items are in each answer, as a dotted path */
    readonly items: string;
    /** The field of an item holding its provider id, which keys its record */
    readonly key: string;
    /** The workspace dataset the records go to */
    readonly into: string;
    /** Each item mapped before it is written: field name to an expression over the item */
    readonly map?: Readonly<Record<string, string>>;
    /** When it runs: a cron text that runs at most once each 5 minutes; absent, it runs only when nudged (a hook's `sync`, the agent) */
    readonly every?: string;
}

/**
 * One call a connection offers apps, by name: `{param}` in the path, query values, header values and body strings is
 * filled from the request's params; `{secret.<name>}` in a header value is a named secret of the connection, which the
 * app never sees
 */
export interface Endpoint {
    readonly name: string;
    readonly method: Method;
    /** From the base URL's path on, such as /forecast/{city} */
    readonly path: string;
    readonly query?: Readonly<Record<string, string>>;
    /** Headers of this endpoint, over the connection's */
    readonly headers?: Readonly<Record<string, string>>;
    /** A body for POST, PUT and PATCH: JSON by default */
    readonly body?: unknown;
    readonly bodyKind?: BodyKind;
    readonly answer?: AnswerKind;
    /** Where the records are in the answer, as a dotted path (`data.items`); the answer is the value without one */
    readonly records?: string;
    /** Each record of the answer mapped: field name to an expression over the item (`$.name`) */
    readonly map?: Readonly<Record<string, string>>;
    readonly pages?: Paging;
    /**
     * Where a page of the provider is in the answer (a dotted path, such as `url` of a hosted checkout): the effect's
     * value gets `leave`, a path of the server that sends the person there, which the app navigates to
     */
    readonly leave?: string;
    /** Read as a feed into a dataset (P4) */
    readonly sync?: EndpointSync;
}

/** What a signature signs: the raw body; the URL followed by the form's params sorted by name, each name then value; or a timestamp joined to the body */
export const SIGNED_PARTS = ['body', 'url-form', 'timestamp-body'] as const;
export type SignedPart = (typeof SIGNED_PARTS)[number];

/**
 * A provider's signature scheme as data (P1): an HMAC with the hook's secret, of the part `signs` names, in the
 * header `header`.
 * - `prefix`: the signature follows it (`sha256=`, `v0=`); a header may hold several, comma-separated (a rotated secret).
 * - `pairs`: the header is `t=…,v1=…` pairs: the timestamp is the pair `timestamp`, the signatures every pair `signature`.
 * - `timestampHeader`: the timestamp comes in a header of its own.
 * - `base`: for `timestamp-body`, the signed text, `{timestamp}` and `{body}` filled; default `{timestamp}.{body}`.
 * - `window`: seconds a timestamp (Unix seconds) may be from now, either way; default 300 when there is one. A
 *   request outside it is refused as a replay.
 */
export interface SignatureCheck {
    readonly kind: 'hmac';
    readonly header: string;
    readonly algorithm: 'sha1' | 'sha256' | 'sha512';
    readonly encoding: 'hex' | 'base64';
    readonly signs?: SignedPart;
    readonly prefix?: string;
    readonly pairs?: { readonly timestamp: string; readonly signature: string };
    readonly timestampHeader?: string;
    readonly base?: string;
    readonly window?: number;
}

/**
 * How a hook checks a request is from its sender: a signature scheme, or a shared token in a header. `adapter` is
 * read only by the channels code until it goes: no hook can be set with it, and a request to one never passes
 */
export type HookCheck = SignatureCheck | { readonly kind: 'token'; readonly header: string } | { readonly kind: 'adapter'; readonly adapter: string };

/**
 * What a hook answers its sender at once (P2), such as TwiML: `body` is a text with `{{ }}` expressions over
 * `$.body` (the request's form or JSON fields), `$.headers` (only the headers `headers` names, lower-cased) and
 * each record `reads` names (`$.<name>`, the record of `key`, an expression over the same, in `dataset`). Each
 * value is escaped for the content type (XML, HTML, JSON); it is computed from what is stored, never by logic
 */
export interface HookReplyTemplate {
    readonly contentType: string;
    readonly body: string;
    readonly headers?: readonly string[];
    readonly reads?: Readonly<Record<string, { readonly dataset: string; readonly key: string }>>;
}

/** A hook's states that only move forward: the field of the record and each state's rank */
export interface HookForward {
    readonly field: string;
    readonly rank: Readonly<Record<string, number>>;
}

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
          /**
           * States that only move forward, for events that come late or twice: a record is merged only when its `field`
           * ranks above the stored record's (`rank`, state to number); a state not in `rank` is not delivered
           */
          readonly forward?: HookForward;
      }
    | { readonly kind: 'event'; readonly app: string; readonly event: string }
    /**
     * Read by the channel or phone adapter of the connection's template (docs/design/communication.md, Ports): messages
     * received become records of `messages` (reshaped by `map`), delivery reports move records of `deliveries`, calls
     * become threads of `threads` with their transcript lines in `messages`; each raises `event` on `app` when named
     */
    | {
          readonly kind: 'channel';
          readonly messages: string;
          readonly deliveries?: string;
          readonly threads?: string;
          readonly map?: Readonly<Record<string, string>>;
          readonly app?: string;
          readonly event?: string;
      };

/** An inbound hook of a connection: posted to `/hooks/<id>`, the id unguessable */
export interface Hook {
    readonly id: string;
    readonly name: string;
    readonly check: HookCheck;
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

/**
 * The page of the running app, `https://<host>/apps/<id>`, which a body or query value may start with
 * (`{app.page}/screens/{screen}`): where a provider sends the person back. What follows it stays on that page
 */
export const APP_PAGE = 'app.page';

/** The `{param}` names in a template; `{secret.<name>}` is not a param */
export function templateNames(template: string): string[] {
    return [...template.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1] as string).filter((name) => !name.startsWith('secret.') && name !== APP_PAGE);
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
    readonly check: HookCheck;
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
