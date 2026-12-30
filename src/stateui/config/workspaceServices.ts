import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createAuthorityUpstream, createMemoryOwnershipStore, createRelay } from '@punyts/state-sync/authority';
import type { Access, Authority, EpochStorage, GrantContext, OwnerNode, RequestOptions, Upstream } from '@punyts/state-sync/authority';
import type { TokenDevice } from '@punyts/state-sync';
import { ByteTier, MAX_OWNER_BYTES } from '@punyts/state-sync/authority';
import type { ByteStore } from '@punyts/state-sync/authority';
import { createFileByteStore, createFileEpochStorage, createLocalNode, createLocalOwnershipStore, SEED_OWNERS } from '../../index.js';
import type { LocalNode, Seed, SeedInstall } from '../../index.js';
import type { ComponentLibrary, OwnerLocale } from '@punyts/stateui-app/core';
import type { InstancePlacement } from '../application/ports/InstancePlacement.js';
import type { JobStore } from '../application/ports/JobStore.js';
import type { AppNotices } from '../application/ports/AppNotices.js';
import type { ComponentCatalog } from '../application/ports/ComponentCatalog.js';
import type { InstanceCatalog } from '../infrastructure/sync/AppAuthorities.js';
import { IndexedUiPartRepository } from '../application/IndexedUiPartRepository.js';
import type { UseCaseReport } from '../application/ports/UseCaseReport.js';
import type { UiPartRepository } from '../application/ports/UiPartRepository.js';
import type { PartKind } from '../domain/partName.js';
import { createStatenetParts } from './statenetParts.js';
import { InstanceViews } from '../infrastructure/preview/InstanceViews.js';
import { PreviewHub } from '../infrastructure/preview/PreviewHub.js';
import { FileUiInstanceRepository } from '../infrastructure/storage/FileUiInstanceRepository.js';
import { DatasetNamespaces } from '../infrastructure/sync/DatasetNamespaces.js';
import { DataChangeRecorder } from '../infrastructure/sync/dataChanges.js';
import type { SeenChange } from '../infrastructure/sync/dataChanges.js';
import type { DataChangeLog } from '../application/ports/DataChangeLog.js';
import type { StampParties } from '../infrastructure/sync/stamps.js';
import type { RuntimeMe } from '../domain/RuntimeMe.js';
import { PartNamespaces } from '../infrastructure/statenet/PartNamespaces.js';
import { FileReleasedBodies } from '../infrastructure/storage/releasedBodyStores.js';
import { ICONS_ADDRESS_OWNER, IMAGES_ADDRESS_OWNER, LIBRARY_ADDRESS_OWNER, LibraryReleases, THEMES_ADDRESS_OWNER, UNIVERSAL_ADDRESS_OWNER } from '../application/LibraryReleases.js';
import type { PublicOwner } from '../application/LibraryReleases.js';
import type { PackLicences, ReleasedBodies } from '../application/ports/ReleasedBodies.js';
import { partNodeOf } from '../infrastructure/statenet/partNode.js';
import { StatenetPartRepository } from '../infrastructure/statenet/StatenetPartRepository.js';
import { PartFolders } from '../infrastructure/storage/PartFolders.js';
import { FileUiErrorLog } from '../infrastructure/storage/FileUiErrorLog.js';
import type { AppStored } from '../infrastructure/storage/FileUiErrorLog.js';
import { FsAppFolderStore } from '../infrastructure/storage/FsAppFolderStore.js';
import { MediaEdge } from '../infrastructure/http/MediaEdge.js';
import { ByteCollection } from '../infrastructure/statenet/ByteCollection.js';
import type { ByteStates } from '../infrastructure/statenet/ByteCollection.js';
import { jsonStatesUnder } from '../infrastructure/storage/jsonStatesUnder.js';
import { KeyedLock } from '../infrastructure/storage/KeyedLock.js';
import { instanceOfAddress, isPeersAddress, OWNER_IDS, peersStateAddress } from '../domain/StateAddress.js';
import { PeerMeetings, SyncPeerMeeting } from '../infrastructure/sync/PeerMeeting.js';
import type { OwnerNames } from '../domain/StateAddress.js';
import { DefaultsLayer } from '../infrastructure/sync/DefaultsLayer.js';
import { MountLayer } from '../infrastructure/sync/MountLayer.js';
import type { MountAccess } from '../infrastructure/sync/MountLayer.js';
import { ExternalReads } from '../infrastructure/sync/ExternalReads.js';
import type { SharedData } from '../infrastructure/sync/ExternalReads.js';
import { AppAuthorities } from '../infrastructure/sync/AppAuthorities.js';
import { AuthorityInstanceStates } from '../infrastructure/sync/AuthorityInstanceStates.js';
import { ownerOfTestPerson } from '../domain/InstanceKey.js';
import { DatasetHub, FAMILY_MARK } from '../infrastructure/sync/DatasetHub.js';

