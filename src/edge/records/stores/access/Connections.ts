import { randomBytes, randomUUID } from 'node:crypto';
import type { SecretBox } from '../../../auth/secrets.js';
import { CallRefused, checkUrl, type GuardOptions } from '../../../connections/guard.js';
import { ANSWER_KINDS, BODY_KINDS, type Connection, type ConnectionAuth, type ConnectionInput, type ConnectionSecrets, type ConnectionStore, type Endpoint, type FoundHook, type Hook, type HookCheck, type HookDelivery, type HookInput, isConnectionName, MAX_PAGES, METHODS, PAGE_KINDS, type PendingOAuth, templateNames } from '../../../stores/connections.js';
import { checkExpression, checkMap } from '../../../connections/mapping.js';
import { tokenKey, type ConnectionRecord } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { collection, expiredIn, remove, set, type EdgeRecords, type EdgeWrite } from '../../records.js';
import { asJson } from './shared.js';

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const MAX_ENDPOINTS = 40;
const MAX_HOOKS = 20;
const MAX_HEADERS = 20;
const MAX_NAMED_SECRETS = 10;
const SECRET_NAME = /^[A-Za-z0-9_-]{1,40}$/;
const DATASET_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,119}$/;
/** Headers a connection may not set: the sign-in's, and those the call itself sets */
const RESERVED_HEADERS = new Set(['host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'cookie']);

/** A hook as its connection's owner's records keep it (`hooks.<id>`), found by the `connection-hook` lookup */
interface HookRecord {
    readonly connectionId: string;
    readonly name: string;
    readonly check: HookCheck;
    readonly deliver: HookDelivery;
    /** Sealed with the server's key */
    readonly secret?: string;
}

/** A new hook's id: unguessable, and never integer-like (a record key) */
const hookId = (): string => `h${randomBytes(24).toString('base64url')}`;

/** The hooks of an owner's records, by id */
const hooksOf = (records: JsonObject): Record<string, HookRecord> => collection(records, 'hooks') as unknown as Record<string, HookRecord>;

/** A connection as its workspace's owner's records keep it: `ConnectionRecord`, with the workspace it is of */
export interface StoredConnection extends ConnectionRecord {
    readonly workspaceId: string;
    readonly auth: ConnectionAuth;
    readonly endpoints: readonly Endpoint[];
    readonly headers?: Readonly<Record<string, string>>;
    readonly person?: string;
    readonly template?: string;
}

/** A Connect sign-in in flight as the records keep it (`oauthStates.<tokenKey(state)>`) */
interface OAuthRecord {
    readonly connectionId: string;
    readonly userId: string;
    readonly verifier: string;
    readonly expiresAt: string;
}

/** The connections of an owner's records, by id */
const connectionsOf = (records: JsonObject): Record<string, StoredConnection> => collection(records, 'connections') as unknown as Record<string, StoredConnection>;

/**
 * The connections of each workspace, in its owner's records (`connections.<uuid>`), found by id through the
 * `connection` lookup; a name is the workspace's own. Their secrets are sealed with the server's key (`SecretBox`) and
 * kept as one sealed string; without a key, a connection can still be made with no sign-in, but no key or client
 * secret can be kept. A Connect sign-in in flight is kept by its state's hash beside its connection
 * (`oauthStates.<tokenKey(state)>`, with `expiresAt`), found by the `connection-oauth` lookup until it expires
 */
export class Connections implements ConnectionStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly box: SecretBox | undefined,
        private readonly guard: GuardOptions = {},
        private readonly now: () => Date = () => new Date()
    ) {}

    private view(id: string, record: StoredConnection, records: JsonObject): Connection {
        const secrets = this.open(record.secrets);
        const hooks = Object.entries(hooksOf(records))
            .filter(([, hook]) => hook.connectionId === id)
            .map(([hookKey, hook]): Hook => ({ id: hookKey, name: hook.name, check: hook.check, deliver: hook.deliver, secretSet: hook.secret !== undefined }))
            .sort((a, b) => a.name.localeCompare(b.name));
        return {
            id,
            workspaceId: record.workspaceId,
            name: record.name,
            baseUrl: record.baseUrl,
            auth: record.auth,
            ...(record.headers !== undefined && { headers: record.headers }),
            ...(record.person !== undefined && { person: record.person }),
            ...(record.template !== undefined && { template: record.template }),
            endpoints: record.endpoints,
            hooks,
            secretNames: Object.keys(secrets.named ?? {}).sort(),
            keySet: secrets.key !== undefined,
            clientSecretSet: secrets.clientSecret !== undefined,
            connected: secrets.refreshToken !== undefined || (record.auth.kind === 'oauth-code' && secrets.accessToken !== undefined),
            updatedAt: record.updatedAt
        };
    }

    private open(sealed: string | undefined): ConnectionSecrets {
        if (sealed === undefined || this.box === undefined) return {};
        try {
            return JSON.parse(this.box.open(sealed)) as ConnectionSecrets;
        } catch {
            return {};
        }
    }

    private seal(secrets: ConnectionSecrets): string | undefined {
        if (Object.keys(secrets).length === 0) return undefined;
        if (this.box === undefined) throw new CallRefused("This server has no secret key (EDGE_SECRET_KEY), so it cannot keep a connection's secrets.");
        return this.box.seal(JSON.stringify(secrets));
    }

    /** The owner whose records hold a connection */
    private async ownerOf(id: string): Promise<string | undefined> {
        return (await this.records.find('connection', id))[0]?.owner;
    }

    /** Changes a connection in its owner's records: `work` answers the record to keep; nothing for a connection that is not there */
    private async changeConnection(id: string, work: (record: StoredConnection) => StoredConnection, missing?: string): Promise<void> {
        const owner = await this.ownerOf(id);
        if (owner === undefined) {
            if (missing !== undefined) throw new CallRefused(missing);
            return;
        }
        const at = this.now().toISOString();
        await this.records.change(owner, (records) => {
            const current = connectionsOf(records)[id];
            if (current === undefined) {
                if (missing !== undefined) throw new CallRefused(missing);
                return { writes: [], result: undefined };
            }
            const next = { ...work(current), updatedAt: at };
            return { writes: [set(asJson(next), 'connections', id)], result: undefined };
        });
    }

    async list(workspaceId: string): Promise<Connection[]> {
        const records = await this.records.read(workspaceId);
        return Object.entries(connectionsOf(records))
            .map(([id, record]) => this.view(id, record, records))
            .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.person ?? '').localeCompare(b.person ?? ''));
    }

    async get(workspaceId: string, name: string, person?: string): Promise<Connection | undefined> {
        const named = (await this.list(workspaceId)).filter((connection) => connection.name === name);
        return (person === undefined ? undefined : named.find((connection) => connection.person === person)) ?? named.find((connection) => connection.person === undefined);
    }

    async byId(id: string): Promise<Connection | undefined> {
        const owner = await this.ownerOf(id);
        if (owner === undefined) return undefined;
        const records = await this.records.read(owner);
        const record = connectionsOf(records)[id];
        return record === undefined ? undefined : this.view(id, record, records);
    }

    /** A hook by its id, with its connection and opened secret */
    async hookById(id: string): Promise<FoundHook | undefined> {
        if (!/^h[A-Za-z0-9_-]{20,64}$/.test(id)) return undefined;
        const owner = (await this.records.find('connection-hook', id))[0]?.owner;
        if (owner === undefined) return undefined;
        const records = await this.records.read(owner);
        const hook = hooksOf(records)[id];
        const record = hook === undefined ? undefined : connectionsOf(records)[hook.connectionId];
        if (hook === undefined || record === undefined) return undefined;
        const connection = this.view(hook.connectionId, record, records);
        const found = connection.hooks.find((each) => each.id === id) as Hook;
        const secret = this.openText(hook.secret);
        return { connection, hook: found, ...(secret !== undefined && { secret }) };
    }

    private openText(sealed: string | undefined): string | undefined {
        if (sealed === undefined || this.box === undefined) return undefined;
        try {
            return this.box.open(sealed);
        } catch {
            return undefined;
        }
    }

    /** The secrets of a connection, for the server's own calls; never sent anywhere else */
    async secretsOf(id: string): Promise<ConnectionSecrets> {
        const owner = await this.ownerOf(id);
        return this.open(owner === undefined ? undefined : connectionsOf(await this.records.read(owner))[id]?.secrets);
    }

    /**
     * Makes a connection: a name, an https base URL, how it signs in, and its headers. A person's own (`person`) may
     * share its name with the workspace's and with other people's own: each person's logic uses theirs
     */
    async create(workspaceId: string, userId: string, input: ConnectionInput): Promise<Connection> {
        if (!isConnectionName(input.name)) throw new CallRefused('A connection name is lower-case letters, digits and dashes, starting with a letter.');
        const baseUrl = this.baseUrlOf(input.baseUrl);
        const auth = this.authOf(input.auth);
        const headers = this.headersOf(input.headers);
        const id = randomUUID();
        const at = this.now().toISOString();
        const record: StoredConnection = {
            workspaceId,
            name: input.name,
            baseUrl,
            auth,
            ...(headers !== undefined && { headers }),
            ...(input.person !== undefined && { person: input.person }),
            ...(input.template !== undefined && { template: input.template }),
            endpoints: [],
            createdBy: userId,
            createdAt: at,
            updatedAt: at
        };
        await this.records.change(workspaceId, (records) => {
            if (Object.values(connectionsOf(records)).some((connection) => connection.name === input.name && connection.person === input.person)) throw new CallRefused('There is a connection with that name already.');
            return { writes: [set(asJson(record), 'connections', id)], result: undefined };
        });
        return this.view(id, record, {});
    }

    /** Changes the base URL, the sign-in and the headers when given; a change of sign-in kind forgets the old secrets */
    async update(id: string, input: { readonly baseUrl: string; readonly auth: ConnectionAuth; readonly headers?: Readonly<Record<string, string>> }): Promise<void> {
        const auth = this.authOf(input.auth);
        const baseUrl = this.baseUrlOf(input.baseUrl);
        const headers = input.headers === undefined ? undefined : this.headersOf(input.headers);
        await this.changeConnection(
            id,
            (current) => {
                const { secrets, headers: oldHeaders, ...rest } = current;
                const kept = input.headers === undefined ? oldHeaders : headers;
                return { ...rest, baseUrl, auth, ...(kept !== undefined && { headers: kept }), ...(auth.kind === current.auth.kind && secrets !== undefined && { secrets }) };
            },
            'No such connection.'
        );
    }

    /** Keeps a named secret, sealed; an empty value takes it out */
    async setNamedSecret(id: string, name: string, value: string): Promise<void> {
        if (!SECRET_NAME.test(name) || name === 'key') throw new CallRefused('A secret name is letters, digits, dashes and underscores, and not key.');
        await this.withSecrets(id, (secrets) => {
            const named = { ...secrets.named };
            if (value.trim() === '') delete named[name];
            else named[name] = value.trim();
            if (Object.keys(named).length > MAX_NAMED_SECRETS) throw new CallRefused(`A connection has at most ${MAX_NAMED_SECRETS} named secrets.`);
            if (Object.keys(named).length === 0) delete secrets.named;
            else secrets.named = named;
        });
    }

    /** Adds a hook, or replaces the one of the same name (keeping its id and secret) */
    async setHook(id: string, input: HookInput): Promise<Hook> {
        if (!isConnectionName(input.name)) throw new CallRefused('A hook name is lower-case letters, digits and dashes, starting with a letter.');
        const check = this.checkOf(input.check);
        const deliver = this.deliveryOf(input.deliver);
        const owner = await this.ownerOf(id);
        if (owner === undefined) throw new CallRefused('No such connection.');
        return this.records.change(owner, (records) => {
            if (connectionsOf(records)[id] === undefined) throw new CallRefused('No such connection.');
            const hooks = Object.entries(hooksOf(records)).filter(([, hook]) => hook.connectionId === id);
            const same = hooks.find(([, hook]) => hook.name === input.name);
            if (same === undefined && hooks.length >= MAX_HOOKS) throw new CallRefused(`A connection has at most ${MAX_HOOKS} hooks.`);
            const key = same?.[0] ?? hookId();
            const secret = same?.[1].secret;
            const record: HookRecord = { connectionId: id, name: input.name, check, deliver, ...(secret !== undefined && { secret }) };
            return { writes: [set(asJson(record), 'hooks', key)], result: { id: key, name: input.name, check, deliver, secretSet: secret !== undefined } };
        });
    }

    async removeHook(id: string, hook: string): Promise<void> {
        const owner = await this.ownerOf(id);
        if (owner === undefined) return;
        await this.records.change(owner, (records) => ({ writes: hooksOf(records)[hook]?.connectionId === id ? [remove('hooks', hook)] : [], result: undefined }));
    }

    /** Keeps a hook's secret, sealed; an empty value takes it out */
    async setHookSecret(id: string, hook: string, value: string): Promise<void> {
        const owner = await this.ownerOf(id);
        if (owner === undefined) throw new CallRefused('No such connection.');
        const sealed = value.trim() === '' ? undefined : this.sealText(value.trim());
        await this.records.change(owner, (records) => {
            const current = hooksOf(records)[hook];
            if (current === undefined || current.connectionId !== id) throw new CallRefused('No such hook.');
            const { secret: _old, ...rest } = current;
            return { writes: [set(asJson({ ...rest, ...(sealed !== undefined && { secret: sealed }) }), 'hooks', hook)], result: undefined };
        });
    }

    private sealText(text: string): string {
        if (this.box === undefined) throw new CallRefused("This server has no secret key (EDGE_SECRET_KEY), so it cannot keep a hook's secret.");
        return this.box.seal(text);
    }

    /** Changes the secrets of a connection, opened and sealed again in the change */
    private async withSecrets(id: string, work: (secrets: ConnectionSecrets) => void): Promise<void> {
        await this.changeConnection(id, (current) => {
            const secrets = this.open(current.secrets);
            work(secrets);
            const sealed = this.seal(secrets);
            const { secrets: _old, ...rest } = current;
            return { ...rest, ...(sealed !== undefined && { secrets: sealed }) };
        });
    }

    /** Keeps a secret (the key or the client secret), sealed; an empty value takes it out */
    async setSecret(id: string, field: 'key' | 'clientSecret', value: string): Promise<void> {
        await this.withSecrets(id, (secrets) => {
            if (value.trim() === '') delete secrets[field];
            else secrets[field] = value.trim();
            if (field === 'clientSecret') {
                delete secrets.accessToken;
                delete secrets.refreshToken;
                delete secrets.expiresAt;
            }
        });
    }

    /** Keeps the tokens an OAuth sign-in or refresh gave */
    async saveTokens(id: string, tokens: { readonly accessToken: string; readonly refreshToken?: string; readonly expiresAt?: string }): Promise<void> {
        await this.withSecrets(id, (secrets) => {
            secrets.accessToken = tokens.accessToken;
            if (tokens.refreshToken !== undefined) secrets.refreshToken = tokens.refreshToken;
            if (tokens.expiresAt !== undefined) secrets.expiresAt = tokens.expiresAt;
            else delete secrets.expiresAt;
        });
    }

    /** Keeps a Connect sign-in in flight by its `state`, which only its hash is kept by, beside its connection; sweeps the expired first */
    async pendOAuth(state: string, pending: PendingOAuth): Promise<void> {
        const owner = await this.ownerOf(pending.connectionId);
        if (owner === undefined) throw new CallRefused('No such connection.');
        const record: OAuthRecord = { connectionId: pending.connectionId, userId: pending.userId, verifier: pending.verifier, expiresAt: pending.expiresAt.toISOString() };
        const now = this.now();
        await this.records.change(owner, (records) => ({ writes: [...expiredIn(records, 'expiresAt', now, 'oauthStates'), set(asJson(record), 'oauthStates', tokenKey(state))], result: undefined }));
    }

    /** Takes the Connect sign-in of a `state`, once; one that expired is not found */
    async takeOAuth(state: string): Promise<PendingOAuth | undefined> {
        const key = tokenKey(state);
        const hit = (await this.records.find('connection-oauth', key))[0];
        if (hit === undefined) return undefined;
        return this.records.change(hit.owner, (records) => {
            const record = collection(records, 'oauthStates')[key] as unknown as OAuthRecord | undefined;
            if (record === undefined) return { writes: [], result: undefined };
            return { writes: [remove('oauthStates', key)], result: { connectionId: record.connectionId, userId: record.userId, verifier: record.verifier, expiresAt: new Date(record.expiresAt) } };
        });
    }

    /** Adds an endpoint, or replaces the one of the same name */
    async setEndpoint(id: string, endpoint: Endpoint): Promise<void> {
        const checked = this.endpointOf(endpoint);
        await this.changeConnection(
            id,
            (current) => {
                const endpoints = [...current.endpoints.filter((each) => each.name !== checked.name), checked].sort((a, b) => a.name.localeCompare(b.name));
                if (endpoints.length > MAX_ENDPOINTS) throw new CallRefused(`A connection has at most ${MAX_ENDPOINTS} endpoints.`);
                return { ...current, endpoints };
            },
            'No such connection.'
        );
    }

    async removeEndpoint(id: string, name: string): Promise<void> {
        await this.changeConnection(id, (current) => ({ ...current, endpoints: current.endpoints.filter((each) => each.name !== name) }));
    }

    /** Takes a connection away, with its hooks and its Connect sign-ins in flight */
    async remove(id: string): Promise<void> {
        const owner = await this.ownerOf(id);
        if (owner === undefined) return;
        await this.records.change(owner, (records) => {
            const writes: EdgeWrite[] = connectionsOf(records)[id] === undefined ? [] : [remove('connections', id)];
            for (const [key, hook] of Object.entries(hooksOf(records))) if (hook.connectionId === id) writes.push(remove('hooks', key));
            for (const [key, pending] of Object.entries(collection(records, 'oauthStates'))) if (pending['connectionId'] === id) writes.push(remove('oauthStates', key));
            return { writes, result: undefined };
        });
    }

    private baseUrlOf(text: string): string {
        const url = checkUrl(text.trim(), this.guard);
        if (url.search !== '' || url.hash !== '') throw new CallRefused('A base URL has no query or fragment: put those in an endpoint.');
        return url.toString().replace(/\/+$/, '');
    }

    private authOf(auth: ConnectionAuth): ConnectionAuth {
        switch (auth.kind) {
            case 'none':
                return { kind: 'none' };
            case 'key':
                if (!HEADER_NAME.test(auth.name)) throw new CallRefused('Name the header or query parameter the key goes in, such as Authorization or api_key.');
                return { kind: 'key', in: auth.in === 'query' ? 'query' : 'header', name: auth.name, ...(auth.prefix !== undefined && auth.prefix !== '' && { prefix: auth.prefix.slice(0, 40) }) };
            case 'oauth-client':
                checkUrl(auth.tokenUrl, this.guard);
                if (auth.clientId.trim() === '') throw new CallRefused('Give the client id.');
                return { kind: 'oauth-client', tokenUrl: auth.tokenUrl, clientId: auth.clientId.trim(), ...(auth.scope !== undefined && auth.scope.trim() !== '' && { scope: auth.scope.trim() }) };
            case 'oauth-code':
                checkUrl(auth.authorizeUrl, this.guard);
                checkUrl(auth.tokenUrl, this.guard);
                if (auth.clientId.trim() === '') throw new CallRefused('Give the client id.');
                return { kind: 'oauth-code', authorizeUrl: auth.authorizeUrl, tokenUrl: auth.tokenUrl, clientId: auth.clientId.trim(), ...(auth.scope !== undefined && auth.scope.trim() !== '' && { scope: auth.scope.trim() }) };
            default:
                throw new CallRefused('A sign-in is none, key, oauth-client or oauth-code.');
        }
    }

    /** Headers checked: names a header may have and the call does not set itself, values of at most 1000 characters */
    private headersOf(headers: Readonly<Record<string, string>> | undefined): Record<string, string> | undefined {
        if (headers === undefined) return undefined;
        const entries = Object.entries(headers).filter(([name]) => name.trim() !== '');
        if (entries.length > MAX_HEADERS) throw new CallRefused(`At most ${MAX_HEADERS} headers.`);
        const checked: Record<string, string> = {};
        for (const [rawName, rawValue] of entries) {
            const name = rawName.trim();
            const value = String(rawValue).trim();
            if (!HEADER_NAME.test(name) || RESERVED_HEADERS.has(name.toLowerCase())) throw new CallRefused(`${name} is not a header a connection may set.`);
            if (value.length > 1000 || /[\r\n]/.test(value)) throw new CallRefused(`The header ${name} has a value of one line, at most 1000 characters.`);
            for (const param of templateNames(value)) if (!PARAM_NAME.test(param)) throw new CallRefused(`{${param}} is not a parameter name.`);
            checked[name] = value;
        }
        return Object.keys(checked).length === 0 ? undefined : checked;
    }

    private checkOf(check: HookCheck): HookCheck {
        switch (check?.kind) {
            case 'hmac':
                if (!HEADER_NAME.test(check.header ?? '')) throw new CallRefused('Name the header the signature comes in.');
                return {
                    kind: 'hmac',
                    header: check.header,
                    algorithm: check.algorithm === 'sha1' || check.algorithm === 'sha512' ? check.algorithm : 'sha256',
                    encoding: check.encoding === 'base64' ? 'base64' : 'hex',
                    ...(check.prefix !== undefined && check.prefix !== '' && { prefix: check.prefix.slice(0, 40) })
                };
            case 'token':
                if (!HEADER_NAME.test(check.header ?? '')) throw new CallRefused('Name the header the token comes in.');
                return { kind: 'token', header: check.header };
            case 'adapter':
                if (!/^[a-z][a-z0-9-]{0,39}$/.test(check.adapter ?? '')) throw new CallRefused('Name the adapter that checks the requests.');
                return { kind: 'adapter', adapter: check.adapter };
            default:
                throw new CallRefused('A hook checks its requests with an HMAC signature, a token or an adapter.');
        }
    }

    private deliveryOf(deliver: HookDelivery): HookDelivery {
        if (deliver?.kind === 'event') {
            if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(deliver.app ?? '')) throw new CallRefused('Name the app whose logic gets the event.');
            if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(deliver.event ?? '')) throw new CallRefused('Name the event: a letter, then letters, digits, _ and -.');
            return { kind: 'event', app: deliver.app, event: deliver.event };
        }
        if (deliver?.kind === 'channel') {
            for (const [field, value] of [['messages', deliver.messages], ['deliveries', deliver.deliveries], ['threads', deliver.threads]] as const) {
                if ((field === 'messages' || value !== undefined) && !DATASET_NAME.test(value ?? '')) throw new CallRefused(`Name the dataset of the ${field}.`);
            }
            if ((deliver.app === undefined) !== (deliver.event === undefined)) throw new CallRefused('A channel hook names both the app and the event it raises, or neither.');
            if (deliver.app !== undefined && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(deliver.app)) throw new CallRefused('Name the app whose logic gets the event.');
            if (deliver.event !== undefined && !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(deliver.event)) throw new CallRefused('Name the event: a letter, then letters, digits, _ and -.');
            const map = deliver.map === undefined ? undefined : checkMap(deliver.map);
            return {
                kind: 'channel',
                messages: deliver.messages,
                ...(deliver.deliveries !== undefined && { deliveries: deliver.deliveries }),
                ...(deliver.threads !== undefined && { threads: deliver.threads }),
                ...(map !== undefined && Object.keys(map).length > 0 && { map }),
                ...(deliver.app !== undefined && { app: deliver.app, event: deliver.event as string })
            };
        }
        if (deliver?.kind !== 'dataset') throw new CallRefused('A hook delivers into a dataset, as an event or through a channel.');
        if (!DATASET_NAME.test(deliver.dataset ?? '')) throw new CallRefused('Name the dataset the records go into.');
        const map = deliver.map === undefined ? undefined : checkMap(deliver.map);
        const records = deliver.records?.trim();
        const key = deliver.key?.trim();
        if (key !== undefined && key !== '') checkExpression(key, 'the key');
        const when = deliver.when?.trim();
        if (when !== undefined && when !== '') checkExpression(when, 'when');
        const forward = deliver.forward === undefined ? undefined : checkForward(deliver.forward);
        return {
            kind: 'dataset',
            dataset: deliver.dataset,
            ...(when !== undefined && when !== '' && { when }),
            ...(forward !== undefined && { forward }),
            ...(records !== undefined && records !== '' && { records }),
            ...(map !== undefined && Object.keys(map).length > 0 && { map }),
            ...(key !== undefined && key !== '' && { key })
        };
    }

    private endpointOf(endpoint: Endpoint): Endpoint {
        if (!isConnectionName(endpoint.name)) throw new CallRefused('An endpoint name is lower-case letters, digits and dashes, starting with a letter.');
        if (!(METHODS as readonly string[]).includes(endpoint.method)) throw new CallRefused('A method is GET, POST, PUT, PATCH or DELETE.');
        const path = endpoint.path.trim() === '' ? '/' : endpoint.path.trim();
        if (!path.startsWith('/') || path.includes('//') || /(^|\/)\.\.?(\/|$)/.test(path) || /[?#\s]/.test(path)) throw new CallRefused('A path starts with / and has no query, fragment, spaces or dot segments; put the query in its own fields.');
        for (const name of templateNames(path)) if (!PARAM_NAME.test(name)) throw new CallRefused(`{${name}} is not a parameter name.`);
        const query = Object.fromEntries(Object.entries(endpoint.query ?? {}).filter(([key]) => key.trim() !== '').map(([key, value]) => [key.trim(), String(value)]));
        const headers = this.headersOf(endpoint.headers);
        const hasBody = endpoint.body !== undefined && endpoint.method !== 'GET' && endpoint.method !== 'DELETE';
        if (endpoint.bodyKind !== undefined && !(BODY_KINDS as readonly string[]).includes(endpoint.bodyKind)) throw new CallRefused('A body is json, form or text.');
        if (endpoint.answer !== undefined && !(ANSWER_KINDS as readonly string[]).includes(endpoint.answer)) throw new CallRefused('An answer is json, text or csv.');
        const map = endpoint.map === undefined ? undefined : checkMap(endpoint.map);
        const pages = endpoint.pages === undefined ? undefined : this.pagesOf(endpoint.pages);
        return {
            name: endpoint.name,
            method: endpoint.method,
            path,
            ...(Object.keys(query).length > 0 && { query }),
            ...(headers !== undefined && { headers }),
            ...(hasBody && { body: endpoint.body }),
            ...(hasBody && endpoint.bodyKind !== undefined && endpoint.bodyKind !== 'json' && { bodyKind: endpoint.bodyKind }),
            ...(endpoint.answer !== undefined && endpoint.answer !== 'json' && { answer: endpoint.answer }),
            ...(endpoint.records !== undefined && endpoint.records.trim() !== '' && { records: endpoint.records.trim() }),
            ...(map !== undefined && Object.keys(map).length > 0 && { map }),
            ...(pages !== undefined && { pages }),
            ...(endpoint.leave !== undefined && endpoint.leave.trim() !== '' && { leave: endpoint.leave.trim() })
        };
    }

    private pagesOf(pages: NonNullable<Endpoint['pages']>): NonNullable<Endpoint['pages']> {
        if (!(PAGE_KINDS as readonly string[]).includes(pages.kind)) throw new CallRefused('Pages come by cursor, page, offset or link.');
        const param = pages.param?.trim();
        if (pages.kind !== 'link' && param !== undefined && param !== '' && !HEADER_NAME.test(param)) throw new CallRefused('Name the query parameter that carries the page.');
        if (pages.kind === 'cursor' && (pages.next ?? '').trim() === '') throw new CallRefused('Say where the next cursor is in the answer, such as meta.next.');
        const max = pages.max === undefined ? undefined : Math.round(Number(pages.max));
        if (max !== undefined && !(max >= 1 && max <= MAX_PAGES)) throw new CallRefused(`A call reads 1 to ${MAX_PAGES} pages.`);
        const start = pages.start === undefined ? undefined : Math.round(Number(pages.start));
        return {
            kind: pages.kind,
            ...(pages.kind !== 'link' && param !== undefined && param !== '' && { param }),
            ...(pages.kind === 'cursor' && { next: (pages.next as string).trim() }),
            ...(pages.kind === 'page' && start !== undefined && Number.isFinite(start) && { start }),
            ...(max !== undefined && { max })
        };
    }
}

/** A dataset hook's forward states: a field name and up to 20 states, each a name and a finite rank */
function checkForward(forward: unknown): NonNullable<Extract<HookDelivery, { kind: 'dataset' }>['forward']> {
    const { field, rank } = (forward ?? {}) as { field?: unknown; rank?: unknown };
    if (typeof field !== 'string' || !PARAM_NAME.test(field)) throw new CallRefused('forward names the field of the state: { field, rank }.');
    if (rank === null || typeof rank !== 'object' || Array.isArray(rank)) throw new CallRefused('forward ranks each state: { field, rank: { state: number } }.');
    const entries = Object.entries(rank as Record<string, unknown>);
    if (entries.length === 0 || entries.length > 20) throw new CallRefused('forward ranks 1 to 20 states.');
    for (const [state, value] of entries) {
        if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(state) || typeof value !== 'number' || !Number.isFinite(value)) throw new CallRefused('forward ranks each state, a name, with a number.');
    }
    return { field, rank: Object.fromEntries(entries) as Record<string, number> };
}
