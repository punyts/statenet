import { randomBytes } from 'node:crypto';
import type { EdgeRecords } from '../../records.js';
import { OrgError, SCIM_NEEDS_DOMAIN } from '../../../stores/orgs.js';
import type { OrgScimStatus, OrgScimStore, OrgStore } from '../../../stores/orgs.js';
import { Draft, domainsIn, groupsIn, hashOf, orgIn, scimIn, scimUsersIn, UUID } from './orgRecords.js';
import type { ScimRecord } from './orgRecords.js';

/** A SCIM token: 32 random bytes, base64url */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** How stale `lastUsedAt` may get before a request writes it again */
const LAST_USED_EVERY_MS = 60_000;

/**
 * The owner's side of an org's SCIM (`scim` of the org's namespace, docs/design/magnetic-scim.md): turning it on and
 * off, and its token, of which only the hash is kept. Owners only, as for the org's sign-in
 */
export class OrgScim implements OrgScimStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly orgs: Pick<OrgStore, 'require'>,
        private readonly now: () => Date = () => new Date()
    ) {}

    async status(actorId: string, orgId: string): Promise<OrgScimStatus | undefined> {
        await this.orgs.require(orgId, actorId, 'owner');
        const records = await this.records.read(orgId);
        const scim = scimIn(records);
        if (scim === undefined) return undefined;
        const users = Object.values(scimUsersIn(records));
        return {
            createdAt: scim.createdAt,
            ...(scim.lastUsedAt !== undefined && { lastUsedAt: scim.lastUsedAt }),
            users: users.length,
            held: users.filter((user) => user.userId === undefined).length,
            groups: Object.values(groupsIn(records)).filter((group) => group.scim === true).length
        };
    }

    /** Whether the org takes its people by SCIM */
    async isOn(orgId: string): Promise<boolean> {
        return scimIn(await this.records.read(orgId)) !== undefined;
    }

    /** Turns SCIM on: the token, shown once. The org needs a verified domain */
    async enable(actorId: string, orgId: string): Promise<string> {
        await this.orgs.require(orgId, actorId, 'owner');
        const token = randomBytes(32).toString('base64url');
        await this.records.change(orgId, (records) => {
            if (!Object.values(domainsIn(records)).some((domain) => domain.verifiedAt !== undefined)) throw new OrgError(409, SCIM_NEEDS_DOMAIN);
            if (scimIn(records) !== undefined) throw new OrgError(409, 'SCIM is on already.');
            const draft = new Draft(records, this.now());
            const scim: ScimRecord = { tokenHash: hashOf(token), createdBy: actorId, createdAt: draft.now.toISOString() };
            draft.set(scim, 'scim');
            draft.audit({ orgId, actorId, action: 'scim.enabled', targetKind: 'org', targetId: orgId });
            return draft.done(undefined);
        });
        return token;
    }

    /** A new token; the old one stops at once */
    async replaceToken(actorId: string, orgId: string): Promise<string> {
        await this.orgs.require(orgId, actorId, 'owner');
        const token = randomBytes(32).toString('base64url');
        await this.records.change(orgId, (records) => {
            if (scimIn(records) === undefined) throw new OrgError(409, 'SCIM is off.');
            const draft = new Draft(records, this.now());
            const scim: ScimRecord = { tokenHash: hashOf(token), createdBy: actorId, createdAt: draft.now.toISOString() };
            draft.set(scim, 'scim');
            draft.audit({ orgId, actorId, action: 'scim.token_replaced', targetKind: 'org', targetId: orgId });
            return draft.done(undefined);
        });
        return token;
    }

    /** Turns SCIM off: the token and the held people go; members stay, and pushed groups become ordinary groups */
    async disable(actorId: string, orgId: string): Promise<void> {
        await this.orgs.require(orgId, actorId, 'owner');
        await this.records.change(orgId, (records) => {
            if (scimIn(records) === undefined) throw new OrgError(409, 'SCIM is off.');
            const draft = new Draft(records, this.now());
            draft.remove('scim');
            draft.remove('scimUsers');
            for (const [id, group] of Object.entries(groupsIn(records))) {
                if (group.scim !== true) continue;
                const { scim: _, externalId: __, scimMembers: ___, ...rest } = group;
                draft.set(rest, 'groups', id);
            }
            draft.audit({ orgId, actorId, action: 'scim.disabled', targetKind: 'org', targetId: orgId });
            return draft.done(undefined);
        });
    }

    /** Whether a token is the org's current one; notes its use */
    async accepts(orgId: string, token: string): Promise<boolean> {
        if (!TOKEN.test(token) || !UUID.test(orgId)) return false;
        const hash = hashOf(token);
        const records = await this.records.read(orgId);
        const scim = scimIn(records);
        if (orgIn(records, orgId) === undefined || scim === undefined || scim.tokenHash !== hash) return false;
        const now = this.now();
        if (scim.lastUsedAt === undefined || Date.parse(scim.lastUsedAt) < now.getTime() - LAST_USED_EVERY_MS) {
            await this.records.change(orgId, (current) => {
                const draft = new Draft(current, this.now());
                const kept = scimIn(current);
                if (kept !== undefined && kept.tokenHash === hash) draft.set({ ...kept, lastUsedAt: draft.now.toISOString() }, 'scim');
                return draft.done(undefined);
            });
        }
        return true;
    }
}