/** The most members a dataset family holds (docs/design/stateui-hard-ip-gaps.md, G1) */
const MAX_FAMILY_MEMBERS = 1000;
import { DatasetModels } from '../infrastructure/sync/DatasetModels.js';
import { DatasetSessions } from '../infrastructure/sync/DatasetSessions.js';
import { DatasetSession, sessionTransport } from '../infrastructure/sync/DatasetSession.js';
import type { NamespaceConnect } from '../infrastructure/sync/DatasetSession.js';
import type { AppCalls, AppProcedure } from '../infrastructure/sync/AppCalls.js';
import type { AppEffects } from '../infrastructure/sync/AppEffects.js';
import type { AppLogicLimits } from '../infrastructure/sync/AppLogic.js';
import type { AppFolderStore } from '../application/ports/AppFolderStore.js';
import type { UiErrorLog } from '../application/ports/UiErrorLog.js';
import type { UiInstanceRepository } from '../application/ports/UiInstanceRepository.js';

/**
 * The id of the library's seed owner (statenet's `SEED_OWNERS.library`, 4) beside an owner: the pattern library
 * (docs/design/statenet-library.md) is installed there, never copied into an owner, since owners read the library
 * rather than keep it
 */
export const LIBRARY_OWNER_ID = '00000000-0000-4000-8000-000000000004';

/**
 * The id of the theme org's seed owner (statenet's `SEED_OWNERS.themes`, 5): the shared themes every owner may link or
 * copy, installed there and never copied into an owner, as the library is
 */
export const THEMES_OWNER_ID = '00000000-0000-4000-8000-000000000005';

/**
 * The id of the universal org's seed owner (statenet's `SEED_OWNERS.universal`, 6): the diagram shapes
 * (docs/design/shapes-org.md) and the 3D figures, clips, controllers, props and staging (docs/design/scene-org.md)
 * every owner may link or copy, installed there and never copied into an owner, as the library is
 */
export const UNIVERSAL_OWNER_ID = '00000000-0000-4000-8000-000000000006';

/**
 * The id of the icons org's seed owner (statenet's `SEED_OWNERS.icons`, 7): the icon parts and packs every app may
 * name (docs/design/packs.md), installed there and never copied into an owner, as the library is
 */
export const ICONS_OWNER_ID = '00000000-0000-4000-8000-000000000007';

/**
 * The id of the images org's seed owner (statenet's `SEED_OWNERS.images`, 8): the images (metadata and bytes in state)
 * every owner may take (docs/design/packs.md, "Images"), installed there and never copied into an owner
 */
export const IMAGES_OWNER_ID = '00000000-0000-4000-8000-000000000008';

/** The public owners' ids: every other owner reads their releases */
export const PUBLIC_OWNER_IDS: readonly string[] = Object.freeze([LIBRARY_OWNER_ID, THEMES_OWNER_ID, UNIVERSAL_OWNER_ID, ICONS_OWNER_ID, IMAGES_OWNER_ID]);

/** The one owner of a local server: the owner of the parts and, as the person of its own instances, their one user */
export const LOCAL_OWNER_ID = '00000000-0000-4000-8000-000000000001';

/** An owner node as the services use it, and the way its write tokens are taken */
export interface ServicesNode {
    readonly node: Pick<OwnerNode, 'claim' | 'authorityOf' | 'write'>;
    /** A token device of `subject` (an owner's name), and of `agent` acting for it, connected to the node's write tokens */
    device(subject: string, agent?: string): Promise<TokenDevice>;
}

/** The access an app server gives its datasets' sessions */
export interface DatasetAccess {
    /** The grants' keys, the clock and revocations, read at each change */
    context(): GrantContext;
    /** The access of the person an instance acts for (the owner's id for the owner) to one dataset of the owner */
    accessFor(person: string, dataset: string): Promise<Access>;
    /** Requests of people who may request and not write */
    readonly requests?: RequestOptions;
    /**
     * Calls back with a dataset whose rights changed, so the sessions of its bindings connect again with what their
     * people hold now (docs/design/statenet-record-field-rights.md); answers what stops it
     */
    watch?(listener: (dataset: string) => void): () => void;
    /** A person (an owner number) added a record to a dataset */
    created?(actor: string, dataset: string, key: string): void;
    /** The members' parties by owner number, for fields stamped `actor`; without it a writer's party is their number */
    readonly parties?: StampParties;
    /**
     * The party a dataset family's readers list for the person an instance acts for (as `accessFor` names them):
     * undefined for the owner, who reads every member, null for an id that is no person. The answer is undefined when
     * people may write the readers dataset (its setting is write), which then admits nobody but the owner
     */
    familyReader?(person: string, readers: string): Promise<{ readonly party: string | null | undefined } | undefined>;
}

