import { userStateAddress } from '../../stateui/index.js';
import { orgSubject } from '../grants/StateGrants.js';
import type { OwnerNumbers } from '../../node/index.js';
import type { StateGrants } from '../grants/StateGrants.js';
import { allows } from './AppAccess.js';
import type { AppAccess } from './AppAccess.js';
import { atLeast, OrgError, type OrgStore } from '../stores/orgs.js';
import { type EdgeStores } from '../stores/index.js';

/** The stores the instances of org apps read through */
export type InstanceStores = Pick<EdgeStores, 'heads' | 'directory' | 'apps' | 'orgs' | 'accounts'>;

/** One member's instance of an org app, as the list of who uses it shows it */
export interface InstanceSummary {
    readonly userId: string;
    readonly name: string;
    /** When their state was last saved */
    readonly updatedAt: string;
}

/** A member's instance of an org app as last saved, seen read only for support */
export interface SupportView extends InstanceSummary {
    /** What differs in their instance from the app's starting state: route, form values, choices */
    readonly instance: unknown;
    /** The records of their own (person) bindings, by binding */
    readonly data: Readonly<Record<string, { readonly model: string; readonly records: unknown }>>;
}

/**
 * The members' instances of an org app: who uses it and when they last did (for people who manage the app), and one
 * member's instance read only, for support (org admins and owners). Each support view is written to the audit log. The
 * state is what was last saved, so a change still in a member's open view may not be in it yet
 */
export class AppInstances {
    constructor(
        private readonly stores: InstanceStores,
        private readonly orgs: OrgStore,
        private readonly access: AppAccess,
        /** The org's standing read of each member's state, through which a support view reads, when the server can sign grants */
        private readonly grants?: StateGrants,
        /** The numbers owners go by in the addresses of their state */
        private readonly owners?: OwnerNumbers
    ) {}

    /** The members who have an instance of the app, the most recently used first */
    async list(actorId: string, orgId: string, workspaceId: string, appId: string): Promise<InstanceSummary[]> {
        if (!allows(await this.access.permission(actorId, workspaceId, appId), 'manage')) throw new OrgError(403, 'Only people who manage the app can see who uses it.');
        // Only the org's members, named from their accounts
        const rows = await this.stores.heads.users(workspaceId, appId);
        const members = new Set((await Promise.all(rows.map(async (row) => ((await this.stores.orgs.role(orgId, row.userId)) === undefined ? undefined : row.userId)))).filter((id) => id !== undefined));
        const people = await this.stores.accounts.users([...members]);
        return rows.filter((row) => members.has(row.userId)).map((row) => ({ userId: row.userId, name: people.get(row.userId)?.name ?? '', updatedAt: row.updatedAt.toISOString() }));
    }

    /** One member's instance of the app, read only, for an org admin or owner; written to the audit log */
    async view(actorId: string, orgId: string, workspaceId: string, appId: string, userId: string): Promise<SupportView> {
        // The read goes through the org's standing grant of the member's state: refused once it is revoked (they left)
        let grantId: string | undefined;
        if (this.grants !== undefined && (await this.stores.directory.isMember(orgId, userId))) {
            grantId = await this.grants.orgRead(orgId, userId);
            const token = await this.grants.tokenFor(grantId);
            const checked = await this.grants.check({ subject: orgSubject(orgId), grants: [token] }, { address: userStateAddress(userId, appId), path: '$', right: 'read' });
            if (!checked.ok) throw new OrgError(403, `The org may not read that person's state: ${checked.reason}`);
        }
        const role = await this.orgs.role(orgId, actorId);
        if (role === undefined) throw new OrgError(404, 'No such org.');
        if (!atLeast(role, 'admin')) throw new OrgError(403, "Only the org's admins and owners can open a member's instance.");
        const name = await this.stores.directory.memberName(orgId, userId);
        const app = await this.stores.apps.hasApp(workspaceId, appId);
        if (name === undefined || !app) throw new OrgError(404, 'That person has no instance of this app.');
        // Their own state of the app, at its statenet address
        await this.owners?.ensure(userId, workspaceId);
        const address = userStateAddress(userId, appId, this.owners);
        const state = await this.stores.heads.read(workspaceId, address);
        if (state === undefined) throw new OrgError(404, 'That person has no instance of this app.');
        const { data: records, localData, models, ...diff } = state.value;
        const modelOf = (typeof models === 'object' && models !== null && !Array.isArray(models) ? models : {}) as Record<string, unknown>;
        const bindings = typeof records === 'object' && records !== null && !Array.isArray(records) ? records : {};
        await this.orgs.audit({ orgId, workspaceId, actorId, action: 'instance.support_view', targetKind: 'app', targetId: appId, detail: { userId, ...(grantId !== undefined && { grantId }) } });
        return {
            userId,
            name,
            updatedAt: state.updatedAt.toISOString(),
            instance: localData === undefined ? diff : { ...diff, data: localData },
            data: Object.fromEntries(Object.entries(bindings).map(([binding, value]) => [binding, { model: typeof modelOf[binding] === 'string' ? modelOf[binding] : '', records: value }]))
        };
    }
}
