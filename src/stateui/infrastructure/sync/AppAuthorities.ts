import type { Report } from '@punyts/core';
import { FunctionTable } from '@punyts/stateui-app/core';
import type { RuntimeMe } from '../../domain/RuntimeMe.js';
import type { ComponentLibrary, FunctionCatalog, FunctionCode, LogicEffectInfo, LogicFireOutcome, LogicBadge, LogicJobs, LogicNotice, LogicTraceRun } from '@punyts/stateui-app/core';
import type { JsonValue as SyncValue } from '@punyts/state-sync';
import { createAuthority } from '@punyts/state-sync/authority';
import type { Authority, AuthorityOptions, NamespaceStorage, ServerWrite } from '@punyts/state-sync/authority';
import { ownerOfDefaultsPerson } from '../../domain/InstanceKey.js';
import type { InstanceKey } from '../../domain/InstanceKey.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import type { UiDocument } from '../../domain/UiApp.js';
import { AppCalls } from './AppCalls.js';
import type { AppProcedure } from './AppCalls.js';
import { AppEffects } from './AppEffects.js';
import type { AppLogicLimits, DataGate } from './AppLogic.js';
import { AppLogic } from './AppLogic.js';
import { appNamespace } from './FileNamespaceStorage.js';
import type { InstanceStart } from './InstanceStart.js';
import { PeerShares } from './PeerShares.js';
import type { PeerMeeting } from './PeerShares.js';
import type { InstanceWriteValue } from '../../application/ports/InstanceStates.js';
import type { Clock, JobInstance, JobStore, TimerJob } from '@punyts/stateui-app/core';
import type { AppNotices, NoticeInstance } from '../../application/ports/AppNotices.js';

/** A client emit, with the app and the id of the view that raised it */
export type AppEmitHandler = (appId: string, name: string, value: JsonValue | undefined, viewId: string) => void;

/** The `DataGate` of every namespace: checks and follows the server writes to the shared datasets an instance binds */
export interface InstanceDataGate {
    check(namespace: string, writes: readonly ServerWrite[]): string | undefined;
    applied(namespace: string, writes: readonly ServerWrite[]): void;
    /** Resolves once the shared data the namespace has written so far is stored; rejects when a write of it failed */
    durable?(namespace: string): Promise<void>;
}

/** An app's ephemeral paths, with `$.external` when it reads other apps: what it reads is given again on start, never stored */
function ephemeralOf(document: UiDocument): string[] {
    const declared = Array.isArray((document as { ephemeral?: unknown }).ephemeral) ? (document as { ephemeral: string[] }).ephemeral : [];
    const external = (document as { external?: object }).external;
    return external !== undefined && Object.keys(external).length > 0 ? [...declared, '$.external'] : declared;
}

/** The paths the app's nodes mark `@secret` (assembly writes them to `secret`): server logic sees them, nothing keeps them */
function secretOf(document: UiDocument): string[] {
    const secret = (document as { secret?: unknown }).secret;
    return Array.isArray(secret) ? secret.filter((item): item is string => typeof item === 'string') : [];
}

/** Where a member's instance holds the org's team defaults of the app (`DefaultsLayer`): read only, never stored */
export const DEFAULTS_PATH = '$.defaults';

/** Where an instance keeps the branches others shared that the person mounted, in order (`MountLayer`): written only by the server */
export const MOUNTS_PATH = '$.mounts';

/** Where an instance holds what each mount hears (`MountLayer`): never stored */
export const MOUNTED_PATH = '$.mounted';

/** The paths a definition marks `@local` or `@secret`: values only a person holds, which an org's defaults never set */
function localOf(document: UiDocument): string[] {
    const local = (document as { local?: unknown }).local;
    return Array.isArray(local) ? local.filter((item): item is string => typeof item === 'string') : [];
}

