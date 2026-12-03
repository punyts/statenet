import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { MAX_MOUNTS, OWN_MOUNT } from '@punyts/stateui-app/core';
import type { UiPart } from '../../stateui/domain/UiPart.js';
import type { JsonObject } from '../../stateui/domain/JsonValue.js';
import { mountEntries, MOUNT_KEY } from '../../stateui/infrastructure/sync/MountLayer.js';
import type { MountEntry } from '../../stateui/infrastructure/sync/MountLayer.js';
import type { StateUiServices } from '../../stateui/config/stateUiServices.js';
import type { OwnerNumbers } from '../../node/index.js';
import type { StateGrants } from '../grants/StateGrants.js';
import type { EdgeStores } from '../stores/index.js';

export interface MountRouteContext {
    /** Absent when the server cannot sign (no `EDGE_SECRET_KEY`): nothing can be shared, so nothing mounted */
    readonly grants: StateGrants | undefined;
    readonly directory: EdgeStores['directory'];
    readonly owners: OwnerNumbers;
    readonly readJson: (request: IncomingMessage) => Promise<unknown>;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
}

/** Where the routes act: the app, its workspace's services and whether it is an org's, for the person signed in */
export interface MountPlace {
    readonly services: StateUiServices;
    readonly app: UiPart<'apps'>;
    readonly orgId?: string;
    readonly userId: string;
}

/** One layer of what the app's state is laid over, lowest first, as the Mounts sheet lists it */
export type MountLayerRow =
    | { readonly id: 'definition' | 'defaults' | 'settings' | 'own'; readonly kind: 'definition' | 'defaults' | 'settings' | 'own' }
    | { readonly id: string; readonly kind: 'mount'; readonly owner: string; readonly ownerName: string; readonly path: string; readonly write: boolean; readonly ended: boolean };

/** A share the person holds of this app that they may mount */
export interface Mountable {
    readonly grant: string;
    readonly owner: string;
    readonly ownerName: string;
    readonly path: string;
    readonly write: boolean;
}

const REMOVE = /^\/mounts\/(m[0-9a-f]{8})\/remove$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The keys of `$.mounts` in order, `own` among them: first when the mounts do not place it */
function orderOf(mounts: unknown): string[] {
    const keys = mountEntries(mounts).map(([key]) => key);
    const own = isRecord(mounts) ? Object.keys(mounts).filter((key) => key === OWN_MOUNT || keys.includes(key)).indexOf(OWN_MOUNT) : -1;
    return own < 0 ? [OWN_MOUNT, ...keys] : [...keys.slice(0, own), OWN_MOUNT, ...keys.slice(own)];
}

/** `$.mounts` in the order given, from the entries kept */
function mountsIn(order: readonly string[], entries: ReadonlyMap<string, MountEntry>): JsonObject {
    const mounts: Record<string, JsonObject[string]> = {};
    for (const key of order) {
        if (key === OWN_MOUNT) mounts[OWN_MOUNT] = true;
        else {
            const entry = entries.get(key);
            if (entry !== undefined) mounts[key] = { grant: entry.grant, owner: entry.owner, path: entry.path, write: entry.write };
        }
    }
    return mounts;
}

/**
 * The editor's Mounts sheet over HTTP (docs/design/instance-layers-and-history.md, "Mounts"), on the signed-in
 * person's own instance of the app (the one `/apps/<id>` runs): `GET /edit/<id>/mounts` (the layers, lowest first, and
 * the shares that can be mounted), `POST /edit/<id>/mounts` `{ grant }` (mounts a share on top),
 * `POST /edit/<id>/mounts/order` `{ keys }` (the mounts and `own` in a new order) and
 * `POST /edit/<id>/mounts/<key>/remove`. Each answers as `GET` does. The routes write `$.mounts` and the instance's
 * `MountLayer` follows it
 */
