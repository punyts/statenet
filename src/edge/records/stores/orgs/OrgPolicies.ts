import type { JsonObject } from '../../lookups.js';
import { recordAt } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { atLeast, isWebDomain, MAX_WEB_DOMAINS, OrgError, POLICY_SWITCHES, policyOf, SERVER_ACTOR } from '../../../stores/orgs.js';
import type { OrgPolicy, OrgPolicyStore, OrgRole, PolicyChange } from '../../../stores/orgs.js';
import { Draft, membersIn, orgIn, roleIn } from './orgRecords.js';
import type { RetentionRows } from './ports.js';

/** The fields of the `policy` record that say who changed it and when, beside the policies */
const META = ['updatedAt', 'updatedBy'] as const;

/** The policies an org's `policy` record holds, without who changed them and when */
export function storedPolicy(records: JsonObject): Record<string, unknown> {
    const record = recordAt(records, 'policy');
    if (typeof record !== 'object' || record === null || Array.isArray(record)) return {};
    const policies: Record<string, unknown> = { ...record };
    for (const field of META) delete policies[field];
    return policies;
}

/**
 * Each org's policies (`policy` of the org's namespace). Admins change them, except `requireSso`, which only owners
 * change as they manage the org's sign-in. Every change is written to the audit log in the same change. The policies
 * are enforced where they apply: sign-in (`requireSso`, `autoJoin`), share links (`externalLinks`), calls to outside
 * APIs (`connections`), agent turns (`agentModels`, `monthlyBudget`, `agentWeb`, `agentWebDomains`), the retention sweep
 * (`retentionDays`) and write tokens (`deviceTokens`, `tokenOfflineHours`)
 */
export class OrgPolicies implements OrgPolicyStore {
    constructor(
        private readonly records: EdgeRecords,
        /** The models the server offers, which an org may narrow */
        private readonly models: () => readonly string[],
        /** Removes namespaces of a workspace whole, through the aggregate (docs/design/statenet-network.md, S11) */
        private readonly removeState: (workspaceId: string, addresses: readonly string[]) => Promise<void>,
        /** The workspace rows the retention sweep removes, which stay in Postgres */
        private readonly retention: RetentionRows,
        private readonly now: () => Date = () => new Date()
    ) {}

    async get(orgId: string): Promise<OrgPolicy> {
        return policyOf(storedPolicy(await this.records.read(orgId)), orgId);
    }

    /** The policies of every org a person is in, by org id */
    async ofMember(userId: string): Promise<Map<string, OrgPolicy>> {
        const policies = new Map<string, OrgPolicy>();
        for (const hit of await this.records.find('org-member', userId)) policies.set(hit.owner, await this.get(hit.owner));
        return policies;
    }

    /** Changes some policies; answers them all as they are now. `SERVER_ACTOR` is the server, giving its own orgs their first policies */
    async set(actorId: string | typeof SERVER_ACTOR, orgId: string, change: PolicyChange): Promise<OrgPolicy> {
        const checked = this.checked(change);
        const by = actorId === SERVER_ACTOR ? undefined : actorId;
        return this.records.change(orgId, (records) => {
            const role: OrgRole | undefined = orgIn(records, orgId) === undefined ? undefined : by === undefined ? 'owner' : roleIn(records, by);
            if (role === undefined) throw new OrgError(404, 'No such org.');
            if (!atLeast(role, 'admin')) throw new OrgError(403, 'Your role in the org does not allow this.');
            if (checked.requireSso !== undefined && role !== 'owner') throw new OrgError(403, 'Only an owner can change how people sign in.');
            const next: Record<string, unknown> = storedPolicy(records);
            for (const [name, value] of Object.entries(checked)) {
                if (value === null) delete next[name];
                else next[name] = value;
            }
            const draft = new Draft(records, this.now());
            draft.set({ ...next, updatedAt: draft.now.toISOString(), ...(by !== undefined && { updatedBy: by }) }, 'policy');
            draft.audit({ orgId, ...(by !== undefined && { actorId: by }), action: 'policy.changed', targetKind: 'org', targetId: orgId, detail: checked });
            return draft.done(policyOf(next, orgId));
        });
    }

    /** The change, each value checked; refuses one that is not a policy or not a value it can take */
    private checked(change: PolicyChange): PolicyChange {
        const out: Record<string, unknown> = {};
        for (const [name, value] of Object.entries(change)) {
            if (value === undefined) continue;
            if ((POLICY_SWITCHES as readonly string[]).includes(name)) {
                if (value !== null && typeof value !== 'boolean') throw new OrgError(400, `${name} is on or off.`);
            } else if (name === 'agentModels') {
                if (value !== null && (!Array.isArray(value) || value.length === 0 || !value.every((model) => typeof model === 'string' && this.models().includes(model))))
                    throw new OrgError(400, `Choose one or more of the models this server offers: ${this.models().join(', ')}.`);
            } else if (name === 'agentWebDomains') {
                if (value !== null && (!Array.isArray(value) || value.length === 0 || value.length > MAX_WEB_DOMAINS || !value.every((domain) => typeof domain === 'string' && isWebDomain(domain)) || new Set(value).size !== value.length))
                    throw new OrgError(400, `List 1 to ${MAX_WEB_DOMAINS} different host names, such as docs.example.com (no scheme, path or IP address), or none for any.`);
            } else if (name === 'retentionDays') {
                if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 3650)) throw new OrgError(400, 'Keep data for 1 to 3650 days, or leave it unset to keep it.');
            } else if (name === 'monthlyBudget') {
                if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000)) throw new OrgError(400, 'A monthly budget is 0 to 1,000,000 dollars, or unset for none.');
            } else if (name === 'tokenOfflineHours') {
                if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 24)) throw new OrgError(400, 'An offline write token lasts 1 to 24 hours, or unset for 24.');
            } else throw new OrgError(400, `There is no policy ${name}.`);
            out[name] = value;
        }
        return out as PolicyChange;
    }

    /**
     * Applies each org's `retentionDays`: deletes the chats of its apps older than that, and the instances and person
     * records of people no longer in the org not changed for that long, through the aggregate. Answers how many chat
     * entries and namespaces went
     */
    async applyRetention(now: Date = this.now()): Promise<number> {
        let removed = 0;
        for (const orgId of await this.records.owners('org')) {
            const records = await this.records.read(orgId);
            const org = orgIn(records, orgId);
            const days = storedPolicy(records)['retentionDays'];
            if (org === undefined || typeof days !== 'number') continue;
            const cutoff = new Date(now.getTime() - days * 86_400_000);
            const { chats, addresses } = await this.retention.sweep(org.workspaceId, cutoff, Object.keys(membersIn(records)));
            await this.removeState(org.workspaceId, addresses);
            removed += chats + addresses.length;
        }
        return removed;
    }
}
