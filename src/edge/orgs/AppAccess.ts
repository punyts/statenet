import { addByteHashes } from '@punyts/state-sync';
import { copyAppParts } from '../../stateui/index.js';
import type { UiPartRepository } from '../../stateui/index.js';
import type { FunctionEntry } from '@punyts/stateui-app/core';
import type { StateChanges } from '../../node/index.js';
import { isMadeAppId } from '../inspector/constants.js';
import { ACCESS_KINDS, appPattern, groupSubject, membersSubject, ownerSubject, type Permission, type PermissionKind, type Right } from '../stores/permissions.js';
import { atLeast, OrgError, type OrgRole } from '../stores/orgs.js';
import { type EdgeStores } from '../stores/index.js';

export const APP_PERMISSIONS = ['view', 'use', 'edit', 'manage'] as const;
export type AppPermission = (typeof APP_PERMISSIONS)[number];

const RANK: Record<AppPermission, number> = { view: 0, use: 1, edit: 2, manage: 3 };

export function isAppPermission(value: unknown): value is AppPermission {
    return typeof value === 'string' && (APP_PERMISSIONS as readonly string[]).includes(value);
}

/** True when `permission` reaches at least `least` */
export function allows(permission: AppPermission | undefined, least: AppPermission): boolean {
    return permission !== undefined && RANK[permission] >= RANK[least];
}

function highest(permissions: Iterable<AppPermission | undefined>): AppPermission | undefined {
    let best: AppPermission | undefined;
    for (const permission of permissions) if (permission !== undefined && (best === undefined || RANK[permission] > RANK[best])) best = permission;
    return best;
}

/** Where an app lives for a person, and what they may do with it there */
export interface AppPlace {
    readonly workspaceId: string;
    /** The org whose workspace it is; absent for the person's own */
    readonly orgId?: string;
    readonly permission: AppPermission;
}

/** One entry of an app's access list */
export interface AccessEntry {
    readonly principalKind: 'user' | 'group';
    readonly principalId: string;
    readonly permission: AppPermission;
}

/** The kinds of entry that give access to an app of an org, as AppAccess reads them */
const APP_KINDS: readonly PermissionKind[] = [...ACCESS_KINDS, 'open', 'creator', 'admins'];

/** The stores app access reads */
export type AppAccessStores = Pick<EdgeStores, 'permissions' | 'directory' | 'apps'>;

/** What an entry gives on an app: `manage` with `share`, `edit` with `write`, else `view` for a view entry and `use` */
function levelOf(entry: Permission): AppPermission {
    if (entry.rights.includes('share')) return 'manage';
    if (entry.rights.includes('write')) return 'edit';
    return entry.kind === 'access.view' ? 'view' : 'use';
}

const RIGHTS_OF: Record<AppPermission, Right[]> = { view: ['read'], use: ['read'], edit: ['read', 'write'], manage: ['read', 'write', 'share'] };

/**
 * Who may do what with each app of an org, and where an app is, read from the permission table
 * (docs/design/statenet-permissions.md, "Today's mechanisms as entries"). In a person's own workspace they manage
 * everything. In an org's: owners and admins hold its whole tree (`admins`), whoever made an app manages it
 * (`creator`), and anyone else has the highest of the entries that reach them on the app: their own, their groups',
 * and `use` when the app is open to the org (`open`). Every route, tool and socket asks here
 */
export class AppAccess {
    constructor(private readonly stores: AppAccessStores) {}

    /** What a person may do with an app of a workspace; `undefined` for nothing */
    async permission(userId: string, workspaceId: string, appId: string): Promise<AppPermission | undefined> {
        if (workspaceId === userId) return 'manage';
        const org = await this.stores.directory.orgOfWorkspace(workspaceId, userId);
        if (org === undefined || org.role === undefined) return undefined;
        const holder = await this.stores.permissions.holder(userId);
        if (holder === undefined) return undefined;
        const entries = (await this.stores.permissions.holding(holder, org.number, appPattern(appId))).filter((entry) => APP_KINDS.includes(entry.kind));
        return highest(entries.map(levelOf));
    }