/**
 * Where a workspace keeps what the server stores, for a server that does not keep it in files: every adapter is the
 * owner's only, so none of them takes an owner from its caller
 */
export interface ServicesStorage {
    /**
     * Where the owner's namespaces are saved under their epochs: each part at `<owner>/<key>/<name>` (a dataset with its
     * records) and the part index. A token's batch over several of them is saved with `saveBatch`
     */
    readonly namespaces: EpochStorage & {
        remove?(address: string, epoch?: number): Promise<void>;
        epochOf?(address: string): Promise<number>;
        /** The addresses saved under a prefix: the part index is rebuilt from them */
        addresses?(prefix: string): Promise<readonly string[]>;
        /** The addresses saved under a prefix, each with its saved revision: the rebuild loads only what the index lacks */
        heads?(prefix: string): Promise<ReadonlyMap<string, number>>;
        /** Lets the storage go once the services closed, such as the data folder's lock */
        close?(): void;
    };
    /** The instances and person datasets of one person of the owner's apps */
    instances(person: string): UiInstanceRepository;
    /**
     * The owner's warm byte store (docs/design/statenet-media.md, "Every byte is state") and every stored state that can
     * hold a byte reference, which the collection counts
     */
    readonly bytes: ByteStates & { readonly store: ByteStore };
    readonly errorLog: UiErrorLog;
    readonly appFolders: AppFolderStore;
    /**
     * The bodies of released versions, of this owner and of the seed owners beside it (docs/design/statenet-library.md,
     * "Released bodies"): the library's are read by every other owner
     */
    readonly releases: ReleasedBodies;
    /**
     * Removes every person's stored instance of an app (the people it was shared with, an org's members), called while
     * the app's instances are stopped as it is deleted. File storage keeps no other person's instance by app, so it has none
     */
    removeApp?(appId: string): Promise<void>;
}

export interface WorkspaceServicesOptions {
    /** Where the parts, instances and app files live, as files; give this or `storage` */
    readonly dataDir?: string;
    /** The storage of the owner's namespaces, instances and files, such as a database's, in place of the files in `dataDir` */
    readonly storage?: ServicesStorage;
    /**
     * The owner node the parts and datasets are ordered by, with token devices connected to its write tokens (a server
     * on the statenet mesh). Absent, the services run a node of their own in this process over `storage.namespaces`, so
     * a part write goes the same way
     */
    readonly statenet?: ServicesNode;
    /**
     * The agent acting through these services at the moment, read at each part write and token: its id is the actor
     * of the changes (statenet-write-token.md, "As built: the actor"). Absent, or answering undefined, the owner acts
     */
    readonly agent?: () => string | undefined;
    readonly report: UseCaseReport;
    /** The component library apps are assembled and their logic run with (`libraryFromCatalog` of the components' catalog) */
    readonly library: ComponentLibrary;
    /** The component catalog's entries and icons: the instance views send the path data of the icons an app uses */
    readonly icons: Pick<ComponentCatalog, 'get' | 'iconPaths'>;
    /** The icons the runtime page ships, so an app's view leaves their path data out */
    readonly coreIconNames: readonly string[];
    /** The catalogs of the functions logic and expressions run by path, the components' own first */
    readonly functions: readonly InstanceCatalog[];
    /** The key that encrypts `$.server` at rest */
    readonly serverKey?: Uint8Array;
    /**
     * The node's byte tier, shared by every owner the process serves
     * (each owner's bytes stay its own); one over the storage's byte store by default. Its store must be the storage's
     */
    readonly bytes?: ByteTier;
    /**
     * The bytes the owner may keep when the server gave it more than `MAX_OWNER_BYTES` (an org's storage,
     * docs/design/magnetic-market.md); read again at most once a minute. Undefined for the default
     */
    readonly byteLimit?: () => Promise<number | undefined>;
    /**
     * The publishers that grant the owner their library, read beside the public owners (docs/design/magnetic-market.md,
     * "Library grants and the org's storage"); read again at most once a minute
     */
    readonly libraryGrants?: () => Promise<readonly PublicOwner[]>;
    /** The packs the owner bought or leases (docs/design/packs.md); without it only free packs are taken */
    readonly packLicences?: PackLicences;
    /** The server procedures Full-mode logic `call`s by name, other names wait for the agent */
    readonly procedures?: Readonly<Record<string, AppProcedure>>;
    /** The id of the local owner, whose own instances are stored under it; default `LOCAL_OWNER_ID` */
    readonly ownerId?: string;
    /** Whether logic `call`s and effects the server has no function for wait for the agent's answer; default true (`AppLogicOptions.agentAnswers`) */
    readonly agentAnswers?: boolean;
    /** Bounds on each instance's logic, for a server that runs logic other people wrote */
    readonly logicLimits?: AppLogicLimits;
    /** Who a person is in the workspace, read as `$.runtime.me` by their instance's logic (docs/design/stateui-hard-ip-gaps.md, G1) */
    readonly me?: (person: string) => Promise<RuntimeMe | undefined>;
    /**
     * Where the logic keeps its `after`, `at` and `every` timers as durable jobs, fired by the host's job runner
     * (`JobRunner`); absent: they run in memory while an instance runs, within a day
     */
    readonly jobs?: JobStore;
    /** Where the logic's `notice` and `badge` commands go (docs/design/stateui-hard-ip-gaps.md, G5); absent: they fail */
    readonly notices?: AppNotices;
    /**
     * Where the datasets that turn their change log on (`audit: true`) log what was added, changed or deleted, by whom
     * (docs/design/stateui-hard-ip-gaps.md, G8); absent, no dataset keeps one
     */
    readonly dataChanges?: DataChangeLog;
    /**
     * Where instances are ordered when several servers share the storage (`@punyts/statenet`'s owner mesh): absent, every
     * instance runs in this process
     */
    readonly placement?: InstancePlacement;
    /**
     * The names owners go by in the addresses of their state (docs/design/statenet-network.md, "`$` is the owner"):
     * their numbers, where a statenet issues them. By default an owner goes by its id
     */
    readonly owners?: OwnerNames;
    /** Datasets other owners shared with this owner, read by `uses.external` aliases that name one */
    readonly sharedData?: SharedData;
    /**
     * Whether the owner is an org, whose apps' instances lay the org's team defaults under their own values
     * (docs/design/instance-layers-and-history.md); false by default
     */
    readonly teamDefaults?: boolean;
    /**
     * Who may write the owner's datasets (docs/design/statenet-requests.md, R3b): each dataset's authority checks a
     * session's access with `context`, and an instance's binding connects as `accessFor` its person. Absent, sessions
     * are not checked
     */
    readonly datasetAccess?: DatasetAccess;
    /**
     * Checks the grants of the branches people mounted (docs/design/instance-layers-and-history.md, "Mounts"); absent,
     * no instance lays a mount
     */
    readonly mountAccess?: MountAccess;
    /**
     * The locale of the owner (docs/design/magnetic-boards.md, Locale in layers): its languages and the texts several of
     * its apps show, laid under each app's own translations when an instance starts (`applyOwnerLocale`). Absent, an
     * app runs with its own translations only
     */
    readonly ownerLocale?: () => Promise<OwnerLocale | undefined>;
}

