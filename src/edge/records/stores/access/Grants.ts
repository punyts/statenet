import { randomBytes, randomUUID } from 'node:crypto';
import { appPattern, linkSubject, ownerSubject, type Permission, type PermissionKind } from '../../../stores/permissions.js';
import type { Grant, GrantRight, GrantStore, SharedAccess } from '../../../stores/sharing.js';
import { tokenKey } from '../../layout.js';
import { collection, remove, type EdgeRecords } from '../../records.js';
import { oldestFirst, PermissionBook } from './PermissionBook.js';
import { Permissions } from './Permissions.js';
import { numberOf, type OwnerNames, workspaceOfNumber } from './shared.js';

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const LINK_KINDS: readonly PermissionKind[] = ['link.view', 'link.use', 'link.remix'];
const SHOWING_KINDS: readonly PermissionKind[] = ['link.view', 'link.use'];

type Showing = Grant & { readonly right: 'view' | 'use' };

/** Whether a grant shows the app (`view` or `use`); a remix link gives only a copy */
function shows(grant: Grant): grant is Showing {
    return grant.right === 'view' || grant.right === 'use';
}

/** The app id of an app's pattern */
const appOf = (pattern: string): string => pattern.slice('$.instance.'.length);

/**
 * The share links of every app, as entries of the permission table in the records of the owner of the workspace the
 * app lives in (docs/design/statenet-permissions.md, "Today's mechanisms as entries"): a link is an entry whose subject
 * is `link:<id>`, and opening it passes it on to the person who opened it (`opened`), in the same records. Revoking a
 * link revokes everyone who opened it. A revoked entry is kept, so the people who opened it can be told, and their
 * browsers can delete what they kept of the app, when they come back. `ownerId` is the workspace the app lives in. A
 * link is found by its token through the `permission-token` lookup, which keys by the token's hash
 */
export class Grants implements GrantStore {
    private readonly permissions: Permissions;

    constructor(
        private readonly records: EdgeRecords,
        private readonly numbers: OwnerNames,
        private readonly now: () => Date = () => new Date()
    ) {
        this.permissions = new Permissions(records, numbers, now);
    }

    /** The permissions of the owner of a number, as a book */
    private async book(number: string): Promise<PermissionBook> {
        const owner = await workspaceOfNumber(this.numbers, number);
        return new PermissionBook(number, owner === undefined ? {} : await this.records.read(owner));
    }

    /** A link of a book as a grant, with the people who opened it (who did not take it off their apps) */
    private grantOf(book: PermissionBook, entry: Permission, workspaceId: string): Grant {
        const members: Record<string, string> = {};
        for (const opened of book.all()) {
            if (opened.parent !== entry.id || opened.kind !== 'opened' || opened.madeBy === undefined || opened.revokedBy === opened.madeBy) continue;
            const known = members[opened.madeBy];
            if (known === undefined || opened.createdAt < known) members[opened.madeBy] = opened.createdAt;
        }
        return {
            id: entry.id,
            token: entry.token ?? '',
            ownerId: workspaceId,
            appId: appOf(entry.pattern),
            appName: entry.label ?? '',
            right: entry.kind.slice('link.'.length) as GrantRight,
            createdAt: entry.createdAt,
            ...(entry.revokedAt !== undefined && { revokedAt: entry.revokedAt }),
            members
        };
    }

    /** The links of an owner's book a test takes, as grants */
    private async linksOf(number: string, take: (entry: Permission) => boolean): Promise<Grant[]> {
        const workspaceId = await workspaceOfNumber(this.numbers, number);
        if (workspaceId === undefined) return [];
        const book = await this.book(number);
        return book
            .all()
            .filter((entry) => LINK_KINDS.includes(entry.kind) && take(entry))
            .map((entry) => this.grantOf(book, entry, workspaceId));
    }

    /** One link by id, revoked or not */
    private async link(id: string): Promise<Grant | undefined> {
        const entry = await this.permissions.get(id);
        if (entry === undefined || !LINK_KINDS.includes(entry.kind)) return undefined;
        return (await this.linksOf(entry.owner, (each) => each.id === id))[0];
    }

    async create(ownerId: string, app: { readonly id: string; readonly name: string }, right: GrantRight, createdBy?: string): Promise<Grant> {
        const owner = await numberOf(this.numbers, ownerId);
        if (owner === undefined) throw new Error('No owner number is known for that workspace');
        const id = randomUUID();
        await this.permissions.make({ id, owner, pattern: appPattern(app.id), subject: linkSubject(id), rights: ['read'], kind: `link.${right}`, token: randomBytes(24).toString('base64url'), label: app.name, ...(createdBy !== undefined && { madeBy: createdBy }) });
        return (await this.link(id)) as Grant;
    }

    async byToken(token: string): Promise<Grant | undefined> {
        if (!TOKEN.test(token)) return undefined;
        const hit = (await this.records.find('permission-token', tokenKey(token)))[0];
        if (hit === undefined) return undefined;
        const number = await numberOf(this.numbers, hit.owner);
        const id = hit.path.slice('$.permissions.'.length);
        return number === undefined ? undefined : (await this.linksOf(number, (entry) => entry.id === id))[0];
    }

    async forApp(ownerId: string, appId: string): Promise<Grant[]> {
        const owner = await numberOf(this.numbers, ownerId);
        if (owner === undefined) return [];
        const pattern = appPattern(appId);
        const grants = await this.linksOf(owner, (entry) => entry.pattern === pattern);
        return grants.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    }