    /** The workspaces a person can reach apps in: their own first, then their orgs' */
    async workspacesOf(userId: string): Promise<Array<{ readonly workspaceId: string; readonly orgId?: string; readonly role?: OrgRole }>> {
        const orgs = await this.stores.directory.orgWorkspacesOf(userId);
        return [{ workspaceId: userId }, ...orgs];
    }

    /**
     * Where an app is for a person, and their permission there: their own workspace first, then their orgs'. An app they
     * may not even view is `undefined`, as if it did not exist
     */
    async locate(userId: string, appId: string): Promise<AppPlace | undefined> {
        const places = await this.workspacesOf(userId);
        const ids = places.map((place) => place.workspaceId);
        const found = await this.stores.apps.holding(appId, ids);
        for (const place of places) {
            if (!found.includes(place.workspaceId)) continue;
            const permission = await this.permission(userId, place.workspaceId, appId.toLowerCase());
            if (permission !== undefined) return { workspaceId: place.workspaceId, ...(place.orgId !== undefined && { orgId: place.orgId }), permission };
        }
        return undefined;
    }

    /** The apps of an org's workspace a person may at least view, with their permission, by app id */
    async visibleApps(userId: string, workspaceId: string): Promise<Map<string, AppPermission>> {
        const apps = await this.stores.apps.appIds(workspaceId);
        const visible = new Map<string, AppPermission>();
        for (const appId of apps) {
            const permission = await this.permission(userId, workspaceId, appId);
            if (permission !== undefined) visible.set(appId, permission);
        }
        return visible;
    }

    /** An app's access list and whether it is open to the org; for people who manage it */
    async list(actorId: string, workspaceId: string, appId: string): Promise<{ readonly openToOrg: boolean; readonly entries: readonly AccessEntry[] }> {
        if (!allows(await this.permission(actorId, workspaceId, appId), 'manage')) throw new OrgError(403, 'Only people who manage the app can see who has it.');
        const org = await this.stores.directory.orgOfWorkspace(workspaceId);
        const live = org === undefined ? [] : await this.stores.permissions.held({ owner: org.number, pattern: appPattern(appId), live: true, kinds: [...ACCESS_KINDS, 'open'] });
        const users = new Map((await this.stores.directory.peopleByNumber(live.map((entry) => entry.subject.slice('owner:'.length)))).map((row) => [row.number, row.id] as const));
        const entries: AccessEntry[] = [];
        for (const entry of live) {
            if (!entry.kind.startsWith('access.')) continue;
            const permission = entry.kind.slice('access.'.length) as AppPermission;
            if (entry.subject.startsWith('owner:')) {
                const id = users.get(entry.subject.slice('owner:'.length));
                if (id !== undefined) entries.push({ principalKind: 'user', principalId: id, permission });
            } else if (entry.subject.startsWith('group:')) {
                entries.push({ principalKind: 'group', principalId: entry.subject.slice(entry.subject.indexOf('.') + 1), permission });
            }
        }
        entries.sort((a, b) => a.principalKind.localeCompare(b.principalKind) || a.principalId.localeCompare(b.principalId));
        return { openToOrg: live.some((entry) => entry.kind === 'open'), entries };
    }

    /** Gives a member or a group a permission on an org app, or takes it away (`undefined`); for people who manage it */
    async set(actorId: string, workspaceId: string, appId: string, principal: { readonly kind: 'user' | 'group'; readonly id: string }, permission: AppPermission | undefined): Promise<void> {
        const org = await this.manageable(actorId, workspaceId, appId);
        let subject: string | undefined;
        if (principal.kind === 'user') {
            const number = await this.stores.directory.memberNumber(org.orgId, principal.id);
            subject = number === undefined ? undefined : ownerSubject(number);
        } else if (await this.stores.directory.hasGroup(org.orgId, principal.id)) {
            subject = groupSubject(org.number, principal.id);
        }
        if (subject === undefined) throw new OrgError(404, principal.kind === 'user' ? 'That person is not in the org.' : 'The org has no such group.');
        const held = subject;
        await this.stores.permissions.transaction(async (table) => {
            await table.revokeAll({ owner: org.number, pattern: appPattern(appId), subject: held, kinds: ACCESS_KINDS }, actorId);
            if (permission !== undefined) {
                await table.make({ owner: org.number, pattern: appPattern(appId), subject: held, rights: RIGHTS_OF[permission], kind: `access.${permission}`, madeBy: actorId });
            }
            await table.audit({
                orgId: org.orgId,
                workspaceId,
                actorId,
                action: permission === undefined ? 'access.removed' : 'access.set',
                targetKind: 'app',
                targetId: appId,
                detail: { principal, permission: permission ?? null }
            });
        });
    }

