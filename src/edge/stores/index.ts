import type { ChannelLedger } from '../channels/ledger.js';
import type { AccountStore, AgentTokenStore, DeviceLinkStore, SessionStore } from './accounts.js';
import type { AdminListStore, AdminStore } from './admin.js';
import type { BudgetStore, ChatStore } from './agent.js';
import type { AppMoveStore, DatasetSettingStore, WorkspaceAppStore } from './apps.js';
import type { CreditStore, PackLicenceStore } from './billing.js';
import type { ConnectionStore } from './connections.js';
import type { HookInboxStore } from '../connections/hooks.js';
import type { DataChangeLog, JobStore } from '../../stateui/index.js';
import type { EdgeDirectory } from './directory.js';
import type { FeedbackStore } from './feedback.js';
import type { OwnerKeyStore } from './keys.js';
import type { OrgDomainStore, OrgLibraryStore, OrgLifecycleStore, OrgPolicyStore, OrgSamlStore, OrgScimStore, OrgSsoStore, OrgStore, SamlSignInStore, ScimDirectoryStore, SignInRuleStore } from './orgs.js';
import type { EditorViewStore, PublishedPageStore } from './pages.js';
import type { PermissionStore } from './permissions.js';
import type { GrantStore, ShareAnswerStore } from './sharing.js';
import type { PendingRequestStore, StateHeadStore } from './state.js';
import type { StampStore } from './storage.js';
import type { PartyStore } from './parties.js';
import type { NoticeStore } from '../notices/NoticeStore.js';

export * from './accounts.js';
export * from './admin.js';
export * from './agent.js';
export * from './apps.js';
export * from './billing.js';
export * from './connections.js';
export * from './directory.js';
export * from './feedback.js';
export * from './keys.js';
export * from './orgs.js';
export * from './pages.js';
export * from './permissions.js';
export * from './sharing.js';
export * from './state.js';
export * from './storage.js';
export * from './parties.js';

/**
 * Every store the browser edge keeps, by what it holds. statenet-pg (and stateui-pg, for the stores over StateUI's
 * workspace tables) implements them over Postgres; a server builds the ones it uses
 */
export interface EdgeStores {
    readonly accounts: AccountStore;
    readonly sessions: SessionStore;
    readonly deviceLinks: DeviceLinkStore;
    readonly agentTokens: AgentTokenStore;
    readonly admins: AdminListStore;
    readonly admin: AdminStore;
    readonly feedback: FeedbackStore;
    readonly credits: CreditStore;
    readonly packLicences: PackLicenceStore;
    readonly budgets: BudgetStore;
    readonly chats: ChatStore;
    readonly keys: OwnerKeyStore;
    readonly stamps: StampStore;
    /** Each workspace member's party (docs/design/stateui-hard-ip-gaps.md, G1) */
    readonly parties: PartyStore;
    readonly grants: GrantStore;
    readonly shareAnswers: ShareAnswerStore;
    readonly connections: ConnectionStore;
    /** The requests connections' hooks took; without it, hooks answer 503 */
    readonly hookInbox?: HookInboxStore;
    /** The durable jobs of the apps' server logic (`after`, `at`, `every`); without it, they are kept in memory and lost at a restart */
    readonly logicJobs?: JobStore;
    /** The notices apps send to members, their badges, delivery preferences and push subscriptions (G5); without it, kept in memory */
    readonly notices?: NoticeStore;
    /** The provider ids of the channels' deliveries, messages and calls (docs/design/communication.md, Ports); without it, kept in memory */
    readonly channelLedger?: ChannelLedger;
    /** The change logs of the datasets that turn one on (`audit`, G8); without it, no dataset keeps one */
    readonly dataChanges?: DataChangeLog;
    readonly orgs: OrgStore;
    readonly domains: OrgDomainStore;
    readonly policies: OrgPolicyStore;
    /** Org library grants and storage (docs/design/magnetic-market.md) */
    readonly library: OrgLibraryStore;
    readonly sso: OrgSsoStore;
    readonly saml: OrgSamlStore;
    readonly samlSignIn: SamlSignInStore;
    readonly scim: OrgScimStore;
    readonly scimDirectory: ScimDirectoryStore;
    readonly signInRules: SignInRuleStore;
    readonly lifecycle: OrgLifecycleStore;
    readonly permissions: PermissionStore;
    readonly directory: EdgeDirectory;
    readonly apps: WorkspaceAppStore;
    readonly datasetSettings: DatasetSettingStore;
    readonly appMoves: AppMoveStore;
    readonly heads: StateHeadStore;
    readonly pendingRequests: PendingRequestStore;
    readonly pages: PublishedPageStore;
    readonly editorViews: EditorViewStore;
}
