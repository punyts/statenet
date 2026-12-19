import type { StampStore } from '../stores/index.js';
import { report } from '@punyts/core';
import type { StateUiServices } from '../../stateui/index.js';
import type { UiToolDefinition } from '../../stateui/index.js';
import { alone, type Exclusive, userAppsLock } from '../stores/storage.js';
import { msSince } from '../http/reporting.js';
import { run } from '../stateui/run.js';
import type { MadePage } from './SeedPages.js';

/** Where a person's copy of a page comes from: Magnetic's version of it now, an admin's published edit or the seed's */
export interface PageSource {
    /** Changes whenever Magnetic's version of the page does */
    stamp(name: string): Promise<string>;
    /** Copies Magnetic's version of the page into a workspace, under its name; answers its id, revision and the parts it made */
    make(name: string, services: StateUiServices): Promise<MadePage>;
}

/** A person's copy of a page as the page mounts it: its id, assembled document and icons */
export interface PersonPageDocument {
    readonly id: string;
    readonly document: Record<string, unknown>;
    readonly icons: Record<string, string>;
}

/**
 * What is kept of a person's copy: the version of Magnetic's it was made from, the revision it was left at, and the parts
 * the copy made beside the app (its theme, models, data…), which go when a later copy replaces it and nothing else uses them
 */
interface Kept {
    readonly stamp?: string;
    readonly revision?: number;
    readonly parts?: readonly { readonly kind: string; readonly name: string }[];
}

/**
 * A person's own copy of one of Magnetic's pages (the editor, Your apps): an app in their workspace, copied from
 * Magnetic's version the first time it is needed, and again when Magnetic's changes, unless the person changed theirs
 * (its revision is no longer the one Magnetic left). They open it in the editor like any app, and reset it to Magnetic's
 */
export class PersonPages {
    constructor(
        /** The page's app name */
        readonly name: string,
        /** The name its stamp is kept under in the person's workspace */
        private readonly stampName: string,
        protected readonly toolsOf: (services: StateUiServices) => readonly UiToolDefinition[],
        private readonly stamps: StampStore,
        private readonly source: () => PageSource,
        /** Keeps two servers from making the same person's copy at once */
        private readonly exclusive: Exclusive = alone
    ) {}

    /** The id of the person's copy, making it when they have none, or when Magnetic's changed and theirs did not */
    async id(services: StateUiServices, userId: string): Promise<string> {
        const stamp = await this.source().stamp(this.name);
        const kept = await this.kept(services, userId, stamp);
        if (kept !== undefined) return kept;
        return this.exclusive(userAppsLock(userId), async () => {
            // Another server may have made it meanwhile, past what this server's index of the parts has heard
            services.resyncParts();
            const madeMeanwhile = await this.kept(services, userId, stamp);
            if (madeMeanwhile !== undefined) return madeMeanwhile;
            return this.make(services, userId, stamp);
        });
    }

    /** Whether the person has a copy at all: Your apps serves Magnetic's until they edit theirs */
    async has(services: StateUiServices): Promise<boolean> {
        return (await this.existing(services)) !== undefined;
    }

    /** The person's copy as the page mounts it, made when they have none */
    async document(services: StateUiServices, userId: string): Promise<PersonPageDocument> {
        const id = await this.id(services, userId);
        const app = await services.instanceViews.find(id);
        if (app === undefined) throw new Error(`The person's copy of ${this.name} is gone`);
        const message = await services.instanceViews.message(app, 'attach');
        return { id, document: message.document as Record<string, unknown>, icons: { ...message.icons } };
    }

    /** Whether the person changed their copy since it was made */
    async changed(services: StateUiServices, userId: string): Promise<boolean> {
        const kept = await this.stamps.get<Kept>(userId, this.stampName);
        const existing = await this.existing(services);
        return existing !== undefined && kept?.revision !== undefined && kept.revision !== existing.revision;
    }

    /** Puts the person's copy back to Magnetic's version */
    reset(services: StateUiServices, userId: string): Promise<string> {
        return this.exclusive(userAppsLock(userId), async () => {
            services.resyncParts();
            return this.make(services, userId, await this.source().stamp(this.name));
        });
    }

    private async existing(services: StateUiServices): Promise<{ readonly id: string; readonly revision: number } | undefined> {
        return (await services.instanceViews.list()).find((app) => app.name === this.name);
    }

    /** The id of the person's copy when it may stay as it is: made from Magnetic's version now, or changed by them */
    private async kept(services: StateUiServices, userId: string, stamp: string): Promise<string | undefined> {
        const kept = await this.stamps.get<Kept>(userId, this.stampName);
        const existing = await this.existing(services);
        if (existing === undefined) return undefined;
        const untouched = kept?.revision === undefined || kept.revision === existing.revision;
        return kept?.stamp === stamp || !untouched ? existing.id : undefined;
    }

    private async make(services: StateUiServices, userId: string, stamp: string): Promise<string> {
        const started = performance.now();
        const existing = await this.existing(services);
        const before = (await this.stamps.get<Kept>(userId, this.stampName))?.parts ?? [];
        if (existing !== undefined) await run(this.toolsOf(services), 'ui_delete', { kind: 'apps', name: this.name, expectedRevision: existing.revision });
        const made = await this.source().make(this.name, services);
        await this.stamps.set(userId, this.stampName, { stamp, revision: made.revision, parts: made.parts });
        const swept = await this.sweep(services, before.filter((part) => !made.parts.some((each) => each.kind === part.kind && each.name === part.name)));
        report('statenet.edge.pages', "Person's copy made", { page: this.name, userId, replaced: existing !== undefined, swept, ms: msSince(started) });
        return made.id;
    }

    /**
     * Deletes the parts an earlier copy made that nothing uses now, and returns how many went. A part still in use (by
     * the new copy, another app or another part) is refused and stays; one a later round frees goes in that round
     */
    private async sweep(services: StateUiServices, parts: readonly { readonly kind: string; readonly name: string }[]): Promise<number> {
        const tools = this.toolsOf(services);
        let left = [...parts];
        let swept = 0;
        for (let progress = true; progress && left.length > 0; ) {
            progress = false;
            const next: typeof left = [];
            for (const part of left) {
                const found = await services.parts.findByName(part.kind as never, part.name);
                if (found === undefined) continue;
                try {
                    await run(tools, 'ui_delete', { kind: part.kind, name: part.name, expectedRevision: found.revision });
                    swept += 1;
                    progress = true;
                } catch {
                    next.push(part);
                }
            }
            left = next;
        }
        return swept;
    }
}