/** The paths the app's nodes mark `@history: "none"` (assembly writes them to `noHistory`): saved, never undone */
function noHistoryOf(document: UiDocument): string[] {
    const marked = (document as { noHistory?: unknown }).noHistory;
    return Array.isArray(marked) ? marked.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * How many of a person's changes to an app instance its `undo` command can take back, and how many changes its log
 * keeps for catching a view up: a view further behind gets a snapshot (docs/design/instance-layers-and-history.md)
 */
export const INSTANCE_HISTORY = 100;

/** The view id the events of an app's own logic (`emit`, `logic.failed`) are recorded under */
export const LOGIC_VIEW_ID = 'logic';

/** The running instance a host's function catalogs are made for */
export interface LogicInstance {
    readonly appId: string;
    /** The person (an owner id) whose instance it is; absent for logic that runs outside an instance */
    readonly person?: string;
    readonly namespace: string;
}

/**
 * A function catalog of the operator. Its entries are the same for every app, so the validator and the guide list them;
 * `loadFor`, when present, loads a function for one running instance (an effect that must know whose app it runs for)
 * in place of `load`
 */
export interface InstanceCatalog extends FunctionCatalog {
    loadFor?(id: string, instance: LogicInstance): FunctionCode | Promise<FunctionCode>;
}

/** The catalog one running instance loads from: `loadFor` bound to the instance, or the catalog as it is */
export function catalogFor(catalog: InstanceCatalog, instance: LogicInstance): FunctionCatalog {
    const { loadFor } = catalog;
    return loadFor === undefined ? catalog : { name: catalog.name, entries: catalog.entries, load: (id) => loadFor(id, instance) };
}

/** What Full-mode apps need to run their `logic` on the server */
export interface AppLogicOptions {
    library: ComponentLibrary;
    report: Pick<Report, 'info'>;
    /** The server procedures a `call` runs by name; a call to any other name waits for the agent (`ui_call_answer`) */
    procedures?: Readonly<Record<string, AppProcedure>>;
    /** The catalogs of the functions the logic runs by path */
    functions?: readonly InstanceCatalog[];
    /**
     * Whether a `call` with no procedure and an effect with no function wait for the agent (`ui_call_answer`,
     * `ui_effect_answer`); false: they fail at once, as on a server where no agent answers them. Default true
     */
    agentAnswers?: boolean;
    /** Bounds on each instance's logic */
    limits?: AppLogicLimits;
    /** Who a person is in the workspace, which their instance's logic reads as `$.runtime.me` (docs/design/stateui-hard-ip-gaps.md, G1) */
    me?: (person: string) => Promise<RuntimeMe | undefined>;
    /**
     * Where each instance's logic keeps its `after`, `at` and `every` timers as durable jobs, which the job runner fires
     * (`JobRunner`); absent: they run in memory while the instance runs, within a day
     */
    jobs?: JobStore;
    /** The clock of each instance's logic (the timer primitive's adapter); default `edgeClock()` */
    clock?: Clock;
    /** Where the logic's `notice` and `badge` commands go (docs/design/stateui-hard-ip-gaps.md, G5); absent: they fail */
    notices?: AppNotices;
}

/**
 * The logic's jobs of one instance over the store: each call queued after the last, so a sync, a set and a drop land in
 * the order the logic made them. A store failure is reported, never thrown into the logic
 */
function instanceJobs(store: JobStore, instance: JobInstance, failed: (reason: string) => void): LogicJobs {
    let queue: Promise<void> = Promise.resolve();
    const after = (work: () => Promise<void>): void => {
        queue = queue.then(work).catch((error: unknown) => failed(error instanceof Error ? error.message : String(error)));
    };
    return {
        sync: (jobs: readonly TimerJob[]) => after(() => store.sync(instance, jobs)),
        set: (job: TimerJob) => after(() => store.set(instance, job)),
        drop: (id: string) => after(() => store.drop(instance, id))
    };
}

/** The notices of one instance's logic: its commands with the instance they come from */
function noticesFor(notices: AppNotices, instance: NoticeInstance): { notice(notice: LogicNotice): void; badge(badge: LogicBadge): void } {
    return { notice: (notice) => notices.notice(instance, notice), badge: (badge) => notices.badge(instance, badge) };
}

/**
 * One state-sync authority per running instance of an owner app (`instances.<person>.<ownerId>.<appId>`), made when
 * its state is first needed, keyed by its sync namespace (`appNamespace`). It owns the order of the state changes: the
 * views' changes over their sockets and the tools' writes. `$.app` stays sparse (only the articulation a user or a tool
 * changed), so changes create missing parents. The state is the assembled view with the person's instance laid over
 * it, kept by the instance's own storage (`InstanceNamespaceStorage`), and with `logic` options the logic is the
 * assembled logic (the app's units and its bound modules), run by `AppLogic`
 */
export class AppAuthorities {
    /** By namespace */
    private readonly authorities = new Map<string, Promise<Authority>>();
    /** By namespace */
    private readonly logics = new Map<string, AppLogic>();
    /** The app id each namespace records its events and calls under */
    private readonly appIds = new Map<string, string>();
    /** The answers to the apps' `call` commands */
    readonly calls: AppCalls;
    /** The running instances of each app that see their peers' shared branches */
    readonly peers: PeerShares;
    /** By namespace: takes the instance out of its app's peers */
    private readonly leaving = new Map<string, () => void>();
    /** The effects of Full-mode logic that wait for the agent's answer */
    readonly effects: AppEffects;

    constructor(
        private readonly onEmit: AppEmitHandler,
        /** The key that encrypts `$.server` at rest; without it an app whose state has `$.server` is refused */
        private readonly serverKey?: Uint8Array,
        private readonly logic?: AppLogicOptions,
        /** Shared datasets (`DatasetHub`): asked before each server write of an instance and told after */
        private readonly dataGate?: InstanceDataGate,
        /** Where the instances keep their byte values: the node's byte tier and the owner it keeps them for */
        private readonly bytes?: AuthorityOptions['bytes'],
        /** Where this server meets the others of a placement to see peers running elsewhere; absent on one server */
        peerMeeting?: PeerMeeting
    ) {
        this.peers = new PeerShares(peerMeeting);
        this.calls = new AppCalls((appId, name, payload) => this.onEmit(appId.toLowerCase(), name, payload, LOGIC_VIEW_ID), logic?.procedures);
        this.effects = new AppEffects((appId, name, payload) => this.onEmit(appId.toLowerCase(), name, payload, LOGIC_VIEW_ID));
    }

    /** The component library instances are assembled with; undefined without logic */
    get library(): ComponentLibrary | undefined {
        return this.logic?.library;
    }

    /** The authority of a running instance, over the instance's own storage, which gives the starting state */
    instance(start: InstanceStart, storage: NamespaceStorage): Promise<Authority> {
        const namespace = appNamespace(start.key);
        if (ownerOfDefaultsPerson(start.key.person) !== undefined) return this.openDefaults(namespace, start.key.appId.toLowerCase(), start.document, storage);
        const group = `${start.key.ownerId}/${start.key.appId}`.toLowerCase();
        return this.open(namespace, start.key.appId.toLowerCase(), start.document, storage, {}, this.dataGate === undefined, start.key.person, group, start.key);
    }

    /**
     * The authority of an org's team defaults of an app (docs/design/instance-layers-and-history.md): shaped like an
     * instance and kept the same way, with the same history, but values only. No logic runs and no peers are seen; a
     * client change to `$.data` or to a value the definition marks `@local`, `@secret` or `@transient` is refused,
     * and the route is the builder's own, never stored
     */
    private openDefaults(namespace: string, appId: string, document: UiDocument, storage: NamespaceStorage): Promise<Authority> {
        let authority = this.authorities.get(namespace);
        if (authority !== undefined) return authority;
        const marked = [...localOf(document), ...ephemeralOf(document), ...secretOf(document)];
        authority = createAuthority({
            namespace,
            storage,
            initial: {},
            createParents: true,
            history: INSTANCE_HISTORY,
            logLength: INSTANCE_HISTORY,
            ...(this.bytes !== undefined && { bytes: this.bytes }),
            ...(this.serverKey !== undefined && { serverKey: this.serverKey }),
            ephemeral: [...ephemeralOf(document), '$.route', '$.raised'],
            ...(noHistoryOf(document).length > 0 && { noHistory: noHistoryOf(document) })
        }).then((created) => {
            const refuse = (reason: string) => () => ({ result: 'reject' as const, reason });
            created.onChange('$.data', refuse("an org's defaults hold no data: data is never shadowed"));
            for (const path of marked) created.onChange(path, refuse(`an org's defaults hold no value at ${path}: the definition marks it as a person's own`));
            created.onEmit((name, value, clientId) => this.onEmit(appId, name, value as JsonValue | undefined, clientId));
            return created;
        }, (error: unknown) => {
            throw this.explain(appId, error);
        });
        authority.catch(() => this.authorities.delete(namespace));
        this.authorities.set(namespace, authority);
        this.appIds.set(namespace, appId);
        return authority;
    }

    /**
     * Runs a running instance's deriving rules: with shared datasets its logic starts without them, and the instance
     * side runs them once the instance is attached, so their writes reach the datasets
     */
    deriveInstance(key: InstanceKey): void {
        if (this.dataGate !== undefined) this.logics.get(appNamespace(key))?.derive();
    }

    /** A tool's write to a running instance: asked of the guards, written, and looked up by the logic. Returns the reason when a guard refused it */
    async writeInstance(start: InstanceStart, storage: NamespaceStorage, path: string, value: InstanceWriteValue, options: { logic?: boolean } = {}): Promise<string | undefined> {
        return this.writeTo(appNamespace(start.key), await this.instance(start, storage), path, value, options);
    }

    /** Resolves once the logic of a running instance runs (`AppLogic.ready`); at once when none runs there */
    logicReady(key: InstanceKey): Promise<void> {
        return this.logics.get(appNamespace(key))?.ready() ?? Promise.resolve();
    }

    /** Fires a due job in a running instance's logic (`AppLogic.fire`); `unknown` when no logic runs there */
    fireJob(key: InstanceKey, id: string, run: string, due?: number): LogicFireOutcome {
        return this.logics.get(appNamespace(key))?.fire(id, run, due) ?? 'unknown';
    }

    /** Records an event of an app's logic for the agent (`ui_events_read`), as the logic's own events are: a job that failed */
    record(appId: string, name: string, payload: JsonValue | undefined): void {
        this.onEmit(appId.toLowerCase(), name, payload, LOGIC_VIEW_ID);
    }

    /** A copy of a running instance's state, without `$.server` */
    async instanceState(start: InstanceStart, storage: NamespaceStorage): Promise<JsonObject> {
        const { server: _server, ...state } = (await this.instance(start, storage)).state() as JsonObject;
        return state;
    }

    /**
     * Writes from outside a running instance (a shared dataset changed) applied to its authority as one push, then
     * looked up by its logic
     */
    receiveInstance(key: InstanceKey, authority: Authority, writes: readonly ServerWrite[]): void {
        const logic = this.logics.get(appNamespace(key));
        if (logic !== undefined) logic.receive(writes);
        else authority.writeAll(writes);
    }

    /** Closes a running instance's connections, waits for its saves and forgets it */
    forgetInstance(key: InstanceKey): Promise<void> {
        return this.forgetNamespace(appNamespace(key));
    }

    /** The authority of a namespace, made on first use; its emits and its logic's events are recorded under `appId` */
    private open(namespace: string, appId: string, document: UiDocument, storage: NamespaceStorage, initial: Record<string, SyncValue>, derive = true, person?: string, group?: string, key?: InstanceKey): Promise<Authority> {
        let authority = this.authorities.get(namespace);
        if (authority === undefined) {
            // who the instance acts for is read with its state, so the logic's first derives see $.runtime.me
            const meOf = this.logic?.me;
            const me = person === undefined || meOf === undefined ? Promise.resolve(undefined) : meOf(person).catch(() => undefined);
            authority = createAuthority({
                namespace,
                storage,
                initial,
                createParents: true,
                // A person's instance keeps its newest changes to undo (docs/design/state-definitions-and-instances.md)
                history: INSTANCE_HISTORY,
                logLength: INSTANCE_HISTORY,
                // the mounts are the mount routes' to change, never undone with the app's own changes
                noHistory: [...noHistoryOf(document), MOUNTS_PATH],
                ...(this.bytes !== undefined && { bytes: this.bytes }),
                ...(this.serverKey !== undefined && { serverKey: this.serverKey }),
                // The app's ephemeral paths are shared like any change but never saved, and never hold up a durable save;
                // so are the org's defaults layer and the mounts' branches, which are given again when the instance starts
                ephemeral: [...ephemeralOf(document), DEFAULTS_PATH, MOUNTED_PATH],
                ...(secretOf(document).length > 0 && { secret: secretOf(document) })
            }).then(async (created) => {
                const runtimeMe = await me;
                created.onEmit((name, value, clientId) => this.onEmit(appId, name, value as JsonValue | undefined, clientId));
                this.startLogic(namespace, appId, created, document, derive, person, key, runtimeMe);
                if (person !== undefined && group !== undefined) this.leaving.set(namespace, this.peers.join(group, namespace, person, created, document));
                return created;
            }, (error: unknown) => {
                throw this.explain(appId, error);
            });
            authority.catch(() => this.authorities.delete(namespace));
            this.authorities.set(namespace, authority);
            this.appIds.set(namespace, appId);
        }
        return authority;
    }

    private startLogic(namespace: string, appId: string, authority: Authority, document: UiDocument, derive = true, person?: string, key?: InstanceKey, me?: RuntimeMe): void {
        if (this.logic === undefined) return;
        const { library, report, procedures, agentAnswers = true } = this.logic;
        const instance: LogicInstance = { appId, namespace, ...(person !== undefined && { person }) };
        const catalogs = this.logic.functions?.map((catalog) => catalogFor(catalog, instance));
        let functions: FunctionTable | undefined;
        try {
            functions = catalogs === undefined ? undefined : new FunctionTable(catalogs, 'server');
        } catch (error) {
            report.info('App functions were refused', { app: appId, reason: error instanceof Error ? error.message : String(error) });
        }
        const logic = new AppLogic(
            authority,
            library,
            (name, payload) => this.onEmit(appId, name, payload, LOGIC_VIEW_ID),
            (message, failure) => report.info(message, { app: appId, kind: failure.kind, name: failure.name, from: failure.from, command: failure.command, reason: failure.reason }),
            agentAnswers || procedures !== undefined
                ? (name, payload) =>
                      agentAnswers || procedures?.[name] !== undefined ? this.calls.ask(appId, name, payload, person) : Promise.resolve({ status: 'rejected' as const, reason: `no server answers "${name}"` })
                : undefined,
            this.gateOf(namespace),
            functions,
            agentAnswers ? (request, signal) => this.effects.ask(appId, request, signal) : undefined,
            this.logic.limits,
            this.logic.jobs === undefined || key === undefined
                ? undefined
                : instanceJobs(this.logic.jobs, { workspaceId: key.ownerId, appId: key.appId, person: key.person }, (reason) => report.info('App jobs were not stored', { app: appId, reason })),
            this.logic.notices === undefined || key === undefined ? undefined : noticesFor(this.logic.notices, { workspaceId: key.ownerId, appId: key.appId, person: key.person }),
            this.logic.clock
        );
        this.logics.set(namespace, logic);
        logic.setMe(me);
        try {
            logic.setDocument(document, { derive });
        } catch (error) {
            report.info('App logic did not start', { app: appId, reason: error instanceof Error ? error.message : String(error) });
        }
    }

    private writeTo(namespace: string, authority: Authority, path: string, given: InstanceWriteValue, options: { logic?: boolean }): string | undefined {
        // a function of the value there is read and written in this one synchronous step
        const value = typeof given === 'function' ? given(authority.get(path)) : given;
        const logic = this.logics.get(namespace);
        if (logic !== undefined) return logic.write(path, value, options.logic !== false);
        const write: ServerWrite = value === undefined ? { path, op: 'delete' } : { path, op: 'set', value: value as SyncValue };
        const refused = this.dataGate?.check(namespace, [write]);
        if (refused !== undefined) return refused;
        authority.write(write);
        this.dataGate?.applied(namespace, [write]);
        return undefined;
    }

    private gateOf(namespace: string): DataGate | undefined {
        const gate = this.dataGate;
        if (gate === undefined) return undefined;
        return { check: (writes) => gate.check(namespace, writes), applied: (writes) => gate.applied(namespace, writes), ...(gate.durable !== undefined && { durable: () => (gate.durable as (namespace: string) => Promise<void>)(namespace) }) };
    }

    /** The logic trace of the authority of a namespace (an instance's: `InstanceViews.namespace`), oldest run first; undefined when no logic runs there */
    traceOf(namespace: string): LogicTraceRun[] | undefined {
        return this.logics.get(namespace)?.trace();
    }

    /** The effects of the logic of a namespace: token, running and cache size; undefined when no logic runs there */
    effectsOf(namespace: string): LogicEffectInfo[] | undefined {
        return this.logics.get(namespace)?.effects();
    }

    clearTraceOf(namespace: string): void {
        this.logics.get(namespace)?.clearTrace();
    }

    /** A stored `$.server` without a key is the one failure the operator can fix; it gets a message that says how */
    private explain(appId: string, error: unknown): Error {
        const message = error instanceof Error ? error.message : String(error);
        if (this.serverKey === undefined && message.includes('$.server')) {
            return new Error(`App ${appId} keeps $.server state, which is encrypted: start the server with --secret-key-file or STATEUI_MCP_SECRET_KEY`, { cause: error });
        }
        return error instanceof Error ? error : new Error(message);
    }

    private async forgetNamespace(namespace: string): Promise<void> {
        const authority = this.authorities.get(namespace);
        if (authority === undefined) return;
        this.authorities.delete(namespace);
        this.leaving.get(namespace)?.();
        this.leaving.delete(namespace);
        this.logics.get(namespace)?.dispose();
        this.logics.delete(namespace);
        this.calls.forget(this.appIds.get(namespace) ?? '');
        this.effects.forget(this.appIds.get(namespace) ?? '');
        this.appIds.delete(namespace);
        const created = await authority.catch(() => undefined);
        if (created === undefined) return;
        created.close();
        await created.flush();
    }

    private readonly closing: Array<() => void> = [];

    /** Runs a function when the authorities close, before they do: what reads into the instances stops */
    onClose(listener: () => void): void {
        this.closing.push(listener);
    }

    private readonly closed: Array<() => Promise<void>> = [];

    /** Runs a task once the authorities closed and saved: what the instances wrote to (the datasets) closes after them */
    onClosed(task: () => Promise<void>): void {
        this.closed.push(task);
    }

    /** Closes every connection and waits for every save */
    async close(): Promise<void> {
        for (const listener of this.closing.splice(0)) listener();
        await Promise.all([...this.authorities.keys()].map((namespace) => this.forgetNamespace(namespace)));
        for (const task of this.closed.splice(0)) await task();
    }
}
