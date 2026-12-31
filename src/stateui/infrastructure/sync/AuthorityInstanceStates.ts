import type { Access, Authority, AuthorityConnection, AuthoritySession, ServerWrite } from '@punyts/state-sync/authority';
import type { InstancePlacement } from '../../application/ports/InstancePlacement.js';
import type { DefaultsLayer } from './DefaultsLayer.js';
import type { MountLayer } from './MountLayer.js';
import { MOUNTS_PATH } from './AppAuthorities.js';
import type { ExternalReads, ExternalUses } from './ExternalReads.js';
import type { InstanceShape, InstanceStates, InstanceWriteOptions, InstanceWriteValue } from '../../application/ports/InstanceStates.js';
import type { UiInstanceRepository } from '../../application/ports/UiInstanceRepository.js';
import type { UiPartRepository } from '../../application/ports/UiPartRepository.js';
import { defaultsPersonOf, instanceKeyText, isPersonId, testPersonOf } from '../../domain/InstanceKey.js';
import type { InstanceKey } from '../../domain/InstanceKey.js';
import { instanceOfAddress, OWNER_IDS, userStateAddress } from '../../domain/StateAddress.js';
import type { OwnerNames } from '../../domain/StateAddress.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import type { UiPart } from '../../domain/UiPart.js';
import { KeyedLock } from '../storage/KeyedLock.js';
import type { AppAuthorities } from './AppAuthorities.js';
import type { DatasetHub } from './DatasetHub.js';
import { appNamespace, InstanceNamespaceStorage } from './FileNamespaceStorage.js';
import type { InstanceProblemReport } from './FileNamespaceStorage.js';
import { assembleInstance, bindingScopes, definitionText } from './InstanceStart.js';
import type { InstanceStart } from './InstanceStart.js';
import type { LogicFireOutcome, OwnerLocale } from '@punyts/stateui-app/core';

interface Running {
    /** The newest start: the document the views are sent, with the shared records of the last assembly */
    start: InstanceStart;
    /** Its storage, made when its authority starts: saving under the epoch it was owned under then */
    storage?: InstanceNamespaceStorage;
    readonly instances: UiInstanceRepository;
    /** The definition as JSON text (`definitionText`), to see a definition change */
    readonly document: string;
    /** The authority, attached to the dataset hub; made on first use */
    ready?: Promise<Authority>;
    readonly key: InstanceKey;
    /**
     * What the newest start was assembled from: the parts' generation, the app part's revision, the library and the
     * owner's locale. A call with the same assembles nothing
     */
    from?: AssembledFrom;
}

/** What an assembly of an instance's start read: a call that finds the same reuses the start */
interface AssembledFrom {
    readonly generation: number;
    readonly revision: number;
    readonly library: unknown;
    readonly locale: string;
}

/**
 * The running instances of the owner's apps, on `AppAuthorities`: the owner's test runs (`testPersonOf`), which the
 * tools read and write and a view reaches when it names no person, whose shared datasets are copies that a reset drops;
 * the owner's real use (whose person is the owner); and those of other people (the people an app is shared with). Only
 * views' sockets reach the last two (`authority` with a person). Each call assembles the app again; when the assembled
 * document differs from the one the instance runs (the app or a part it reaches was written), the instance's authority
 * is closed, its state saved as its instance, and started again over the new definition, so the
 * views reconnect to it. An assembly is reused while nothing it reads changed: the app part's revision, the owner's
 * parts (`watchParts`, which the workspace's services start), the library and the owner's locale. A change of only the records of a shared dataset is not a definition change: the dataset hub
 * (`DatasetHub`), which the instance's authority is attached to when it starts, writes it into the running state, a
 * test run's copy included.
 *
 * With a placement (several servers on one database), an instance runs only on the server that owns its address: the
 * tools claim it first, a view anywhere gets a session from the owner (`connect`), its saves are fenced by the owner's
 * epoch, and the owner node starts and releases it by address (`hosted`, `release`).
 *
 * In an org's workspace (`defaults` given), the org's team defaults of each app are an instance of their own, of the
 * defaults person (`defaultsPersonOf`), which the editor's "Team defaults" mode runs; every other instance of the app
 * lays them under its own values (`DefaultsLayer`, docs/design/instance-layers-and-history.md)
 */