    /** Opens an org app to every member (`use`), or closes it again; for people who manage it */
    async setOpenToOrg(actorId: string, workspaceId: string, appId: string, open: boolean): Promise<void> {
        const org = await this.manageable(actorId, workspaceId, appId);
        await this.stores.permissions.transaction(async (table) => {
            await table.revokeAll({ owner: org.number, pattern: appPattern(appId), kinds: ['open'] }, actorId);
            if (open) await table.make({ owner: org.number, pattern: appPattern(appId), subject: membersSubject(org.number), rights: ['read'], kind: 'open', madeBy: actorId });
            await table.audit({ orgId: org.orgId, workspaceId, actorId, action: 'access.open_to_org', targetKind: 'app', targetId: appId, detail: { open } });
        });
    }

    /** Records who made an app in an org workspace: they manage it */
    async recordCreated(userId: string, workspaceId: string, appId: string): Promise<void> {
        const org = await this.stores.directory.orgOfWorkspace(workspaceId);
        if (org === undefined) return;
        await this.stores.permissions.transaction(async (table) => {
            await table.ensureCreator(org.number, appPattern(appId), userId);
            await table.audit({ orgId: org.orgId, workspaceId, actorId: userId, action: 'app.created', targetKind: 'app', targetId: appId });
        });
    }

    /** The org of an org workspace, when the actor manages the app there; refuses otherwise */
    private async manageable(actorId: string, workspaceId: string, appId: string): Promise<{ readonly orgId: string; readonly number: string }> {
        const org = await this.stores.directory.orgOfWorkspace(workspaceId);
        if (org === undefined) throw new OrgError(400, 'Access lists are for the apps of an org.');
        if (!allows(await this.permission(actorId, workspaceId, appId), 'manage')) throw new OrgError(403, 'Only people who manage the app can change who has it.');
        return org;
    }
}

/** What a move did */
export interface MovedApp {
    readonly appId: string;
    /** The app's name in the org, which gets `-2`, `-3`… when the org has an app of its name */
    readonly name: string;
    /** The parts copied into the org besides the app, with the names they had before when they got new ones */
    readonly parts: ReadonlyArray<{ readonly kind: string; readonly name: string; readonly from?: string }>;
    /** The function paths the app and its parts name that the server does not run, so the person sees them before using it */
    readonly missingFunctions: readonly string[];
}

/** The stores a move goes through */
export type AppMoveStores = Pick<EdgeStores, 'orgs' | 'permissions' | 'appMoves' | 'heads'>;

/**
 * Moves an app from a person's own workspace into an org's: the app keeps its id (so its URLs and links keep working).
 * Everything is checked first: the org, the person's role in it, the app, and both owners' numbers. Then a pending move
 * is written (`app_move`); the parts the app reaches are copied into the org as one batch under one write token (all or
 * none; the personal workspace keeps its copies, so its other apps keep working); one transaction copies the bytes
 * the app, its copied parts and its instances refer to into the org's byte store, moves its preview errors,
 * chats and links, and marks the move done; the aggregate then moves people's state of the
 * app (each instance is a namespace of its own, moved after the commit); and the personal app is deleted last. A move
 * cut short is finished from its row when tried again. The owner's own instance becomes their instance as a member: it
 * was already at their own id. The person who moved it manages it in the org, and nobody else has it until they give
 * access. The person must be a builder or above in the org. A starter app (one whose id is not a random UUID, the same in
 * every workspace) is refused: kept at its id in the org it would clash with the org's own starter
 */
