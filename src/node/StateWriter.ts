import { isReported, report } from '@punyts/core';
import { FencedError } from '@punyts/state-sync/authority';
import type { BatchSave, EpochStorage } from '@punyts/state-sync/authority';
import { createAggregateStorage } from '../mesh/Aggregate.js';
import type { AggregateLink } from '../mesh/Aggregate.js';
import { msSince } from '../edge/http/reporting.js';
import type { NamespaceWorkspaces } from './stores.js';

/** The report category of the namespaces a node loads, saves, removes and moves */
export const NAMESPACES_CATEGORY = 'statenet.namespaces';

/** The stored namespaces of one workspace, through the aggregate: its parts, the part index, its datasets and its people's instances */
export type WorkspaceNamespaces = EpochStorage & {
    remove(address: string, epoch?: number): Promise<void>;
    /** A write token's namespaces, saved as one batch */
    saveBatch(saves: readonly BatchSave[]): Promise<void>;
};

/** A load, save or removal of a namespace: its address, revision and counts, never its state */
function reportNamespace(action: 'loaded' | 'saved' | 'removed', address: string, started: number, stored?: { readonly revision: number; readonly log: readonly unknown[] }, epoch?: number): void {
    report(NAMESPACES_CATEGORY, `State ${action}`, { namespace: address, ...(stored !== undefined && { revision: stored.revision, changes: stored.log.length }), ...(epoch !== undefined && { epoch }), ms: msSince(started) });
}

/**
 * How a server changes people's state (docs/design/statenet-network.md, S11): only through the aggregate, over its
 * link (in its process, or up through a relay), with each address's workspace recorded first. An instance's own loads
 * and saves come through `forWorkspace`; removing state (retention, a deleted org) and moving it to another workspace
 * (an app brought into an org) come through `remove` and `move`
 */
export class StateWriter {
    private readonly through: WorkspaceNamespaces;

    constructor(
        private readonly workspaces: NamespaceWorkspaces,
        private readonly link: AggregateLink,
        /** This server's node id, which the aggregate may check orders the address */
        private readonly node?: string
    ) {
        this.through = createAggregateStorage(link, node);
    }

    /**
     * Removes a namespace at the epoch the aggregate holds it at now (the index may lag a takeover by a moment), and
     * answers that epoch
     */
    private async removeHeld(address: string): Promise<number> {
        const outcome = await this.link.remove(address, undefined, this.node);
        if (outcome.result === 'fenced') throw new FencedError(address, outcome.epoch, outcome.current);
        if (outcome.result === 'failed') throw new Error(`Removing ${address} at the aggregate failed: ${outcome.reason}`);
        return outcome.epoch;
    }

    /** The stored namespaces of one workspace: its parts, the part index, its datasets and its people's instances */
    forWorkspace(workspaceId: string): WorkspaceNamespaces {
        return {
            load: async (address) => {
                const started = performance.now();
                await this.workspaces.record(address, workspaceId);
                const stored = await this.through.load(address);
                if (isReported(NAMESPACES_CATEGORY)) reportNamespace('loaded', address, started, stored);
                return stored;
            },
            save: async (address, stored, epoch) => {
                const started = performance.now();
                await this.workspaces.record(address, workspaceId);
                await this.through.save(address, stored, epoch);
                if (isReported(NAMESPACES_CATEGORY)) reportNamespace('saved', address, started, stored, epoch);
            },
            remove: async (address, epoch) => {
                const started = performance.now();
                await this.workspaces.record(address, workspaceId);
                await this.through.remove(address, epoch);
                if (isReported(NAMESPACES_CATEGORY)) reportNamespace('removed', address, started, undefined, epoch);
            },
            saveBatch: async (saves) => {
                const started = performance.now();
                for (const save of saves) await this.workspaces.record(save.address, workspaceId);
                await this.through.saveBatch(saves);
                if (isReported(NAMESPACES_CATEGORY)) for (const save of saves) reportNamespace('saved', save.address, started, save.stored, save.epoch);
            }
        };
    }

    /** Removes these namespaces of a workspace whole, each at the epoch the aggregate holds it at */
    async remove(workspaceId: string, addresses: readonly string[]): Promise<void> {
        for (const address of addresses) {
            const started = performance.now();
            await this.workspaces.record(address, workspaceId);
            const epoch = await this.removeHeld(address);
            if (isReported(NAMESPACES_CATEGORY)) reportNamespace('removed', address, started, undefined, epoch);
        }
    }

    /**
     * Moves a namespace from one workspace to another: loads it, removes it where it is, records the new workspace and
     * saves it there under the epoch it had. Nothing to do for an address with no state
     */
    async move(address: string, from: string, to: string): Promise<void> {
        if (from === to) return;
        const started = performance.now();
        await this.workspaces.place(address, from);
        const stored = await this.through.load(address);
        if (stored === undefined) {
            await this.workspaces.place(address, to);
            return;
        }
        const epoch = await this.removeHeld(address);
        await this.workspaces.place(address, to);
        await this.through.save(address, stored, epoch);
        report(NAMESPACES_CATEGORY, 'State moved to another workspace', { namespace: address, from, to, revision: stored.revision, ms: msSince(started) });
    }
}

/** What org changes need of people's state: removing namespaces and moving them, through the aggregate */
export type StateChanges = Pick<StateWriter, 'remove' | 'move'>;
