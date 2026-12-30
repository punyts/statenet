/**
 * The party of each member of a workspace (docs/design/stateui-hard-ip-gaps.md, G1): one account per person per
 * workspace linking their user id to a party id, the id a model's `common.identity.party` record and every field stamped
 * `actor` carry. Made when the person joins the workspace (an org by invite, sign-in rule or SCIM), or the first time it
 * is asked for (the owner of their own workspace, a guest of a shared app), and kept after they leave, so what they wrote
 * still names them
 */
export interface PartyStore {
    /** The person's party in the workspace, made the first time it is asked for; undefined for an id that is no person (an agent, a test run) */
    partyOf(workspaceId: string, userId: string): Promise<string | undefined>;
    /** The person's party in the workspace, if they have one */
    find(workspaceId: string, userId: string): Promise<string | undefined>;
    /** The person a party of the workspace is, if any: how a notice addressed to a party finds its member */
    userOf(workspaceId: string, party: string): Promise<string | undefined>;
}