export async function moveAppToOrg(
    stores: AppMoveStores,
    state: StateChanges,
    /** The parts of a workspace, as its services keep them */
    partsOf: (workspaceId: string) => Promise<UiPartRepository>,
    input: { readonly userId: string; readonly appId: string; readonly orgId: string; readonly functions: readonly FunctionEntry[] }
): Promise<MovedApp> {
    const personal = input.userId.toLowerCase();
    const appId = input.appId.toLowerCase();
    if (!isMadeAppId(appId)) throw new OrgError(409, 'A starter app stays in your own workspace; copy it to make an app you can move.');
    const org = await stores.orgs.get(input.orgId);
    const role: OrgRole | undefined = org === undefined ? undefined : await stores.orgs.role(input.orgId, personal);
    if (org === undefined || role === undefined) throw new OrgError(404, 'No such org.');
    if (!atLeast(role, 'builder')) throw new OrgError(403, 'Only builders and above can bring apps into the org.');
    const target = org.workspaceId;
    const fromNumber = await stores.permissions.numberOf(personal);
    const intoNumber = await stores.permissions.numberOf(input.orgId);
    if (fromNumber === undefined || intoNumber === undefined) throw new OrgError(404, 'No such org.');
    const from = await partsOf(personal);
    const app = await from.findById('apps', appId);
    const pending = await stores.appMoves.pending(personal, appId);
    if (pending !== undefined && pending.orgId !== input.orgId) throw new OrgError(409, 'This app is being moved into another org; move it there first.');
    if (pending === undefined && app === undefined) throw new OrgError(404, 'You have no app with this id.');
    if (pending === undefined) await stores.appMoves.start(personal, appId, input.orgId);

    let moved = pending?.copied as MovedApp | undefined;
    if (moved === undefined) {
        const into = await partsOf(target);
        const there = await into.findById('apps', appId);
        if (there !== undefined) {
            // the copy landed before the move stopped: what it made besides the app is not known any more
            moved = { appId, name: there.name, parts: [], missingFunctions: [] };
        } else {
            const copied = await copyAppParts(from, into, appId, { keepId: true, functions: input.functions });
            if (copied.kind !== 'copied') throw new OrgError(409, copied.kind === 'failed' ? copied.reason : 'The app could not be moved.');
            moved = { appId, name: copied.app.name, parts: copied.parts, missingFunctions: copied.missingFunctions ?? [] };
        }
        await stores.appMoves.copied(personal, appId, moved);
    }
    const result = moved;

    if (pending?.moved !== true) {
        // the bytes the app and the parts copied with it refer to, as the org has them now
        const into = await partsOf(target);
        const bodies: unknown[] = [];
        const movedApp = await into.findById('apps', appId);
        if (movedApp !== undefined) bodies.push(movedApp.body);
        for (const part of result.parts) {
            const found = await into.findByName(part.kind as never, part.name);
            if (found !== undefined) bodies.push(found.body);
        }
        const partHashes = [...bodies.reduce<Map<string, number>>((found, body) => addByteHashes(body, found), new Map()).keys()];
        await stores.appMoves.move({
            userId: personal,
            appId,
            orgId: input.orgId,
            from: personal,
            into: target,
            fromNumber,
            intoNumber,
            partHashes,
            detail: { name: result.name, from: app?.name ?? result.name, parts: result.parts, missingFunctions: result.missingFunctions }
        });
    }

    // People's state of the app keeps its addresses: the mover's own was already at their number (the personal
    // workspace's owner is them), which is where their state is in the org too. The aggregate moves each namespace
    const addresses = await stores.heads.appAddresses(personal, appId);
    for (const address of addresses) await state.move(address, personal, target);

    // the personal app goes last, so a move cut short before here still has it to finish from
    const left = await from.findById('apps', appId);
    if (left !== undefined) {
        const removed = await from.delete('apps', left.name, left.revision);
        if (removed.kind !== 'deleted') throw new OrgError(409, 'The app changed while it was moved; try again.');
    }
    await stores.appMoves.forget(personal, appId);
    return result;
}
