import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { TokenDevice } from '@punyts/state-sync';
import type { GrantContext } from '@punyts/state-sync/authority';
import type { AggregateLink } from '../mesh/Aggregate.js';
import { inProcessDevices } from '../mesh/LocalNode.js';
import { createTokenSockets } from '../mesh/TokenServer.js';
import { createWriteTokens } from '../mesh/WriteTokens.js';
import type { WriteTokenPolicy, WriteTokens } from '../mesh/WriteTokens.js';
import type { StatenetNode } from './StatenetNode.js';

/** How long a token taken online lasts, renewed by the device's heartbeat */
export const ONLINE_LEASE_MS = 5 * 60 * 1000;
/** How long a token taken for offline use lasts, unless the owner's policy says less */
export const OFFLINE_LEASE_MS = 24 * 60 * 60 * 1000;
/** The path of the token socket on the server's own origin (`ws://<host>/statenet/tokens`) */
export const TOKEN_PATH = '/statenet/tokens';

export interface MeshTokensOptions {
    /** Where a token's changes are saved, as one batch over its namespaces: the server's way to the aggregate */
    readonly aggregate: Pick<AggregateLink, 'persistBatch'>;
    /** The grant keys and revoked entries; without it only an owner takes a token over their own state */
    readonly context?: () => GrantContext;
    /** The owner's policy: whether its people's devices may take tokens, and the longest offline lease */
    readonly policy: (owner: string) => Promise<WriteTokenPolicy | undefined>;
}

/** The write tokens of a server's mesh node (docs/design/statenet-write-token.md): signed with the node's key over the namespaces it orders */
export function meshWriteTokens(node: StatenetNode, options: MeshTokensOptions): WriteTokens {
    return createWriteTokens({
        nodeId: node.nodeId,
        keys: node.keys,
        node: node.mesh.node,
        aggregate: options.aggregate,
        ...(options.context !== undefined && { context: options.context }),
        policy: options.policy,
        onlineMs: ONLINE_LEASE_MS,
        offlineMs: OFFLINE_LEASE_MS
    });
}

export interface WriteTokenHostOptions {
    /** The owner number of the person a device's request signs in as; undefined refuses it */
    readonly subjectOf: (request: IncomingMessage) => Promise<string | undefined>;
    /** The id of the agent acting for that person, when the request is an agent's: the actor of the changes it orders */
    readonly agentOf?: (request: IncomingMessage) => Promise<string | undefined>;
    /** Whether a socket from this origin is let in: the server's own pages */
    readonly origin: (origin: string | undefined) => boolean;
}

export interface WriteTokenHost {
    readonly tokens: WriteTokens;
    /** Takes an upgrade of the server's HTTP server on `TOKEN_PATH`; false for any other path */
    upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean;
    /**
     * A token device of `subject` in this process, for the server's own writes (a part step over several namespaces);
     * with `agent`, the agent acting for them, whose id its changes name as their actor
     */
    device(subject: string, agent?: string): Promise<TokenDevice>;
    close(): void;
}

/**
 * The write tokens of a server's node, as devices reach them: a socket on the server's own HTTP server at
 * `TOKEN_PATH`, signed in with the session cookie of the server's pages, and the devices of the server's own steps in
 * its process
 */
export function writeTokenHost(tokens: WriteTokens, options: WriteTokenHostOptions): WriteTokenHost {
    const sockets = createTokenSockets({ tokens, subjectOf: options.subjectOf, ...(options.agentOf !== undefined && { agentOf: options.agentOf }), origin: options.origin });
    const devices = inProcessDevices(tokens);
    return {
        tokens,
        upgrade: (request, socket, head) => {
            if (new URL(request.url ?? '/', 'http://statenet').pathname !== TOKEN_PATH) return false;
            sockets.upgrade(request, socket, head);
            return true;
        },
        device: (subject, agent) => devices.device(subject, agent),
        close: () => {
            devices.close();
            sockets.close();
            tokens.close();
        }
    };
}
