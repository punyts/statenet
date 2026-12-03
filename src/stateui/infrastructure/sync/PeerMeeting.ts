import { createSyncClient, randomId } from '@punyts/state-sync';
import type { JsonValue as SyncJson, LocalChange, StoreBridge, SyncClient, SyncState, SyncTransport } from '@punyts/state-sync';
import { createAuthority, createMemoryNamespaceStorage } from '@punyts/state-sync/authority';
import type { Authority } from '@punyts/state-sync/authority';
import type { PeerMeeting, PeerSeat, RemotePeer } from './PeerShares.js';

/** Where each server's members are kept in a meeting's state */
const SERVERS = 'servers';

/** The sync namespace of a meeting's address */
export function meetingNamespace(address: string): string {
    return `peers.${address.split('/').join('.')}`;
}

/**
 * The meetings of the servers running one owner's apps (docs/design/instance-layers-and-history.md, "Peers across
 * servers"): one namespace per app, `<owner>/peers/<appId>`, held in memory by whichever server the placement makes its
 * owner. Everything in it is ephemeral, so nothing of it is ever stored; a restart empties it, and each server
 * publishes its members again
 */
export class PeerMeetings {
    private readonly authorities = new Map<string, Promise<Authority>>();

    constructor(private readonly holds: (address: string) => boolean) {}

    /** True for an address of a meeting of this owner */
    isMeeting(address: string): boolean {
        return this.holds(address);
    }

    /** The meeting's authority at an address, started here when it does not run yet */
    hosted(address: string): Promise<Authority> {
        const known = this.authorities.get(address);
        if (known !== undefined) return known;
        const started = createAuthority({
            namespace: meetingNamespace(address),
            storage: createMemoryNamespaceStorage(),
            initial: { [SERVERS]: {} },
            logLength: 100,
            ephemeral: ['$']
        });
        started.catch(() => this.authorities.delete(address));
        this.authorities.set(address, started);
        return started;
    }

    /** The placement moved the meeting to another server: it stops here */
    async release(address: string): Promise<void> {
        const known = this.authorities.get(address);
        this.authorities.delete(address);
        (await known)?.close();
    }
}

export interface SyncPeerMeetingOptions {
    /** The address of a group's meeting */
    readonly addressOf: (group: string) => string;
    /** A transport to the authority of a meeting's namespace, wherever it runs */
    readonly transportOf: (address: string) => SyncTransport;
    /** How often a server publishes its members again; 10 seconds by default */
    readonly renewEveryMs?: number;
    /** How long a server's members count after it last published them; 30 seconds by default */
    readonly leaseMs?: number;
    readonly now?: () => number;
}

interface Published {
    readonly at: number;
    readonly members: readonly RemotePeer[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Writes a value at a path of a state; undefined deletes it */
function writeAt(state: Record<string, unknown>, path: string, value: unknown): void {
    if (path === '$') return;
    const steps = path.slice(2).split('.');
    let node = state;
    for (const step of steps.slice(0, -1)) {
        const next = node[step];
        if (!isRecord(next)) node[step] = {};
        node = node[step] as Record<string, unknown>;
    }
    const last = steps[steps.length - 1] as string;
    if (value === undefined) delete node[last];
    else node[last] = structuredClone(value);
}

/**
 * A server's seat in the meetings, as a sync client of each meeting's namespace: it writes the group's members under
 * `$.servers.<server>` with the time it wrote them, again every `renewEveryMs`, and hears the other servers' entries
 * that are younger than the lease. A server that stops without leaving drops out when its lease runs out
 */
export class SyncPeerMeeting implements PeerMeeting {
    private readonly server = `s${randomId()}`;

    constructor(private readonly options: SyncPeerMeetingOptions) {}

    join(group: string, heard: (members: readonly RemotePeer[]) => void): PeerSeat {
        const now = this.options.now ?? Date.now;
        const lease = this.options.leaseMs ?? 30_000;
        const address = this.options.addressOf(group);
        let state: Record<string, unknown> = {};
        let local: ((changes: LocalChange[]) => void) | undefined;
        let last: readonly RemotePeer[] | undefined;
        let leaving = false;
        const tell = (): void => {
            const servers = isRecord(state[SERVERS]) ? state[SERVERS] : {};
            const remote: RemotePeer[] = [];
            for (const [server, entry] of Object.entries(servers)) {
                if (server === this.server || !isRecord(entry)) continue;
                const published = entry as unknown as Published;
                if (typeof published.at !== 'number' || published.at < now() - lease || !Array.isArray(published.members)) continue;
                remote.push(...published.members);
            }
            if (!leaving) heard(remote);
        };
        const bridge: StoreBridge = {
            load: (whole: SyncState) => {
                state = structuredClone(whole) as Record<string, unknown>;
                tell();
            },
            write: (path, value) => {
                writeAt(state, path, value);
                tell();
            },
            subscribe: (onChanges) => {
                local = onChanges;
                return () => {
                    local = undefined;
                };
            }
        };
        const write = (value: Published | undefined): void => {
            const path = `$.${SERVERS}.${this.server}`;
            writeAt(state, path, value);
            local?.([value === undefined ? { id: randomId(), path, op: 'delete' } : { id: randomId(), path, op: 'set', value: value as unknown as SyncJson }]);
        };
        let client: SyncClient | undefined;
        let status = 'offline';
        const stop = (): void => {
            clearInterval(timer);
            client?.stop();
        };
        client = createSyncClient({
            namespace: meetingNamespace(address),
            bridge,
            transport: this.options.transportOf(address),
            onStatus: (report) => {
                const was = status;
                status = report.status;
                // published again on every new connection: the meeting may have restarted empty
                if (was !== 'online' && report.status === 'online' && last !== undefined && !leaving) write({ at: now(), members: last });
                if (leaving && report.waiting === 0) stop();
            }
        });
        client.start();
        const timer = setInterval(() => {
            if (last !== undefined) write({ at: now(), members: last });
            tell();
        }, this.options.renewEveryMs ?? 10_000);
        timer.unref?.();
        return {
            publish: (members) => {
                if (leaving || (last !== undefined && JSON.stringify(last) === JSON.stringify(members))) return;
                last = members.map((member) => structuredClone(member) as RemotePeer);
                write({ at: now(), members: last });
            },
            leave: () => {
                if (leaving) return;
                leaving = true;
                write(undefined);
                const fallback = setTimeout(stop, 2_000);
                fallback.unref?.();
            }
        };
    }
}