export class AuthorityInstanceStates implements InstanceStates {
    private readonly running = new Map<string, Running>();
    private readonly lock = new KeyedLock();
    /** Moved on by every change of the owner's parts (`watchParts`): an assembly of an older one is assembled again */
    private generation = 0;
    /** Whether every change of the owner's parts is heard; until then each call assembles the app again */
    private watched = false;
    /**
     * The person of the owner's test runs (docs/design/stateui-test-runs.md): the tools' instance, and a view's when it
     * names no person. Its definition is the one the views are sent
     */
    private readonly tester: string;
    /** The person whose instance holds the org's team defaults of each app; only in an org's workspace */
    private readonly defaultsPerson: string;

    constructor(
        private readonly parts: UiPartRepository,
        private readonly instances: UiInstanceRepository,
        private readonly authorities: AppAuthorities,
        private readonly ownerId: string,
        private readonly report: InstanceProblemReport,
        private readonly hub?: DatasetHub,
        /** The instances of a person other than the owner; absent: only the owner's own instances exist */
        private readonly personInstances?: (person: string) => UiInstanceRepository,
        /** What instances read of other apps (`uses.external`), subscribed while they run */
        private readonly external?: ExternalReads,
        /** Where instances are ordered when several servers share the storage; absent: all of them here */
        private readonly placement?: InstancePlacement,
        /** The names owners go by in addresses; their ids by default */
        private readonly owners: OwnerNames = OWNER_IDS,
        /** The owner's locale, laid under each app's own translations when an instance starts; absent: the app's own only */
        private readonly ownerLocale?: () => Promise<OwnerLocale | undefined>,
        /** The org's team defaults laid under every instance; absent outside an org's workspace, which has none */
        private readonly defaults?: DefaultsLayer,
        /** The branches others shared that a person mounted, laid over their instance; absent: no instance mounts any */
        private readonly mounts?: MountLayer
    ) {
        this.tester = testPersonOf(ownerId);
        this.defaultsPerson = defaultsPersonOf(ownerId);
    }

    /**
     * Hears every change of the owner's parts, here or by another server (`subscribe`, the indexed repository's
     * `onChange`): from then on an instance reuses its assembly until its app part or any part of the owner changes,
     * since an app reaches its parts by name
     */
    watchParts(subscribe: (listener: () => void) => unknown): void {
        this.watched = true;
        subscribe(() => {
            this.generation += 1;
        });
    }

    async shape(app: UiPart<'apps'>): Promise<InstanceShape> {
        const { start } = await this.started(app);
        return { document: start.document, bindings: bindingScopes(start) };
    }

    async write(app: UiPart<'apps'>, path: string, value: InstanceWriteValue, options: InstanceWriteOptions = {}): Promise<string | undefined> {
        const person = options.person ?? this.tester;
        this.checkPerson(person);
        await this.claim(this.key(app, person));
        const running = await this.started(app, person);
        await this.open(running);
        return this.authorities.writeInstance(running.start, running.storage as InstanceNamespaceStorage, path, value, options.logic === false ? { logic: false } : {});
    }

    /**
     * Raises an app event in a person's instance of the app (`AppWake`): the instance is started here when it is not
     * running, its logic is awaited, and the value is written at `path` (under `$.raised`) as a person's write, so the
     * guards ask and the rules on that path run. Resolves once what it wrote is durable; the reason when a guard refused it
     */
    async raise(app: UiPart<'apps'>, person: string, path: string, value: JsonValue): Promise<string | undefined> {
        const { running, authority } = await this.awake(app, person);
        const refused = await this.authorities.writeInstance(running.start, running.storage as InstanceNamespaceStorage, path, value);
        if (refused !== undefined) return refused;
        await authority.whenDurable();
        return undefined;
    }

    /**
     * Fires a due durable job in a person's instance of the app (`JobRunner` through `AppWake`): started here when it
     * is not running, its logic awaited, and the job's transition run (`LogicEngine.fire`). Resolves once what it wrote
     * is durable
     */
    async fireJob(app: UiPart<'apps'>, person: string, id: string, run: string, due?: number): Promise<LogicFireOutcome> {
        const { running, authority } = await this.awake(app, person);
        const outcome = this.authorities.fireJob(running.key, id, run, due);
        await authority.whenDurable();
        return outcome;
    }