/**
 * One owner's StateUI services on a statenet node (docs/design/statenet-seed.md, stage 5b): the parts as state, the
 * running instances with their logic, the datasets and their sessions, the views of the apps, the hub the views
 * report to, and the stored media. Every edge reaches an owner's apps through them
 */
export interface WorkspaceServices {
    readonly ownerId: string;
    /** The owner's parts, for a server that copies an app between owners (`copyAppParts`) or installs seeds */
    readonly parts: IndexedUiPartRepository;
    readonly hub: PreviewHub;
    /** The sync authority of each running instance: the views connect to it, the tools write through it */
    readonly authorities: AppAuthorities;
    /** The calls of Full-mode logic that wait for the agent's answer */
    readonly calls: AppCalls;
    /** The effects of Full-mode logic that wait for the agent's answer */
    readonly effects: AppEffects;
    /** The running instances of the owner's apps, by person */
    readonly instanceStates: AuthorityInstanceStates;
    /** The views of the owner's apps (parts): the assembled app and its instance's authority */
    readonly instanceViews: InstanceViews;
    /** The stored instances of one person of the owner's apps */
    instancesOf(person: string): UiInstanceRepository;
    /** The owner's own stored instances, the ones the running instances use */
    readonly ownInstances: UiInstanceRepository;
    readonly storage: ServicesStorage;
    /** The public owners' releases (the library, the theme org), read by every owner but those two */
    readonly libraryReleases?: LibraryReleases;
    /** The owner's byte values: the tier its authorities keep them in, the media edge that reads and uploads by record path, and the collection */
    readonly bytes: {
        readonly tier: ByteTier;
        readonly owner: string;
        /** Reads the owner's limit again when it is older than a minute: a hold that should see a new limit awaits it */
        readonly refreshLimit: () => Promise<void>;
    };
    readonly mediaEdge: MediaEdge;
    readonly byteCollection: ByteCollection;
    /**
     * The authority of the namespace at an address of this owner (an instance at `<person>/instance/<appId>`, a part at
     * `<owner>/<key>/<name>`, the part index), started here under `epoch`: for the owner node when this server takes the
     * namespace. Undefined when it is none of this owner's
     */
    hostInstance(address: string, epoch: number): Promise<Authority | undefined>;
    /** Stops the namespace at an address here: the owner node let it go */
    releaseInstance(address: string): Promise<void>;
    /**
     * A part another server on the same storage changed: the usage index, the open views, the running instances and the
     * shared datasets catch up as for a change made here. `resync`: changes may have been missed
     */
    partChangedElsewhere(kind: PartKind, name: string): Promise<void>;
    resyncParts(): void;
    /** Tells of every part change that succeeded (create, write, rename, delete); returns the function that stops it */
    readonly onPartChange: IndexedUiPartRepository['onChange'];
    /** The pending requests of the owner's datasets, listed and decided as a given person (R3c) */
    readonly datasetSessions: DatasetSessions;
    /**
     * Installs a seed into another owner of the same storage, a seed owner (docs/design/statenet-seed.md: the library,
     * owner 4), through a node of that owner's own for the install, as `parts.installSeed` does for this owner, as the
     * seed's own owner (`update`): a first install, or a replace of the namespaces that differ from the seed. Only a
     * server that orders its namespaces itself (no `statenet` passed) has it
     */
    readonly installSeedOwner?: (ownerId: string, load: () => Promise<Seed>) => Promise<SeedInstall>;
}

