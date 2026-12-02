import type { TokenDevice } from '@punyts/state-sync';
import type { OwnerNode } from '@punyts/state-sync/authority';
import type { NamespaceWorkspaces } from '../../node/stores.js';
import type { ServicesNode } from './workspaceServices.js';

/**
 * A server's owner node as one workspace's services order their parts and datasets with: each address is recorded in
 * the workspace before the node claims it or writes it, so the node's host starts it there and the aggregate saves it
 * there. Writes keep the access they are given (an agent's names the agent as the actor), and `device` the agent a
 * step's device acts for
 */
export function workspaceNode(node: Pick<OwnerNode, 'claim' | 'authorityOf' | 'write'>, device: (subject: string, agent?: string) => Promise<TokenDevice>, namespaces: Pick<NamespaceWorkspaces, 'record'>, workspaceId: string): ServicesNode {
    return {
        node: {
            claim: async (address) => {
                await namespaces.record(address, workspaceId);
                return node.claim(address);
            },
            authorityOf: (address) => node.authorityOf(address),
            write: async (address, change, via, access) => {
                await namespaces.record(address, workspaceId);
                return node.write(address, change, via, access);
            }
        },
        device
    };
}