    /**
     * Starts the owner's own instance of the app when its logic has timers that run as durable jobs (`after`, `at`,
     * `every`), so they reach the job store as soon as the app is saved, without waiting for someone to open it. An
     * app without them is left as it is. True when it started (or was running)
     */
    async scheduleJobs(app: UiPart<'apps'>): Promise<boolean> {
        const running = await this.started(app, this.ownerId);
        if (!hasTimers(running.start.document['logic'])) return false;
        await this.open(running);
        await this.authorities.logicReady(running.key);
        return true;
    }

    /** A person's instance started here, with its logic running */
    private async awake(app: UiPart<'apps'>, person: string): Promise<{ running: Running; authority: Authority }> {
        this.checkPerson(person);
        await this.claim(this.key(app, person));
        const running = await this.started(app, person);
        const authority = await this.open(running);
        await this.authorities.logicReady(running.key);
        return { running, authority };
    }

    async state(app: UiPart<'apps'>): Promise<JsonObject> {
        await this.claim(this.key(app));
        const running = await this.started(app);
        await this.open(running);
        return this.authorities.instanceState(running.start, running.storage as InstanceNamespaceStorage);
    }

    async nextChange(app: UiPart<'apps'>, timeoutMs: number): Promise<boolean> {
        await this.claim(this.key(app));
        const authority = await this.open(await this.started(app));
        return new Promise<boolean>((resolve) => {
            const done = (changed: boolean): void => {
                clearTimeout(timer);
                offChanges();
                offClose();
                resolve(changed);
            };
            const timer = setTimeout(() => done(false), timeoutMs);
            const offChanges = authority.onChanges(() => done(true));
            const offClose = authority.onClose(() => done(false));
        });
    }

    /** Stops the app's instances, real use and other people's too, and runs `whileStopped` before the test run may start again */
    async stop(app: UiPart<'apps'>, whileStopped: () => Promise<void>): Promise<void> {
        const key = this.key(app);
        // what the owner holds would be saved over what runs while it is stopped: it is stopped here
        await this.claim(key);
        await this.stopOthers(app.id, () => true);
        const text = instanceKeyText(key);
        await this.lock.run(text, async () => {
            await this.forget(text);
            await whileStopped();
        });
    }

    /**
     * The authority of the app's running instance for a view's socket: the test run's, the owner's own, or another
     * person's (`isPersonId`). Started, or restarted over a changed definition, first
     */
    async authority(app: UiPart<'apps'>, person: string = this.tester): Promise<Authority> {
        this.checkPerson(person);
        await this.claim(this.key(app, person));
        return this.open(await this.started(app, person));
    }

    /**
     * A view's session with a person's instance of the app: with the instance here, or, with a placement, with the
     * server that owns it (here when nobody does). The session closes when the instance restarts or moves, and the
     * view connects again
     */
    async connect(app: UiPart<'apps'>, person: string, connection: AuthorityConnection, access?: Access): Promise<AuthoritySession> {
        this.checkPerson(person);
        const here = async (): Promise<Authority> => this.open(await this.started(app, person));
        if (this.placement === undefined) return (await here()).connect(connection, access);
        return this.placement.connect(this.addressOf(this.key(app, person)), this.ownerId, connection, access, here);
    }

    /**
     * The authority of the instance at an address of this owner, for the owner node when this server takes the
     * namespace: started (saving under the epoch it is owned under) when it is not running. Undefined when the address
     * is not one of this owner's apps
     */
    async hosted(address: string): Promise<Authority | undefined> {
        const found = this.instanceAt(address);
        if (found === undefined) return undefined;
        const app = await this.parts.findById('apps', found.appId);
        if (app === undefined) return undefined;
        return this.open(await this.started(app, found.person));
    }

    /**
     * Starts again over its definition every instance running here of these apps whose definition changed: for a part
     * changed by another server, where no view of this server asks for the app (its views may all be elsewhere)
     */
    async refresh(apps: readonly UiPart<'apps'>[]): Promise<void> {
        for (const app of apps) {
            const people = [...this.running.values()].filter((running) => running.key.appId === app.id).map((running) => running.key.person);
            for (const person of new Set(people)) await this.started(app, person);
        }
    }

