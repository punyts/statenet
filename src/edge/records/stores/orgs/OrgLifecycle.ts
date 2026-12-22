import { SYSTEM_RECORDS } from '../../layout.js';
import { auditWrite } from '../../audit.js';
import { collection } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import type { PermissionStore } from '../../../stores/permissions.js';
import type { OrgExport, OrgLifecycleStore } from '../../../stores/orgs.js';
import { domainsIn, membersIn } from './orgRecords.js';
import { storedPolicy } from './OrgPolicies.js';
import type { WorkspaceRows } from './ports.js';

/**
 * An org's whole life past its people: its export (policies, domains, the entries under it, its workspace's rows and
 * people's state, the audit log) and its deletion. The org's records are its namespace; the rows of its workspace that
 * stay in Postgres come through `WorkspaceRows`
 */
export class OrgLifecycle implements OrgLifecycleStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly permissions: PermissionStore,
        private readonly rows: WorkspaceRows,
        private readonly now: () => Date = () => new Date()
    ) {}

    async exportData(orgId: string, workspaceId: string): Promise<OrgExport> {
        const workspace = await this.rows.export(workspaceId);
        const records = await this.records.read(orgId);
        const number = await this.permissions.numberOf(orgId);
        const permissions = number === undefined ? [] : await this.permissions.held({ owner: number });
        return {
            policy: { policy: storedPolicy(records) },
            domains: Object.values(domainsIn(records))
                .sort((a, b) => (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0))
                .map((domain) => ({ domain: domain.domain, verified_at: domain.verifiedAt ?? null })),
            permissions: permissions
                .slice()
                .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1))
                .map((entry) => ({
                    id: entry.id,
                    pattern: entry.pattern,
                    subject: entry.subject,
                    rights: entry.rights,
                    parent: entry.parent ?? null,
                    kind: entry.kind,
                    made_by: entry.madeBy ?? null,
                    created_at: entry.createdAt,
                    until: entry.until ?? null,
                    revoked_at: entry.revokedAt ?? null,
                    revoked_by: entry.revokedBy ?? null
                })),
            workspace,
            audit: Object.entries(collection(records, 'audit'))
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([id, event]) => ({
                    id,
                    actor_id: event['actorId'] ?? null,
                    action: event['action'],
                    target_kind: event['targetKind'] ?? null,
                    target_id: event['targetId'] ?? null,
                    detail: event['detail'] ?? {},
                    ip: event['ip'] ?? null,
                    at: event['at']
                }))
        };
    }

    /**
     * Deletes the rows of the org's workspace, revokes every entry under the org (entries are never deleted), and removes
     * the org's namespace whole: its workspace, members, groups, invites, domains, sign-in settings, policies and audit
     * log. The deletion is written to the system owner's audit log, with `detail` and the number of members the org had
     * (`members`). Answers the members it had
     */
    async remove(orgId: string, workspaceId: string, actorId: string, detail: Record<string, unknown>): Promise<string[]> {
        const members = Object.keys(membersIn(await this.records.read(orgId)));
        await this.rows.remove(workspaceId);
        const number = await this.permissions.numberOf(orgId);
        if (number !== undefined) await this.permissions.at(this.now()).revokeAll({ owner: number, live: true }, actorId);
        await this.records.remove(orgId);
        const write = auditWrite({ orgId, workspaceId, actorId, action: 'org.deleted', targetKind: 'org', targetId: orgId, detail: { ...detail, members: members.length } }, this.now());
        await this.records.change(SYSTEM_RECORDS, () => ({ writes: [write], result: undefined }));
        return members;
    }
}