export function mountRoutes(context: MountRouteContext): (request: IncomingMessage, response: ServerResponse, method: string, what: string, place: MountPlace) => Promise<boolean> {
    const { grants } = context;

    /** People's names by their ids, for the sheet */
    async function namesOf(ids: readonly string[]): Promise<Map<string, string>> {
        const numbers = new Map<string, string>();
        for (const id of new Set(ids)) numbers.set(await context.owners.nameOf(id), id);
        const names = new Map<string, string>();
        for (const row of await context.directory.peopleByNumber([...numbers.keys()])) {
            const id = numbers.get(row.number);
            if (id !== undefined) names.set(id, row.name);
        }
        return names;
    }

    async function mountable(place: MountPlace, mounted: readonly MountEntry[]): Promise<Mountable[]> {
        if (grants === undefined) return [];
        const shares = await grants.branchesSharedWith(place.userId, place.app.id);
        const taken = new Set(mounted.map((entry) => entry.grant));
        return shares
            .filter((share) => !taken.has(share.id))
            .map((share) => ({ grant: share.id, owner: share.address.split('/')[0] as string, ownerName: '', path: share.prefix, write: share.rights.includes('write') }));
    }

    async function answer(response: ServerResponse, place: MountPlace, status = 200): Promise<void> {
        const value = await place.services.instanceStates.mountsOf(place.app, place.userId);
        const entries = new Map(mountEntries(value));
        const shares = await mountable(place, [...entries.values()]);
        const names = await namesOf([...[...entries.values()].map((entry) => entry.owner), ...shares.map((share) => share.owner)]);
        const layers: MountLayerRow[] = [{ id: 'definition', kind: 'definition' }, ...(place.orgId !== undefined ? [{ id: 'defaults' as const, kind: 'defaults' as const }] : []), { id: 'settings', kind: 'settings' }];
        for (const key of orderOf(value)) {
            if (key === OWN_MOUNT) {
                layers.push({ id: 'own', kind: 'own' });
                continue;
            }
            const entry = entries.get(key) as MountEntry;
            const rights = grants === undefined ? { read: false, write: false } : await grants.mountRights({ person: place.userId, grant: entry.grant, owner: entry.owner, appId: place.app.id, path: entry.path });
            layers.push({ id: key, kind: 'mount', owner: entry.owner, ownerName: names.get(entry.owner) ?? '', path: entry.path, write: rights.write, ended: !rights.read });
        }
        context.sendJson(response, status, { layers, mountable: shares.map((share) => ({ ...share, ownerName: names.get(share.owner) ?? '' })), max: MAX_MOUNTS });
    }

    return async (request, response, method, what, place) => {
        if (what !== '/mounts' && !what.startsWith('/mounts/')) return false;
        if (what === '/mounts' && method === 'GET') {
            await answer(response, place);
            return true;
        }
        if (method !== 'POST') return false;
        const value = await place.services.instanceStates.mountsOf(place.app, place.userId);
        const entries = new Map(mountEntries(value));
        const order = orderOf(value);
        if (what === '/mounts') {
            const body = await context.readJson(request);
            const grant = isRecord(body) && typeof body['grant'] === 'string' ? body['grant'] : '';
            const share = grants === undefined ? undefined : (await grants.branchesSharedWith(place.userId, place.app.id)).find((record) => record.id === grant);
            if (share === undefined) {
                context.sendJson(response, 404, { message: 'That share is not there any more.' });
                return true;
            }
            if ([...entries.values()].some((entry) => entry.grant === grant)) {
                context.sendJson(response, 409, { message: 'That share is mounted already.' });
                return true;
            }
            if (entries.size >= MAX_MOUNTS) {
                context.sendJson(response, 409, { message: `An app takes at most ${MAX_MOUNTS} mounts. Remove one first.` });
                return true;
            }
            let key = `m${randomBytes(4).toString('hex')}`;
            while (entries.has(key)) key = `m${randomBytes(4).toString('hex')}`;
            entries.set(key, { grant, owner: share.address.split('/')[0] as string, path: share.prefix, write: share.rights.includes('write') });
            await place.services.instanceStates.setMounts(place.app, place.userId, mountsIn([...order, key], entries));
            await answer(response, place, 201);
            return true;
        }
        if (what === '/mounts/order') {
            const body = await context.readJson(request);
            const keys = isRecord(body) && Array.isArray(body['keys']) ? body['keys'] : [];
            const same = keys.length === order.length && keys.every((key) => typeof key === 'string' && order.includes(key)) && new Set(keys).size === keys.length;
            if (!same) {
                context.sendJson(response, 400, { message: 'Give every mount, and your own state, once each.' });
                return true;
            }
            await place.services.instanceStates.setMounts(place.app, place.userId, mountsIn(keys as string[], entries));
            await answer(response, place);
            return true;
        }
        const removing = REMOVE.exec(what);
        if (removing !== null && MOUNT_KEY.test(removing[1] as string)) {
            const key = removing[1] as string;
            if (!entries.has(key)) {
                context.sendJson(response, 404, { message: 'That mount is not there any more.' });
                return true;
            }
            entries.delete(key);
            await place.services.instanceStates.setMounts(place.app, place.userId, mountsIn(order.filter((name) => name !== key), entries));
            await answer(response, place);
            return true;
        }
        return false;
    };
}
