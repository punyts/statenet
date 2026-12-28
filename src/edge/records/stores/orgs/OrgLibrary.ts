import { recordAt } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import type { JsonObject } from '../../lookups.js';
import { OrgError, SERVER_ACTOR } from '../../../stores/orgs.js';
import type { LibraryGrant, OrgLibraryStore } from '../../../stores/orgs.js';
import { collection } from '../../records.js';
import { Draft, orgIn, roleIn, UUID } from './orgRecords.js';

/** `libraryGrants.<reader workspace id>` */
interface GrantRecord {
    readonly publisher: string;
    readonly reader: string;
    readonly grantedAt: string;
    readonly grantedBy?: string;
}

/** `storage` */
interface StorageRecord {
    readonly bytes: number;
    readonly updatedAt: string;
}

/** The most an org may be given: 10 TiB */
const MAX_ORG_BYTES = 10 * 1024 ** 4;

/**
 * Each org's library grants and storage (docs/design/magnetic-market.md, "Library grants and the org's storage"), in
 * the org's namespace: `libraryGrants.<reader workspace id>`, found by the reader through the `library-grant` lookup,
 * and `storage`. Grants are the server's or an owner's; the storage is the server's alone. Every change is audited
 */
export class OrgLibrary implements OrgLibraryStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    async grant(actorId: string | typeof SERVER_ACTOR, orgId: string, readerWorkspaceId: string): Promise<void> {
        if (!UUID.test(readerWorkspaceId)) throw new OrgError(400, 'Name the workspace that reads the library.');
        const by = actorId === SERVER_ACTOR ? undefined : actorId;
        await this.records.change(orgId, (records) => {
            const org = this.ownerOf(records, orgId, by);
            if (readerWorkspaceId === org.workspaceId) throw new OrgError(400, 'An org reads its own library already.');
            const draft = new Draft(records, this.now());
            if (recordAt(records, 'libraryGrants', readerWorkspaceId) !== undefined) return draft.done(undefined);
            draft.set({ publisher: orgId, reader: readerWorkspaceId, grantedAt: draft.now.toISOString(), ...(by !== undefined && { grantedBy: by }) } satisfies GrantRecord, 'libraryGrants', readerWorkspaceId);
            draft.audit({ orgId, ...(by !== undefined && { actorId: by }), action: 'library.granted', targetKind: 'workspace', targetId: readerWorkspaceId });
            return draft.done(undefined);
        });
    }

    async revoke(actorId: string | typeof SERVER_ACTOR, orgId: string, readerWorkspaceId: string): Promise<void> {
        const by = actorId === SERVER_ACTOR ? undefined : actorId;
        await this.records.change(orgId, (records) => {
            this.ownerOf(records, orgId, by);
            const draft = new Draft(records, this.now());
            if (recordAt(records, 'libraryGrants', readerWorkspaceId) === undefined) return draft.done(undefined);
            draft.remove('libraryGrants', readerWorkspaceId);
            draft.audit({ orgId, ...(by !== undefined && { actorId: by }), action: 'library.revoked', targetKind: 'workspace', targetId: readerWorkspaceId });
            return draft.done(undefined);
        });
    }

    async grants(orgId: string): Promise<LibraryGrant[]> {
        const grants = collection(await this.records.read(orgId), 'libraryGrants') as unknown as Record<string, GrantRecord>;
        return Object.values(grants).map((grant) => ({ publisher: grant.publisher, reader: grant.reader, grantedAt: grant.grantedAt }));
    }

    async publishersFor(readerWorkspaceId: string): Promise<string[]> {
        return [...new Set((await this.records.find('library-grant', readerWorkspaceId)).map((hit) => hit.owner))];
    }

    async bytes(orgId: string): Promise<number | undefined> {
        const storage = recordAt(await this.records.read(orgId), 'storage') as StorageRecord | undefined;
        return typeof storage?.bytes === 'number' ? storage.bytes : undefined;
    }

    async setBytes(actorId: typeof SERVER_ACTOR, orgId: string, bytes: number | null): Promise<void> {
        if (actorId !== SERVER_ACTOR) throw new OrgError(403, 'Only the server sets what an org may keep.');
        if (bytes !== null && (!Number.isInteger(bytes) || bytes < 0 || bytes > MAX_ORG_BYTES)) throw new OrgError(400, 'An org keeps 0 bytes to 10 TiB.');
        await this.records.change(orgId, (records) => {
            this.ownerOf(records, orgId, undefined);
            const draft = new Draft(records, this.now());
            if (bytes === null) draft.remove('storage');
            else draft.set({ bytes, updatedAt: draft.now.toISOString() } satisfies StorageRecord, 'storage');
            draft.audit({ orgId, action: 'storage.changed', targetKind: 'org', targetId: orgId, detail: { bytes } });
            return draft.done(undefined);
        });
    }

    /** The org, when the actor (none: the server) may change its library; refuses otherwise */
    private ownerOf(records: JsonObject, orgId: string, by: string | undefined) {
        const org = orgIn(records, orgId);
        if (org === undefined) throw new OrgError(404, 'No such org.');
        if (by !== undefined) {
            const role = roleIn(records, by);
            if (role === undefined) throw new OrgError(404, 'No such org.');
            if (role !== 'owner') throw new OrgError(403, 'Only an owner of the org grants its library.');
        }
        return org;
    }
}
