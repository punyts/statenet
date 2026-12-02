import type { OrgRole } from './orgs.js';

/** The beta as its admin pages show it */
export interface BetaStatus {
    readonly slug: string;
    /** The beta org; undefined until the server makes it */
    readonly org?: { readonly id: string; readonly name: string };
    readonly taken: number;
    /** How many places there are; undefined for no limit */
    readonly places?: number;
}

/** What opening the beta link did: joined now, was already in the org, found it full, or found no beta org */
/** What opening the link did: `invited` takes no place, since an invite to the org waits for the person's verified email */
export type BetaJoin = 'joined' | 'member' | 'invited' | 'full' | 'closed';

export const BETA_ORG_NAME = 'Magnetic beta';

/** The beta: one org, joined through one link, whose first members get the free agent use */
export interface BetaStore {
    /** The beta org's slug */
    readonly slug: string;
    /** How many places; undefined for no limit */
    readonly places: number | undefined;
    /** The code in the beta link */
    readonly code: string;
    isCode(code: string): boolean;
    status(): Promise<BetaStatus>;
    /** The person's role in the beta org, if they are in it */
    roleOf(userId: string): Promise<OrgRole | undefined>;
    /** Joins the person to the beta org as a builder while a place is left */
    join(userId: string): Promise<BetaJoin>;
}
