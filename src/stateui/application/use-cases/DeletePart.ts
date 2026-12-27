import type { PartRef } from '@punyts/stateui-app/core';
import { isBlockingError } from '../../domain/UiBuildError.js';
import { nearestNames } from '../../domain/nearestNames.js';
import type { AppFolderStore } from '../ports/AppFolderStore.js';
import type { InstanceStates } from '../ports/InstanceStates.js';
import type { PartKind } from '../../domain/partName.js';
import type { UiInstanceRepository } from '../ports/UiInstanceRepository.js';
import type { UiPart } from '../../domain/UiPart.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import type { UsageSource } from '../UsageIndex.js';
import type { UseCaseReport } from '../ports/UseCaseReport.js';
import { appWithoutScreen } from '../../domain/renameReferences.js';
import { deleteRule } from '../deleteRule.js';
import { checkPartApp } from '../partAppCheck.js';
import type { UiAppValidator } from '../ports/UiAppValidator.js';

/** A part, or a screen of an app (a write of the app, so it takes the app's revision) */
export type DeletePartInput =
    | { readonly kind: PartKind; readonly name: string; readonly expectedRevision: number }
    | { readonly kind: 'screens'; readonly app: string; readonly name: string; readonly expectedRevision: number };

export type DeletePartResult =
    /**
     * `id` is the deleted part's (for a screen, its app's); `revision` the deleted part's, or the app's new one; for a
     * screen, `start` is the app's start screen now (null once its last screen is gone)
     */
    | { readonly kind: 'deleted'; readonly id: string; readonly revision: number; readonly start?: string | null }
    /** Something uses the part; nothing was deleted */
    | { readonly kind: 'in-use'; readonly reason: string; readonly users: readonly PartRef[] }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    /** `nearest` are app names when `missingApp` (a screen's app) is set */
    | { readonly kind: 'not-found'; readonly nearest: readonly string[]; readonly missingApp?: string };

/**
 * What deleting an app removes besides the part: its running instances, the owner's own stored instance and person
 * records and their test runs', every other person's with `removeApp`, and its side folder
 */
export interface AppCleanup {
    /** The owner's own instances and their test runs' */
    readonly instances: readonly Pick<UiInstanceRepository, 'reset'>[];
    readonly folder: AppFolderStore;
    /** The running instances: the one of the deleted app is stopped first, so it cannot save its state again */
    readonly states?: Pick<InstanceStates, 'stop'>;
    /** Removes every person's stored instance of the app (the people it was shared with, an org's members) */
    readonly removeApp?: (appId: string) => Promise<void>;
}

/**
 * Deletes a part while nothing uses it (`deleteRule`), or a screen of an app nothing goes to, with the revision the caller read:
 * deleting the start screen makes the screen after it the start (else the one before), and deleting the last leaves
 * the app with no screens and no start. Deleting an app also stops its running instances and removes the owner's own instance and person
 * records, which are keyed by its id, every other person's (`AppCleanup.removeApp`), and its side folder (preview errors and uploaded files)
 */
export class DeletePart {
    constructor(
        private readonly parts: UiPartRepository,
        private readonly usage: UsageSource,
        private readonly validator: UiAppValidator,
        private readonly report: UseCaseReport,
        private readonly cleanup?: AppCleanup
    ) {}

    async execute(input: DeletePartInput): Promise<DeletePartResult> {
        const result = input.kind === 'screens' ? await this.deleteScreen(input) : await this.deletePart(input);
        this.report.info('Part delete', { kind: input.kind, outcome: result.kind });
        return result;
    }

    private async deletePart(input: { readonly kind: PartKind; readonly name: string; readonly expectedRevision: number }): Promise<DeletePartResult> {
        const { kind, name, expectedRevision } = input;
        const part = await this.parts.findByName(kind, name);
        if (part === undefined) return { kind: 'not-found', nearest: nearestNames(name, (await this.parts.list(kind)).map((summary) => summary.name)) };
        if (part.revision !== expectedRevision) return { kind: 'conflict', currentRevision: part.revision };
        const owned = kind === 'apps' ? await this.componentsOf(name) : [];
        const ruling = deleteRule(await this.usage.usage(), { kind, name }, owned.map((component) => ({ kind: 'components' as const, name: component.name })));
        if (ruling.kind === 'refused') return { kind: 'in-use', reason: ruling.reason, users: ruling.users };
        if (kind === 'apps') return this.deleteApp(part as UiPart<'apps'>, expectedRevision);
        const deleted = await this.parts.delete(kind, name, expectedRevision);
        if (deleted.kind === 'conflict') return deleted;
        if (deleted.kind === 'not-found') return { kind: 'not-found', nearest: [] };
        return { kind: 'deleted', id: part.id, revision: part.revision };
    }

