import type { RevisedChange, JsonValue as SyncJson } from '@punyts/state-sync';
import type { Authority, RelaySubscription, ServerWrite, Upstream } from '@punyts/state-sync/authority';
import { defaultsPersonOf, instanceKeyText } from '../../domain/InstanceKey.js';
import type { InstanceKey } from '../../domain/InstanceKey.js';
import { userStateAddress } from '../../domain/StateAddress.js';
import type { OwnerNames } from '../../domain/StateAddress.js';
import { DEFAULTS_PATH } from './AppAuthorities.js';
import type { InstanceReceive } from './ExternalReads.js';

/** The branches of an org's defaults a member's instance lays: values of the app node, the screens and the theme */
const LAID = ['app', 'screens', 'theme'] as const;

export interface DefaultsLayerOptions {
    /** The names owners go by in addresses; their ids by default */
    readonly owners?: OwnerNames;
    /** How often each subscription's lease is renewed; 10 seconds by default (a third of the relay's default lease) */
    readonly renewEveryMs?: number;
    readonly report?: (message: string, fields: Record<string, string>) => void;
}

interface Attached {
    subscription?: RelaySubscription;
    readonly remove: () => void;
    timer?: ReturnType<typeof setInterval>;
}

/** The laid branches of a whole state, as `$.defaults` holds them */
function laidOf(value: SyncJson | undefined): Record<string, SyncJson> {
    const laid: Record<string, SyncJson> = {};
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return laid;
    for (const branch of LAID) {
        const own = value[branch];
        if (own !== undefined) laid[branch] = own;
    }
    return laid;
}

/** A change of the defaults as a write under `$.defaults`, or undefined for a branch a member does not lay (the route) */
function toWrite(change: RevisedChange): ServerWrite | undefined {
    if (change.path === '$') return { path: DEFAULTS_PATH, op: 'set', value: laidOf(change.value as SyncJson | undefined) };
    const branch = change.path.split('.')[1];
    if (!(LAID as readonly string[]).includes(branch ?? '')) return undefined;
    const at = `${DEFAULTS_PATH}${change.path.slice(1)}`;
    return change.op === 'delete' ? { path: at, op: 'delete' } : { path: at, op: change.op, value: change.value as SyncJson };
}

/**
 * An org's team defaults under its members' instances (docs/design/instance-layers-and-history.md). For each running
 * instance of an org's app, but the defaults' own, the instance subscribes through the relay to the org's defaults of
 * the app (`<org>/defaults/<appId>`), and what it hears of their `app`, `screens` and `theme` is written into the
 * instance at `$.defaults`. The device lays them between the definition and the person's instance, so a change of a
 * default reaches every member at once, without a publish. `$.defaults` is read only (a client's write there is
 * refused) and ephemeral (never stored: the subscription gives it again when the instance starts). The lease is renewed
 * while the instance runs, and the subscription closed when it stops
 */
export class DefaultsLayer {
    private readonly attached = new Map<string, Attached>();

    constructor(
        private readonly relay: Upstream,
        private readonly receive: InstanceReceive,
        private readonly options: DefaultsLayerOptions = {}
    ) {}

    attach(key: InstanceKey, authority: Authority): void {
        this.detach(key);
        const text = instanceKeyText(key);
        const address = userStateAddress(defaultsPersonOf(key.ownerId), key.appId, this.options.owners);
        const remove = authority.onChange(DEFAULTS_PATH, () => ({ result: 'reject', reason: `${DEFAULTS_PATH} is read only: it holds the org's defaults of the app` }));
        // in the map before the subscription, whose welcome may come at once
        const attached: Attached = { remove };
        this.attached.set(text, attached);
        const live = (): boolean => this.attached.get(text) === attached;
        const write = (writes: readonly ServerWrite[]): void => {
            if (live() && writes.length > 0) this.receive(key, authority, writes);
        };
        attached.subscription = this.relay.subscribe(address, '$', undefined, {
            welcome: (welcome) => {
                if ('value' in welcome) write([{ path: DEFAULTS_PATH, op: 'set', value: laidOf(welcome.value as SyncJson | undefined) }]);
                else write(welcome.changes.flatMap((change) => toWrite(change) ?? []));
            },
            changes: (batch) => write(batch.changes.flatMap((change) => toWrite(change) ?? [])),
            closed: (reason) => this.options.report?.("An org's defaults read ended", { app: key.appId, reason })
        });
        attached.timer = setInterval(() => attached.subscription?.renew(), this.options.renewEveryMs ?? 10_000);
        attached.timer.unref?.();
    }

    /** Stops every read, of every instance: the server is closing */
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
        attached.subscription?.close();
        attached.remove();
    }
}