/** The files of `dataDir` as storage */
function fileStorage(dataDir: string, ownerId: string, appStored: AppStored): ServicesStorage {
    const folders = new PartFolders(dataDir);
    const lock = new KeyedLock();
    return {
        // one process orders a data folder: a second server on it is refused at start
        namespaces: createFileEpochStorage({ dataDir: join(dataDir, 'state'), lock: true }),
        instances: (person) => new FileUiInstanceRepository(folders, lock, ownerId, person),
        // every JSON file of the data folder: parts, datasets, instances and their logs, more than holds a record, never less
        bytes: { store: createFileByteStore(join(dataDir, 'bytes')), states: () => jsonStatesUnder(dataDir, ['bytes']) },
        errorLog: new FileUiErrorLog(folders, lock, appStored),
        appFolders: new FsAppFolderStore(folders, lock),
        releases: new FileReleasedBodies(join(dataDir, 'releases'))
    };
}

/** One owner's StateUI services: plain factories, no container */
export function createWorkspaceServices(options: WorkspaceServicesOptions): WorkspaceServices {
    const now = (): Date => new Date();
    const ownerId = options.ownerId ?? LOCAL_OWNER_ID;
    if (options.storage === undefined && options.dataDir === undefined) throw new Error('createWorkspaceServices needs a dataDir or a storage');
    let partStore: StatenetPartRepository | undefined;
    const storage = options.storage ?? fileStorage(options.dataDir as string, ownerId, async (appId) => (await partStore?.findById('apps', appId)) !== undefined);
    const instancesOf = (person: string): UiInstanceRepository => storage.instances(person);
    const hub = new PreviewHub(now);
    const owners = options.owners ?? OWNER_IDS;
    /**
     * The owner's parts are state (docs/design/statenet-patterns.md, "Where parts are kept"): a namespace each, ordered
     * by the owner's node, and the index the node derives from them. A dataset is the part with its records, checked
     * against its model by its authority (docs/design/statenet-requests.md, R3a, R3b)
     */
    // the node's byte tier, shared by every owner of the process when the host gives one: the owner's authorities keep their byte values in it
    const bytesOwner = owners.of(ownerId);
    const refreshLimit = byteLimitOf(options.byteLimit);
    const tier = options.bytes ?? new ByteTier(storage.bytes.store, { limitOf: (owner) => (owner === bytesOwner ? refreshLimit.current() : MAX_OWNER_BYTES) });
    const bytes = { tier, owner: bytesOwner, refreshLimit: refreshLimit.refresh };
    const partNamespaces = new PartNamespaces(storage.namespaces, ownerId, owners, now, storage.releases, bytes);
    // every owner but the public ones reads the library's and the theme org's releases: links resolve to them, and
    // ui_version takes them
    const libraryReleases = PUBLIC_OWNER_IDS.includes(ownerId) ? undefined : new LibraryReleases(storage.releases, publicOwners(owners), options.libraryGrants);
    const models = new DatasetModels({ findByName: (kind, name) => (partStore as StatenetPartRepository).findByName(kind, name) });
    const access = options.datasetAccess;
    const datasetNamespaces = new DatasetNamespaces(storage.namespaces, ownerId, {
        owners,
        bytes,
        models,
        parts: partNamespaces,
        ...(access !== undefined && { context: () => access.context() }),
        ...(access?.requests !== undefined && { requests: access.requests }),
        ...(access?.created !== undefined && { created: (dataset: string, key: string, actor: string) => access.created?.(actor, dataset, key) }),
        ...(access?.parties !== undefined && { parties: access.parties }),
        ...(options.dataChanges !== undefined && { changes: (changes: readonly SeenChange[]) => dataChanges?.record(changes) })
    });
    // the datasets' change logs, each writer's party read as the stamps read it
    const dataChanges = options.dataChanges === undefined ? undefined : new DataChangeRecorder(options.dataChanges, ownerId, access?.parties, (message, fields) => options.report.info(message, fields));
    let instanceHost: ((address: string) => Promise<Authority | undefined>) | undefined;
    let instanceRelease: ((address: string) => Promise<void>) | undefined;
    // Where the servers of a placement meet to see peers on other servers; one server sees all its peers itself
    const meetings = new PeerMeetings((address) => isPeersAddress(address, ownerId, owners));
    const hostNamespace = async (address: string, epoch: number): Promise<Authority | undefined> => {
        if (meetings.isMeeting(address)) return meetings.hosted(address);
        if (datasetNamespaces.datasetAt(address) !== undefined) return datasetNamespaces.hosted(address, epoch);
        if (partNamespaces.holds(address)) return partNamespaces.hosted(address, epoch);
        return instanceHost?.(address);
    };
    const releaseNamespace = async (address: string): Promise<void> => {
        if (meetings.isMeeting(address)) return meetings.release(address);
        if (datasetNamespaces.datasetAt(address) !== undefined) return datasetNamespaces.release(address);
        if (partNamespaces.holds(address)) return partNamespaces.release(address);
        return instanceRelease?.(address);
    };
    // Without a node of the statenet, the services order the owner's namespaces with one of their own
    const namespaceEpochs = storage.namespaces.epochOf?.bind(storage.namespaces);
    const local: LocalNode | undefined = options.statenet === undefined
        ? createLocalNode({
              storage: storage.namespaces,
              host: {
                  authority: async (address, epoch) => {
                      const authority = await hostNamespace(address, epoch);
                      if (authority === undefined) throw new Error('No such namespace here');
                      return authority;
                  },
                  release: releaseNamespace
              },
              ownership: namespaceEpochs === undefined ? createMemoryOwnershipStore() : createLocalOwnershipStore(namespaceEpochs)
          })
        : undefined;
    const statenet: ServicesNode = options.statenet ?? { node: (local as LocalNode).node, device: (subject, agent) => (local as LocalNode).device(subject, agent) };
    const ownerName = owners.of(ownerId);
    const partNode = partNodeOf(statenet.node, (agent) => statenet.device(ownerName, agent), ownerName, options.agent);
    partNamespaces.use(partNode);
    datasetNamespaces.use(partNode);
    partStore = new StatenetPartRepository(partNode, partNamespaces, ownerId, { newId: randomUUID, now, owners, models, releases: storage.releases, ...(libraryReleases !== undefined && { links: libraryReleases }), ...(options.packLicences !== undefined && { licences: options.packLicences }) });
    const parts = new IndexedUiPartRepository(partStore, partStore);
    models.watch((listener) => parts.onChange(listener));
    /** A session with a dataset's namespace, here or tunnelled to the server that holds it */
    const connectDataset: NamespaceConnect = async (address, connection, as) => {
        const here = (): Promise<Authority> => partNode.authority(address);
        return options.placement === undefined ? (await here()).connect(connection, as) : options.placement.connect(address, ownerId, connection, as, here);
    };
    // Instances bound to one shared dataset see each other's changes (Full mode), each as the person it acts for
    const datasets = new DatasetHub(
        models,
        async (name) => (await parts.findByName('data', name)) !== undefined,
        async (person, name, handlers) =>
            new DatasetSession({
                address: datasetNamespaces.address(name),
                access: async () => access?.accessFor(person, name),
                connect: connectDataset,
                ...handlers
            }),
        options.report,
        {
            admits: async (person, readers) => {
                if (access === undefined || person === ownerId || ownerOfTestPerson(person) !== undefined) return true;
                const reader = await access.familyReader?.(person, readers.dataset);
                if (reader === undefined || reader.party === null) return false;
                const party = reader.party;
                if (party === undefined) return true;
                const record = (await parts.findByName('data', readers.dataset))?.body.records[readers.key];
                const listed = record?.[readers.field];
                return Array.isArray(listed) ? listed.includes(party) : listed === party;
            },
            ensure: async (member, family) => {
                if ((await parts.findByName('data', member)) !== undefined) return true;
                const model = (await parts.findByName('data', family))?.body.model;
                if (typeof model !== 'string') return false;
                // a person's own state names the member, so a family holds at most so many
                const members = (await parts.list('data')).filter((part) => part.name.startsWith(`${family}${FAMILY_MARK}`)).length;
                if (members >= MAX_FAMILY_MEMBERS) return false;
                const created = await parts.create({ kind: 'data', name: member, body: { model, records: {} } });
                return created.kind === 'created' || (await parts.findByName('data', member)) !== undefined;
            }
        }
    );
    const unwatchRights = access?.watch?.((dataset) => datasets.renew(dataset));
    const authorities = new AppAuthorities(
        (appId, name, value, viewId) => {
            hub.recordEvent(appId, viewId, name, value);
            hub.touch(appId, viewId);
        },
        options.serverKey,
        {
            library: options.library,
            report: options.report,
            procedures: { ...options.procedures },
            functions: options.functions,
            ...(options.agentAnswers !== undefined && { agentAnswers: options.agentAnswers }),
            ...(options.logicLimits !== undefined && { limits: options.logicLimits }),
            ...(options.me !== undefined && { me: options.me }),
            ...(options.jobs !== undefined && { jobs: options.jobs }),
            ...(options.notices !== undefined && { notices: options.notices })
        },
        datasets,
        bytes,
        options.placement === undefined
            ? undefined
            : new SyncPeerMeeting({
                  addressOf: (group) => {
                      const appId = group.slice(group.indexOf('/') + 1);
                      return peersStateAddress(ownerId, appId, owners);
                  },
                  transportOf: (address) => {
                      const placement = options.placement as InstancePlacement;
                      return sessionTransport((connection) => placement.connect(address, ownerId, connection, undefined, () => meetings.hosted(address)));
                  }
              })
    );
    authorities.onClose(() => {
        unwatchRights?.();
        datasets.close();
    });
    authorities.onClosed(async () => {
        await partNamespaces.settled();
        await local?.stop();
        await datasetNamespaces.close();
        await partNamespaces.close();
        // declared below; the task runs only once the services close
        await byteCollection.close();
        storage.namespaces.close?.();
    });
    const instances = instancesOf(ownerId);
    /**
     * The in-process relay (docs/design/statenet-relays.md, S3): it serves the namespaces of this workspace's running
     * instances by address, a person's state of an app at `<person>/instance/<appId>`, and caches each subscribed path
     * once for every instance that reads it (`uses.external`)
     */
    let states: AuthorityInstanceStates | undefined;
    const relay: Upstream = options.placement?.upstream ?? createRelay(
        createAuthorityUpstream(async (address) => {
            const dataset = datasetNamespaces.datasetAt(address);
            if (dataset !== undefined) return (await parts.findByName('data', dataset)) === undefined ? undefined : datasetNamespaces.authority(dataset);
            const found = instanceOfAddress(address, owners);
            if (found === undefined || states === undefined) return undefined;
            const app = await parts.findById('apps', found.appId);
            if (app === undefined) return undefined;
            return states.authority(app, found.person).catch(() => undefined);
        })
    );
    const external = new ExternalReads(relay, (key, authority, writes) => authorities.receiveInstance(key, authority, writes), { owners, report: (message, fields) => options.report.info(message, fields), ...(options.sharedData !== undefined && { sharedData: options.sharedData }) });
    authorities.onClose(() => external.detachAll());
    const defaults = options.teamDefaults === true ? new DefaultsLayer(relay, (key, authority, writes) => authorities.receiveInstance(key, authority, writes), { owners, report: (message, fields) => options.report.info(message, fields) }) : undefined;
    if (defaults !== undefined) authorities.onClose(() => defaults.detachAll());
    const mounts =
        options.mountAccess === undefined
            ? undefined
            : new MountLayer(
                  relay,
                  (key, authority, writes) => authorities.receiveInstance(key, authority, writes),
                  options.mountAccess,
                  async (person, appId, writes) => {
                      const app = await parts.findById('apps', appId);
                      if (app === undefined || states === undefined) throw new Error('The app is not there any more');
                      await states.receive(app, person, writes);
                  },
                  { owners, report: (message, fields) => options.report.info(message, fields) }
              );
    if (mounts !== undefined) authorities.onClose(() => mounts.detachAll());
    const instanceStates = new AuthorityInstanceStates(parts, instances, authorities, ownerId, (message, fields) => options.report.info(message, fields), datasets, instancesOf, external, options.placement, owners, options.ownerLocale, defaults, mounts);
    states = instanceStates;
    instanceStates.watchParts((listener) => {
        parts.onChange(listener);
        parts.onResync(listener);
    });
    instanceHost = (address) => instanceStates.hosted(address);
    instanceRelease = (address) => instanceStates.release(address);
    const instanceViews = new InstanceViews(parts, parts, instanceStates, options.icons, options.coreIconNames, ownerId, owners.of(ownerId));
    const byteCollection = new ByteCollection(storage.bytes.store, bytes.tier, bytes.owner, storage.bytes, options.report);
    const mediaEdge = new MediaEdge(instanceViews, bytes.tier, ownerId, owners, options.report, () => byteCollection.schedule());
    byteCollection.schedule();
    // With durable jobs an app saved with timers starts its owner's instance, so its jobs reach the store before anyone opens it
    if (options.jobs !== undefined) {
        parts.onChange((kind, name) => {
            if (kind !== 'apps' && kind !== 'logic') return;
            void instanceViews
                .appsShowing(kind, name)
                .then(async (apps) => {
                    for (const app of apps) await instanceStates.scheduleJobs(app);
                })
                .catch((error: unknown) => options.report.info('App jobs not registered after a part change', { kind, name, reason: error instanceof Error ? error.message : String(error) }));
        });
    }
    // With a placement the views of an instance may all be at other servers, so its own server restarts it at a part change
    if (options.placement !== undefined) {
        parts.onChange((kind, name) => {
            void instanceViews
                .appsShowing(kind, name)
                .then((apps) => instanceStates.refresh(apps))
                .catch((error: unknown) => options.report.info('Instances not restarted after a part change', { kind, name, reason: error instanceof Error ? error.message : String(error) }));
        });
    }
    return {
        ownerId,
        parts,
        hub,
        authorities,
        calls: authorities.calls,
        effects: authorities.effects,
        instanceStates,
        instanceViews,
        instancesOf,
        ownInstances: instances,
        storage,
        ...(libraryReleases !== undefined && { libraryReleases }),
        bytes,
        mediaEdge,
        byteCollection,
        hostInstance: hostNamespace,
        releaseInstance: releaseNamespace,
        partChangedElsewhere: (kind, name) => parts.changedElsewhere(kind, name),
        resyncParts: () => parts.resync(),
        onPartChange: (listener) => parts.onChange(listener),
        datasetSessions: new DatasetSessions(
            (name) => datasetNamespaces.address(name),
            async (name) => (await parts.findByName('data', name)) !== undefined,
            connectDataset
        ),
        ...(local !== undefined && {
            installSeedOwner: async (seedOwnerId: string, load: () => Promise<Seed>): Promise<SeedInstall> => {
                if (seedOwnerId === ownerId) return parts.installSeed(load, { update: true });
                const seeded = createStatenetParts({
                    ownerId: seedOwnerId,
                    owners,
                    storage: storage.namespaces,
                    releases: storage.releases,
                    now,
                    ...(namespaceEpochs !== undefined && { ownership: createLocalOwnershipStore(namespaceEpochs) })
                });
                try {
                    return await seeded.parts.installSeed(load, { update: true });
                } finally {
                    await seeded.close();
                }
            }
        })
    };
}

