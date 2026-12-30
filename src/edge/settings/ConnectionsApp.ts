import { connectionTextsOf } from '../http/connectionText.js';
import type { ConnectionTexts, Said } from '../http/connectionText.js';
import type { PageLook } from '../http/pages.js';
import { fill } from '../http/text.js';
import type { Connection, Endpoint, Hook } from '../stores/connections.js';
import { CONNECTION_TEMPLATES } from '../connections/templates.js';
import { recordKey, workspaceRecords } from './SettingsPages.js';
import type { ManagedWorkspace } from './SettingsPages.js';

/** The system seed's Connections app (magnetic's `scripts/system/connections.mjs`), served at `/settings/connections` */
export const CONNECTIONS_PAGE = 'magnetic-connections';

/** A workspace on the page: one the person manages shows all its connections, another only their own */
export interface Place extends ManagedWorkspace {
    readonly manages: boolean;
}

/** What `GET /settings/connections` shows */
export interface ConnectionsView {
    readonly look: PageLook;
    readonly workspaces: readonly Place[];
    readonly workspace: Place;
    readonly connections: readonly Connection[];
    /** The connection opened: the first when none is asked for */
    readonly opened?: string;
    /** Where an OAuth provider sends the person back, to register with it */
    readonly redirectUri: string;
    /** The server's public origin, before a hook's `/hooks/<id>` */
    readonly origin: string;
    /** True: the workspace's org has turned connections off */
    readonly off?: boolean;
    readonly notice?: Said;
    readonly error?: Said;
}

/** The page's title in the person's language */
export const connectionsTitle = (look: PageLook): string => connectionTextsOf(look.language)['connections.pageTitle'];

/** What a change said, in the page's language: a reason from the server is shown as it came */
export function connectionSaid(look: PageLook, what: Said | undefined): string {
    if (what === undefined) return '';
    const t = connectionTextsOf(look.language);
    return typeof what === 'string' ? what : fill(t[what.key], { ...what.values });
}

/** The page of a workspace's connections with one opened */
export const connectionsHref = (workspaceId: string, connectionId?: string): string =>
    `/settings/connections?w=${encodeURIComponent(workspaceId)}${connectionId === undefined ? '' : `&c=${encodeURIComponent(connectionId)}`}`;

function authLine(t: ConnectionTexts, connection: Connection): string {
    const auth = connection.auth;
    const state = (set: boolean): string => (set ? t['connections.state.set'] : t['connections.state.notSet']);
    switch (auth.kind) {
        case 'none':
            return t['connections.auth.none'];
        case 'key':
            return fill(t[auth.in === 'header' ? 'connections.auth.keyHeader' : 'connections.auth.keyQuery'], { name: auth.name, state: state(connection.keySet) });
        case 'oauth-client':
            return fill(t['connections.auth.oauthClient'], { client: auth.clientId, state: state(connection.clientSecretSet) });
        case 'oauth-code':
            return fill(t['connections.auth.oauthCode'], {
                client: auth.clientId,
                state: state(connection.clientSecretSet),
                connected: connection.connected ? t['connections.state.connected'] : t['connections.state.notConnected']
            });
    }
}

/** An endpoint's call as the page shows it: its method, path and fixed query */
function callOf(endpoint: Endpoint): string {
    const query = Object.entries(endpoint.query ?? {})
        .map(([key, value]) => `${key}=${value}`)
        .join('&');
    return `${endpoint.method} ${endpoint.path}${query === '' ? '' : ` ?${query}`}`;
}

/** Headers as the page's `Name: value` lines */
const headerLines = (headers: Readonly<Record<string, string>> | undefined): string =>
    Object.entries(headers ?? {})
        .map(([name, value]) => `${name}: ${value}`)
        .join('\n');

/** What a hook checks and where it delivers, in the page's language */
function hookLine(t: ConnectionTexts, hook: Hook): string {
    const state = hook.secretSet ? t['connections.state.set'] : t['connections.state.notSet'];
    const check =
        hook.check.kind === 'hmac'
            ? fill(t['connections.hook.hmac'], { algorithm: hook.check.algorithm.toUpperCase(), header: hook.check.header, state })
            : hook.check.kind === 'token'
              ? fill(t['connections.hook.token'], { header: hook.check.header, state })
              : fill(t['connections.hook.adapter'], { adapter: hook.check.adapter, state });
    const deliver = hook.deliver.kind === 'dataset' ? fill(t['connections.hook.dataset'], { dataset: hook.deliver.dataset }) : hook.deliver.kind === 'channel' ? fill(t['connections.hook.channel'], { dataset: hook.deliver.messages }) : fill(t['connections.hook.event'], { event: hook.deliver.event, app: hook.deliver.app });
    return `${check} ${deliver}`;
}

