/**
 * Who is using an app, as its host writes it to `$.runtime.me` when the app mounts (docs/design/stateui-hard-ip-gaps.md,
 * G1): readable from expressions and logic, never synced. `owner` is the person's owner number, `party` their party in
 * the workspace (the id fields stamped `actor` take; null for an id that is no person, such as a test run), `name` the name
 * their account shows (null when there is none), `workspace` the workspace's owner number and `role` theirs in it
 */
export interface RuntimeMe {
    readonly owner: string;
    readonly party: string | null;
    readonly name: string | null;
    readonly workspace: string;
    readonly role: string;
}

/** The roles a host may name: an org's roles, the owner of an own workspace, and a guest of a shared app */
const ROLE = /^[a-z][a-z-]{0,31}$/;

/** A `RuntimeMe` read from untrusted text (a page attribute), or undefined when it is not one */
export function readRuntimeMe(text: string | undefined): RuntimeMe | undefined {
    if (text === undefined || text === '') return undefined;
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return undefined;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const { owner, party, name, workspace, role } = value as Record<string, unknown>;
    if (typeof owner !== 'string' || (typeof party !== 'string' && party !== null) || (typeof name !== 'string' && name !== null) || typeof workspace !== 'string' || typeof role !== 'string' || !ROLE.test(role)) return undefined;
    if (owner.length > 200 || (party !== null && party.length > 200) || (name !== null && name.length > 200) || workspace.length > 200) return undefined;
    return { owner, party, name, workspace, role };
}
