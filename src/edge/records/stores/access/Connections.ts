import { randomUUID } from 'node:crypto';
import type { SecretBox } from '../../../auth/secrets.js';
import { CallRefused, checkUrl, type GuardOptions } from '../../../connections/guard.js';
import { type Connection, type ConnectionAuth, type ConnectionSecrets, type ConnectionStore, type Endpoint, isConnectionName, METHODS, type PendingOAuth, templateNames } from '../../../stores/connections.js';
import { tokenKey, type ConnectionRecord } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { collection, expiredIn, remove, set, type EdgeRecords, type EdgeWrite } from '../../records.js';
import { asJson } from './shared.js';

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const MAX_ENDPOINTS = 40;

/** A connection as its workspace's owner's records keep it: `ConnectionRecord`, with the workspace it is of */
export interface StoredConnection extends ConnectionRecord {
    readonly workspaceId: string;
    readonly auth: ConnectionAuth;
    readonly endpoints: readonly Endpoint[];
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

    private view(id: string, record: StoredConnection): Connection {
        const secrets = this.open(record.secrets);
        return {
            id,
            workspaceId: record.workspaceId,
            name: record.name,
            baseUrl: record.baseUrl,
            auth: record.auth,
            endpoints: record.endpoints,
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
        return Object.entries(connectionsOf(await this.records.read(workspaceId)))
            .map(([id, record]) => this.view(id, record))
            .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }

    async get(workspaceId: string, name: string): Promise<Connection | undefined> {
        return (await this.list(workspaceId)).find((connection) => connection.name === name);
    }

    async byId(id: string): Promise<Connection | undefined> {
        const owner = await this.ownerOf(id);
        const record = owner === undefined ? undefined : connectionsOf(await this.records.read(owner))[id];
        return record === undefined ? undefined : this.view(id, record);
    }

    /** The secrets of a connection, for the server's own calls; never sent anywhere else */
    async secretsOf(id: string): Promise<ConnectionSecrets> {
        const owner = await this.ownerOf(id);
        return this.open(owner === undefined ? undefined : connectionsOf(await this.records.read(owner))[id]?.secrets);
    }

    /** Makes a connection: a name, an https base URL and how it signs in */
    async create(workspaceId: string, userId: string, input: { readonly name: string; readonly baseUrl: string; readonly auth: ConnectionAuth }): Promise<Connection> {
        if (!isConnectionName(input.name)) throw new CallRefused('A connection name is lower-case letters, digits and dashes, starting with a letter.');
        const baseUrl = this.baseUrlOf(input.baseUrl);
        const auth = this.authOf(input.auth);
        const id = randomUUID();
        const at = this.now().toISOString();
        const record: StoredConnection = { workspaceId, name: input.name, baseUrl, auth, endpoints: [], createdBy: userId, createdAt: at, updatedAt: at };
        await this.records.change(workspaceId, (records) => {
            if (Object.values(connectionsOf(records)).some((connection) => connection.name === input.name)) throw new CallRefused('There is a connection with that name already.');
            return { writes: [set(asJson(record), 'connections', id)], result: undefined };
        });
        return this.view(id, record);
    }

    /** Changes the base URL and the sign-in; a change of sign-in kind forgets the old secrets */
    async update(id: string, input: { readonly baseUrl: string; readonly auth: ConnectionAuth }): Promise<void> {
        const auth = this.authOf(input.auth);
        const baseUrl = this.baseUrlOf(input.baseUrl);
        await this.changeConnection(
            id,
            (current) => {
                const { secrets, ...rest } = current;
                return { ...rest, baseUrl, auth, ...(auth.kind === current.auth.kind && secrets !== undefined && { secrets }) };
            },
            'No such connection.'
        );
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

    /** Takes a connection away, with its Connect sign-ins in flight */
    async remove(id: string): Promise<void> {
        const owner = await this.ownerOf(id);
        if (owner === undefined) return;
        await this.records.change(owner, (records) => {
            const writes: EdgeWrite[] = connectionsOf(records)[id] === undefined ? [] : [remove('connections', id)];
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

    private endpointOf(endpoint: Endpoint): Endpoint {
        if (!isConnectionName(endpoint.name)) throw new CallRefused('An endpoint name is lower-case letters, digits and dashes, starting with a letter.');
        if (!(METHODS as readonly string[]).includes(endpoint.method)) throw new CallRefused('A method is GET, POST, PUT, PATCH or DELETE.');
        const path = endpoint.path.trim() === '' ? '/' : endpoint.path.trim();
        if (!path.startsWith('/') || path.includes('//') || /(^|\/)\.\.?(\/|$)/.test(path) || /[?#\s]/.test(path)) throw new CallRefused('A path starts with / and has no query, fragment, spaces or dot segments; put the query in its own fields.');
        for (const name of templateNames(path)) if (!PARAM_NAME.test(name)) throw new CallRefused(`{${name}} is not a parameter name.`);
        const query = Object.fromEntries(Object.entries(endpoint.query ?? {}).filter(([key]) => key.trim() !== '').map(([key, value]) => [key.trim(), String(value)]));
        return {
            name: endpoint.name,
            method: endpoint.method,
            path,
            ...(Object.keys(query).length > 0 && { query }),
            ...(endpoint.body !== undefined && endpoint.method !== 'GET' && endpoint.method !== 'DELETE' && { body: endpoint.body }),
            ...(endpoint.records !== undefined && endpoint.records.trim() !== '' && { records: endpoint.records.trim() })
        };
    }
}