/**
 * An owner's byte limit as the tier asks it, synchronously: the last read, or `MAX_OWNER_BYTES`. Each ask past a minute
 * reads it again in the background; `refresh` waits for that read
 */
function byteLimitOf(read: (() => Promise<number | undefined>) | undefined): { readonly current: () => number; readonly refresh: () => Promise<void> } {
    let limit: number | undefined;
    let at: number | undefined;
    let reading: Promise<void> | undefined;
    const refresh = async (): Promise<void> => {
        if (read === undefined || (at !== undefined && at > Date.now() - 60_000)) return;
        reading ??= read().then(
            (value) => {
                limit = value;
                at = Date.now();
                reading = undefined;
            },
            (error: unknown) => {
                reading = undefined;
                throw error;
            }
        );
        await reading;
    };
    return {
        current: () => {
            refresh().catch(() => undefined);
            return limit ?? MAX_OWNER_BYTES;
        },
        refresh
    };
}

/** The public owners, the library first, each with the names an address may give it: its address name, its seed number, its name here */
export function publicOwners(owners: OwnerNames): readonly PublicOwner[] {
    return [
        { id: LIBRARY_OWNER_ID, address: LIBRARY_ADDRESS_OWNER, names: [LIBRARY_ADDRESS_OWNER, SEED_OWNERS.library, owners.of(LIBRARY_OWNER_ID)] },
        { id: THEMES_OWNER_ID, address: THEMES_ADDRESS_OWNER, names: [THEMES_ADDRESS_OWNER, SEED_OWNERS.themes, owners.of(THEMES_OWNER_ID)] },
        { id: UNIVERSAL_OWNER_ID, address: UNIVERSAL_ADDRESS_OWNER, names: [UNIVERSAL_ADDRESS_OWNER, SEED_OWNERS.universal, owners.of(UNIVERSAL_OWNER_ID)] },
        { id: ICONS_OWNER_ID, address: ICONS_ADDRESS_OWNER, names: [ICONS_ADDRESS_OWNER, SEED_OWNERS.icons, owners.of(ICONS_OWNER_ID)] },
        { id: IMAGES_OWNER_ID, address: IMAGES_ADDRESS_OWNER, names: [IMAGES_ADDRESS_OWNER, SEED_OWNERS.images, owners.of(IMAGES_OWNER_ID)] }
    ];
}