    /**
     * Deletes an app with its instance stopped. The instance is stopped first, while the app is there: one running at
     * another server is handed over, which starts it from the app. The part is deleted with the components that belong
     * to it, and what the app kept removed while it stays stopped, so nothing can start it or save its state again
     */
    private async deleteApp(part: UiPart<'apps'>, expectedRevision: number): Promise<DeletePartResult> {
        const cleanup = this.cleanup;
        let result: DeletePartResult = { kind: 'not-found', nearest: [] };
        const remove = async (): Promise<void> => {
            const deleted = await this.parts.delete('apps', part.name, expectedRevision);
            if (deleted.kind === 'conflict') {
                result = deleted;
                return;
            }
            if (deleted.kind === 'not-found') return;
            // The components that belong to the app (its frame) belong to no other: nothing could place or write them again
            for (const component of await this.componentsOf(part.name)) await this.parts.delete('components', component.name, component.revision);
            if (cleanup !== undefined) {
                for (const instances of cleanup.instances) await instances.reset(part.id);
                await cleanup.removeApp?.(part.id);
                await cleanup.folder.remove(part.id);
            }
            result = { kind: 'deleted', id: part.id, revision: part.revision };
        };
        if (cleanup?.states === undefined) await remove();
        else await cleanup.states.stop(part, remove);
        return result;
    }

    /** The owner's components that belong to an app (`app`), such as its frame */
    private async componentsOf(app: string): Promise<UiPart<'components'>[]> {
        const owned: UiPart<'components'>[] = [];
        for (const summary of await this.parts.list('components')) {
            const component = await this.parts.findByName('components', summary.name);
            if (component !== undefined && (component.body as { app?: unknown }).app === app) owned.push(component);
        }
        return owned;
    }

    private async deleteScreen(input: { readonly app: string; readonly name: string; readonly expectedRevision: number }): Promise<DeletePartResult> {
        const app = await this.parts.findByName('apps', input.app);
        if (app === undefined) return { kind: 'not-found', missingApp: input.app, nearest: nearestNames(input.app, (await this.parts.list('apps')).map((part) => part.name)) };
        const body = appWithoutScreen(app.body, input.name);
        if (body === undefined) return { kind: 'not-found', nearest: nearestNames(input.name, Object.keys(app.body.screens ?? {})) };
        if (app.revision !== input.expectedRevision) return { kind: 'conflict', currentRevision: app.revision };
        const goers = await this.goingTo(input.app, body);
        if (goers.length > 0) {
            return { kind: 'in-use', reason: `The screen "${input.name}" is gone to by ${goers.join(', ')}: change or remove them first`, users: [{ kind: 'apps', name: input.app }] };
        }
        const written = await this.parts.write('apps', input.app, body, input.expectedRevision);
        switch (written.kind) {
            case 'written':
                return { kind: 'deleted', id: app.id, revision: written.revision, start: body.start ?? null };
            case 'conflict':
                return written;
            case 'not-found':
                return { kind: 'not-found', missingApp: input.app, nearest: [] };
            case 'invalid':
                throw new Error(`The app "${input.app}" without the screen "${input.name}" was refused: ${written.reason}`);
        }
    }

    /**
     * The places of the app without the screen that still go to a screen it does not have: the paths of its navigate
     * commands and of its links' and menu items' screen, as the whole-app check finds them (`SUI-ROUTE-SCREEN`). The app
     * is checked as a node write checks it, so a press of a composed component counts too; other errors are not this
     * delete's, and do not stop it
     */
    private async goingTo(app: string, body: Parameters<typeof checkPartApp>[3]): Promise<string[]> {
        const check = await checkPartApp(this.parts, this.validator, app, body);
        if (check.kind !== 'invalid') return [];
        return [...new Set(check.errors.filter((error) => isBlockingError(error) && error.code === 'SUI-ROUTE-SCREEN').map((error) => error.statePath ?? error.message))];
    }
}
