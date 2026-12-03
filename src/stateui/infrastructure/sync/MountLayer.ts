import type { RevisedChange, JsonValue as SyncJson } from '@punyts/state-sync';
import type { Authority, RelaySubscription, ServerWrite, Upstream } from '@punyts/state-sync/authority';
import { isMountPath, MAX_MOUNTS, OWN_MOUNT } from '@punyts/stateui-app/core';
import { instanceKeyText } from '../../domain/InstanceKey.js';
import type { InstanceKey } from '../../domain/InstanceKey.js';
import { userStateAddress } from '../../domain/StateAddress.js';
import type { OwnerNames } from '../../domain/StateAddress.js';
import { MOUNTED_PATH, MOUNTS_PATH } from './AppAuthorities.js';
import type { InstanceReceive } from './ExternalReads.js';

/** One mount of `$.mounts`: a branch of the sharer's (`owner`) instance of the same app, by a grant the person holds */
export interface MountEntry {
    readonly grant: string;
    readonly owner: string;
    readonly path: string;
    readonly write: boolean;
}

/** What a grant lets a person do now at a path of another person's instance of an app */
export interface MountRights {
    readonly read: boolean;
    readonly write: boolean;
}

/** Checks a mount's grant (the edge's `StateGrants`): what it lets `person` do now, nothing when it no longer holds */
export interface MountAccess {
    rights(need: { readonly person: string; readonly grant: string; readonly owner: string; readonly appId: string; readonly path: string }): Promise<MountRights>;
}

/** Gives writes to another person's running instance of the same app, started here when it is not running */
export type MountForward = (owner: string, appId: string, writes: readonly ServerWrite[]) => Promise<void>;

export interface MountLayerOptions {
    readonly owners?: OwnerNames;
    /** How often each subscription's lease is renewed and its grant checked again; 10 seconds by default */
    readonly renewEveryMs?: number;
    readonly report?: (message: string, fields: Record<string, string>) => void;
}

/** A key of `$.mounts`: `m` and 8 hex digits, never integer-like */
export const MOUNT_KEY = /^m[0-9a-f]{8}$/;

/** The mounts of an instance's `$.mounts`, in order, without `own` and anything malformed */
export function mountEntries(value: unknown): Array<[string, MountEntry]> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
    const entries: Array<[string, MountEntry]> = [];
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (key === OWN_MOUNT || !MOUNT_KEY.test(key) || typeof entry !== 'object' || entry === null) continue;
        const { grant, owner, path, write } = entry as Record<string, unknown>;
        if (typeof grant === 'string' && typeof owner === 'string' && typeof path === 'string' && isMountPath(path)) entries.push([key, { grant, owner, path, write: write === true }]);
        if (entries.length === MAX_MOUNTS) break;
    }
    return entries;
}

interface Mount {
    readonly entry: MountEntry;
    subscription?: RelaySubscription;
    /** The rights the grant gave at the last check */
    rights: MountRights;
}

interface Attached {
    readonly authority: Authority;
    readonly mounts: Map<string, Mount>;
    readonly removers: (() => void)[];
    /** `$.mounts` as JSON text when the mounts were last read */
    seen: string;
    timer?: ReturnType<typeof setInterval>;
}

/**
 * The branches others shared that a person mounted (docs/design/instance-layers-and-history.md, "Mounts"). For each
 * mount of a running instance's `$.mounts`, the instance subscribes through the relay to the sharer's instance of the
 * same app at the mount's path, while the grant lets the person read it, and holds what it hears at
 * `$.mounted.<key>`, read only to anyone but a write mount and ephemeral (never stored). `$.mounts` is written only by
 * the server (a client's write is refused); a change of it attaches the mounts again. The grants are checked when a
 * mount attaches and again on each lease renewal: one that ended closes its subscription and clears its value. A
 * client's write under `$.mounted.<key>` of a mount whose grant gives write goes through to the sharer's instance,
 * whose logic hears it as an outside write
 */
export class MountLayer {
    private readonly attached = new Map<string, Attached>();

    constructor(
        private readonly relay: Upstream,
        private readonly receive: InstanceReceive,
        private readonly access: MountAccess,
        private readonly forward: MountForward,
        private readonly options: MountLayerOptions = {}
    ) {}

