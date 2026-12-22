import type { JsonValue } from '@punyts/state-sync';
import type { AuditEntry } from '../stores/orgs.js';
import { eventKey, SYSTEM_RECORDS } from './layout.js';
import { set } from './records.js';
import type { EdgeRecords, EdgeWrite } from './records.js';

/**
 * The write of an audit entry: appended at `audit.<eventKey>` of the namespace it is written to, never changed. An
 * org's entries go in the org's namespace, in the same change as what they record; an entry of no org (an org deleted)
 * goes in the system owner's (`SYSTEM_RECORDS`)
 */
export function auditWrite(entry: AuditEntry, at: Date): EdgeWrite {
    return set(
        JSON.parse(
            JSON.stringify({
                ...(entry.workspaceId !== undefined && { workspaceId: entry.workspaceId }),
                ...(entry.actorId !== undefined && { actorId: entry.actorId }),
                action: entry.action,
                ...(entry.targetKind !== undefined && { targetKind: entry.targetKind }),
                ...(entry.targetId !== undefined && { targetId: entry.targetId }),
                detail: entry.detail ?? {},
                ...(entry.ip !== undefined && { ip: entry.ip }),
                at: at.toISOString()
            })
        ) as JsonValue,
        'audit',
        eventKey(at)
    );
}

/** Writes an audit entry on its own: in its org's namespace, or the system owner's for an entry of no org */
export async function audit(records: EdgeRecords, entry: AuditEntry, at: Date = new Date()): Promise<void> {
    await records.change(entry.orgId ?? SYSTEM_RECORDS, () => ({ writes: [auditWrite(entry, at)], result: undefined }));
}
