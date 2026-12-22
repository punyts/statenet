import type { OwnerNode, OwnershipStore } from '@punyts/state-sync/authority';
import type { AggregateStorageBackend } from '../../mesh/Aggregate.js';
import type { AuthorityKeys, NamespaceWorkspaces, NodeDirectory, OwnerStore, PartChangeFeed } from '../../node/stores.js';
import type { OwnerNumbers, WorkspaceNamespaces } from '../../node/index.js';
import type { CatalogMeanings } from '../../stateui/application/ports/CatalogMeanings.js';
import type { ServicesStorage } from '../../stateui/config/workspaceServices.js';
import type { AppProcedure } from '../../stateui/index.js';
import type { StateUiLibrary } from '../../stateui/infrastructure/stateUiLibrary.js';
import type { PreviewBrowser } from '../../stateui/infrastructure/preview/previewBrowser.js';
import type { PreviewHub } from '../../stateui/infrastructure/preview/PreviewHub.js';
import type { UiToolDefinition } from '../../stateui/infrastructure/mcp/toolKit.js';
import type { UiPartRepository } from '../../stateui/index.js';
import type { SecretBox } from '../auth/secrets.js';
import type { GuardOptions } from '../connections/guard.js';
import type { BudgetLimits } from '../stores/agent.js';
import type { EdgeStores } from '../stores/index.js';
import type { TxtResolver } from '../stores/orgs.js';
import type { Exclusive } from '../stores/storage.js';
import type { AppAccess } from '../orgs/AppAccess.js';
import type { EdgeRecords } from '../records/records.js';
import type { EdgeRecordStorage } from '../records/StateEdgeRecords.js';

/** What the stores are built with: the server's settings and the few things they call back into the server for */
export interface EdgeStoreContext {
    /** The edge's records in the owners' state namespaces (docs/design/edge-state.md) */
    readonly records: EdgeRecords;
    /** The numbers owners go by in the statenet, for what answers owners by number */
    readonly numbers: OwnerNumbers;
    /** Seals the secrets the stores keep for others; absent without the server's secret key */
    readonly box?: SecretBox;
    readonly connectionGuard: GuardOptions;
    readonly resolveTxt?: TxtResolver;
    readonly budgets: BudgetLimits & { readonly canBuy: boolean };
    /** The verified emails of the server's admins */
    readonly admins: readonly string[];
    /** The agent models people may pick, which an org's policy chooses among */
    models(): readonly string[];
    /** Removes state at the addresses of a workspace, through the aggregate */
    removeState(workspaceId: string, addresses: readonly string[]): Promise<void>;
    /** The origin people reach the server at */
    origin(): string;
}

/** The pieces a server's node of the statenet is made of */
export interface EdgeNodeBackend {
    authorityKeys(box: SecretBox): AuthorityKeys;
    readonly directory: NodeDirectory;
    ownership(): OwnershipStore;
    readonly namespaces: NamespaceWorkspaces;
    /** Where the aggregate saves; part changes are announced under `announceAs` */
    aggregateStorage(announceAs: string): AggregateStorageBackend;
    /** The node of a server without a mesh, which asks another server on the same storage to let a namespace go */
    localClaims(node: OwnerNode): Promise<{ readonly node: Pick<OwnerNode, 'claim' | 'authorityOf' | 'write'>; close(): Promise<void> }>;
    /** A mesh node that waits for a namespace another server lets go */
    patientNode(node: Pick<OwnerNode, 'id' | 'claim' | 'authorityOf' | 'write'>): Pick<OwnerNode, 'claim' | 'authorityOf' | 'write'>;
    readonly partChanges: PartChangeFeed;
}

/** An app found by meaning, as the home page shows it */
export interface FoundApp {
    readonly id: string;
    readonly name: string;
    readonly workspaceId: string;
    readonly score: number;
}

export type SearchParts = Pick<UiPartRepository, 'findById' | 'findByName'>;

/** Semantic search, when the backend has an embedder */
export interface EdgeSearch {
    /** The apps a person may open closest in meaning to `query`, best first */
    apps(userId: string, query: string): Promise<readonly FoundApp[]>;
    /** The agent's search tools for a person working in a workspace */
    tools(userId: string, workspaceId: string, parts: SearchParts): readonly UiToolDefinition[];
    /** The server procedures logic calls in a workspace (`similar`) */
    procedures(workspaceId: string, parts: () => SearchParts): Readonly<Record<string, AppProcedure>>;
    /** The library by meaning, for the catalog searches the keywords answer weakly */
    readonly catalogMeanings: CatalogMeanings;
    /**
     * Begins the background work: embedding what changed and loading the product's knowledge. The edge calls it once the
     * seed owners are installed, so that work's memory never adds to the install's on a server's first start
     */
    start(): void;
    stop(): Promise<void>;
}

/** The headless browsers of the agent: one engine for the server, a signed-in context per workspace */
export interface AgentBrowsers {
    /**
     * The browser of one workspace's previews over its hub. Its pages load `pageUrl(appId)` after the context takes the
     * cookie `signIn` gives, which signs it in as the workspace's agent
     */
    browser(workspaceId: string, hub: PreviewHub, pageUrl: (appId: string) => string, signIn: () => { readonly name: string; readonly value: string; readonly url: string }): PreviewBrowser;
    close(): Promise<void>;
}

/**
 * Everything the browser edge keeps and reaches that is not HTTP: its stores, its node's storage, each workspace's
 * storage, search and the component library. stateui-pg builds one over Postgres (`pgEdgeBackend`)
 */
export interface EdgeBackend {
    /**
     * Throws when the storage is not ready, such as a database behind its migrations; otherwise makes the system and
     * seed owners (`SYSTEM_OWNERS`) known to it
     */
    assertReady(): Promise<void>;
    stores(context: EdgeStoreContext): EdgeStores;
    /** Work no two servers on the same storage do at once, by key */
    readonly exclusive: Exclusive;
    readonly owners: OwnerStore;
    /**
     * Copies what an earlier storage kept into the edge's records, once, before the server's orgs are made and before it
     * serves (docs/design/edge-state.md, Decisions); absent when there is nothing to copy
     */
    readonly carryOver?: (records: EdgeRecords) => Promise<void>;
    /** What the edge's records need of the database: stored edge state, lookups and the owner registry */
    readonly records: EdgeRecordStorage;
    readonly node: EdgeNodeBackend;
    /** One workspace's storage for its services */
    workspaceStorage(workspaceId: string, options: { readonly namespaces: WorkspaceNamespaces; readonly owners: OwnerNumbers; readonly epochOf?: (address: string) => number | undefined }): ServicesStorage;
    /** Semantic search over what a person may see; absent without an embedder */
    search?(access: Pick<AppAccess, 'workspacesOf' | 'permission'>, owners: OwnerNumbers): EdgeSearch;
    readonly components: StateUiLibrary;
    /** The agent's headless browsers; absent, the agent gets no preview, screenshot or interact tools */
    readonly agentBrowsers?: AgentBrowsers;
}