    attach(key: InstanceKey, authority: Authority): void {
        this.detach(key);
        const text = instanceKeyText(key);
        const attached: Attached = { authority, mounts: new Map(), removers: [], seen: '' };
        this.attached.set(text, attached);
        attached.removers.push(authority.onChange(MOUNTS_PATH, () => ({ result: 'reject', reason: `${MOUNTS_PATH} is changed only by the mount routes` })));
        attached.removers.push(authority.onChange(MOUNTED_PATH, (context) => this.writable(attached, context.change.path)));
        // forwarded only once the change is committed here: a gate after this one, or a device holding the namespace, may still refuse it
        attached.removers.push(
            authority.onApplied((change) => {
                if (change.path.startsWith(`${MOUNTED_PATH}.`)) this.written(key, attached, change.path, change.op, change.value as SyncJson | undefined);
            })
        );
        attached.removers.push(
            authority.onChanges((changes) => {
                if (changes.some((change) => change.path === '$' || change.path === MOUNTS_PATH || change.path.startsWith(`${MOUNTS_PATH}.`))) queueMicrotask(() => {
                    if (this.live(key, attached)) this.sync(key, attached);
                });
            })
        );
        this.sync(key, attached);
        attached.timer = setInterval(() => this.renew(key, attached), this.options.renewEveryMs ?? 10_000);
        attached.timer.unref?.();
    }

    /** Stops every mount, of every instance: the server is closing */
    detachAll(): void {
        for (const text of [...this.attached.keys()]) this.detachText(text);
    }

    detach(key: InstanceKey): void {
        this.detachText(instanceKeyText(key));
    }

    private detachText(text: string): void {
        const attached = this.attached.get(text);
        if (attached === undefined) return;
        this.attached.delete(text);
        if (attached.timer !== undefined) clearInterval(attached.timer);
        for (const mount of attached.mounts.values()) mount.subscription?.close();
        for (const remove of attached.removers) remove();
    }

    private live(key: InstanceKey, attached: Attached): boolean {
        return this.attached.get(instanceKeyText(key)) === attached;
    }

    /** Reads `$.mounts` again: mounts that went are closed and cleared, new ones attached */
    private sync(key: InstanceKey, attached: Attached): void {
        const value = attached.authority.get(MOUNTS_PATH);
        const seen = JSON.stringify(value ?? null);
        if (seen === attached.seen) return;
        attached.seen = seen;
        const wanted = new Map(mountEntries(value));
        const clear: ServerWrite[] = [];
        for (const [name, mount] of attached.mounts) {
            const now = wanted.get(name);
            if (now !== undefined && JSON.stringify(now) === JSON.stringify(mount.entry)) continue;
            mount.subscription?.close();
            attached.mounts.delete(name);
            clear.push({ path: `${MOUNTED_PATH}.${name}`, op: 'delete' });
        }
        // values of mounts no longer listed, after a restart that kept them in memory
        const held = attached.authority.get(MOUNTED_PATH);
        if (typeof held === 'object' && held !== null && !Array.isArray(held)) {
            for (const name of Object.keys(held)) if (!wanted.has(name) && !clear.some((write) => write.path === `${MOUNTED_PATH}.${name}`)) clear.push({ path: `${MOUNTED_PATH}.${name}`, op: 'delete' });
        }
        if (clear.length > 0) this.receive(key, attached.authority, clear);
        for (const [name, entry] of wanted) {
            if (attached.mounts.has(name)) continue;
            const mount: Mount = { entry, rights: { read: false, write: false } };
            attached.mounts.set(name, mount);
            void this.check(key, attached, name, mount);
        }
    }

    /** Renews each subscription's lease and checks each grant again */
    private renew(key: InstanceKey, attached: Attached): void {
        for (const [name, mount] of attached.mounts) {
            mount.subscription?.renew();
            void this.check(key, attached, name, mount);
        }
    }