/** What an endpoint answers: a value, or records at a path, mapped, over pages */
function answersLine(t: ConnectionTexts, endpoint: Endpoint): string {
    const base = endpoint.records === undefined || endpoint.records === '' ? t['connections.answersValue'] : `${t['connections.answersRecords']} ${endpoint.records}`;
    const extras = [endpoint.answer !== undefined && endpoint.answer !== 'json' ? endpoint.answer.toUpperCase() : '', endpoint.map === undefined ? '' : t['connections.mapped'], endpoint.pages === undefined ? '' : fill(t['connections.pages'], { kind: endpoint.pages.kind })].filter((each) => each !== '');
    return extras.length === 0 ? base : `${base} (${extras.join(', ')})`;
}

/** The fields of Change the address or sign-in, filled with the opened connection's */
function editFields(connection: Connection): Record<string, string> {
    const auth = connection.auth;
    return {
        editBaseUrl: connection.baseUrl,
        editHeaders: headerLines(connection.headers),
        editKind: auth.kind,
        editKeyIn: auth.kind === 'key' ? auth.in : 'header',
        editKeyName: auth.kind === 'key' ? auth.name : '',
        editKeyPrefix: auth.kind === 'key' ? (auth.prefix ?? '') : '',
        editClientId: auth.kind === 'oauth-client' || auth.kind === 'oauth-code' ? auth.clientId : '',
        editTokenUrl: auth.kind === 'oauth-client' || auth.kind === 'oauth-code' ? auth.tokenUrl : '',
        editAuthorizeUrl: auth.kind === 'oauth-code' ? auth.authorizeUrl : '',
        editScope: auth.kind === 'oauth-client' || auth.kind === 'oauth-code' ? (auth.scope ?? '') : ''
    };
}

/**
 * What the Connections page writes into its app once it is ready, by state path: the workspaces, the connections, the
 * one opened with its endpoints and sign-in (never a secret, only whether it is set), and what was just done or refused,
 * in the person's language
 */
export function connectionsData(view: ConnectionsView): Record<string, unknown> {
    const t = connectionTextsOf(view.look.language);
    const w = view.workspace.id;
    const here = view.workspace.own === true ? t['connections.own'] : view.workspace.name;
    const opened = view.connections.find((each) => each.id === view.opened) ?? view.connections[0];
    const secretField = opened === undefined || opened.auth.kind === 'none' ? undefined : opened.auth.kind === 'key' ? 'key' : 'clientSecret';
    const secretSet = opened !== undefined && (secretField === 'key' ? opened.keySet : opened.clientSecretSet);
    return {
        '$.data.workspaces': workspaceRecords(view.workspaces, t['connections.own']),
        '$.data.connections': Object.fromEntries(
            view.connections.map((connection, index) => [recordKey(index), { id: connection.id, name: connection.name, baseUrl: connection.baseUrl, href: connectionsHref(w, connection.id) }])
        ),
        '$.data.endpoints': Object.fromEntries(
            (opened?.endpoints ?? []).map((endpoint) => [
                endpoint.name,
                {
                    id: endpoint.name,
                    name: endpoint.name,
                    call: callOf(endpoint),
                    answers: answersLine(t, endpoint)
                }
            ])
        ),
        '$.data.hooks': Object.fromEntries(
            (opened?.hooks ?? []).map((hook, index) => [recordKey(index), { id: hook.id, name: hook.name, url: `${view.origin}/hooks/${hook.id}`, line: hookLine(t, hook) }])
        ),
        '$.data.templates': Object.fromEntries(CONNECTION_TEMPLATES.map((template) => [template.name, { id: template.name, name: template.title, summary: template.summary }])),
        '$.data.connectionPage': {
            notice: connectionSaid(view.look, view.notice),
            error: connectionSaid(view.look, view.error),
            workspace: w,
            workspaceNow: w,
            several: view.workspaces.length > 1,
            manages: view.workspace.manages,
            hook: opened?.hooks[0]?.id ?? '',
            offLine: view.off === true ? fill(t['connections.off'], { org: here }) : '',
            canTry: view.off !== true,
            noneLine: view.connections.length === 0 ? fill(t['connections.none'], { workspace: here }) : '',
            redirectUri: view.redirectUri,
            opened: opened !== undefined,
            ...(opened !== undefined && {
                id: opened.id,
                name: opened.name,
                baseUrl: opened.baseUrl,
                authLine: authLine(t, opened),
                secretField: secretField ?? '',
                secretLabel: secretField === 'clientSecret' ? t['connections.clientSecret'] : t['connections.key'],
                secretPlaceholder: secretSet ? t['connections.secretIsSet'] : t['connections.secretNotSet'],
                canConnect: opened.auth.kind === 'oauth-code',
                connectLabel: opened.connected ? t['connections.connectAgain'] : t['connections.connect'],
                endpoint: opened.endpoints[0]?.name ?? '',
                deleteBox: fill(t['connections.deleteBox'], { name: opened.name }),
                yoursLine: opened.person === undefined ? '' : t['connections.yoursOnly'],
                secretNamesLine: opened.secretNames.length === 0 ? '' : fill(t['connections.namedSecrets'], { names: opened.secretNames.join(', ') }),
                headersLine: headerLines(opened.headers),
                ...editFields(opened)
            })
        }
    };
}
