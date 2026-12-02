/** A person on the statenet: the owner of their apps and state. Sign-in identities point at one */
export interface User {
    readonly id: string;
    readonly name: string;
    readonly email?: string;
    readonly picture?: string;
    readonly createdAt: string;
}

/** Who a provider says someone is: the provider's name and its stable id of them (OIDC `sub`) */
export interface Identity {
    readonly provider: string;
    readonly subject: string;
}

/** The identity of an account that signs in with links sent to its address; its subject is the address, lower case */
export const EMAIL_PROVIDER = 'email';

/** What a provider tells about the person when they sign in */
export interface Profile {
    readonly name: string;
    readonly email?: string;
    /** Whether the provider says it checked the email; only a verified email may later join an org by its domain */
    readonly emailVerified?: boolean;
    readonly picture?: string;
}