    /** Checks a mount's grant: subscribes when it lets the person read, closes and clears when it no longer does */
    private async check(key: InstanceKey, attached: Attached, name: string, mount: Mount): Promise<void> {
        try {
            const rights = await this.access.rights({ person: key.person, grant: mount.entry.grant, owner: mount.entry.owner, appId: key.appId, path: mount.entry.path });
            if (!this.live(key, attached) || attached.mounts.get(name) !== mount) return;
            mount.rights = rights;
            if (rights.read && mount.subscription === undefined) this.subscribe(key, attached, name, mount);
            else if (!rights.read && mount.subscription !== undefined) {
                mount.subscription.close();
                delete mount.subscription;
                this.receive(key, attached.authority, [{ path: `${MOUNTED_PATH}.${name}`, op: 'delete' }]);
                this.options.report?.('A mount ended', { app: key.appId, mount: name });
            }
        } catch (error) {
            this.options.report?.('A mount could not be checked', { app: key.appId, mount: name, reason: error instanceof Error ? error.message : String(error) });
        }
    }

    private subscribe(key: InstanceKey, attached: Attached, name: string, mount: Mount): void {
        const at = `${MOUNTED_PATH}.${name}`;
        const { path } = mount.entry;
        const write = (writes: readonly ServerWrite[]): void => {
            if (this.live(key, attached) && attached.mounts.get(name) === mount && writes.length > 0) this.receive(key, attached.authority, writes);
        };
        const toWrite = (change: RevisedChange): ServerWrite => {
            const to = `${at}${change.path.slice(path.length)}`;
            return change.op === 'delete' ? { path: to, op: 'delete' } : { path: to, op: change.op, value: change.value as SyncJson };
        };
        mount.subscription = this.relay.subscribe(userStateAddress(mount.entry.owner, key.appId, this.options.owners), path, undefined, {
            welcome: (welcome) => {
                if ('value' in welcome) write([welcome.value === undefined ? { path: at, op: 'delete' } : { path: at, op: 'set', value: welcome.value as SyncJson }]);
                else write(welcome.changes.map(toWrite));
            },
            changes: (batch) => write(batch.changes.map(toWrite)),
            closed: (reason) => {
                if (attached.mounts.get(name) === mount) delete mount.subscription;
                this.options.report?.('A mount read ended', { app: key.appId, mount: name, reason });
            }
        });
    }

    /** A client's change under `$.mounted`: taken only under a mount whose grant gives write now */
    private writable(attached: Attached, changed: string): { result: 'apply' } | { result: 'reject'; reason: string } {
        const name = changed.startsWith(`${MOUNTED_PATH}.`) ? changed.slice(MOUNTED_PATH.length + 1).split('.')[0] : undefined;
        const mount = name === undefined ? undefined : attached.mounts.get(name);
        if (mount === undefined) return { result: 'reject', reason: `${MOUNTED_PATH} holds the branches others shared: a change goes under one of them` };
        if (!mount.entry.write || !mount.rights.write || mount.subscription === undefined) return { result: 'reject', reason: `The branch mounted at ${mount.entry.path} is read only` };
        return { result: 'apply' };
    }

    /**
     * A client's change under a write mount, once committed: passed to the sharer's instance at the mount's path. When
     * the sharer's instance refuses it, the mount is read again
     */
    private written(key: InstanceKey, attached: Attached, changed: string, op: string, value: SyncJson | undefined): void {
        const rest = changed.slice(MOUNTED_PATH.length + 1);
        const name = rest.split('.')[0] as string;
        const mount = attached.mounts.get(name);
        if (mount === undefined || !this.live(key, attached)) return;
        const path = `${mount.entry.path}${rest.slice(name.length)}`;
        const write: ServerWrite = op === 'delete' ? { path, op: 'delete' } : { path, op: op as ServerWrite['op'], value: value as SyncJson };
        this.forward(mount.entry.owner, key.appId, [write]).catch((error: unknown) => {
            this.options.report?.('A write to a mount was refused', { app: key.appId, mount: name, reason: error instanceof Error ? error.message : String(error) });
            // what the sharer holds comes again with a new subscription's welcome
            if (attached.mounts.get(name) !== mount || !this.live(key, attached)) return;
            try {
                mount.subscription?.close();
                delete mount.subscription;
                this.subscribe(key, attached, name, mount);
            } catch (again) {
                this.options.report?.('A mount could not be read again', { app: key.appId, mount: name, reason: again instanceof Error ? again.message : String(again) });
            }
        });
    }
}
