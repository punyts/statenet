import { issueNodeCertificate, renewNodeCertificate } from '../mesh/certificates.js';
import type { NodeRole } from '../mesh/certificates.js';
import type { AuthorityKeys } from './stores.js';

/** How long a node certificate lasts: a node gets its next one while it runs, a server from itself, a relay over its link */
export const CERTIFICATE_MS = 7 * 24 * 3_600_000;

/**
 * The certificate authority of a statenet (docs/design/statenet-relays.md, "The mesh protocol"): an Ed25519 key pair
 * its storage keeps (`AuthorityKeys`), the same for every process on that storage. Every node signs its own certificate
 * with it at start, and the relays' are signed with it too
 */
export class StatenetAuthority {
    constructor(private readonly keys: AuthorityKeys) {}

    /** The authority's public key, which checks the certificates it signs */
    async publicKey(): Promise<string> {
        return (await this.keys.keys()).publicKey;
    }

    /** A node certificate signed by the authority, and the authority's public key that checks it */
    async issue(nodeId: string, role: NodeRole, publicKey: string, region = '', group?: string, endpoint?: string): Promise<{ certificate: string; authorityPublicKey: string }> {
        const authority = await this.keys.keys();
        return { certificate: issueNodeCertificate({ nodeId, role, region, publicKey, expires: Date.now() + CERTIFICATE_MS, ...(group === undefined ? {} : { group }), ...(endpoint === undefined ? {} : { endpoint }) }, authority.privateKey), authorityPublicKey: authority.publicKey };
    }

    /** The next certificate of one the authority signed and that has not ended: the same node, role and key, a later end */
    async renew(certificate: string): Promise<string | undefined> {
        return renewNodeCertificate(certificate, await this.keys.keys(), Date.now() + CERTIFICATE_MS, Date.now());
    }
}
