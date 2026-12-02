import type { StateChanges } from '../../node/index.js';
import { type EdgeStores } from '../stores/index.js';
import { OrgError, type OrgStore } from '../stores/orgs.js';

/**
 * Everything an org holds, for its owners to keep or move elsewhere: the org, its members and groups, its policies and
 * domains (without their tokens), its apps and every other part (screens, logic, models, datasets), the permission
 * entries under the org (app access, links, shares; without links' tokens), each person's state of each app (by statenet address, records included), and the audit log. Stored media's bytes are left out; each stream's hash and size
 * are in. Written to the audit log
 */
export async function exportOrg(stores: Pick<EdgeStores, 'lifecycle'>, orgs: OrgStore, actorId: string, orgId: string): Promise<Record<string, unknown>> {
    await orgs.require(orgId, actorId, 'owner');
    const org = await orgs.get(orgId);
    if (org === undefined) throw new OrgError(404, 'No such org.');
    const workspaceId = org.workspaceId;
    const data = await stores.lifecycle.exportData(orgId, workspaceId);
    const exported = {
        format: 'magnetic-org-export/3',
        exportedAt: new Date().toISOString(),
        org: { id: org.id, slug: org.slug, name: org.name, createdAt: org.createdAt },
        members: await orgs.members(actorId, orgId),
        groups: await orgs.groups(actorId, orgId),
        policy: data.policy,
        domains: data.domains,
        permissions: data.permissions,
        ...data.workspace,
        audit: data.audit
    };
    await orgs.audit({ orgId, workspaceId, actorId, action: 'org.exported', targetKind: 'org', targetId: orgId });
    return exported;
}

/**
 * Deletes an org and every row of its workspace, in one transaction: its apps and parts, state, stored media, chats, links,
 * access, members, groups, invites, domains, provider and policies. The person must be an owner and type the org's
 * short name to confirm. The audit log keeps its events, and the deletion is its last one. Answers the org's workspace,
 * whose open views the caller closes
 */
export async function deleteOrg(
    stores: Pick<EdgeStores, 'lifecycle' | 'heads'>,
    state: StateChanges,
    orgs: OrgStore,
    actorId: string,
    orgId: string,
    confirm: string
): Promise<{ readonly workspaceId: string; readonly members: readonly string[] }> {
    await orgs.require(orgId, actorId, 'owner');
    const org = await orgs.get(orgId);
    if (org === undefined) throw new OrgError(404, 'No such org.');
    if (confirm.trim().toLowerCase() !== org.slug) throw new OrgError(400, `Type the org's short name (${org.slug}) to delete it.`);
    const workspaceId = org.workspaceId;
    // People's state of the org's apps, each namespace whole, through the aggregate (docs/design/statenet-network.md, S11)
    await state.remove(workspaceId, await stores.heads.addresses(workspaceId));
    const members = await stores.lifecycle.remove(orgId, workspaceId, actorId, { name: org.name, slug: org.slug });
    return { workspaceId, members };
}