    /**
     * Records that a person opened a live link: the link is passed on to them. The owner is never a member of their own
     * app. A first opening forgets that they rejected the app, which then waits on their Your apps again
     */
    async join(grantId: string, userId: string): Promise<Grant | undefined> {
        const link = await this.permissions.get(grantId);
        const number = await numberOf(this.numbers, userId);
        if (link !== undefined && LINK_KINDS.includes(link.kind) && link.revokedAt === undefined && number !== undefined && number !== link.owner) {
            const opened = await this.permissions.held({ owner: link.owner, kinds: ['opened'], madeBy: userId, live: true });
            if (!opened.some((entry) => entry.parent === grantId)) {
                await this.permissions.make({ owner: link.owner, pattern: link.pattern, subject: ownerSubject(number), rights: ['read'], kind: 'opened', parent: grantId, madeBy: userId });
                const appId = appOf(link.pattern);
                await this.records.change(userId, (records) => ({
                    writes: Object.entries(collection(records, 'shareAnswers'))
                        .filter(([, answer]) => typeof answer['appId'] === 'string' && answer['appId'].toLowerCase() === appId && answer['answer'] === 'rejected')
                        .map(([key]) => remove('shareAnswers', key)),
                    result: undefined
                }));
            }
        }
        return this.link(grantId);
    }

    async revoke(ownerId: string, grantId: string, by?: string): Promise<Grant | undefined> {
        const grant = await this.link(grantId);
        if (grant === undefined || grant.ownerId.toLowerCase() !== ownerId.toLowerCase()) return undefined;
        await this.permissions.revoke(grantId, by ?? ownerId);
        return this.link(grantId);
    }

    async revokeApp(ownerId: string, appId: string): Promise<Grant[]> {
        const live = (await this.forApp(ownerId, appId)).filter((grant) => grant.revokedAt === undefined);
        for (const grant of live) await this.permissions.revoke(grant.id, ownerId);
        const revoked = new Set(live.map((grant) => grant.id));
        return (await this.forApp(ownerId, appId)).filter((grant) => revoked.has(grant.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    }

    /**
     * The person's openings of links, by the books of the owners whose links they opened (found by the
     * `permission-maker` lookup, which carries each entry's kind and pattern), with the links they opened
     */
    private async openings(userId: string, pattern?: string): Promise<Array<{ readonly opened: Permission; readonly link: Showing | undefined }>> {
        const owners = new Set<string>();
        for (const hit of await this.records.find('permission-maker', userId)) {
            if (hit.value['kind'] === 'opened' && (pattern === undefined || hit.value['pattern'] === pattern)) owners.add(hit.owner);
        }
        const found: Array<{ readonly opened: Permission; readonly link: Showing | undefined }> = [];
        for (const owner of owners) {
            const number = await numberOf(this.numbers, owner);
            const workspaceId = number === undefined ? undefined : await workspaceOfNumber(this.numbers, number);
            if (number === undefined || workspaceId === undefined) continue;
            const book = await this.book(number);
            for (const opened of book.held({ kinds: ['opened'], madeBy: userId, ...(pattern !== undefined && { pattern }) })) {
                const parent = opened.parent === undefined ? undefined : book.get(opened.parent);
                const link = parent !== undefined && SHOWING_KINDS.includes(parent.kind) ? this.grantOf(book, parent, workspaceId) : undefined;
                found.push({ opened, link: link !== undefined && shows(link) ? link : undefined });
            }
        }
        return found.sort((a, b) => oldestFirst(a.opened, b.opened));
    }

    /**
     * What a person may do with an app that is not theirs: `use` before `view` among the live links they opened; else
     * a revoked one they had opened, so their browser can be told; else nothing. A link they took off their apps
     * themselves is neither
     */
    async access(appId: string, userId: string): Promise<SharedAccess | undefined> {
        const openings = (await this.openings(userId, appPattern(appId))).filter(({ opened }) => opened.revokedBy !== opened.madeBy);
        // each opening as the person holds it: revoked when it or its link was
        const held = openings.flatMap(({ opened, link }): Array<Showing & { readonly entry: string }> => {
            if (link === undefined) return [];
            const revokedAt = opened.revokedAt ?? link.revokedAt;
            const { revokedAt: _ignored, ...rest } = link;
            return [revokedAt === undefined ? { ...rest, entry: opened.id } : { ...rest, entry: opened.id, revokedAt }];
        });
        const live = held.filter((grant) => grant.revokedAt === undefined);
        const best = live.find((grant) => grant.right === 'use') ?? live[0];
        if (best !== undefined) return best.right === 'view' && held.some((grant) => grant.right === 'use' && grant.revokedAt !== undefined) ? { live: best, usedBefore: true } : { live: best };
        const revoked = held.sort((a, b) => (b.revokedAt ?? '').localeCompare(a.revokedAt ?? ''))[0];
        return revoked === undefined ? undefined : { revoked };
    }

    async sharedWith(userId: string): Promise<Grant[]> {
        const links = new Map<string, Showing>();
        for (const { opened, link } of await this.openings(userId)) {
            if (link !== undefined && opened.revokedAt === undefined && link.revokedAt === undefined) links.set(link.id, link);
        }
        const byApp = new Map<string, Grant>();
        const ordered = [...links.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        for (const grant of ordered) {
            const known = byApp.get(grant.appId);
            if (known === undefined || (known.right === 'view' && grant.right === 'use')) byApp.set(grant.appId, grant);
        }
        return [...byApp.values()].sort((a, b) => a.appName.localeCompare(b.appName));
    }
}