    /** A person's `$.mounts` of the app (docs/design/instance-layers-and-history.md, "Mounts"), as their instance holds it */
    async mountsOf(app: UiPart<'apps'>, person: string): Promise<JsonValue | undefined> {
        return (await this.authority(app, person)).get(MOUNTS_PATH) as JsonValue | undefined;
    }

    /** Replaces a person's `$.mounts` of the app, as a server write the app's logic does not hear; their mounts follow it */
    async setMounts(app: UiPart<'apps'>, person: string, mounts: JsonObject): Promise<void> {
        if (person === this.tester || person === this.defaultsPerson) throw new Error("Only a person's own use of an app mounts branches");
        const authority = await this.authority(app, person);
        // removed and set again in one batch: a set over the old mounts would keep their order
        authority.writeAll([{ path: MOUNTS_PATH, op: 'delete' }, { path: MOUNTS_PATH, op: 'set', value: mounts as never }]);
        await authority.whenDurable();
    }

    /** Gives writes to a person's instance of the app, started here when it is not running: a write through a mount */
    async receive(app: UiPart<'apps'>, person: string, writes: readonly ServerWrite[]): Promise<void> {
        const authority = await this.authority(app, person);
        this.authorities.receiveInstance(this.key(app, person), authority, writes);
    }

    /** The owner node let the namespace at an address go: its instance stops here, and its views connect again */
    async release(address: string): Promise<void> {
        const found = this.instanceAt(address);
        if (found === undefined) return;
        const text = instanceKeyText(this.keyOf(found.appId, found.person));
        await this.lock.run(text, () => this.forget(text));
    }

    /** The app and person of an address of this owner (the owner's own id for the owner's own instance) */
    private instanceAt(address: string): { appId: string; person: string } | undefined {
        const found = instanceOfAddress(address, this.owners);
        if (found === undefined) return undefined;
        return this.knows(found.person) ? found : undefined;
    }

    /** The owner, the test person, the defaults person in an org's workspace, and with the factory anyone else */
    private knows(person: string): boolean {
        if (person === this.defaultsPerson) return this.defaults !== undefined && this.personInstances !== undefined;
        return person === this.ownerId || person === this.tester || (this.personInstances !== undefined && isPersonId(person));
    }

    private checkPerson(person: string): void {
        if (!this.knows(person)) throw new Error(`No person "${person}"`);
    }

    private addressOf(key: InstanceKey): string {
        return userStateAddress(key.person, key.appId, this.owners);
    }

    /** With a placement, makes this server the owner of the instance's namespace, so its authority runs here */
    private async claim(key: InstanceKey): Promise<void> {
        if (this.placement === undefined) return;
        if (!(await this.placement.claim(this.addressOf(key), this.ownerId))) throw new Error("The app's instance is busy on another server; try again");
    }

    /** Closes a running instance (its views reconnect) and forgets it. Under the instance's lock */
    private async forget(text: string): Promise<void> {
        const running = this.running.get(text);
        if (running === undefined) return;
        // A save refused after a lost lease must not keep the closed authority here for later reads to reuse
        try {
            await this.close(running);
        } finally {
            this.running.delete(text);
        }
    }

    /** Detaches the instance's authority and closes it */
    private async close(running: Running): Promise<void> {
        delete running.ready;
        this.hub?.detach(appNamespace(running.key));
        this.external?.detach(running.key);
        this.defaults?.detach(running.key);
        this.mounts?.detach(running.key);
        await this.authorities.forgetInstance(running.key);
    }

    /**
     * Stops the app's running instances of other people that `stale` picks, each under its own lock. Their views
     * reconnect, which starts them again over the app's definition as it is then
     */
    private async stopOthers(appId: string, stale: (running: Running) => boolean): Promise<void> {
        const others = [...this.running].filter(([, running]) => running.key.appId === appId && running.key.person !== this.tester && stale(running));
        for (const [text] of others) {
            await this.lock.run(text, async () => {
                const running = this.running.get(text);
                if (running !== undefined && stale(running)) await this.forget(text);
            });
        }
    }

