import { connectionTextsOf } from '../http/connectionText.js';
import type { ConnectionTexts, Said } from '../http/connectionText.js';
import type { PageLook } from '../http/pages.js';
import { fill } from '../http/text.js';
import type { Connection, Endpoint } from '../stores/connections.js';
import { recordKey, workspaceRecords } from './SettingsPages.js';
import type { ManagedWorkspace } from './SettingsPages.js';

/** The system seed's Connections app (stateui-mcp's `scripts/system/connections.mjs`), served at `/settings/connections` */
export const CONNECTIONS_PAGE = 'magnetic-connections';

/** What `GET /settings/connections` shows */
export interface ConnectionsView {
    readonly look: PageLook;
    readonly workspaces: readonly ManagedWorkspace[];
    readonly workspace: ManagedWorkspace;
    readonly connections: readonly Connection[];
    /** The connection opened: the first when none is asked for */
    readonly opened?: string;
    /** Where an OAuth provider sends the person back, to register with it */
    readonly redirectUri: string;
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

/** The fields of Change the address or sign-in, filled with the opened connection's */
function editFields(connection: Connection): Record<string, string> {
    const auth = connection.auth;
    return {
        editBaseUrl: connection.baseUrl,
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
                    answers: endpoint.records === undefined || endpoint.records === '' ? t['connections.answersValue'] : `${t['connections.answersRecords']} ${endpoint.records}`
                }
            ])
        ),
        '$.data.connectionPage': {
            notice: connectionSaid(view.look, view.notice),
            error: connectionSaid(view.look, view.error),
            workspace: w,
            workspaceNow: w,
            several: view.workspaces.length > 1,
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
                hasSecret: secretField !== undefined,
                secretField: secretField ?? '',
                secretLabel: secretField === 'clientSecret' ? t['connections.clientSecret'] : t['connections.key'],
                secretPlaceholder: secretSet ? t['connections.secretIsSet'] : t['connections.secretNotSet'],
                canConnect: opened.auth.kind === 'oauth-code',
                connectLabel: opened.connected ? t['connections.connectAgain'] : t['connections.connect'],
                noEndpoints: opened.endpoints.length === 0,
                endpoint: opened.endpoints[0]?.name ?? '',
                deleteBox: fill(t['connections.deleteBox'], { name: opened.name }),
                ...editFields(opened)
            })
        }
    };
}
