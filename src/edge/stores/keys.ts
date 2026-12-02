import type { GrantKey } from '@punyts/state-sync/authority';

/** A key that signs: its id and its private part (PKCS#8 DER, base64url) */
export interface SigningKey {
    readonly kid: string;
    readonly privateKey: string;
}

/** One Ed25519 signing key per owner, the private part kept sealed with the server's key */
export interface OwnerKeyStore {
    /** Whether the server can sign: it needs a secret key to keep private keys */
    readonly available: boolean;
    /** The owner's current signing key, made when it has none */
    signing(ownerId: string): Promise<SigningKey>;
    /** Retires the owner's current key and makes a new one; returns the new key's id */
    rotate(ownerId: string): Promise<string>;
    /** The public key of a key id, from the cache: load the keys of a token first (`load`) */
    keyOf(kid: string): GrantKey | undefined;
    /** The public key of a key id, read when the cache does not have it */
    find(kid: string): Promise<GrantKey | undefined>;
    /** Loads the public keys a token and the chain it embeds were signed with, so `keyOf` knows them */
    load(token: string): Promise<void>;
}