    /** The running instance's authority, attached to the dataset hub once */
    private async open(running: Running): Promise<Authority> {
        const epoch = this.placement?.epochOf(this.addressOf(running.key));
        // An authority started under an earlier lease of the namespace holds the state as it was then: start again
        if (running.ready !== undefined && this.placement !== undefined && running.storage?.epoch !== epoch) {
            await this.close(running).catch((error: unknown) => this.report('An instance of an earlier lease did not close cleanly', { app: running.key.appId, error: error instanceof Error ? error.message : String(error) }));
        }
        if (running.ready !== undefined) return running.ready;
        const { start } = running;
        if (this.placement !== undefined && epoch === undefined) return Promise.reject(new Error("The app's instance runs on another server"));
        const storage = new InstanceNamespaceStorage(start, running.instances, this.report, Date.now, epoch);
        running.storage = storage;
        const ready = this.authorities.instance(start, storage).then(async (authority) => {
            // an org's defaults hold values only: no datasets, logic, external reads or defaults of their own
            if (start.key.person === this.defaultsPerson) return authority;
            await this.hub?.attach(appNamespace(start.key), start.key.person, authority, start.bindings, (writes) => this.authorities.receiveInstance(start.key, authority, writes));
            this.authorities.deriveInstance(start.key);
            this.external?.attach(start.key, authority, (start.document as { external?: ExternalUses }).external);
            this.defaults?.attach(start.key, authority);
            // only a person's real use mounts branches: the test runs lay none
            if (start.key.person !== this.tester) this.mounts?.attach(start.key, authority);
            return authority;
        });
        running.ready = ready;
        ready.catch(() => {
            if (running.ready === ready) delete running.ready;
        });
        return ready;
    }

    /** The instances of a person other than the owner: the test person's too, which needs the factory */
    private instancesOf(person: string): UiInstanceRepository {
        if (this.personInstances === undefined) throw new Error(`No instances of "${person}" here`);
        return this.personInstances(person);
    }

    private key(app: UiPart<'apps'>, person: string = this.tester): InstanceKey {
        return this.keyOf(app.id, person);
    }

    private keyOf(appId: string, person: string): InstanceKey {
        return { person, ownerId: this.ownerId, appId };
    }

    private async started(app: UiPart<'apps'>, person: string = this.tester): Promise<Running> {
        const key = this.key(app, person);
        const text = instanceKeyText(key);
        const running = await this.lock.run(text, async () => {
            const library = this.authorities.library;
            if (library === undefined) throw new Error('Instances need the component library of the authorities logic');
            const ownerLocale = await this.ownerLocale?.();
            const from: AssembledFrom = { generation: this.generation, revision: app.revision, library, locale: ownerLocale === undefined ? '' : JSON.stringify(ownerLocale) };
            const current = this.running.get(text);
            // Nothing the assembly reads changed since the last: the start stands (an app part's revision only moves on)
            const was = current?.from;
            if (this.watched && current !== undefined && was !== undefined && was.generation === from.generation && was.revision === from.revision && was.library === from.library && was.locale === from.locale) return current;
            const start = await assembleInstance(this.parts, app, key, library, ownerLocale);
            const document = definitionText(start);
            if (current !== undefined && current.document === document) {
                current.start = start;
                current.from = from;
                return current;
            }
            if (current !== undefined) await this.forget(text);
            const instances = person === this.ownerId ? this.instances : this.instancesOf(person);
            const started: Running = { start, instances, document, key, from };
            this.running.set(text, started);
            return started;
        });
        // The definition the test runs run is the one the views are sent: other instances over an older one restart
        if (person === this.tester) await this.stopOthers(app.id, (other) => other.document !== running.document);
        return running;
    }
}

/** Whether a document's logic has a timer trigger (`after`, `at`, `every`) anywhere in its units */
function hasTimers(logic: unknown): boolean {
    if (Array.isArray(logic)) return logic.some(hasTimers);
    if (logic === null || typeof logic !== 'object') return false;
    return Object.entries(logic).some(([key, value]) => key === 'after' || key === 'at' || key === 'every' || hasTimers(value));
}
