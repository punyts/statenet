/**
 * What a share link gives the person who opens it:
 * - `view`: the owner's app, live and read only;
 * - `use`: their own instance of the app, so they can type into it and keep their own data;
 * - `remix`: a copy of the app in their own workspace, theirs to change
 */
export type GrantRight = 'view' | 'use' | 'remix';

export const GRANT_RIGHTS: readonly GrantRight[] = ['use', 'view', 'remix'];

/** A right on one app given to anyone with the link. Signing in is still needed, so every visit has a user behind it */
export interface Grant {
    readonly id: string;
    /** The random token in the link, 24 bytes in base64url */
    readonly token: string;
    readonly ownerId: string;
    readonly appId: string;
    /** The app's name when the link was made, for the pages of people who open it */
    readonly appName: string;
    readonly right: GrantRight;
    readonly createdAt: string;
    readonly revokedAt?: string;
    /** The people who opened the link, by user id, with when they first did */
    readonly members: Readonly<Record<string, string>>;
}

/** What a person may do with an app that is not theirs, through the links they opened */
export type SharedAccess =
    /** `usedBefore`: a live `view` of a person whose `use` link of the app was revoked, so their browser deletes what it kept of their own instance */
    | { readonly live: Grant & { readonly right: 'view' | 'use'; readonly entry: string }; readonly usedBefore?: true }
    | { readonly revoked: Grant & { readonly right: 'view' | 'use' } };

/** What a person said to an app shared with them; an app with no answer waits */
export type ShareAnswer = 'accepted' | 'rejected';

/** Share links of apps, each a permission entry, and the people who opened them */
export interface GrantStore {
    create(ownerId: string, app: { readonly id: string; readonly name: string }, right: GrantRight, createdBy?: string): Promise<Grant>;
    byToken(token: string): Promise<Grant | undefined>;
    forApp(ownerId: string, appId: string): Promise<Grant[]>;
    join(grantId: string, userId: string): Promise<Grant | undefined>;
    revoke(ownerId: string, grantId: string, by?: string): Promise<Grant | undefined>;
    revokeApp(ownerId: string, appId: string): Promise<Grant[]>;
    access(appId: string, userId: string): Promise<SharedAccess | undefined>;
    sharedWith(userId: string): Promise<Grant[]>;
}

/** Each person's answers to the apps shared with them */
export interface ShareAnswerStore {
    /** The person's answers, by app id */
    of(userId: string): Promise<Map<string, ShareAnswer>>;
    accept(userId: string, appId: string): Promise<void>;
    /** Takes an app shared with the person off their apps, and them off its links */
    reject(userId: string, appId: string): Promise<void>;
}
