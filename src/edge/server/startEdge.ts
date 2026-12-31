import type { BundleTerms, VapidKeys } from '@punyts/stateui-app/core';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { appPageCsp, COMMON_HEADERS, copyAppParts, HttpError, installStarters, isNetworkRequest, loadChunk3d, loadHostScript, loadRuntimeBundle, MemoryGrantKeys, PathTokens, requestHostName, startHttpServer } from '../../stateui/index.js';
import { buildServerInstructions, createAgentTools, createKits, createStateUiServices, StateUiComponentCatalog, toComponentView } from '../../stateui/index.js';
import { codeModelsOf, editorCodeFor, editorLibrary, editorSourceParts } from '@punyts/stateui-app/document';
import { appNamespace, defaultsPersonOf, starterId } from '../../stateui/index.js';
import type { GrantKeys, HttpTenant, NetworkListener, PreviewBrowser, TenantAnswer, UiToolDefinition } from '../../stateui/index.js';
import type { StateUiServices } from '../../stateui/index.js';
import type { EdgeBackend, EdgeSearch } from './backend.js';
import type { AccountStore, BudgetStore, ConnectionStore, EdgeStores, GrantStore, OrgDomainStore, OrgPolicyStore, OrgSamlStore, OrgSsoStore, OrgStore, OwnerKeyStore, SessionStore } from '../stores/index.js';
import type { AppLogicLimits, InstanceNamespaceStore, PartKind, PublicOwner, ServicesStorage } from '../../stateui/index.js';
import { createAggregate, createCoordinator, createLocalNode, createLocalOwnershipStore, installedSeedDirsOf, SEED_OWNERS } from '../../index.js';
import type { LocalNode, WriteTokenPolicy } from '../../index.js';
import type { AggregateRecordStorage } from './backend.js';
import { patientNode } from '../../node/patientNode.js';
import type { Authority, EpochStorage } from '@punyts/state-sync/authority';
import { isReported, report } from '@punyts/core';
import type { Report } from '@punyts/core';
import { atLeast, ensureServerOrgs, inviteServerAdmins, OrgError, samlIdentityProvider, type ServerOrg, ssoIdentityProvider, type TxtResolver } from '../stores/orgs.js';
import { type BudgetLimits, CHAT_SOURCE, DEFAULT_BUDGETS } from '../stores/agent.js';
import { DEVICE_LINK_MINUTES, SESSION_DAYS, sessionKeyOf } from '../stores/accounts.js';
import { FEEDBACK_KINDS, FEEDBACK_PER_HOUR, MAX_FEEDBACK_LENGTH } from '../stores/feedback.js';
import { type Grant, GRANT_RIGHTS, type GrantRight } from '../stores/sharing.js';
import { isLanguage, isMode, isMotion, isPersonaName, isSettingsAddress, languageOf, lookOf as lookOfSettings, type Language, NO_SETTINGS, personaEditChange, personSettingsModel, personaEditOf, SETTING_KEYS, settingsInUse } from '../person/settings.js';
import type { PersonSettings, SettingsChange, SettingsSet } from '../person/settings.js';
import { PersonSettingsNamespaces, PersonSettingsStore, SettingsRefused } from '../person/PersonSettingsNamespaces.js';
import { EdgeNamespaces, StateEdgeRecords } from '../records/StateEdgeRecords.js';
import { ownerOfEdgeAddress } from '../records/lookups.js';
import type { ServerNamespaces } from '../../node/StatenetNode.js';
import { msSince, routeOf } from '../http/reporting.js';
import { AGENT_COOKIE, AgentSessions, fromThisMachine } from '../agent/AgentSessions.js';
import { CONTEXT_TOGGLES, KNOWLEDGE_INSTRUCTIONS, noAgent, NO_WEB, withheldTools } from '../agent/EdgeAgent.js';
import { agentRoutes, bearerOf } from '../agent/agentRoutes.js';
import type { SignInButton } from '../agent/agentRoutes.js';
import { actingAgent } from '../agent/acting.js';
import type { AgentWeb, ContextToggle, EdgeAgent, EdgeAgentFactory, TurnWeb } from '../agent/EdgeAgent.js';
import type { EdgeMarket, EdgeMarketFactory } from '../market/EdgeMarket.js';
import { edgeMarketLibrary, marketAssetUrl } from '../market/marketLibrary.js';
import { APPS_PAGE, appsBoard } from '../apps/AppsBoard.js';
import type { AppTile } from '../apps/AppsBoard.js';
import { seedSettings, Settings, SETTINGS_DATASET, SETTINGS_MODEL, SETTINGS_RECORD } from '../settings/Settings.js';
import type { SendSeedPage } from '../settings/SettingsPages.js';
import { HOME_MODELS, HOME_PAGE, homeData, isTabKey, keepTab, keptTab } from '../home/HomeApp.js';
import { fill, textsOf } from '../http/text.js';
import type { ServerMail } from '../hardip/mail/serverMail.js';
import { connectionFacts, paramsOf } from '../connections/facts.js';
import { CallLimits } from '@punyts/stateui-app/core';
import type { AddressRules, MediaStore } from '@punyts/stateui-app/core';
import { httpCatalog, httpEffect, mediaLinkEffect } from '../connections/httpEffect.js';
import { HardIpRelay, relayRoute } from '../hardip/relay.js';
import { connectionTools } from '../connections/agentTools.js';
import { directConnections, directOrigins } from '../connections/direct.js';
import { hookRoutes } from '../connections/hooks.js';
import { LeavePages } from '../connections/leave.js';
import { MediaLinks, mediaLinkRoute } from '../hardip/media/mediaLinks.js';
import { FEEDS_APP, Feeds } from '../connections/sync.js';
import { LibraryTemplates, TEMPLATES_DATASET, type TemplateSource } from '../connections/templates.js';
import { AppWake } from '../../stateui/infrastructure/sync/AppWake.js';
import { edgeJobRunner, edgeJobStore } from '../hardip/timer/index.js';
import { DIGEST_APP, EdgeNotices } from '../notices/EdgeNotices.js';
import { MemoryNoticeStore } from '../notices/MemoryNoticeStore.js';
import { NOTICE_WORKER_PATH, noticeRoutes } from '../notices/noticeRoutes.js';
import { webPushSender } from '../notices/webPush.js';
import { ASKS_PER_MINUTE, askCatalog, askEffect } from '../hardip/model/askEffect.js';
import { HISTORY_READS_PER_MINUTE, historyCatalog } from '../history/historyEffect.js';
import { guardAuditToggle } from '../history/auditToggle.js';
import { DataChangePurge } from '../../stateui/infrastructure/sync/dataChanges.js';
import type { AskBudget, EdgeModelProvider } from '../hardip/model/askEffect.js';
import { PRINTS_PER_MINUTE, pdfCatalog, pdfEffect } from '../hardip/render/pdfEffect.js';
import { MAILS_PER_MINUTE, mailEffect } from '../hardip/mail/mailEffect.js';
import { connectionRoutes } from './connectionRoutes.js';
import { viewRoutes } from './viewRoutes.js';
import { showcaseExamples } from './componentPreviews.js';
import { dataRoutes } from './dataRoutes.js';
import { managedWorkspaces } from '../settings/SettingsPages.js';
import { requestsRoutes } from './requestsRoutes.js';
import { PendingRequests } from '../requests/PendingRequests.js';
import { billingRoutes } from './billingRoutes.js';
import { adminRoutes } from './adminRoutes.js';
import { inviteRoutes } from './inviteRoutes.js';
import { BUSY_TITLES, isInstanceBusy } from '../http/busy.js';
import { ERROR_PAGE, ERROR_TITLES, errorKindOf, errorPageData } from '../http/errorPage.js';
import { Stripe } from '../billing/Stripe.js';
import type { StripeOptions } from '../billing/Stripe.js';
import { orgTextsOf } from '../http/orgText.js';
import { bindingsOf, childPlacements, copiedTree, isUnsafeOperation, makeComponent, makeable, scopePartsFor, layoutTypeOf, logicOf, nameClashes, nodeAt, ownSettings, parentPath, appScopeOf, scopeOf, screensOf, slotsOf, titleOf, treeOf } from '@punyts/stateui-app/document';
import type { ScopeParts } from '@punyts/stateui-app/document';
import type { Shapes } from '@punyts/stateui-app/document';
import { COMPONENT_CATEGORIES, DEMO_WORKSPACE_ID, ICONS_WORKSPACE_ID, IMAGES_WORKSPACE_ID, isMadeAppId, LIBRARY_WORKSPACE_ID, UNIVERSAL_WORKSPACE_ID, THEMES_WORKSPACE_ID, MAX_NODE_OPERATIONS, PAGES_WORKSPACE_ID, SHOWCASE_WORKSPACE_ID, SYSTEM_USER_ID } from '../inspector/constants.js';
import { edgeCrypto } from '../hardip/crypto/index.js';
import { appLanguages, cryptoHostFunctions, hostCatalog, isLanguageCode, LAYOUTS, libraryFromCatalog, MAIL_HOST_FUNCTIONS, matchLanguage } from '@punyts/stateui-app/core';
import { EDITOR, EDITOR_APP, EDITOR_INPUTS, EDITOR_MODELS, EditorApps, ZOOM_KEYS } from '../editor/EditorApp.js';
import { isBlankApp, STARTER_APP_LAYOUT, starterScreen } from '../editor/StarterScreen.js';
import { SeedPages } from '../pages/SeedPages.js';
import { PersonPages } from '../pages/PersonPages.js';
import { ZOOM_CSS } from '../http/zoom.js';
import type { SeededPage } from '../pages/SeedPages.js';
import { ADMIN_PAGE } from '../admin/AdminApp.js';
import { SCREENS } from '../screens/ScreensPage.js';
import { STATENET } from '../statenet/StatenetPage.js';
import { THEME } from '../theme/ThemePage.js';
import { COMPONENTS } from '../components/ComponentsPage.js';
import { LOCALE } from '../locale/LocalePage.js';
import { localeLibrary, nodeLocale } from '@punyts/stateui-app/document';
import { LOGIC } from '../logic/LogicPage.js';
import { SIDE } from '../side/SidePage.js';
import type { PageAppDocument } from '../pages/SeedPages.js';
import type { PageContract } from '../pages/contracts.js';
import { APP_PAGE_CSS, APP_PAGE_JS, appPage } from '../http/appPage.js';
import type { AppPageLive } from '../http/appPage.js';
import type { RuntimeMe } from '../../stateui/index.js';
import { run } from '../stateui/run.js';
import type { HomeCard, HomeData } from '../home/HomeApp.js';
import type { Identity, Profile, User } from '../accounts/identity.js';
import { OidcSignIn, safeNext, SignInError } from '../auth/OidcSignIn.js';
import type { OidcProvider } from '../auth/OidcSignIn.js';
import { httpOnlyCookie, PERSONA_COOKIE, readCookie, SESSION_COOKIE, sessionCookie, SIGN_IN_COOKIE } from '../http/cookies.js';
import { LOGO_SVG } from '../http/logo.js';
import type { PageLook, SharedApp } from '../http/pages.js';
import { EditorViews } from '../editor/EditorViews.js';
import { usd } from '../http/money.js';
import { Workspaces } from '../workspaces/Workspaces.js';
import { SharedData } from '../sharing/SharedData.js';
import { sharedDataFacts, sharedWithWorkspace } from '../sharing/facts.js';
import { allows, AppAccess } from '../orgs/AppAccess.js';
import type { AppPermission } from '../orgs/AppAccess.js';
import { AppInstances } from '../orgs/Instances.js';
import { scimRoutes } from './scimRoutes.js';
import { SecretBox } from '../auth/secrets.js';
import { meshWriteTokens, namespaceHost, OwnerNumbers, startStatenetNode, StatenetAuthority, StateWriter, TOKEN_PATH, writeTokenHost } from '../../node/index.js';
import type { PartChangeFeed, StatenetNode, StatenetOptions, WriteTokenHost } from '../../node/index.js';
import { packKeyOf, parseLibraryTarget, workspaceNode } from '../../stateui/index.js';
import { CUSTOM_PROVIDER } from '../auth/OidcSignIn.js';
import { createOrgApp, orgRoutes } from './orgRoutes.js';
import { orgSettingsRoutes } from './orgSettingsRoutes.js';
import { StateGrants } from '../grants/StateGrants.js';
import { grantRoutes } from './grantRoutes.js';
import { assetRoutes } from './assetRoutes.js';
import type { AssetViewer } from './assetRoutes.js';
import { mountRoutes } from './mountRoutes.js';
import type { WorkspacesOptions } from '../workspaces/Workspaces.js';

/** The bounds on each app's logic when no others are given: other people's logic runs on this server */
export const DEFAULT_LOGIC_LIMITS: AppLogicLimits = { timerRunsPerSecond: 20 };
/** The text frames a view's socket may send per second when no other number is given */
export const DEFAULT_SOCKET_MESSAGES_PER_SECOND = 50;

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const MAX_FORM_BYTES = 4096;
/** An org's SAML assertion consumer URL, which is also Magnetic's entity id for it (docs/design/statenet-network.md, S12) */
const SAML_ROUTE = /^\/auth\/saml\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** A step of a sign-in under `statenet.edge.signin`: the provider's name and the outcome, never an email, a code or a token */
const signInReport = (provider: string, outcome: 'started' | 'answered' | 'signed-in' | 'refused' | 'unreachable' | 'no-org' | 'link-used' | 'signed-out' | EmailOutcome): void => report('statenet.edge.signin', 'Sign-in', { provider, outcome });
/** What asking for a sign-in link by email did; reported, never said to the person */
type EmailOutcome = 'email-sent' | 'email-none' | 'email-limited' | 'email-refused' | 'email-failed';
/** Where the browser finishes a SAML sign-in, with the cookie of the browser that started it */
const SAML_FINISH = /^\/auth\/saml\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/finish$/;
/** The most a provider's posted SAML answer may hold, form encoded */
const MAX_SAML_FORM_BYTES = 2 * 1024 * 1024;
/** The largest tool call an agent signed in as a person sends (`/agent/call`) */
const MAX_AGENT_CALL_BYTES = 10 * 1024 * 1024;
const MAX_TURN_BYTES = 16_384;
const MAX_REQUEST_CHARS = 4000;
/** The routes of the editor's inspector under `/edit/<id>` */
/** The icons of the editor's layout presets (src/http/inspect.ts, `LAYOUT_ICONS`), sent with the components' */
const LAYOUT_ICONS = ['layout-columns', 'layout-rows', 'layout-grid', 'layout-board'];
const INSPECT_ROUTES = new Set(['/source', '/nodes', '/components', '/trace', '/screens']);
/** The largest node write the inspector sends; its most operations are the tool's (`MAX_NODE_OPERATIONS`) */
const MAX_NODE_WRITE_BYTES = 65_536;
/** The largest Code pane write: a whole part as JSON (docs/design/magnetic-code-mode.md) */
const MAX_CODE_BYTES = 1024 * 1024;
/** What a write of the app without the revision it was made at is told: a write is never made at whatever the app is at now */
const REVISION_NEEDED = 'Send "revision": the revision of the app the change was made at, a whole number.';
/** A state or node path a person points the agent at ("Ask the agent" in the State tab), and how many a turn takes */
const FOCUS_PATH = /^\$\.(data|app|screens)(\.[A-Za-z0-9_-]{1,64}){0,16}$/;
const MAX_FOCUS = 5;
/** The id Your apps' kept tab is under: the seed's, so the tab stays when a person copies the page */
const HOME_APP_ID = starterId(`apps/${HOME_PAGE}`);
/** Magnetic's page an app the person may edit runs in, without the editor (magnetic's `scripts/system/run.mjs`) */
const RUN_PAGE = 'magnetic-run';
/** Magnetic's pages of the system seed that admins edit, by app name, as the admin's Pages list calls them */
const SEEDED_PAGES: readonly SeededPage[] = [
    { name: 'magnetic-signin', title: 'Sign in' },
    { name: 'magnetic-link', title: 'The share link page' },
    { name: HOME_PAGE, title: 'Your apps' },
    { name: ADMIN_PAGE, title: 'Admin' },
    { name: APPS_PAGE, title: 'The apps boards' },
    { name: 'magnetic-privacy', title: 'Privacy' },
    { name: 'magnetic-busy', title: 'Busy, try again' },
    { name: RUN_PAGE, title: 'The running app' },
    { name: ERROR_PAGE, title: 'Not found, refused or failed' },
    { name: 'magnetic-billing', title: 'Agent use' },
    { name: 'magnetic-connections', title: 'Connections' },
    { name: 'magnetic-data', title: 'Data' },
    { name: 'magnetic-requests', title: 'Requests' },
    { name: 'magnetic-orgs', title: 'Your orgs' },
    { name: 'magnetic-org', title: 'An org' },
    { name: 'magnetic-support', title: "A member's state, for support" },
    { name: 'magnetic-invite', title: 'An invite' },
    { name: 'magnetic-shared', title: 'Shared by me' },
    ...[EDITOR, SCREENS, STATENET, THEME, COMPONENTS, LOGIC, LOCALE, SIDE].map((contract) => ({ name: contract.name, title: contract.title, contract }))
];
/** The editor's pages that its canvas and side place by name, by the path each is served at to a signed-in person */
const EDITOR_PAGES: ReadonlyMap<string, PageContract> = new Map([
    ['/assets/screens.json', SCREENS],
    ['/assets/statenet.json', STATENET],
    ['/assets/theme.json', THEME],
    ['/assets/components.json', COMPONENTS],
    ['/assets/logic.json', LOGIC],
    ['/assets/locale.json', LOCALE],
    ['/assets/side.json', SIDE]
]);
/** What the editor's page calls each page it places, by the text's key */
const PAGE_TITLES: Readonly<Record<string, keyof ReturnType<typeof textsOf>>> = {
    [SIDE.name]: 'views.side',
    [SCREENS.name]: 'screens.board',
    [STATENET.name]: 'shell.view.statenet',
    [THEME.name]: 'shell.view.theme',
    [COMPONENTS.name]: 'shell.view.components',
    [LOGIC.name]: 'shell.view.logic',
    [LOCALE.name]: 'shell.view.locale'
};

/** An app part, as the views find it */
type AppPart = NonNullable<Awaited<ReturnType<StateUiServices['instanceViews']['find']>>>;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The workspaces no person owns, which never get the starters */
const FIXED_WORKSPACES: ReadonlySet<string> = new Set([SYSTEM_USER_ID, PAGES_WORKSPACE_ID, DEMO_WORKSPACE_ID, SHOWCASE_WORKSPACE_ID, LIBRARY_WORKSPACE_ID, THEMES_WORKSPACE_ID, UNIVERSAL_WORKSPACE_ID, ICONS_WORKSPACE_ID, IMAGES_WORKSPACE_ID]);
/** The seed owners' workspaces and the seed each holds; the library's and the orgs' parts keep their releases (`@version`) */
const SEED_WORKSPACES: ReadonlyArray<readonly [string, string]> = [
    [DEMO_WORKSPACE_ID, SEED_OWNERS.demo],
    [SHOWCASE_WORKSPACE_ID, SEED_OWNERS.showcase],
    [LIBRARY_WORKSPACE_ID, SEED_OWNERS.library],
    [THEMES_WORKSPACE_ID, SEED_OWNERS.themes],
    [UNIVERSAL_WORKSPACE_ID, SEED_OWNERS.universal],
    [ICONS_WORKSPACE_ID, SEED_OWNERS.icons],
    [IMAGES_WORKSPACE_ID, SEED_OWNERS.images]
];
/**
 * The app a request is about: `/apps/<id>…`, or a stream record of an instance of it by its statenet path,
 * `/paths/<owner>/instance/<id>[.test]/…`
 */
const APP_PATH = /^\/(?:apps|paths\/[^/]+\/instance)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.test)?(?:\/|$)/i;
/** Said when an org's monthly agent budget is spent: turns in its apps wait for next month */
/** Said when an org gives no agent use: it has no monthly budget */
export const ORG_NO_AGENT = "Your org gives no agent use. Everything else still works; an org admin can set a monthly agent budget in the org's settings.";
export const ORG_BUDGET_SPENT = "Your org has used this month's agent budget. Everything else still works, and the agent will be back next month.";
/** Said to a member of an org that keeps its apps in the org, who tries to make one of their own */
/** Said when no org has its own sign-in for the domain of the work email typed */
export const NO_ORG_SIGN_IN = "No organisation signs in here with that email's domain. Sign in another way.";
/** What a person sees, and their browser is told, when an app shared with them is taken back */
export const REVOKED_MESSAGE = 'This app is no longer shared with you.';
/** The title of that page: never the app's name, which the person no longer has */
export const REVOKED_TITLE = 'Not shared';

export interface EdgeAgentOptions {
    /** Makes the editor's agent (such as magnetic-agent's `magneticAgent`); absent, the server has none and its chat says so */
    readonly make?: EdgeAgentFactory;
    /** The Claude API's web tools the agent gets, which an org's `agentWeb` policy may turn off; default `off` */
    readonly web?: AgentWeb;
    /** Default $1 per user per day and $100 per month for the server */
    readonly budgets?: Omit<BudgetLimits, 'canBuy'>;
}

export interface EdgeMarketOptions {
    /** Makes the market (magnetic-market's `magneticMarket`); absent, the server has none and `/market` is not found */
    readonly make?: EdgeMarketFactory;
    /** The folder of the market's pages (a seed), installed in the system owner beside the product's seed */
    readonly seed?: string;
}

export interface EdgeOptions {
    /** The stores, storage, search and component library the server runs on (magnetic's `pgEdgeBackend`) */
    readonly backend: EdgeBackend;
    readonly host: string;
    /**
     * Also serve over HTTPS on an address of the local network, on the same ports (docs/design/statenet-network.md,
     * S10). Development sign-in and the providers are not offered there; people sign in with a link from a device
     * already signed in (`/settings/device`). Not with `publicOrigin`
     */
    readonly network?: NetworkListener;
    /** 0 picks a free port */
    readonly port: number;
    /** The port of the runtime origin; default the next port (a free one when `port` is 0) */
    readonly runtimePort?: number;
    readonly report: Pick<Report, 'info'>;
    /**
     * Test users who sign in with a button and no provider, for development and tests. Only on a loopback host: a
     * server bound to any other address refuses to start with them
     */
    readonly devUsers?: readonly string[];
    /**
     * The name, verified email and button label of development users who have them (a seeded beta: its admin is an admin
     * by that email). Without one, a development user is their name and has no email
     */
    readonly devProfiles?: Readonly<Record<string, { readonly name: string; readonly email?: string; readonly label?: string }>>;
    /**
     * The folder of the product's system seed (owner 1): its pages, theme, settings dataset and `personSettings` model,
     * installed at every start whatever the starter. Magnetic's is `@punyts/magnetic`'s `seed`
     */
    readonly systemSeed: string;
    /**
     * Whether this edge installs the seed owners' seeds at start (default true). A host task (`statenet-server org`,
     * `assets`) runs beside the live server, which holds the seed owners, so it leaves them alone
     */
    readonly installSeeds?: boolean;
    /** What a new user's workspace starts with: the component showcase (default) or nothing */
    readonly starter?: 'showcase' | 'none';
    /** The folder of the built runtime bundle; default the one in `@punyts/stateui-app` */
    readonly runtimeDir?: string;
    /** The folder of the built 3D chunk; default the one in `@punyts/stateui-3d` when installed */
    readonly chunk3dDir?: string;
    /** Replaces each workspace's headless browser, for tests */
    readonly browser?: PreviewBrowser;
    /**
     * Whether the agent gets the headless browser's tools: one Chromium for the server, a context per workspace that
     * signs in with an agent session (docs/design/magnetic-agent-browser.md). Default off; the CLI turns it on
     */
    readonly agentBrowser?: boolean;
    readonly logicLimits?: AppLogicLimits;
    readonly socketMessagesPerSecond?: number;
    readonly workspaces?: WorkspacesOptions;
    /** Marks the cookies `Secure`; default on when `publicOrigin` is HTTPS */
    readonly secureCookies?: boolean;
    /** The OpenID Connect providers people sign in with, such as `linkedInProvider(id, secret)` */
    readonly providers?: readonly OidcProvider[];
    /**
     * The origin people reach the server at, such as `https://magnetic.example`; default the origin it listens on.
     * Each provider's redirect URI is `<publicOrigin>/auth/<name>/callback`
     */
    readonly publicOrigin?: string;
    /**
     * The origin of the runtime frame people reach, such as `https://run.magnetic.example`, given with `publicOrigin`
     * when a proxy stands in front. Both set: the pages name these two origins and answer only to their host names.
     * Absent: `http://<Host>:<runtime port>`
     */
    readonly runtimeOrigin?: string;
    /** Allows providers over plain HTTP, for a mock provider in tests. Loopback hosts only */
    readonly allowHttpProviders?: boolean;
    readonly agent?: EdgeAgentOptions;
    /**
     * The model app logic asks through the server-lane effect `$.functions.host.ask` (docs/design/stateui-hard-ip-gaps.md,
     * G6), charged to the owner's agent budget; absent, apps have no ask
     */
    readonly model?: EdgeModelProvider;
    /** The market (docs/design/magnetic-market.md) */
    readonly market?: EdgeMarketOptions;
    /**
     * The server's secret key, which seals the secrets it keeps for others (an org's own sign-in client secret); at least
     * 16 characters. Without it, orgs cannot set up their own sign-in
     */
    readonly secretKey?: string;
    /** Sends the server's emails (`ServerMail` over `sesDelivery`); without one, an invite's link is only shown to the person who made it */
    readonly mailer?: ServerMail;
    /**
     * The VAPID key pair and subject the server signs Web Push with (docs/design/stateui-hard-ip-gaps.md, G5); absent,
     * notices reach people in Your apps and by email only
     */
    readonly vapid?: VapidKeys;
    /**
     * What an app's calls to outside APIs may reach, for tests and a development server on loopback: http, and private
     * addresses. Refused on any other host
     */
    readonly connectionGuard?: AddressRules;
    /** Replaces the DNS lookup that verifies an org's domain, for tests */
    readonly resolveTxt?: TxtResolver;
    /**
     * Runs this server as one of several on the database (docs/design/statenet-relays.md, "Topology, in steps", 3): a
     * node of the statenet, owning some instances and reaching the others over the mesh. Needs `secretKey`
     */
    readonly statenet?: StatenetOptions;
    /**
     * People buy agent use for their own apps through Stripe Checkout
     * (docs/design/magnetic-payments.md). Absent: the Agent use page shows the balance only
     */
    readonly payments?: PaymentsOptions;
    /**
     * The verified emails of the people who run the server: they reach the admin pages, `/admin`
     * (docs/design/magnetic-admin.md). Empty or absent: there are none
     */
    readonly admins?: readonly string[];
    /**
     * The orgs the server keeps: made at start when missing, and each admin invited as an owner of each
     * (docs/design/magnetic-orgs-and-invites.md)
     */
    readonly serverOrgs?: readonly ServerOrg[];
}

export interface PaymentsOptions {
    readonly stripe: StripeOptions;
}

export interface RunningEdge {
    readonly origin: string;
    /** The origin of the network listener, when there is one (`network`) */
    readonly networkOrigin?: string;
    readonly port: number;
    readonly runtimePort: number;
    /** Every store the server built */
    readonly stores: EdgeStores;
    /** Magnetic's settings, the system owner's dataset `settings` (docs/design/statenet-seed.md, "Settings as data") */
    readonly settings: Settings;
    readonly accounts: AccountStore;
    readonly sessions: SessionStore;
    readonly orgs: OrgStore;
    readonly access: AppAccess;
    readonly policies: OrgPolicyStore;
    readonly domains: OrgDomainStore;
    readonly sso: OrgSsoStore;
    /** Each org's own SAML provider */
    readonly saml: OrgSamlStore;
    /** Each owner's signing key */
    readonly keys: OwnerKeyStore;
    /** The grants of state, when the server can sign (`secretKey`) */
    readonly stateGrants?: StateGrants;
    /** Semantic search, when the backend has it */
    readonly search?: EdgeSearch;
    /** The tools an agent gets in a workspace: the guide, the workspace's tools and, with a browser, the browser's */
    toolsOf(services: StateUiServices): readonly UiToolDefinition[];
    readonly workspaces: Workspaces;
    readonly signIn: OidcSignIn;
    readonly agent: EdgeAgent;
    readonly budgets: BudgetStore;
    /** Each workspace's connections to outside APIs */
    readonly connections: ConnectionStore;
    /** The connection templates: records of the library's `universal.connection.templates` */
    readonly connectionTemplates: TemplateSource;
    readonly grants: GrantStore;
    /** The numbers owners go by in addresses, grants and keys */
    readonly owners: OwnerNumbers;
    /** This server's node of the statenet, when it runs as one of several (`statenet`) */
    readonly statenet?: StatenetNode;
    /** The write tokens this server's node serves to devices on its own origin (`url`, `TOKEN_PATH`) */
    readonly writeTokens: { readonly url: string; readonly tokens: WriteTokenHost['tokens'] };
    /** The authority of a namespace this server orders (a part, a dataset, an instance), taken by its owner node */
    namespaceAt(address: string): Promise<Authority | undefined>;
    /** Closes the server, the workspaces and their browsers. Safe to call twice */
    stop(): Promise<void>;
}

/**
 * True when a request asks for JSON rather than a page: a request effect of a seeded page's logic (stateui-app's
 * `relayRequests` sends `Accept: application/json` and refuses to follow a redirect)
 */
function wantsJson(request: IncomingMessage | undefined): boolean {
    const accept = request?.headers.accept ?? '';
    return /application\/json/i.test(accept) && !/text\/html/i.test(accept);
}

/** `?page=default`: a seeded page as the seed has it, without an admin's published edit */
function wantsDefault(request: IncomingMessage): boolean {
    return new URL(request.url ?? '/', 'http://localhost').searchParams.get('page') === 'default';
}

/**
 * Sends the browser on to `location`: a `303`, or for a request that asks for JSON (`wantsJson`) `200 { next }`, with
 * the same cookies, which the page's logic then goes to (`navigate`)
 */
function redirect(response: ServerResponse, location: string, cookie?: string | string[]): void {
    if (wantsJson(response.req)) {
        response.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(cookie !== undefined && { 'Set-Cookie': cookie }) });
        response.end(JSON.stringify({ next: location }));
        return;
    }
    response.writeHead(303, { ...COMMON_HEADERS, Location: location, 'Cache-Control': 'no-store', ...(cookie !== undefined && { 'Set-Cookie': cookie }) });
    response.end();
}

/** The persona this device uses, from its cookie; undefined for the base settings */
function personaOf(request: IncomingMessage): string | undefined {
    const persona = readCookie(request, PERSONA_COOKIE);
    return isPersonaName(persona) ? persona : undefined;
}

/** How long a device keeps its persona: 400 days, the most a browser keeps a cookie */
const PERSONA_COOKIE_SECONDS = 400 * 24 * 60 * 60;

/**
 * A change of settings a page posted, read strictly: each setting a string or null, each persona a name with a set of
 * settings (or null); undefined when the body is not one. The model checks the values
 */
function settingsChangeOf(body: Record<string, unknown>): SettingsChange | undefined {
    const change: { -readonly [K in keyof SettingsChange]: SettingsChange[K] } = {};
    for (const key of SETTING_KEYS) {
        const value = body[key];
        if (value === undefined) continue;
        if (value !== null && typeof value !== 'string') return undefined;
        change[key] = value;
    }
    const personas = body['personas'];
    if (personas !== undefined) {
        if (typeof personas !== 'object' || personas === null || Array.isArray(personas)) return undefined;
        const sets: Record<string, SettingsSet | null> = {};
        for (const [name, set] of Object.entries(personas)) {
            if (!isPersonaName(name)) return undefined;
            if (set === null) {
                sets[name] = null;
                continue;
            }
            if (typeof set !== 'object' || Array.isArray(set)) return undefined;
            sets[name] = set as SettingsSet;
        }
        change.personas = sets;
    }
    return change;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { ...COMMON_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
}

function sendAsset(response: ServerResponse, type: string, body: string): void {
    response.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    response.end(body);
}

/** A small JSON body */
async function readJsonBody(request: IncomingMessage, limit: number): Promise<unknown> {
    if (!/^application\/json/i.test(request.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON', 'unsupported_type');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        size += buffer.length;
        if (size > limit) throw new HttpError(413, 'The request is too large', 'too_large');
        chunks.push(buffer);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
        throw new HttpError(400, 'The body is not JSON', 'invalid_json');
    }
}

/** An app name from what a person typed: lower case words joined by dashes */
export function appNameOf(typed: string): string | undefined {
    const name = typed
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    return /^[a-z][a-z0-9-]*$/.test(name) ? name : undefined;
}

/**
 * The fields of a small `application/x-www-form-urlencoded` body, or of a JSON object (a seeded page's request effect
 * posts its request as JSON): its text, number and boolean fields as text
 */
async function readForm(request: IncomingMessage, limit = MAX_FORM_BYTES): Promise<URLSearchParams> {
    if (/^application\/json/i.test(request.headers['content-type'] ?? '')) {
        const body = await readJsonBody(request, limit);
        if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'Send a JSON object', 'invalid_json');
        const fields = new URLSearchParams();
        for (const [name, value] of Object.entries(body)) if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') fields.set(name, String(value));
        return fields;
    }
    if (!/^application\/x-www-form-urlencoded/i.test(request.headers['content-type'] ?? '')) throw new HttpError(415, 'Send a form', 'unsupported_type');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        size += buffer.length;
        if (size > limit) throw new HttpError(413, 'The form is too large', 'too_large');
        chunks.push(buffer);
    }
    return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

/**
 * Starts Magnetic's server: the stateui-mcp browser endpoint with one workspace per signed-in user, and the sign-in
 * pages. A request without a session is sent to `/signin` (a page) or refused with 401 (anything else, sockets too).
 * Each user's apps, stored media and live state come from their own workspace, so an app id of another user is not found
 */
export async function startEdge(options: EdgeOptions): Promise<RunningEdge> {
    const devUsers = options.devUsers ?? [];
    if (devUsers.length > 0 && !LOOPBACK.has(options.host.toLowerCase())) throw new Error('Development users are only offered on a loopback host');
    if (options.allowHttpProviders === true && !LOOPBACK.has(options.host.toLowerCase())) throw new Error('Providers over HTTP are only allowed on a loopback host');
    const backend = options.backend;
    const catalogFile = backend.components.catalog;
    const runtime = loadRuntimeBundle(
        options.runtimeDir,
        catalogFile.components.map((component) => component.name)
    );
    // The page of an app runs the app and the screens board in the page itself, on the page's core runtime package
    const pageBundle = runtime.page.hash;
    const chunk3d = loadChunk3d(options.chunk3dDir);
    const hostScript = loadHostScript();
    await backend.assertReady();
    const box = options.secretKey === undefined ? undefined : new SecretBox(options.secretKey);
    // The records of a workspace's dataset by key, and records merged into it, through the workspace's tools
    const readWorkspaceDataset = async (workspaceId: string, dataset: string, keys: readonly string[]): Promise<Record<string, unknown>> => {
        const release = workspaces.retain(workspaceId);
        try {
            const tools = toolsOf(await workspaces.get(workspaceId));
            const found: Record<string, unknown> = {};
            const safe = keys.filter((key) => /^[A-Za-z0-9_-]+$/.test(key));
            for (let at = 0; at < safe.length; at += 50) {
                const chunk = safe.slice(at, at + 50);
                const body = (await run(tools, 'ui_data_query', { dataset, filter: `includes([${chunk.map((key) => `'${key}'`).join(', ')}], $key)`, window: { first: 0, count: chunk.length } })) as { records?: { key: string; record: unknown }[] };
                for (const each of body.records ?? []) found[each.key] = each.record;
            }
            return found;
        } finally {
            release();
        }
    };
    const writeWorkspaceDataset = async (workspaceId: string, dataset: string, records: Readonly<Record<string, unknown>>): Promise<void> => {
        const release = workspaces.retain(workspaceId);
        try {
            const tools = toolsOf(await workspaces.get(workspaceId));
            const entries = Object.entries(records);
            for (let at = 0; at < entries.length; at += 50) await run(tools, 'ui_data_write', { dataset, operations: entries.slice(at, at + 50).map(([key, value]) => ({ op: 'merge', path: key, value })) });
        } finally {
            release();
        }
    };
    // The connection templates: records of the library's dataset (statenet's seed, owner 4), read again each minute
    const connectionTemplates = new LibraryTemplates(
        async () => {
            const release = workspaces.retain(LIBRARY_WORKSPACE_ID);
            try {
                const body = (await run(toolsOf(await workspaces.get(LIBRARY_WORKSPACE_ID)), 'ui_data_query', { dataset: TEMPLATES_DATASET, window: { first: 0, count: 100 } })) as { records?: { key: string; record: unknown }[] };
                return (body.records ?? []).map((each) => each.record);
            } finally {
                release();
            }
        },
        (message, fields) => options.report.info(message, fields)
    );
    // A provider's page an app sends a person to (a hosted checkout): `/leave/<sealed>`, sealed with the server's key
    const leavePages = box === undefined ? undefined : new LeavePages(box, connectionTemplates);
    // A stored file of a workspace's dataset, served at an unguessable path that expires (`/media/links/<sealed>`)
    const mediaLinks = box === undefined ? undefined : new MediaLinks(box);
    /** The media store of a workspace, as connections, links, prints and the relay reach it: a record's file, and bytes kept */
    const workspaceMedia = (workspaceId: string): MediaStore => ({
        file: async (place) => {
            const record = (await readWorkspaceDataset(workspaceId, place.dataset, [place.key]))[place.key];
            const value = record !== null && typeof record === 'object' ? (record as Record<string, unknown>)[place.field] : undefined;
            const release = workspaces.retain(workspaceId);
            try {
                const media = (await workspaces.get(workspaceId)).mediaEdge;
                const found = media.found(value);
                const bytes = found === undefined ? undefined : await media.joined(value);
                return found === undefined || bytes === undefined ? undefined : { bytes, type: found.type };
            } finally {
                release();
            }
        },
        keep: async (name, bytes) => {
            const release = workspaces.retain(workspaceId);
            try {
                return await (await workspaces.get(workspaceId)).mediaEdge.keep(name, bytes);
            } finally {
                release();
            }
        }
    });
    const mediaLinkOf = (workspaceId: string, place: { readonly dataset: string; readonly key: string; readonly field: string }, minutes?: number): string => {
        if (mediaLinks === undefined) throw new Error('This server has no key to seal a media link with.');
        return `${publicOrigin ?? origin}${mediaLinks.make(workspaceId, place, minutes)}`;
    };
    const handleMediaLinks = mediaLinks === undefined ? undefined : mediaLinkRoute(mediaLinks, workspaceMedia);
    // The product's settings: the system seed's until the seed owners are installed below, then the dataset's
    const settings = new Settings(seedSettings(options.systemSeed), Date.now, (error) => options.report.info('Reading the settings failed', { error: error instanceof Error ? error.message : String(error) }));
    const budgetOptions = options.agent?.budgets ?? DEFAULT_BUDGETS;
    const budgetLimits: BudgetLimits & { readonly canBuy: boolean } = { ...budgetOptions, canBuy: options.payments !== undefined };
    let origin = '';
    const publicOrigin = options.publicOrigin?.replace(/\/+$/, '');
    if (options.connectionGuard !== undefined && (options.connectionGuard.allowHttp === true || options.connectionGuard.allowPrivate === true) && !LOOPBACK.has(options.host.toLowerCase()))
        throw new Error('Calls to http or private addresses are only allowed on a loopback host');
    const connectionGuard = options.connectionGuard ?? {};
    /** The numbers owners go by in addresses, grants and keys (docs/design/statenet-network.md, "`$` is the owner") */
    const owners = new OwnerNumbers(backend.owners);
    await owners.load();
    /** The authority of a namespace this server orders, once the node is started below */
    let nodeAuthority: ((address: string) => Promise<Authority | undefined>) | undefined;
    /**
     * The edge's records (docs/design/edge-state.md): every owner's in its own state namespace, `<owner>/edge`, changed
     * through the authority the node orders and found by the lookups the aggregate keeps
     */
    const records = new StateEdgeRecords(backend.records, owners, (address) => (nodeAuthority === undefined ? Promise.reject(new Error('The statenet node is not started yet')) : nodeAuthority(address)));
    const stores = backend.stores({
        records,
        numbers: owners,
        ...(box !== undefined && { box }),
        connectionGuard,
        ...(options.resolveTxt !== undefined && { resolveTxt: options.resolveTxt }),
        budgets: budgetLimits,
        admins: options.admins ?? [],
        models: () => agentModels,
        removeState: (workspaceId, addresses) => stateWriter.remove(workspaceId, addresses),
        origin: () => publicOrigin ?? origin
    });
    const { accounts, sessions, deviceLinks, agentTokens, stamps, orgs, policies, domains, connections, sso, saml, scim, scimDirectory, keys, signInRules: rules, samlSignIn, budgets, credits, feedback, admins, grants, shareAnswers } = stores;
    // Magnetic's own apps are made by one server at a time, as several may share the database
    const exclusive = backend.exclusive;
    const access = new AppAccess(stores);
    // Outside APIs: each workspace's connections, the calls each app made this minute, and the facts the agent is told
    const callLimits = new CallLimits();
    // The questions each app asked a model this minute
    const askLimits = new CallLimits(ASKS_PER_MINUTE);
    // The PDFs each app printed this minute
    const printLimits = new CallLimits(PRINTS_PER_MINUTE);
    // The messages each app sent through the mail relay this minute
    const mailLimits = new CallLimits(MAILS_PER_MINUTE);
    /** Who pays for an app's model call: the owner's credit in a person's own workspace, the asking person's within the org's budget in an org's */
    function askBudget(workspaceId: string, isOrg: boolean): AskBudget {
        return {
            payer: (instance) => (isOrg ? (instance.person ?? workspaceId) : workspaceId),
            refusal: async (payer) => (await budgets.check(payer, workspaceId)) ?? (isOrg ? await agentHost.workspaceRefusal(workspaceId) : undefined),
            charge: (payer, dollars, detail) => budgets.charge(payer, dollars, detail)
        };
    }
    /** Whether a person is a member of a workspace now: its owner, or a member of its org */
    async function workspaceMember(workspaceId: string, userId: string): Promise<boolean> {
        return userId.toLowerCase() === workspaceId.toLowerCase() || (await stores.directory.orgOfWorkspace(workspaceId, userId)) !== undefined;
    }
    /** Whether a workspace's apps may call out: a person's always, an org's unless its `connections` policy is off */
    async function connectionsAllowed(workspaceId: string): Promise<boolean> {
        const org = await orgs.byWorkspace(workspaceId);
        return org === undefined || (await policies.get(org.id)).connections;
    }
    /** Each owner's signing key and the grants of state (docs/design/statenet-relays.md, S4); grants need the server's key */
    const stateGrants = keys.available ? new StateGrants(stores, keys, policies, owners) : undefined;
    const instances = new AppInstances(stores, orgs, access, stateGrants, owners);
    /** Semantic search: apps, parts, earlier chats and records by meaning, when the backend has an embedder */
    const search = backend.search?.(access, owners);
    let networkOrigin: string | undefined;
    if (options.network !== undefined && options.publicOrigin !== undefined) throw new Error('A server behind a proxy (publicOrigin) is not also served on the local network (network)');
    /** A request that came over the network listener, where only a link from another device signs in */
    const fromNetwork = (request: IncomingMessage): boolean => options.network !== undefined && isNetworkRequest(request);
    let runtimePort = 0;
    const runtimeOrigin = options.runtimeOrigin?.replace(/\/+$/, '');
    if (runtimeOrigin !== undefined && publicOrigin === undefined) throw new Error('A runtime origin needs a public origin beside it');
    if (runtimeOrigin !== undefined && new URL(runtimeOrigin).host === new URL(publicOrigin as string).host) throw new Error('The runtime origin must be another host than the public origin, so an app cannot reach the session cookie');
    const secure = options.secureCookies ?? publicOrigin?.startsWith('https://') ?? false;
    const signIn = new OidcSignIn(options.providers ?? [], {
        publicOrigin: () => publicOrigin ?? origin,
        allowHttp: options.allowHttpProviders === true,
        ...(options.secretKey !== undefined && { secretKey: options.secretKey }),
        custom: (orgId) => sso.provider(orgId)
    });
    const providerButtons = signIn.providers.map((provider) => ({ name: provider.name, label: provider.label }));
    /**
     * The sign-in page, a StateUI app in the browser's language: a button per provider and per development user. Over
     * the network listener it offers neither, only how to sign in with a link from another device. With `button` it
     * offers only that one: a device link's "Continue as", or allowing an agent; it posts `token` (its id) and `next`
     */
    const signInPageOf = async (request: IncomingMessage, next: string, error?: string, button?: SignInButton, said?: string): Promise<string> => {
        const look: PageLook = { language: languageOf(request.headers['accept-language']), mode: 'system' };
        const t = textsOf(look.language);
        const network = fromNetwork(request);
        // An org's own sign-in: OpenID Connect needs the server's key for its secret, SAML nothing
        const work = !network;
        const providers = network ? [] : providerButtons;
        const people = button !== undefined ? [{ id: button.id, label: button.label }] : network ? [] : devUsers.map((name) => ({ id: name, label: fill(t['signin.as'], { name: options.devProfiles?.[name]?.label ?? name }) }));
        // What a person's button does: a test person signs in, a device link's "Continue as" uses the link, or it goes to a page
        const peopleKind = button?.go !== undefined ? 'go' : button?.post !== undefined ? 'link' : 'dev';
        const notice = said !== undefined ? said : button?.notice !== undefined ? button.notice : network && button === undefined ? t['signin.networkText'] : '';
        return appPage({
            look,
            title: fill(t['signin.title'], { brand: settings.current.name }),
            runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`,
            pageBundle,
            page: 'magnetic-signin',
            app: await seedPages.document('magnetic-signin', { blueprint: wantsDefault(request) }),
            ...(await pageEdit(request, 'magnetic-signin')),
            data: {
                '$.data.signin': {
                    error: error ?? '',
                    notice,
                    providers: Object.fromEntries(providers.map((provider, index) => [`p${index}`, { id: provider.name, label: provider.label }])),
                    people: Object.fromEntries(people.map((person, index) => [`u${index}`, person])),
                    peopleKind,
                    peopleGo: button?.go === undefined ? '/' : button.go.replace('{id}', encodeURIComponent(button.id)),
                    work,
                    none: providers.length === 0 && people.length === 0 && !work && !network,
                    next
                }
            }
        });
    };
    /** A share link's page, a seeded page: why the link does not open an app, or the offer to remix it */
    const linkPageOf = async (request: IncomingMessage, look: PageLook, title: string, message: string, remix?: string): Promise<string> =>
        appPage({
            look,
            title,
            runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`,
            pageBundle,
            page: 'magnetic-link',
            app: await seedPages.document('magnetic-link', { blueprint: wantsDefault(request) }),
            ...(await pageEdit(request, 'magnetic-link')),
            data: { '$.data.link': { title, message, remixToken: remix ?? '' } }
        });
    if (options.statenet !== undefined && box === undefined) throw new Error('A server of several (statenet) needs the secret key, which keeps the statenet\'s certificate authority');
    let workspacesRef: Workspaces | undefined;
    /** The services of each workspace still being opened, which the node hosts its namespaces with meanwhile (a starter installed at open) */
    const opening = new Map<string, StateUiServices>();
    /** Which workspace each statenet address is in: recorded here, read by the aggregate */
    const namespaceWorkspaces = backend.node.namespaces;
    /** The part changes the other servers on the database announce, skipping this server's own */
    const partChanges: PartChangeFeed = backend.node.partChanges;
    /**
     * People's settings, `<person>/settings` (docs/design/person-settings.md): hosted by the server itself and saved
     * through the aggregate in the person's own workspace (its id is the person's)
     */
    const settingsNamespaces: PersonSettingsNamespaces = new PersonSettingsNamespaces(async (address): Promise<EpochStorage> => stateWriter.forWorkspace(await owners.idOfName(address.split('/')[0] ?? '')), personSettingsModel(options.systemSeed));
    /** The owners' edge records, `<owner>/edge`: hosted by the server itself and saved through the aggregate in the owner's workspace */
    const edgeNamespaces = new EdgeNamespaces(async (address): Promise<EpochStorage> => stateWriter.forWorkspace(await owners.idOfName(ownerOfEdgeAddress(address))));
    /** The namespaces the server hosts itself: people's settings and the owners' edge records */
    const ownNamespaces: ServerNamespaces = {
        holds: (address) => settingsNamespaces.holds(address) || edgeNamespaces.holds(address),
        hosted: (address, epoch) => (edgeNamespaces.holds(address) ? edgeNamespaces.hosted(address, epoch) : settingsNamespaces.hosted(address, epoch)),
        release: (address) => (edgeNamespaces.holds(address) ? edgeNamespaces.release(address) : settingsNamespaces.release(address))
    };
    /**
     * Where an aggregate in this process saves (a server without relays): the record, each save held a moment in memory.
     * Made once, for the aggregate and the epochs its coordinator takes namespaces above
     */
    let localStorage: AggregateRecordStorage | undefined;
    const meshRelays = options.statenet?.relays ?? [];
    /** This server's node of the statenet, when it is one of several on the database */
    const statenet =
        options.statenet === undefined || box === undefined
            ? undefined
            : await startStatenetNode({
                  authority: new StatenetAuthority(backend.node.authorityKeys(box)),
                  // without relays the server coordinates itself, its aggregate in its process
                  ...(meshRelays.length === 0 && { coordinator: createCoordinator({ epochOf: async (address) => (localStorage === undefined ? 0 : localStorage.epochOf(address)) }) }),
                  workspaces: {
                      get: async (workspaceId) => opening.get(workspaceId) ?? (workspacesRef as Workspaces).get(workspaceId),
                      peek: (workspaceId) => workspacesRef?.peek(workspaceId),
                      open: () => workspacesRef?.openAll() ?? []
                  },
                  namespaces: namespaceWorkspaces,
                  partChanges,
                  owners,
                  own: ownNamespaces,
                  options: options.statenet,
                  report: (message, fields) => options.report.info(message, fields)
              });
    /**
     * The aggregate (docs/design/statenet-network.md, S11): the one thing that writes people's state. A server linked up
     * to relays reaches the aggregate through them, and its database role may only read the state tables; a server
     * without relays runs one in its process (S11a). Either way every load, save and removal goes through `stateWriter`
     */
    /** The id of the server's own node without a mesh: its claims, and the name its part changes are announced under */
    const localId = `local-${randomUUID().slice(0, 8)}`;
    /** The name part changes saved in this process are announced under, so the other servers on the database hear of them */
    const announceAs = statenet?.nodeId ?? localId;
    if (statenet?.mesh.uplink === undefined) localStorage = backend.node.aggregateStorage(announceAs);
    const aggregateLink = statenet?.mesh.uplink ?? createAggregate(localStorage as AggregateRecordStorage);
    const stateWriter = new StateWriter(namespaceWorkspaces, aggregateLink, statenet?.nodeId);
    /**
     * The node's write tokens (docs/design/statenet-write-token.md): a device of a signed-in person takes the authority
     * of a path it may write, on a socket of the server's own pages, and gives it back as one batch to the aggregate.
     * An org's policy may keep devices from taking them, or shorten the offline lease
     */
    const tokenPolicy = async (owner: string): Promise<WriteTokenPolicy | undefined> => {
        const workspaceId = await owners.idOfName(owner);
        const org = await orgs.byWorkspace(workspaceId).catch(() => undefined);
        if (org === undefined) return undefined;
        const policy = await policies.get(org.id);
        return { devices: policy.deviceTokens, ...(policy.tokenOfflineHours !== undefined && { offlineMs: policy.tokenOfflineHours * 3_600_000 }) };
    };
    const tokenContext = stateGrants === undefined ? undefined : () => stateGrants.accessContext();
    /**
     * Without a mesh the server orders its namespaces (parts, datasets, instances) with an owner node of its own, its
     * ownership in the database, and saves through the aggregate in its process (docs/design/statenet-write-token.md)
     */
    const local: LocalNode | undefined =
        statenet === undefined
            ? createLocalNode({
                  id: localId,
                  storage: localStorage as AggregateRecordStorage,
                  host: namespaceHost(
                      {
                          get: async (workspaceId) => opening.get(workspaceId) ?? (workspacesRef as Workspaces).get(workspaceId),
                          peek: (workspaceId) => workspacesRef?.peek(workspaceId),
                          open: () => workspacesRef?.openAll() ?? []
                      },
                      namespaceWorkspaces,
                      owners,
                      undefined,
                      ownNamespaces
                  ),
                  // one server orders its namespaces in its memory, each above the epoch the record saved it under
                  ownership: createLocalOwnershipStore(async (address) => (localStorage as AggregateRecordStorage).epochOf(address)),
                  ...(tokenContext !== undefined && { context: tokenContext }),
                  policy: tokenPolicy
              })
            : undefined;
    /** The node every workspace's namespaces are ordered by: the mesh's, or the server's own */
    const ownerNode = statenet === undefined ? (local as LocalNode).node : patientNode(statenet.mesh.node);
    /** Who orders a namespace now, for the inspector: the mesh's coordinator, or the server's own node */
    const orderedBy = async (address: string): Promise<{ node: string; epoch: number } | undefined> => {
        const record = statenet !== undefined ? await statenet.ownership.get(address).catch(() => undefined) : local?.node.owns(address) === true ? { node: local.node.id, epoch: local.node.epochOf(address) ?? 0 } : undefined;
        return record === undefined ? undefined : { node: record.node, epoch: record.epoch };
    };
    /** The authority of a namespace this server orders, taken by its owner node; undefined when it cannot be taken */
    const authorityAt = async (address: string): Promise<Authority | undefined> => ((await ownerNode.claim(address)) ? ownerNode.authorityOf(address) : undefined);
    nodeAuthority = authorityAt;
    const personSettings = new PersonSettingsStore(authorityAt);
    /** The settings streams open on this edge, by person: each one's end, so a switch of persona ends them all */
    const settingsStreams = new Map<string, Set<() => void>>();
    /**
     * The node's write tokens (docs/design/statenet-write-token.md): a device of a signed-in person takes the authority
     * of a path it may write, on a socket of the server's own origin (`TOKEN_PATH`), and gives it back as one batch to
     * the aggregate; the server's own steps over several parts take them in its process. An org's policy may keep
     * devices from taking them, or shorten the offline lease. An agent signed in as a person (a bearer access token)
     * opens the socket as that person, and the changes it orders name the agent as their actor
     */
    const writeTokens = writeTokenHost(
        statenet === undefined ? (local as LocalNode).tokens : meshWriteTokens(statenet, { aggregate: aggregateLink, ...(tokenContext !== undefined && { context: tokenContext }), policy: tokenPolicy }),
        {
            subjectOf: async (request) => {
                const bearer = bearerOf(request);
                const userId = bearer !== undefined ? (await agentTokens.find(bearer))?.userId : (await signedIn(request))?.user.id;
                return userId === undefined ? undefined : owners.nameOf(userId);
            },
            agentOf: async (request) => (await agentTokens.find(bearerOf(request)))?.agentId,
            origin: (from) => from !== undefined && (from === origin || from === publicOrigin || from === networkOrigin)
        }
    );
    const agentBrowser = options.agentBrowser === true;
    /** The sessions of the agent's headless browser, one per workspace, in this server's memory only */
    const agentSessions = new AgentSessions();
    /** The agent's headless browsers, one engine with a context per workspace, when the backend has them */
    const agentBrowsers = agentBrowser && options.browser === undefined ? backend.agentBrowsers : undefined;
    /** The address the agent's headless page opens for an app: the server itself, over loopback */
    const viewUrl = (appId: string): string => `${origin}/apps/${appId}`;
    /** The address a person opens for an app, which ui_preview gives: behind a proxy, the public origin */
    const personUrl = (appId: string): string => `${publicOrigin ?? origin}/apps/${appId}`;
    /** The orgs that grant a workspace their library, as `LibraryReleases` reads them: by slug and number */
    const grantingPublishers = async (workspaceId: string): Promise<PublicOwner[]> => {
        const found: PublicOwner[] = [];
        for (const orgId of await stores.library.publishersFor(workspaceId)) {
            const org = await orgs.get(orgId);
            if (org !== undefined) found.push({ id: org.workspaceId, address: org.slug, names: [org.slug, await owners.nameOf(org.workspaceId)] });
        }
        return found;
    };
    // The durable jobs of the apps' server logic, fired by the job runner below (docs/design/stateui-hard-ip-gaps.md, G2)
    const logicJobs = edgeJobStore(stores.logicJobs);
    // The notices apps' server logic sends to members, delivered by each person's preference (G5)
    const notices = new EdgeNotices({
        store: stores.notices ?? new MemoryNoticeStore(),
        parties: stores.parties,
        isMember: workspaceMember,
        person: async (userId) => {
            const user = await accounts.user(userId);
            if (user === undefined) return undefined;
            return { ...(user.email !== undefined && { email: user.email }), language: lookOfSettings(settingsInUse(await settingsOf(userId)), undefined).language };
        },
        appName: async (workspaceId, appId) => (await (await workspaces.get(workspaceId)).instanceViews.find(appId))?.name,
        origin: publicOrigin ?? origin,
        ...(options.mailer !== undefined && { mailer: options.mailer }),
        ...(options.vapid !== undefined && { push: webPushSender(options.vapid, connectionGuard) }),
        jobs: logicJobs,
        open: async (instance, values) => {
            await new AppWake(workspaces).open({ workspaceId: instance.workspaceId, appId: instance.appId, person: instance.person }, values);
        },
        report: options.report
    });
    // The datasets' change logs (G8), read by apps through the history effect, at most so many reads an app a minute
    const dataChanges = stores.dataChanges;
    const historyLimits = new CallLimits(HISTORY_READS_PER_MINUTE);
    const workspaces = new Workspaces(
        {
            open: async (workspaceId) => {
                await owners.ensure(workspaceId);
                const stored = backend.workspaceStorage(workspaceId, {
                    namespaces: stateWriter.forWorkspace(workspaceId),
                    owners,
                    ...(statenet !== undefined && { epochOf: (address: string) => statenet.placement.epochOf(address) })
                });
                // A deleted app takes every person's instance of it and its links (docs/design/magnetic-sharing-leftovers.md)
                const storage: ServicesStorage = {
                    ...stored,
                    removeApp: async (appId) => {
                        await stored.removeApp?.(appId);
                        await appDeleted(workspaceId, appId);
                    }
                };
                let made: StateUiServices | undefined;
                // An org's apps lay the org's team defaults under every member's instance (docs/design/instance-layers-and-history.md)
                const org = await orgs.byWorkspace(workspaceId);
                const isOrg = org !== undefined;
                const services = createStateUiServices({
                    storage,
                    components: backend.components,
                    statenet: workspaceNode(ownerNode, (subject, agent) => writeTokens.device(subject, agent), namespaceWorkspaces, workspaceId),
                    ownerId: workspaceId,
                    owners,
                    // The packs the workspace bought or leases: a leased pack's links resolve while its lease runs
                    packLicences: { held: (pack: string) => stores.packLicences.held(workspaceId, pack) },
                    // The agent whose tool call or turn makes a write, its actor; a person's own writes name the owner
                    agent: actingAgent,
                    report: options.report,
                    agentAnswers: false,
                    // The host's functions: the http effect, bound to its workspace here and to each running app when it loads
                    functions: [
                        // A mail message built and read (`$.functions.host.mailBuild`, `mailRead`), for the mail templates' send and feeds
                        hostCatalog(MAIL_HOST_FUNCTIONS),
                        // Hash, HMAC, signing, verifying and random bytes (`$.functions.host.cryptoHash`, …), on the server side
                        hostCatalog(cryptoHostFunctions(edgeCrypto())),
                        httpCatalog({ connections, workspaceId, limits: callLimits, report: (message, fields) => options.report.info(message, fields), guard: connectionGuard, allowed: () => connectionsAllowed(workspaceId), pageOf: personUrl, ...(leavePages !== undefined && { leave: leavePages }), media: workspaceMedia(workspaceId), ...(mediaLinks !== undefined && { link: (place, minutes) => mediaLinkOf(workspaceId, place, minutes) }) }),
                        // A model call, paid from the agent budget of the workspace's owner: a person's own credit, an org's monthly budget
                        ...(options.model === undefined
                            ? []
                            : [
                                  askCatalog({
                                      model: options.model,
                                      parts: () => (made as StateUiServices).parts,
                                      workspaceId,
                                      limits: askLimits,
                                      report: (message, fields) => options.report.info(message, fields),
                                      budget: askBudget(workspaceId, isOrg)
                                  })
                              ]),
                        // A dataset's change log, read by the apps that bind it
                        ...(dataChanges === undefined
                            ? []
                            : [historyCatalog({ log: dataChanges, parts: () => (made as StateUiServices).parts, workspaceId, limits: historyLimits, report: (message, fields) => options.report.info(message, fields) })]),
                        // A document or slide deck printed to PDF in the agent's headless browser, kept as the workspace's media
                        ...(agentBrowsers?.printer === undefined
                            ? []
                            : [
                                  pdfCatalog({
                                      printer: agentBrowsers.printer,
                                      pageUrl: (appId, screen) => `${viewUrl(appId)}?screen=${encodeURIComponent(screen)}`,
                                      signIn: () => ({ name: AGENT_COOKIE, value: agentSessions.mint(workspaceId), url: origin }),
                                      media: () => (made as StateUiServices).mediaEdge,
                                      workspaceId,
                                      limits: printLimits,
                                      report: (message, fields) => options.report.info(message, fields)
                                  })
                              ])
                    ],
                    logicLimits: options.logicLimits ?? DEFAULT_LOGIC_LIMITS,
                    jobs: logicJobs,
                    // the notices and badges its server-lane logic sends
                    notices,
                    ...(dataChanges !== undefined && { dataChanges }),
                    // who each person is here, for their instances' server-lane logic (`$.runtime.me`)
                    me: async (person) => runtimeMe(person, await owners.nameOf(workspaceId)),
                    ...(search !== undefined && { catalogMeanings: search.catalogMeanings, procedures: search.procedures(workspaceId, () => (made as StateUiServices).parts) }),
                    ...(options.browser !== undefined && { browser: () => options.browser as PreviewBrowser }),
                    // The agent's pages load this server over loopback (`origin`), signed in with the workspace's agent session
                    ...(agentBrowsers !== undefined && {
                        browser: (hub) => agentBrowsers.browser(workspaceId, hub, viewUrl, () => ({ name: AGENT_COOKIE, value: agentSessions.mint(workspaceId), url: origin }))
                    }),
                    ...(statenet !== undefined && { placement: statenet.placement }),
                    // Datasets other owners shared with this workspace, read by its apps' `uses.external`
                    ...(sharedData !== undefined && { sharedData: sharedData.forReader(workspaceId) }),
                    ...(isOrg && { teamDefaults: true }),
                    // The bytes the server gave the org, and the publishers that grant the workspace their library (docs/design/magnetic-market.md)
                    ...(org !== undefined && { byteLimit: () => stores.library.bytes(org.id) }),
                    libraryGrants: () => grantingPublishers(workspaceId),
                    // Who may write the workspace's datasets: each binding connects as its person (docs/design/statenet-requests.md, R3b)
                    ...(stateGrants !== undefined && {
                        datasetAccess: stateGrants.datasetAccessFor(workspaceId, (message, fields) => report.info(message, fields)),
                        // the grants of the branches people mounted, checked again while they are mounted (docs/design/instance-layers-and-history.md)
                        mountAccess: { rights: (need) => stateGrants.mountRights(need) }
                    })
                });
                made = services;
                // A person's own workspace starts with copies of the starter seeds (the showcase and the demo apps), not of the
                // shapes showcase, which is the universal org's (`shapeShowcase`); an org's starts empty
                if ((options.starter ?? 'showcase') === 'showcase' && !FIXED_WORKSPACES.has(workspaceId) && !isOrg) {
                    opening.set(workspaceId, services);
                    try {
                        // two servers opening the same new workspace install it once: the second finds the parts there
                        await exclusive(`starters:${workspaceId}`, () => installStarters({ parts: services.parts, report: options.report, shapeShowcase: false }));
                    } finally {
                        opening.delete(workspaceId);
                    }
                }
                return services;
            },
            close: async (services: StateUiServices) => {
                await services.browser?.close();
                await services.authorities.close();
            }
        },
        options.workspaces
    );
    workspacesRef = workspaces;
    /**
     * Without a mesh, the part changes the other servers on the database announce: each open workspace takes the part
     * again, and every part after the listener was cut off (a mesh server's node listens itself)
     */
    const localChanges: Awaited<ReturnType<PartChangeFeed>> | undefined =
        local === undefined
            ? undefined
            : await partChanges(
                  localId,
                  (notice) => {
                      void workspaces
                          .peek(notice.workspaceId)
                          ?.then((services) => services.partChangedElsewhere(notice.kind as PartKind, notice.name))
                          .catch(() => undefined);
                  },
                  () => void Promise.all(workspaces.openAll().map((open) => open.then((services) => services.resyncParts()))).catch(() => undefined)
              );
    /** Datasets shared between workspaces, read through signed grants (docs/design/magnetic-shared-data.md) */
    const sharedData = stateGrants === undefined ? undefined : new SharedData(stateGrants, workspaces, (message, fields) => options.report.info(message, fields as Record<string, string>));
    const tools = new WeakMap<StateUiServices, readonly UiToolDefinition[]>();
    const toolsOf = (services: StateUiServices): readonly UiToolDefinition[] => {
        let found = tools.get(services);
        if (found === undefined) {
            found = createAgentTools({ ...services, viewUrl: personUrl });
            tools.set(services, found);
        }
        return found;
    };

    /** A person's settings, by their id; none while the namespace cannot be reached */
    const settingsOf = async (userId: string): Promise<PersonSettings> => {
        await owners.ensure(userId);
        return personSettings.read(owners.of(userId)).catch((error: unknown) => {
            options.report.info('Settings not read', { error: error instanceof Error ? error.message : String(error) });
            return NO_SETTINGS;
        });
    };
    /** How Magnetic looks and speaks to a signed-in person: their settings with this device's persona laid over them */
    const lookOf = async (request: IncomingMessage, userId: string): Promise<PageLook> => lookOfSettings(settingsInUse(await settingsOf(userId), personaOf(request)), request.headers['accept-language']);
    /** A workspace no person owns, held open while it is used */
    const fixedWorkspace = (workspaceId: string) => async (): Promise<{ services: StateUiServices; release: () => void }> => {
        const release = workspaces.retain(workspaceId);
        try {
            return { services: await workspaces.get(workspaceId), release };
        } catch (error) {
            release();
            throw error;
        }
    };
    // The seed owners hold their seeds (docs/design/statenet-seed.md): installed when they hold nothing, and at each
    // start what changed in a seed replaced (the owner is the seed's own, never a person's)
    if (options.installSeeds !== false) {
        // the system seed's owner (owner 1, the product's pages) at every start, whatever the starter
        const seedWorkspaces: ReadonlyArray<readonly [string, string, readonly string[]]> = [
            [SYSTEM_USER_ID, SEED_OWNERS.system, [options.systemSeed, ...(options.market?.seed !== undefined ? [options.market.seed] : [])]],
            ...((options.starter ?? 'showcase') === 'showcase' ? SEED_WORKSPACES.map(([workspaceId, owner]) => [workspaceId, owner, installedSeedDirsOf(owner)] as const) : [])
        ];
        await exclusive('seed-owners', async () => {
            for (const [workspaceId, owner, dirs] of seedWorkspaces) {
                const { services, release } = await fixedWorkspace(workspaceId)();
                try {
                    // the showcase's owner gets its streams too; a seed that is not valid is reported and the owner opens without it
                    if (await installStarters({ parts: services.parts, report: options.report, seedDirs: dirs, seedOwner: true })) options.report.info('Installed or updated a seed owner', { owner });
                } finally {
                    release();
                }
            }
        });
    }
    search?.start();
    await settings.attach({
        read: async () => {
            const { services, release } = await fixedWorkspace(SYSTEM_USER_ID)();
            try {
                const body = await run(toolsOf(services), 'ui_data_query', { dataset: SETTINGS_DATASET });
                const records = Array.isArray(body['records']) ? (body['records'] as Array<{ key?: unknown; record?: unknown }>) : [];
                return records.find((entry) => entry.key === SETTINGS_RECORD)?.record;
            } finally {
                release();
            }
        },
        write: async (record) => {
            const { services, release } = await fixedWorkspace(SYSTEM_USER_ID)();
            try {
                await run(toolsOf(services), 'ui_data_write', { dataset: SETTINGS_DATASET, model: SETTINGS_MODEL, operations: [{ op: 'set', path: SETTINGS_RECORD, value: record }] });
            } finally {
                release();
            }
        }
    });
    // The server's orgs, made before the pages: the company org holds Magnetic's own pages (docs/design/magnetic-orgs-and-invites.md)
    const serverOrgs = options.serverOrgs === undefined || options.serverOrgs.length === 0 ? [] : await exclusive('server-orgs', () => ensureServerOrgs({ orgs, policies, report: (message, fields) => options.report.info(message, fields) }, options.serverOrgs ?? [], (org) => settings.current.companyOrgName ?? org.slug));
    const pagesWorkspaceId = serverOrgs.find((org) => org.pages === true)?.workspaceId ?? PAGES_WORKSPACE_ID;
    /** Magnetic's pages of the system seed, as the seed has them or as an admin published them */
    const seedPages = new SeedPages(fixedWorkspace(SYSTEM_USER_ID), stores.pages, pagesWorkspaceId, fixedWorkspace(pagesWorkspaceId), toolsOf, stamps, SEEDED_PAGES, exclusive);
    /** Sends a page of the system seed in the person's look, with its data, on its screen `start` when given */
    const sendSeedPage: SendSeedPage = async (request, response, look, name, title, data, status, start) => {
        const app = await seedPages.document(name, { blueprint: wantsDefault(request) });
        sendAppPage(request, response, appPage({ look, title, page: name, runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`, pageBundle, app: start === undefined ? app : { ...app, document: { ...app.document, start } }, data, ...(await pageEdit(request, name)) }), status);
    };
    /** Each person's editor, made from Magnetic's version and kept when they change it */
    const editors = new EditorApps(toolsOf, stamps, () => seedPages, exclusive);
    /** Each person's Your apps once they edit it, made from Magnetic's version and kept when they change it */
    const homes = new PersonPages(HOME_PAGE, 'home', toolsOf, stamps, () => seedPages, exclusive);
    /** The component library as the Add tab lists it */
    const library = catalogFile.components.filter((component) => component.name !== 'app')
        .map((component) => ({ name: component.name, category: component.category, summary: component.summary, purposes: component.purposes ?? [], layout: component.layout === true, icon: component.icon ?? 'box', tier: component.tier }));
    /** The icons of the library's cards in the editor's Blocks modal (the layout presets' too) the runtime's core set lacks */
    const coreIcons = new Set(backend.components.coreIconNames);
    const libraryIcons = [...new Set([...library.map((component) => component.icon), ...LAYOUT_ICONS])].filter((name) => !coreIcons.has(name));
    /** The path data of icons by name, those of the runtime's core set left out: the editor writes it with the cards that show them */
    const iconCatalog = new StateUiComponentCatalog(catalogFile, backend.components.icons);
    const iconPaths = (names: readonly string[]): Readonly<Record<string, string>> => iconCatalog.iconPaths(names.filter((name) => !coreIcons.has(name)));
    /** The shapes of the library's components by name: their properties, events and commands */
    let showcaseExampleNodes: Promise<Record<string, Record<string, unknown>>> | undefined;
    let universalComponents: Promise<ReadonlyArray<Record<string, unknown>>> | undefined;
    const shapes: Shapes = Object.fromEntries(catalogFile.components.map((component) => [component.name, component.shape ?? {}]));
    /** The archetype kits of the agent's tools (docs/design/mcp-archetype-kits.md); no group has tools of its own yet */
    const agentKits = createKits<UiToolDefinition>();
    const stripe = options.payments === undefined ? undefined : new Stripe(options.payments.stripe);
    const agentHost = {
        budgets,
        chats: stores.chats,
        browser: agentBrowser,
        report: options.report,
        // What the workspace can reach beyond its own parts: its connections, and the datasets other owners shared with it
        connectionFacts: async (workspaceId: string) => {
            const facts = [
                (await connectionsAllowed(workspaceId)) ? await connectionFacts(connections, workspaceId) : undefined,
                stateGrants === undefined ? undefined : await sharedDataFacts(stateGrants, stores.directory, (id) => workspaces.get(id), workspaceId).catch(() => undefined)
            ].filter((fact): fact is string => fact !== undefined);
            return facts.length === 0 ? undefined : facts.join('\n');
        },
        // An org's monthly budget, which every turn in its workspace spends: an org without one gives no agent use
        workspaceRefusal: async (workspaceId: string): Promise<string | undefined> => {
            const org = await orgs.byWorkspace(workspaceId);
            if (org === undefined) return undefined;
            const limit = (await policies.get(org.id)).monthlyBudget;
            if (limit === undefined) return ORG_NO_AGENT;
            return (await budgets.workspaceSpent(workspaceId)) >= limit ? ORG_BUDGET_SPENT : undefined;
        },
        workspace: async (userId: string, workspaceId: string) => {
            const release = workspaces.retain(workspaceId);
            try {
                const services = await workspaces.get(workspaceId);
                return { services, tools: [...guardAuditToggle(toolsOf(services), () => managesConnections(userId, workspaceId)), ...(search?.tools(userId, workspaceId, services.parts) ?? []), ...connectionTools(connections, workspaceId, userId, () => managesConnections(userId, workspaceId), { templates: connectionTemplates, feeds })], kits: agentKits, release };
            } catch (error) {
                release();
                throw error;
            }
        }
    };
    /** The editor's agent the provider passed in, or none */
    const agent: EdgeAgent = options.agent?.make?.(agentHost) ?? noAgent(agentHost);
    /** The ids of the models people may pick, the default first */
    const agentModels = agent.models.map((model) => model.id);
    /** The open view sockets of each session (by the hash of its token), closed when it signs out */
    const sessionSockets = new Map<string, Set<(reason: string, revoked?: boolean) => void>>();
    /** The open view sockets of apps shared with a person, by `<userId>/<appId>`, closed when a link is revoked */
    const sharedSockets = new Map<string, Set<(reason: string, revoked?: boolean) => void>>();
    const linkOf = (grant: Grant): string => `${publicOrigin ?? origin}/s/${grant.token}`;

    /** Adds a close function to one of the socket maps; the function returned takes it out again */
    function track(map: Map<string, Set<(reason: string, revoked?: boolean) => void>>, key: string, close: (reason: string, revoked?: boolean) => void): () => void {
        const open = map.get(key) ?? new Set();
        open.add(close);
        map.set(key, open);
        return () => {
            open.delete(close);
            if (open.size === 0) map.delete(key);
        };
    }

    /**
     * After a link is revoked, closes the views of everyone who opened it. A person with no other live link to the app
     * is told it was revoked, so their browser deletes what it kept of it; one with another link reconnects under it
     */
    async function closeRevoked(grant: Grant): Promise<void> {
        for (const userId of Object.keys(grant.members)) {
            const access = await grants.access(grant.appId, userId);
            const live = access !== undefined && 'live' in access;
            for (const close of [...(sharedSockets.get(`${userId}/${grant.appId}`) ?? [])]) close(live ? 'Your access to this app changed' : REVOKED_MESSAGE, !live);
        }
    }

    /** After an app is deleted: revokes its links and closes the views of everyone who opened them */
    async function appDeleted(workspaceId: string, appId: string): Promise<void> {
        const revoked = await grants.revokeApp(workspaceId, appId);
        for (const grant of revoked) await closeRevoked(grant);
        if (revoked.length > 0) options.report.info('Links of a deleted app revoked', { appId, links: String(revoked.length) });
    }

    /** The signed-in user of a request and their session token, or `undefined` */
    /**
     * How Ctrl+Shift+- on one of Magnetic's seeded pages opens it in the editor (`appPage`'s `edit`): for an admin, the
     * page's draft, as Admin, Pages opens it; for anyone else nothing. Your apps names the person's own copy itself
     */
    async function pageEdit(request: IncomingMessage, name: string): Promise<{ readonly edit?: string }> {
        if (!SEEDED_PAGES.some((page) => page.name === name)) return {};
        const who = await signedIn(request).catch(() => undefined);
        if (who === undefined || !(await admins.is(who.user.id))) return {};
        return { edit: `/admin/pages/${encodeURIComponent(name)}/edit` };
    }

    async function signedIn(request: IncomingMessage): Promise<{ user: User; token: string } | undefined> {
        const token = readCookie(request, SESSION_COOKIE);
        const session = await sessions.find(token);
        if (session === undefined || token === undefined) return undefined;
        const user = await accounts.user(session.userId);
        // their state is addressed by their number from here on
        if (user !== undefined) await owners.ensure(user.id);
        return user === undefined ? undefined : { user, token };
    }

    /** The open view sockets of org apps by `<userId>/<appId>`, closed when the person loses the app */
    const orgSockets = new Map<string, Set<(reason: string, revoked?: boolean) => void>>();

    /**
     * One of the universal org's showcase apps (docs/design/library-seeds.md): every signed-in person uses the universal org's
     * own, brought up to its seed at each start, never a copy in their workspace
     */
    async function shapeShowcase(appId: string): Promise<{ readonly services: StateUiServices; readonly app: AppPart } | undefined> {
        const services = await workspaces.get(UNIVERSAL_WORKSPACE_ID);
        const app = await services.instanceViews.find(appId);
        return app === undefined ? undefined : { services, app };
    }

    /** An app a person reaches: a shapes showcase (they use it), one of their own (they manage it), or one of an org's they may at least view */
    async function reach(userId: string, appId: string): Promise<{ readonly services: StateUiServices; readonly app: AppPart; readonly workspaceId: string; readonly orgId?: string; readonly permission: AppPermission } | undefined> {
        const showcase = await shapeShowcase(appId);
        if (showcase !== undefined) return { ...showcase, workspaceId: UNIVERSAL_WORKSPACE_ID, permission: 'use' };
        const own = await workspaces.get(userId);
        const app = await own.instanceViews.find(appId);
        if (app !== undefined) return { services: own, app, workspaceId: userId, permission: 'manage' };
        const place = await access.locate(userId, appId);
        if (place?.orgId === undefined) {
            // A draft of one of Magnetic's own pages (docs/design/magnetic-editable.md): the server's admins manage them,
            // as do the company org's owners and admins when the drafts are in its workspace (found above)
            if (!(await admins.is(userId))) return undefined;
            const pages = await workspaces.get(pagesWorkspaceId);
            const draft = await pages.instanceViews.find(appId);
            const pagesOrg = serverOrgs.find((org) => org.workspaceId === pagesWorkspaceId);
            return draft === undefined ? undefined : { services: pages, app: draft, workspaceId: pagesWorkspaceId, ...(pagesOrg !== undefined && { orgId: pagesOrg.id }), permission: 'manage' };
        }
        const services = await workspaces.get(place.workspaceId);
        const found = await services.instanceViews.find(appId);
        return found === undefined ? undefined : { services, app: found, workspaceId: place.workspaceId, orgId: place.orgId, permission: place.permission };
    }

    /** Closes a person's open views of an org's apps, such as when they leave the org or lose an app */
    function closeOrgViews(userId: string, appIds: readonly string[] | 'all', reason: string): void {
        for (const [key, closes] of [...orgSockets]) {
            const [owner, appId] = key.split('/');
            if (owner !== userId || (appIds !== 'all' && !appIds.includes(appId ?? ''))) continue;
            for (const close of [...closes]) close(reason);
        }
    }

    /** The name of an org, shown in the editor beside the app's name; undefined for a person's own workspace */
    async function orgNameOf(orgId: string | undefined): Promise<string | undefined> {
        return orgId === undefined ? undefined : (await orgs.get(orgId))?.name;
    }

    /** The workspace an app is in, as the editor's top bar names it: an org's name, Magnetic's pages, or undefined for the person's own */
    async function workspaceNameOf(place: { readonly orgId?: string; readonly workspaceId: string }): Promise<string | undefined> {
        return place.workspaceId === PAGES_WORKSPACE_ID ? "Magnetic's pages" : orgNameOf(place.orgId);
    }

    /** Whether a share link to an app of this workspace opens for the person: an org's reach only its members, unless it allows outside people */
    async function linkAllowed(workspaceId: string, userId: string): Promise<boolean> {
        const org = await orgs.byWorkspace(workspaceId);
        if (org === undefined) return true;
        return (await policies.get(org.id)).externalLinks || (await orgs.role(org.id, userId)) !== undefined;
    }

    /**
     * The web tools of a turn in an app: the server's `--agent-web`, off when the app's org turns `agentWeb` off, and
     * narrowed to the org's `agentWebDomains`
     */
    async function webFor(orgId: string | undefined): Promise<TurnWeb> {
        const mode = options.agent?.web ?? 'off';
        if (mode === 'off' || orgId === undefined) return { mode };
        const policy = await policies.get(orgId);
        if (!policy.agentWeb) return NO_WEB;
        return { mode, ...(policy.agentWebDomains !== undefined && { domains: policy.agentWebDomains }) };
    }

    /** The models a person may pick for an app: the server's, narrowed by the org's policy for an app of an org */
    async function modelsFor(orgId: string | undefined): Promise<readonly string[]> {
        const allowed = orgId === undefined ? undefined : (await policies.get(orgId)).agentModels;
        return allowed === undefined ? agentModels : agentModels.filter((model) => allowed.includes(model));
    }

    const orgContext = {
        stores,
        lookOf,
        state: stateWriter,
        ...(options.mailer !== undefined && { mailer: options.mailer }),
        report: (message: string, fields?: Record<string, unknown>) => options.report.info(message, fields),
        orgs,
        access,
        instances,
        workspaces,
        toolsOf,
        signedIn,
        readJson: (request: IncomingMessage, limit = MAX_FORM_BYTES) => readJsonBody(request, limit),
        sendJson,
        origin: () => publicOrigin ?? origin,
        closeOrgViews,
        appNameOf,
        policies,
        domains,
        sso,
        saml,
        scim,
        samlEntityId: (orgId: string) => samlSignIn.entityIdOf(orgId),
        budgets,
        ssoRedirectUri: () => signIn.redirectUri(CUSTOM_PROVIDER),
        orgDeleted: async (workspaceId: string, members: readonly string[]) => {
            for (const userId of members) closeOrgViews(userId, 'all', 'The org was deleted');
            await workspaces.reopen(workspaceId);
        }
    };
    const handleOrgRoute = orgRoutes(orgContext);
    const handleScim = scimRoutes({ access, workspaces, closeOrgViews, orgs, scim, directory: scimDirectory, origin: () => publicOrigin ?? origin });
    /** The viewer of an asset's file: a signed-in person in their own workspace and their orgs', or the agent's browser in its workspace */
    const assetViewer = async (request: IncomingMessage): Promise<AssetViewer | undefined> => {
        const who = await signedIn(request);
        if (who !== undefined) {
            const user = who.user;
            return { workspaces: [user.id, ...(await orgs.of(user.id)).map((org) => org.workspaceId)], manages: async () => (await managedWorkspaces(orgs, user)).map((workspace) => workspace.id) };
        }
        const workspaceId = agentSessions.workspaceOf(readCookie(request, AGENT_COOKIE));
        return workspaceId === undefined || !fromThisMachine(request) ? undefined : { workspaces: [workspaceId] };
    };
    /** The market, when the server has one: its pages are system pages, its library the workspace's */
    const market: EdgeMarket | undefined = options.market?.make?.({
        library: edgeMarketLibrary({ workspaces, orgs }),
        managed: (user) => managedWorkspaces(orgs, user),
        signedIn,
        lookOf,
        sendSeedPage,
        sendJson,
        redirect: (response, location) => redirect(response, location),
        readForm,
        assetUrl: marketAssetUrl,
        report: (message, fields) => options.report.info(message, fields as Record<string, string | number | boolean> | undefined)
    });
    const handleAssets = assetRoutes({ workspaces, orgs, library: stores.library, owners, viewer: assetViewer, sendJson, report: { info: (message, fields) => options.report.info(message, fields) } });
    const handleGrants = grantRoutes({ stores, grants: stateGrants, keys, owners, revoked: (revoked) => sharedData?.revoked(revoked), orgs, signedIn, readJson: (request) => readJsonBody(request, MAX_FORM_BYTES), readForm, sendJson, sendSeedPage, wantsJson, redirect: (response, location) => redirect(response, location), lookOf });
    const handleMounts = mountRoutes({ grants: stateGrants, directory: stores.directory, owners, members: (userId, orgId) => orgs.members(userId, orgId), revoked: (revoked) => sharedData?.revoked(revoked), readJson: (request) => readJsonBody(request, MAX_FORM_BYTES), sendJson });
    const handleOrgSettings = orgSettingsRoutes({ ...orgContext, readForm, sendSeedPage, wantsJson, redirect: (response, location) => redirect(response, location), models: () => agentModels });
    // Inbound hooks of connections (`/hooks/<id>`): checked, kept, answered, then delivered into a dataset of the workspace
    const hookWake = new AppWake(workspaces);
    // Endpoints read as feeds: a run follows the pages and saves the cursor once every record landed, one per connection
    const feeds = new Feeds({ connections, writeDataset: writeWorkspaceDataset, exclusive, jobs: logicJobs, guard: connectionGuard, media: workspaceMedia, report: (message, fields) => options.report.info(message, fields) });
    // The hard IP relay (`POST /apps/<app>/hardip`): a page's primitive call run here, under the app's and the person's rights
    const hardIpRelay = new HardIpRelay();
    hardIpRelay.register('http', (request, call) =>
        httpEffect({
            connections,
            workspaceId: call.workspaceId,
            appId: call.appId,
            person: call.person,
            limits: callLimits,
            report: (message, fields) => options.report.info(message, fields),
            guard: connectionGuard,
            allowed: () => connectionsAllowed(call.workspaceId),
            page: personUrl(call.appId),
            ...(leavePages !== undefined && { leave: leavePages }),
            media: workspaceMedia(call.workspaceId),
            ...(mediaLinks !== undefined && { link: (place, minutes) => mediaLinkOf(call.workspaceId, place, minutes) })
        })(request, { signal: call.signal })
    );
    // The other primitives a page relays, each under the same rights (the relay route), limits and one-line reports as on the edge
    const relayReport = (message: string, fields: Record<string, unknown>): void => options.report.info(message, fields);
    /** Runs with a workspace's services open */
    const withServices = async <T>(workspaceId: string, run: (services: StateUiServices) => Promise<T>): Promise<T> => {
        const release = workspaces.retain(workspaceId);
        try {
            return await run(await workspaces.get(workspaceId));
        } finally {
            release();
        }
    };
    if (options.mailer !== undefined) {
        const mailer = options.mailer;
        hardIpRelay.register('mail', (request, call) =>
            mailEffect({
                mailer,
                // the edge mails only the verified email of an account that is a member of the workspace, as notices reach them
                reaches: async (workspaceId, address) => {
                    const user = await accounts.byVerifiedEmail(address);
                    return user !== undefined && (await workspaceMember(workspaceId, user.id));
                },
                workspaceId: call.workspaceId,
                appId: call.appId,
                limits: mailLimits,
                report: relayReport
            })(request, { signal: call.signal })
        );
    }
    if (options.model !== undefined) {
        const model = options.model;
        hardIpRelay.register('model', async (request, call) => {
            const isOrg = (await orgs.byWorkspace(call.workspaceId)) !== undefined;
            return withServices(call.workspaceId, (services) =>
                askEffect({ model, parts: () => services.parts, workspaceId: call.workspaceId, instance: { appId: call.appId, person: call.person }, limits: askLimits, budget: askBudget(call.workspaceId, isOrg), report: relayReport })(request, { signal: call.signal })
            );
        });
    }
    if (agentBrowsers?.printer !== undefined) {
        const printer = agentBrowsers.printer;
        hardIpRelay.register('render', (request, call) =>
            pdfEffect({
                printer,
                pageUrl: (appId, screen) => `${viewUrl(appId)}?screen=${encodeURIComponent(screen)}`,
                signIn: () => ({ name: AGENT_COOKIE, value: agentSessions.mint(call.workspaceId), url: origin }),
                media: () => workspaceMedia(call.workspaceId),
                workspaceId: call.workspaceId,
                instance: { appId: call.appId },
                limits: printLimits,
                report: relayReport
            })(request, { signal: call.signal })
        );
    }
    // A page's link to a stored file of the workspace, as `$.functions.host.mediaLink` makes one on the edge
    hardIpRelay.register('media', (request, call) => mediaLinkEffect(mediaLinks === undefined ? undefined : (place, minutes) => mediaLinkOf(call.workspaceId, place, minutes))(request, { signal: call.signal }));
    const handleRelay = relayRoute({
        relay: hardIpRelay,
        signedIn: (request) => signedIn(request).catch(() => undefined),
        reach: async (userId, appId) => {
            const place = await reach(userId, appId);
            return place === undefined ? undefined : { workspaceId: place.workspaceId, use: allows(place.permission, 'use') };
        },
        readJson: (request) => readJsonBody(request, MAX_FORM_BYTES),
        sendJson,
        report: (message, fields) => options.report.info(message, fields)
    });
    const handleHooks = hookRoutes({
        connections,
        inbox: stores.hookInbox ?? {
            keep: async () => {
                throw new HttpError(503, 'This server keeps no hook requests', 'unavailable');
            },
            due: async () => [],
            done: async () => undefined,
            failed: async () => undefined,
            recent: async () => []
        },
        allowed: connectionsAllowed,
        writeDataset: writeWorkspaceDataset,
        // The stored records a hook that moves states forward compares with, and a reply reads; keys are letters, digits, _ and -
        readDataset: readWorkspaceDataset,
        ...(mediaLinks !== undefined && { link: mediaLinkOf }),
        nudge: async (connection, endpoint) => {
            await feeds.run(connection, endpoint);
        },
        // A hook's event wakes the app's server logic (AppWake); a guard rule's refusal is final, a missing app is retried
        raiseEvent: async (workspaceId, app, event, payload, person) => {
            const result = await hookWake.raise({ workspaceId, appId: app, ...(person !== undefined && { person }) }, event, payload as never);
            if (result.status === 'missing') throw new Error('The workspace has no such app.');
            if (result.status === 'refused') options.report.info('A hook event was refused by the app', { workspace: workspaceId, app, event });
        },
        origin: () => publicOrigin ?? origin,
        report: (message, fields) => options.report.info(message, fields)
    });
    const hookSweep = setInterval(() => void handleHooks.deliver(), 60_000);
    hookSweep.unref();
    // Due jobs of the apps' server logic, claimed by one server each and fired in their instances (AppWake)
    const jobRunner = edgeJobRunner({ store: logicJobs, firer: new AppWake(workspaces), report: options.report, system: { [DIGEST_APP]: (job) => notices.digest(job), [FEEDS_APP]: (job) => feeds.job(job) } });
    // Old entries of the datasets' change logs go after each workspace's retention
    const dataChangePurge = dataChanges === undefined ? undefined : new DataChangePurge(dataChanges, (message, fields) => options.report.info(message, fields));
    dataChangePurge?.start();
    /** Whether a person may make a workspace's connections: their own, or an org's they are an admin or owner of */
    const managesConnections = async (userId: string, workspaceId: string): Promise<boolean> => {
        if (userId === workspaceId) return true;
        const org = await orgs.byWorkspace(workspaceId);
        if (org === undefined) return false;
        const role = await orgs.role(org.id, userId);
        return role === 'owner' || role === 'admin';
    };
    const handleConnections = connectionRoutes({
        connections,
        orgs,
        guard: connectionGuard,
        allowed: connectionsAllowed,
        signedIn,
        readForm,
        lookOf,
        sendSeedPage,
        wantsJson,
        sendJson,
        redirect: (response, location) => redirect(response, location),
        origin: () => publicOrigin ?? origin,
        templates: connectionTemplates,
        scheduleFeeds: (connection, removed) => feeds.schedule(connection, removed),
        report: (message, fields) => options.report.info(message, fields)
    });
    // The component library's own texts by language: the Locale view's and the inspector's Translations
    const localeTexts = localeLibrary(catalogFile, (name, code) => backend.components.overlay(name, code));
    // What the editor page reads of the library, once (`/assets/editor-library.json`): the catalog, what the inspector
    // shows of each component and their shipped texts, gzipped, with a tag its next read is answered 304 to
    const libraryFile = (() => {
        const body = Buffer.from(
            JSON.stringify(
                editorLibrary(
                    catalogFile as never,
                    (name) => {
                        const entry = iconCatalog.get(name);
                        return entry === undefined ? undefined : (toComponentView(entry) as Record<string, unknown>);
                    },
                    (name, code) => backend.components.overlay(name, code)
                )
            )
        );
        return { gzip: gzipSync(body), tag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"` };
    })();
    // The editor's views: Screens, Statenet, Theme, Logic and Locale (docs/design/magnetic-show-views.md)
    const handleViews = viewRoutes({
        pageModels: new Set([...EDITOR_MODELS, ...HOME_MODELS]),
        toolsOf: (services) => toolsOf(services),
        readJson: (request) => readJsonBody(request, MAX_FORM_BYTES),
        readCode: (request) => readJsonBody(request, MAX_CODE_BYTES),
        sendJson,
        connections,
        changeConnection: (user, form) => handleConnections.change(user, form),
        sharedDatasets: async (workspaceId) => (stateGrants === undefined ? [] : sharedWithWorkspace(stateGrants, stores.directory, (id) => workspaces.get(id), workspaceId)),
        personApps: async (workspaceId, person) => {
            // The person's own state of each app is at `<person>/instance/<appId>`; a test run's (`<appId>.test`) is not theirs
            await owners.ensure(person);
            const heads = await stores.heads.recent(workspaceId, owners.of(person) + '/instance/');
            return heads.map((head) => ({ id: head.address.split('/')[2] as string, updatedAt: head.updatedAt.toISOString() }));
        },
        statenetOf: async (workspaceId, person, appId) => {
            // The owner's stored namespaces and the person's instances, with the node that orders each now (its lease
            // not run out); the write tokens held over the owner's; the derived part index; the person's instance of the app
            await Promise.all([owners.ensure(workspaceId), owners.ensure(person)]);
            const owner = owners.of(workspaceId);
            const self = owners.of(person);
            const heads = await stores.heads.heads(workspaceId, [`${owner}/`, `${self}/instance/`]);
            // a person's settings are read only by them and their edge (docs/design/person-settings.md)
            const namespaces = await Promise.all(
                heads
                    .filter((head) => !isSettingsAddress(head.address))
                    .map(async (head) => {
                        const authority = await orderedBy(head.address);
                        return { address: head.address, revision: head.revision, updatedAt: head.updatedAt.toISOString(), ...(authority !== undefined && { authority }) };
                    })
            );
            const tokens = writeTokens.tokens
                .held()
                .filter((token) => token.owner === owner)
                .map((token) => ({
                    scope: token.scope.map((entry) => ('prefix' in entry ? `${entry.prefix}* ${entry.pattern}` : `${entry.address} ${entry.pattern}`)),
                    addresses: token.scope.flatMap((entry) => ('prefix' in entry ? entry.addresses : [entry.address])),
                    subject: token.subject,
                    until: new Date(token.until).toISOString(),
                    status: token.status,
                    offline: token.offline,
                    connected: token.connected
                }));
            const store = stateWriter.forWorkspace(workspaceId);
            const index = `${owner}/system/parts`;
            const instance = `${self}/instance/${appId.toLowerCase()}`;
            const [indexed, overlay] = await Promise.all([
                namespaces.some((row) => row.address === index) ? store.load(index).then((stored) => Object.keys(stored?.state ?? {}).length) : Promise.resolve(0),
                namespaces.some((row) => row.address === instance) ? store.load(instance).then((stored) => stored?.state) : Promise.resolve(undefined)
            ]);
            return { owner, person: self, namespaces, tokens, indexed, ...(overlay !== undefined && { overlay }) };
        },
        sharedCount: async (workspaceId, appId) => (await grants.forApp(workspaceId, appId)).filter((grant) => grant.revokedAt === undefined).length,
        kept: new EditorViews(stores.editorViews),
        shapes,
        // read once: the universal org changes only with its seed, at a start
        universalComponents: () => (universalComponents ??= (async () => {
            const services = await workspaces.get(UNIVERSAL_WORKSPACE_ID);
            const parts = await Promise.all((await services.parts.list('components')).map((summary) => services.parts.findByName('components', summary.name)));
            return parts.flatMap((part) => {
                if (part === undefined) return [];
                const body = part.body as unknown as Record<string, unknown>;
                return [{ name: part.name, category: typeof body['category'] === 'string' ? body['category'] : '', summary: typeof body['summary'] === 'string' ? body['summary'] : '' }];
            });
        })()),
        previews: {
            library: libraryFromCatalog(catalogFile as never),
            shapes,
            // read once: the showcase changes only with its seed, at a start
            examples: () => (showcaseExampleNodes ??= (async () => {
                const services = await workspaces.get(SHOWCASE_WORKSPACE_ID);
                return showcaseExamples((await services.parts.findByName('apps', 'component-showcase'))?.body);
            })()),
            universal: async (name) => (await (await workspaces.get(UNIVERSAL_WORKSPACE_ID)).parts.findByName('components', name))?.body as unknown as Record<string, unknown> | undefined
        },
        locale: localeTexts,
        iconPaths,
        report: (message, fields) => options.report.info(message, fields)
    });
    // An invite's link, signed in or not (docs/design/magnetic-orgs-and-invites.md)
    const handleInvite = inviteRoutes({
        orgs,
        accounts,
        signedIn,
        lookOf: async (request, userId) => (userId === undefined ? { language: languageOf(request.headers['accept-language']), mode: 'system' } : lookOf(request, userId)),
        readForm: (request) => readForm(request),
        sendSeedPage,
        wantsJson,
        sendJson,
        redirect: (response, location, cookie) => redirect(response, location, cookie),
        serverName: () => settings.current.name,
        startSession: async (request, userId) => sessionCookie(await sessions.start(userId), { maxAge: SESSION_DAYS * 24 * 60 * 60, secure: secure || fromNetwork(request) }),
        report: (message, fields) => options.report.info(message, fields)
    });
    /** Sign-in links mailed per address in the last ten minutes, at most three (on this server) */
    const linksMailed = new Map<string, number[]>();
    /** Mails a sign-in link to the account whose verified email this is, if any and allowed; answers what happened, never said to the person */
    async function mailSignInLink(email: string, language: Language): Promise<EmailOutcome> {
        const address = email.toLowerCase();
        const now = Date.now();
        const recent = (linksMailed.get(address) ?? []).filter((at) => now - at < DEVICE_LINK_MINUTES * 60_000);
        if (recent.length >= 3) return 'email-limited';
        linksMailed.set(address, [...recent, now]);
        const user = await accounts.byVerifiedEmail(address);
        if (user === undefined) return 'email-none';
        // An org that signs its people in itself refuses other ways for its domains
        if ((await rules.refusal(address, undefined)) !== undefined) return 'email-refused';
        try {
            await options.mailer?.signInLink({ to: address, link: `${publicOrigin ?? origin}/signin/link/${await deviceLinks.make(user.id)}`, minutes: DEVICE_LINK_MINUTES, language });
            return 'email-sent';
        } catch (error) {
            options.report.info('Sign-in link email failed', { error: error instanceof Error ? error.message : String(error) });
            return 'email-failed';
        }
    }
    const handleAdmin = adminRoutes({
        admin: stores.admin,
        admins,
        seeded: seedPages,
        monthly: budgetLimits.monthly,
        settings,
        signedIn,
        readForm,
        sendSeedPage: async (request, response, name, title, data, status) => {
            // Admin pages are English only
            const look: PageLook = { language: 'en', mode: (await lookOf(request, (await signedIn(request))?.user.id ?? '')).mode };
            await sendSeedPage(request, response, look, name, title, data, status);
        },
        wantsJson,
        sendJson,
        redirect: (response, location) => redirect(response, location),
        report: (message, fields) => options.report.info(message, fields)
    });
    const handleBilling = billingRoutes({
        budgets,
        credits,
        packLicences: stores.packLicences,
        managed: (user) => managedWorkspaces(orgs, user),
        // A pack as the buying workspace reads the library: its bundle's newest release, keyed by its library owner and id
        packOf: async (workspaceId, address) => {
            const releases = (await workspaces.get(workspaceId)).libraryReleases;
            if (releases === undefined) return undefined;
            await releases.refresh();
            const target = parseLibraryTarget(address, releases.owners);
            if (typeof target === 'string' || !target.kinds.includes('bundles')) return undefined;
            const entry = await releases.named(['bundles'], target.name, target.owner);
            const release = entry === undefined ? undefined : await releases.newest('bundles', entry.id, target.range);
            const owner = release === undefined ? undefined : releases.ownerIdOf(release);
            if (release === undefined || owner === undefined) return undefined;
            const title = release.body['title'];
            return { key: packKeyOf(owner, release.id), title: typeof title === 'string' ? title : release.name, ...(release.body['terms'] !== undefined && { terms: release.body['terms'] as never }) };
        },
        // The library's packs for sale or lease, by title, as a workspace reads the library
        packsOnOffer: async (workspaceId) => {
            const releases = (await workspaces.get(workspaceId)).libraryReleases;
            if (releases === undefined) return [];
            const offered = [];
            for (const release of await releases.latest(['bundles'])) {
                const terms = release.body['terms'] as BundleTerms | undefined;
                const owner = releases.ownerIdOf(release);
                const address = releases.addressOf(release);
                if (terms === undefined || terms.licence === 'free' || terms.price === undefined || owner === undefined || address === undefined) continue;
                const title = release.body['title'];
                offered.push({ key: packKeyOf(owner, release.id), address, title: typeof title === 'string' ? title : release.name, terms });
            }
            return offered.sort((a, b) => a.title.localeCompare(b.title));
        },
        ...(stripe !== undefined && { stripe }),
        topUps: () => settings.current.topUps,
        signedIn,
        lookOf,
        sendSeedPage,
        sendJson,
        redirect: (response, location) => redirect(response, location),
        origin: () => publicOrigin ?? origin,
        report: (message, fields) => options.report.info(message, fields)
    });
    const pendingRequests = new PendingRequests(stores.pendingRequests);
    const handleNotices = noticeRoutes({
        notices,
        ...(options.vapid !== undefined && { vapidPublicKey: options.vapid.publicKey }),
        guard: connectionGuard,
        signedIn,
        readJson: (request) => readJsonBody(request, MAX_FORM_BYTES),
        wantsJson,
        sendJson,
        redirect: (response, location) => redirect(response, location)
    });
    const handleData = dataRoutes({
        stores,
        orgs,
        ...(stateGrants !== undefined && { grants: stateGrants }),
        ...(sharedData !== undefined && { sharedData }),
        pending: pendingRequests,
        workspace: (workspaceId) => workspaces.get(workspaceId),
        signedIn,
        readForm,
        lookOf,
        sendSeedPage,
        wantsJson,
        sendJson,
        redirect: (response, location) => redirect(response, location),
        report: (message, fields) => options.report.info(message, fields)
    });
    const handleRequests = requestsRoutes({
        stores,
        orgs,
        owners,
        ...(stateGrants !== undefined && { grants: stateGrants }),
        pending: pendingRequests,
        workspace: (workspaceId) => workspaces.get(workspaceId),
        signedIn,
        readForm,
        lookOf,
        sendSeedPage,
        wantsJson,
        sendJson,
        redirect: (response, location) => redirect(response, location),
        report: (message, fields) => options.report.info(message, fields)
    });
    /** A standalone stateui-mcp signed in as a person, running the tools in their own workspace (statenet-network.md, S10b) */
    const handleAgent = agentRoutes({
        tokens: agentTokens,
        signedIn,
        signInPage: (request, next, error, button) => signInPageOf(request, next, error, button),
        sendAppPage: (request, response, html, status) => sendAppPage(request, response, html, status),
        readForm,
        readJson: (request) => readJsonBody(request, MAX_AGENT_CALL_BYTES),
        sendJson,
        redirect: (response, location) => redirect(response, location),
        report: (message, fields) => options.report.info(message, fields),
        places: async (userId) => {
            const own = [{ id: userId, kind: 'own' as const, name: 'Your own workspace' }];
            const built = (await orgs.of(userId)).filter((org) => atLeast(org.role, 'builder')).map((org) => ({ id: org.workspaceId, kind: 'org' as const, name: org.name, slug: org.slug, role: org.role }));
            return [...own, ...built];
        },
        workspace: async (userId, workspaceId) => {
            const release = workspaces.retain(workspaceId);
            try {
                const services = await workspaces.get(workspaceId);
                // The agent's tools: the workspace's and the server's search (data_search, data_similar, knowledge_search)
                const tools = [...guardAuditToggle(toolsOf(services), () => managesConnections(userId, workspaceId)), ...(search?.tools(userId, workspaceId, services.parts) ?? []), ...connectionTools(connections, workspaceId, userId, () => managesConnections(userId, workspaceId), { templates: connectionTemplates, feeds })].filter((tool) => !withheldTools(agentBrowser).has(tool.name));
                const knowledge = tools.some((tool) => tool.name === 'knowledge_search');
                return {
                    tools,
                    kits: agentKits,
                    instructions: `${buildServerInstructions(services.categoryIndex, (services.presets ?? []).map((preset) => preset.name))}${knowledge ? `\n\n${KNOWLEDGE_INSTRUCTIONS}` : ''}`,
                    release
                };
            } catch (error) {
                release();
                throw error;
            }
        }
    });

    /**
     * The tenant of the agent's headless browser: the views of its own workspace's apps, from this machine only. No
     * other route reads its cookie (docs/design/magnetic-agent-browser.md)
     */
    async function agentTenant(request: IncomingMessage): Promise<TenantAnswer | undefined> {
        const workspaceId = agentSessions.workspaceOf(readCookie(request, AGENT_COOKIE));
        if (workspaceId === undefined || !fromThisMachine(request)) return undefined;
        const appId = APP_PATH.exec(new URL(request.url ?? '/', 'http://localhost').pathname)?.[1]?.toLowerCase();
        const services = await workspaces.get(workspaceId);
        if (appId === undefined || (await services.instanceViews.find(appId)) === undefined) return { refuse: 404 };
        return { tenant: { useCases: services.useCases, hub: services.hub, liveViews: services.liveViews, instances: services.instanceViews, streams: services.mediaEdge, retain: () => workspaces.retain(workspaceId) } };
    }

    /**
     * Whether a request comes from the editor, a test run (`run=test` on the view's socket and export,
     * docs/design/stateui-test-runs.md): it reaches the workspace's test instance, whose shared datasets are copies
     */
    function testRun(request: IncomingMessage): boolean {
        return new URL(request.url ?? '/', 'http://localhost').searchParams.get('run') === 'test';
    }

    /** True for the editor's "Team defaults" mode: its page asks `?defaults=1`, and its view's socket `run=defaults` */
    function defaultsRun(request: IncomingMessage): boolean {
        const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
        return query.get('defaults') === '1' || query.get('run') === 'defaults';
    }

    /** Who is using an app of a workspace (its owner number), for the app's `$.runtime.me` (docs/design/stateui-hard-ip-gaps.md, G1) */
    async function runtimeMe(userId: string, workspaceOwner: string): Promise<RuntimeMe> {
        const workspaceId = await owners.idOfName(workspaceOwner);
        const role = userId.toLowerCase() === workspaceId.toLowerCase() ? 'owner' : ((await stores.directory.orgOfWorkspace(workspaceId, userId))?.role ?? 'guest');
        return { owner: await owners.nameOf(userId), party: (await stores.parties.partyOf(workspaceId, userId)) ?? null, workspace: workspaceOwner, role };
    }

    async function tenant(request: IncomingMessage): Promise<TenantAnswer> {
        const who = await signedIn(request);
        if (who === undefined) {
            const agent = await agentTenant(request);
            if (agent !== undefined) return agent;
            const next = safeNext(request.url);
            return { refuse: 401, location: next === '/' ? '/signin' : `/signin?next=${encodeURIComponent(next)}` };
        }
        const services = await workspaces.get(who.user.id);
        const key = sessionKeyOf(who.token);
        const appId = APP_PATH.exec(new URL(request.url ?? '/', 'http://localhost').pathname)?.[1]?.toLowerCase();
        if (appId !== undefined && ((await shapeShowcase(appId)) !== undefined || (await services.instanceViews.find(appId)) === undefined)) {
            // An app of one of their orgs, or a shapes showcase: their own instance (the person is their id), as far as
            // their permission goes; the org's test run in the editor of someone who may edit it
            const place = await reach(who.user.id, appId);
            if (place !== undefined && (place.orgId !== undefined || place.workspaceId === UNIVERSAL_WORKSPACE_ID)) {
                const orgAnswer: HttpTenant = {
                    useCases: place.services.useCases,
                    hub: place.services.hub,
                    liveViews: place.services.liveViews,
                    instances: place.services.instanceViews,
                    streams: place.services.mediaEdge,
                    // the org's team defaults, for someone who may edit the app, in the editor's "Team defaults" mode
                    ...(allows(place.permission, 'edit') && defaultsRun(request) ? { person: defaultsPersonOf(place.workspaceId) } : !(allows(place.permission, 'edit') && testRun(request)) && { person: who.user.id }),
                    access: allows(place.permission, 'edit') ? 'owner' : place.permission === 'use' ? 'use' : 'view',
                    reader: { subject: await owners.nameOf(who.user.id) },
                    me: await runtimeMe(who.user.id, place.services.instanceViews.owner),
                    retain: (close) => {
                        const release = workspaces.retain(place.workspaceId);
                        const untrackSession = track(sessionSockets, key, close);
                        const untrackOrg = track(orgSockets, `${who.user.id}/${appId}`, close);
                        return () => {
                            release();
                            untrackSession();
                            untrackOrg();
                        };
                    }
                };
                return { tenant: orgAnswer };
            }
            // Not one of theirs: an app shared with them, or one taken back from them
            const shared = await grants.access(appId, who.user.id);
            if (shared !== undefined && 'revoked' in shared) {
                const grant = shared.revoked;
                const person = grant.right === 'use' ? who.user.id : grant.ownerId;
                return { revoked: { message: REVOKED_MESSAGE, namespace: appNamespace({ person, ownerId: grant.ownerId, appId }), title: REVOKED_TITLE } };
            }
            if (shared !== undefined) {
                // An org that keeps its links to members: someone who left it, or never joined, no longer reaches its apps
                if (!(await linkAllowed(shared.live.ownerId, who.user.id))) return { refuse: 404 };
                const sharedAnswer = await sharedTenant(shared.live, who.user.id, key, shared.usedBefore === true);
                return { tenant: { ...sharedAnswer, reader: { subject: await owners.nameOf(who.user.id), entry: shared.live.entry }, me: await runtimeMe(who.user.id, sharedAnswer.instances.owner) } };
            }
        }
        // Their own workspace: the app at its address is real use, their own instance; the editor is the test run
        const answer: HttpTenant = {
            useCases: services.useCases,
            hub: services.hub,
            liveViews: services.liveViews,
            instances: services.instanceViews,
            streams: services.mediaEdge,
            ...(!testRun(request) && { person: who.user.id }),
            me: await runtimeMe(who.user.id, services.instanceViews.owner),
            retain: (close) => {
                const release = workspaces.retain(who.user.id);
                const open = sessionSockets.get(key) ?? new Set();
                open.add(close);
                sessionSockets.set(key, open);
                return () => {
                    release();
                    open.delete(close);
                    if (open.size === 0) sessionSockets.delete(key);
                };
            }
        };
        return { tenant: answer };
    }

    /** The owner's workspace, seen by a person given the app: their own instance (`use`) or the owner's, read only (`view`) */
    /** `forgetUse`: the person's `use` link was revoked and a `view` one is live, so their browser deletes their own instance */
    async function sharedTenant(grant: Grant & { readonly right: 'view' | 'use' }, userId: string, sessionKey: string, forgetUse = false): Promise<HttpTenant> {
        const owner = await workspaces.get(grant.ownerId);
        return {
            useCases: owner.useCases,
            hub: owner.hub,
            liveViews: owner.liveViews,
            instances: owner.instanceViews,
            streams: owner.mediaEdge,
            person: grant.right === 'use' ? userId : grant.ownerId,
            access: grant.right,
            ...(forgetUse && { forget: [appNamespace({ person: userId, ownerId: grant.ownerId, appId: grant.appId })] }),
            retain: (close) => {
                const release = workspaces.retain(grant.ownerId);
                const untrackSession = track(sessionSockets, sessionKey, close);
                const untrackShared = track(sharedSockets, `${userId}/${grant.appId}`, close);
                return () => {
                    release();
                    untrackSession();
                    untrackShared();
                };
            }
        };
    }

    /** The apps shared with a person and the apps of their orgs they may open, for their home page */
    async function sharedApps(userId: string): Promise<SharedApp[]> {
        const found: SharedApp[] = [];
        for (const grant of await grants.sharedWith(userId)) {
            const owner = await accounts.user(grant.ownerId);
            found.push({ appId: grant.appId, name: grant.appName, right: grant.right === 'use' ? 'use' : 'view', ownerName: owner?.name ?? 'Someone' });
        }
        // The apps of their orgs that they may open, with the org as the one who shares them
        for (const membership of await orgs.of(userId)) {
            const visible = await access.visibleApps(userId, membership.workspaceId);
            if (visible.size === 0) continue;
            const services = await workspaces.get(membership.workspaceId);
            for (const app of await services.instanceViews.list()) {
                const permission = visible.get(app.id);
                // those they edit or manage are among their own apps on Your apps
                if (permission === undefined || permission === 'manage' || permission === 'edit' || found.some((shared) => shared.appId === app.id)) continue;
                found.push({ appId: app.id, name: app.name, right: permission === 'view' ? 'view' : 'use', ownerName: membership.name });
            }
        }
        return found;
    }

    /** The runtime origin as the browser of a request reaches it */
    function runtimeOriginOf(request: IncomingMessage): string {
        if (runtimeOrigin !== undefined) return runtimeOrigin;
        return `${fromNetwork(request) ? 'https' : 'http'}://${requestHostName(request.headers.host) ?? '127.0.0.1'}:${runtimePort}`;
    }

    /**
     * Sends one of Magnetic's own pages made as a StateUI app: the app runs in the page, on the page bundle. `connect`
     * names the origins the live app's direct connections call (`directOrigins`), which its policy lets it reach
     */
    function sendAppPage(request: IncomingMessage, response: ServerResponse, html: string, status = 200, cookie?: string, connect: readonly string[] = []): void {
        response.writeHead(status, {
            ...(cookie !== undefined && { 'Set-Cookie': cookie }),
            ...COMMON_HEADERS,
            'Referrer-Policy': 'same-origin',
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': appPageCsp(connect),
            'Cache-Control': 'no-store'
        });
        response.end(html);
    }

    /**
     * The levels of boards (docs/design/magnetic-zoom.md). `GET /orgs`: the person's own space and each org they are
     * in (stage 4). `GET /orgs/<org>` and `GET /orgs/me`: the apps of a workspace the person may open (stage 3). Their
     * own space holds their own apps and the apps shared with them by link; an org's holds the apps of its workspace they
     * may open. Anyone not in the org gets 404
     */
    async function appsBoardRoute(request: IncomingMessage, response: ServerResponse, which: string | undefined): Promise<void> {
        const who = await signedIn(request);
        if (who === undefined) {
            redirect(response, `/signin?next=${encodeURIComponent(safeNext(request.url))}`);
            return;
        }
        const user = who.user;
        const look = await lookOf(request, user.id);
        const t = textsOf(look.language);
        const changed = (at: Date): string => fill(t['home.changed'], { date: at.toLocaleDateString(look.language === 'en' ? 'en-GB' : look.language, { day: 'numeric', month: 'short', year: 'numeric' }) });
        const newest = (a: { readonly updatedAt: Date }, b: { readonly updatedAt: Date }): number => b.updatedAt.getTime() - a.updatedAt.getTime();
        const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
        const sendBoard = async (title: string, data: Record<string, unknown>): Promise<void> =>
            sendAppPage(request, response, appPage({ look, title, page: APPS_PAGE, runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`, pageBundle, app: await seedPages.document(APPS_PAGE, { blueprint: wantsDefault(request) }), data, zoom: true, ...(await pageEdit(request, APPS_PAGE)) }));
        if (which === undefined) {
            const orgWords = orgTextsOf(look.language);
            const roleWords = (role: string): string => orgWords[`orgs.role.${role}` as keyof typeof orgWords] ?? role;
            const spaces: AppTile[] = [
                { id: 'me', title: t['shell.ownWorkspace'], note: t['apps.ownSpace'], href: '/orgs/me' },
                ...(await orgs.of(user.id)).map((org) => ({ id: org.id, title: org.name, note: fill(t['home.orgNote'], { role: roleWords(org.role) }), href: `/orgs/${encodeURIComponent(org.id)}` }))
            ];
            await sendBoard(t['apps.orgs'], appsBoard({ up: { label: t['apps.yourApps'], href: '/' }, here: t['apps.orgs'], ...(query.get('org') !== null && { selected: query.get('org') as string }), tiles: spaces }));
            return;
        }
        let name: string;
        let tiles: AppTile[];
        if (which === 'me') {
            const services = await workspaces.get(user.id);
            name = t['shell.ownWorkspace'];
            // Magnetic itself first: the person's own copy of the editor, which they may change like any app of theirs
            const editorId = await editors.id(services, user.id);
            tiles = [{ id: editorId, title: 'Magnetic', note: t['apps.editorNote'], href: `/edit/${encodeURIComponent(editorId)}` }];
            tiles.push(...[...(await services.instanceViews.list())]
                .filter((app) => app.name !== EDITOR_APP && app.name !== HOME_PAGE)
                .sort(newest)
                .map((app) => ({ id: app.id, title: app.name, note: changed(app.updatedAt), href: `/edit/${encodeURIComponent(app.id)}` })));
            // The apps shared with them by link, but not those they rejected
            const answers = await shareAnswers.of(user.id);
            for (const grant of await grants.sharedWith(user.id)) {
                if (answers.get(grant.appId) === 'rejected' || tiles.some((tile) => tile.id === grant.appId)) continue;
                const owner = await accounts.user(grant.ownerId);
                tiles.push({ id: grant.appId, title: grant.appName, note: fill(t[grant.right === 'use' ? 'home.sharedUse' : 'home.sharedView'], { owner: owner?.name ?? 'Someone' }), href: `/apps/${encodeURIComponent(grant.appId)}` });
            }
        } else {
            const org = await orgs.get(which);
            if (org === undefined || (await orgs.role(org.id, user.id)) === undefined) throw new HttpError(404, 'No org with this id', 'not_found');
            name = org.name;
            const visible = await access.visibleApps(user.id, org.workspaceId);
            tiles = [...(await (await workspaces.get(org.workspaceId)).instanceViews.list())]
                .filter((app) => visible.has(app.id) && app.name !== EDITOR_APP && app.name !== HOME_PAGE)
                .sort(newest)
                .map((app) => {
                    const permission = visible.get(app.id);
                    const edits = permission === 'manage' || permission === 'edit';
                    return { id: app.id, title: app.name, note: changed(app.updatedAt), href: `/${edits ? 'edit' : 'apps'}/${encodeURIComponent(app.id)}` };
                });
        }
        const out = `/orgs?org=${encodeURIComponent(which)}`;
        await sendBoard(name, appsBoard({ up: { label: t['apps.orgs'], href: out }, here: name, out, ...(query.get('app') !== null && { selected: query.get('app') as string }), tiles }));
    }

    /** `GET /`: the person's "Your apps", a page of the system seed, with the lists and the person as its data */
    /** The person's notices as Your apps shows them: the newest, the unread count and how they reach the person (G5) */
    async function homeNotices(userId: string, look: PageLook): Promise<Pick<HomeData, 'notices' | 'unread' | 'noticeSettings'>> {
        const [list, unread, preferences] = await Promise.all([notices.list(userId), notices.unread(userId), notices.preferences(userId)]);
        const when = (at: string): string => new Date(at).toLocaleString(look.language === 'en' ? 'en-GB' : look.language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        return {
            notices: list.map((notice) => ({ id: notice.id, app: notice.app, title: notice.title, body: notice.body, href: notice.href, read: notice.read, when: when(notice.createdAt) })),
            unread,
            noticeSettings: { ...preferences, ...(options.vapid !== undefined && { push: { key: options.vapid.publicKey, worker: NOTICE_WORKER_PATH } }) }
        };
    }

    async function homeRoute(request: IncomingMessage, response: ServerResponse, user: User): Promise<void> {
        const services = await workspaces.get(user.id);
        const look = await lookOf(request, user.id);
        const t = textsOf(look.language);
        const all = await services.instanceViews.list();
        const changed = (at: Date): string => fill(t['home.changed'], { date: at.toLocaleDateString(look.language === 'en' ? 'en-GB' : look.language, { day: 'numeric', month: 'short', year: 'numeric' }) });
        // Their own: the apps of their own workspace, and those of their orgs they edit or manage, newest first
        // the shapes showcases are the universal org's, which every person uses (a copy a workspace still holds opens them too)
        const showcases = await (await workspaces.get(UNIVERSAL_WORKSPACE_ID)).instanceViews.list();
        const own: Array<{ readonly id: string; readonly name: string; readonly updatedAt: Date; readonly org?: string }> = [...all].filter((app) => app.name !== EDITOR_APP && app.name !== HOME_PAGE && !showcases.some((showcase) => showcase.id === app.id));
        for (const membership of await orgs.of(user.id)) {
            const visible = await access.visibleApps(user.id, membership.workspaceId);
            if (![...visible.values()].some((permission) => permission === 'manage' || permission === 'edit')) continue;
            for (const app of await (await workspaces.get(membership.workspaceId)).instanceViews.list()) {
                const permission = visible.get(app.id);
                if (permission === 'manage' || permission === 'edit') own.push({ id: app.id, name: app.name, updatedAt: app.updatedAt, org: membership.name });
            }
        }
        const apps: HomeCard[] = own
            .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
            .map((app) => ({ id: app.id, name: app.name, note: app.org === undefined ? changed(app.updatedAt) : `${app.org} · ${changed(app.updatedAt)}`, own: true, answered: true }));
        // The apps shared with them: those waiting for an answer come first, those they accepted after their own, and
        // those they rejected not at all
        const answers = await shareAnswers.of(user.id);
        const shared = (await sharedApps(user.id))
            .filter((app) => answers.get(app.appId) !== 'rejected')
            .map((app): HomeCard => ({ id: app.appId, name: app.name, note: fill(t[app.right === 'use' ? 'home.sharedUse' : 'home.sharedView'], { owner: app.ownerName }), own: false, answered: answers.get(app.appId) === 'accepted' }));
        // The agent use of their own apps, against what they bought or were given; their orgs pay for the rest
        const spent = await budgets.spent(user.id);
        const usedCents = Math.round(spent.own * 100);
        const totalCents = Math.max(1, Math.round(spent.credit * 100));
        const usage = {
            line: fill(t['home.usageOf'], { used: usd(spent.own), total: usd(spent.credit) }),
            today: fill(t['home.usageToday'], { today: usd(spent.today) }),
            usedCents: Math.min(usedCents, totalCents),
            totalCents,
            tone: spent.own >= spent.credit ? ('danger' as const) : spent.own >= spent.credit * 0.8 ? ('warning' as const) : ('accent' as const)
        };
        // The person's orgs, and the invites waiting for their verified email
        const orgWords = orgTextsOf(look.language);
        const roleWords = (role: string): string => orgWords[`orgs.role.${role}` as keyof typeof orgWords] ?? role;
        const memberships: HomeCard[] = (await orgs.of(user.id)).map((org) => ({ id: org.id, name: org.name, note: fill(t['home.orgNote'], { role: roleWords(org.role) }) }));
        const invites: HomeCard[] = (await orgs.pendingFor(user.id)).map((invite) => ({ id: invite.id, name: fill(t['home.inviteName'], { org: invite.org.name }), note: fill(t['home.inviteNote'], { role: roleWords(invite.role), name: invite.invitedBy ?? settings.current.name }) }));
        // Each app's own count for the person, which its logic sets (G5)
        const badges = new Map((await notices.badges(user.id)).map((badge) => [badge.appId, badge.count]));
        const badged = (card: HomeCard): HomeCard => (badges.has(card.id) ? { ...card, badge: badges.get(card.id) as number } : card);
        const data: HomeData = {
            apps: [...shared.filter((app) => app.answered !== true), ...apps, ...shared.filter((app) => app.answered === true), ...showcases.map((app): HomeCard => ({ id: app.id, name: app.name, note: fill(t['home.sharedUse'], { owner: 'Shapes' }), own: false, answered: true }))].map(badged),
            orgs: memberships,
            invites,
            admin: await admins.is(user.id),
                usage,
            person: { name: user.name, email: user.email ?? '' },
            requests: await pendingRequests.count((await managedWorkspaces(orgs, user)).map((workspace) => workspace.id)),
            personas: (await settingsOf(user.id)).personas,
            persona: personaOf(request) ?? '',
            ...(await homeNotices(user.id, look))
        };
        sendAppPage(
            request,
            response,
            appPage({ look, title: fill(t['home.pageTitle'], { brand: settings.current.name }), page: HOME_PAGE, runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`, pageBundle, app: await homeDocument(request, services, user.id), data: homeData(data, look, await keptTab(services.instancesOf(user.id), HOME_APP_ID)), edit: '/home' })
        );
    }

    /** The Your apps a person gets: their own copy once they edited it, else Magnetic's (and with `?page=default` the seed's) */
    async function homeDocument(request: IncomingMessage, services: StateUiServices, userId: string): Promise<PageAppDocument> {
        if (wantsDefault(request)) return seedPages.document(HOME_PAGE, { blueprint: true });
        if (!(await homes.has(services))) return seedPages.document(HOME_PAGE);
        try {
            return await homes.document(services, userId);
        } catch (error) {
            options.report.info("A person's Your apps did not load", { error: error instanceof Error ? error.message : String(error) });
            return seedPages.document(HOME_PAGE);
        }
    }

    /** `GET /s/<token>` and `POST /s/<token>/remix`: a share link */
    async function linkRoute(request: IncomingMessage, response: ServerResponse, method: string, token: string, remix: boolean): Promise<void> {
        const who = await signedIn(request);
        if (who === undefined) {
            if (method === 'GET') redirect(response, `/signin?next=${encodeURIComponent(`/s/${token}`)}`);
            else throw new HttpError(401, 'Sign in first', 'unauthorized');
            return;
        }
        const look: PageLook = await lookOf(request, who.user.id);
        const t = textsOf(look.language);
        const grant = await grants.byToken(token);
        if (grant === undefined) {
            sendAppPage(request, response, await linkPageOf(request, look, t['link.notFoundTitle'], t['link.notFound']), 404);
            return;
        }
        if (grant.revokedAt !== undefined) {
            // Named neither in the title nor the text: the person no longer has the app
            const gone = (await (await workspaces.get(grant.ownerId)).instanceViews.find(grant.appId)) === undefined;
            sendAppPage(request, response, await linkPageOf(request, look, t['link.revokedTitle'], gone ? t['link.deleted'] : t['link.revoked']), 410);
            return;
        }
        const owner = await workspaces.get(grant.ownerId);
        const app = await owner.instanceViews.find(grant.appId);
        if (app === undefined) {
            sendAppPage(request, response, await linkPageOf(request, look, grant.appName, t['link.deleted']), 404);
            return;
        }
        if (grant.ownerId === who.user.id) {
            redirect(response, `/edit/${encodeURIComponent(grant.appId)}`);
            return;
        }
        if (!(await linkAllowed(grant.ownerId, who.user.id))) {
            sendAppPage(request, response, await linkPageOf(request, look, grant.appName, t['link.membersOnly']), 403);
            return;
        }
        if (method === 'GET') {
            await grants.join(grant.id, who.user.id);
            if (grant.right === 'remix') {
                const sharer = await accounts.user(grant.ownerId);
                sendAppPage(request, response, await linkPageOf(request, look, fill(t['link.remixTitle'], { name: app.name }), fill(t['link.sharedCopy'], { name: sharer?.name ?? t['link.someone'] }), token));
            } else redirect(response, `/apps/${encodeURIComponent(grant.appId)}`);
            return;
        }
        if (!remix || grant.right !== 'remix') throw new HttpError(405, 'Not allowed', 'method_not_allowed');
        const mine = await workspaces.get(who.user.id);
        const copied = await copyAppParts(owner.parts, mine.parts, grant.appId, { functions: mine.functions });
        if (copied.kind !== 'copied') {
            const why = copied.kind === 'failed' ? fill(t['link.copyFailed'], { reason: copied.reason }) : t['link.deleted'];
            if (wantsJson(request)) sendJson(response, copied.kind === 'failed' ? 500 : 404, { message: why });
            else sendAppPage(request, response, await linkPageOf(request, look, fill(t['link.remixTitle'], { name: app.name }), why, token), copied.kind === 'failed' ? 500 : 404);
            return;
        }
        // A function the app names that this server does not run shows in the editor as the validator's warning
        options.report.info('App remixed', { from: grant.appId, to: copied.app.id, parts: copied.parts.length, ...(copied.missingFunctions?.length && { missingFunctions: copied.missingFunctions }) });
        redirect(response, `/edit/${encodeURIComponent(copied.app.id)}`);
    }

    async function routes(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const path = url.pathname;
        const method = request.method ?? 'GET';
        // the network listener is HTTPS, so its cookies are Secure
        const secureHere = secure || fromNetwork(request);
        const cookie = (token: string, maxAge: number): string => sessionCookie(token, { maxAge, secure: secureHere });

        if (await handleAssets(request, response, method, path, url.searchParams)) return true;
        if (await handleHooks(request, response, method, path)) return true;
        if (await handleRelay(request, response, method, path)) return true;
        if (leavePages !== undefined && (await leavePages.route(request, response, method, path))) return true;
        if (handleMediaLinks !== undefined && (await handleMediaLinks(response, method, path))) return true;
        if (method === 'GET' && path === '/assets/logo.svg') {
            response.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
            response.end(LOGO_SVG);
            return true;
        }
        const privacy = settings.current.privacy;
        if (method === 'GET' && path === '/privacy' && privacy !== undefined) {
            // In English, as its words are; readable signed out, since a sign-in provider links to it
            const name = settings.current.name;
            const look: PageLook = { language: 'en', mode: 'system' };
            const data = { '$.data.privacy': { name, values: { brand: name, operator: privacy.operator, email: privacy.email } } };
            sendAppPage(request, response, appPage({ look, title: `Privacy - ${name}`, page: 'magnetic-privacy', runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`, pageBundle, app: await seedPages.document('magnetic-privacy', { blueprint: wantsDefault(request) }), data, ...(await pageEdit(request, 'magnetic-privacy')) }));
            return true;
        }
        if (method === 'GET' && path === '/signin') {
            const next = safeNext(url.searchParams.get('next'));
            if ((await signedIn(request)) !== undefined) redirect(response, next);
            else sendAppPage(request, response, await signInPageOf(request, next));
            return true;
        }
        if (method === 'POST' && path === '/signin/dev') {
            const form = await readForm(request);
            const name = form.get('user');
            if (name === null || !devUsers.includes(name) || fromNetwork(request)) {
                signInReport('dev', 'refused');
                throw new HttpError(403, 'Not a development user of this server', 'forbidden');
            }
            const profile = options.devProfiles?.[name];
            const user = await accounts.signIn({ provider: 'dev', subject: name }, profile === undefined ? { name } : { name: profile.name, ...(profile.email !== undefined && { email: profile.email, emailVerified: true }) });
            await rules.signedIn({ id: user.id, emailVerified: profile?.email !== undefined }, { provider: 'dev', ...(request.socket.remoteAddress !== undefined && { ip: request.socket.remoteAddress }) });
            redirect(response, safeNext(form.get('next')), cookie(await sessions.start(user.id), SESSION_DAYS * 24 * 60 * 60));
            signInReport('dev', 'signed-in');
            return true;
        }
        const pendingCookie = (key: string, maxAge: number): string => httpOnlyCookie(SIGN_IN_COOKIE, key, { maxAge, secure: secureHere, path: '/auth' });
        /**
         * After a provider's sign-in was checked: the org's rules (a refusal is a `SignInError`), the account, the audit
         * log, and the session
         */
        const completeSignIn = async (request: IncomingMessage, response: ServerResponse, identity: Identity, profile: Profile, next: string, orgId: string | undefined): Promise<void> => {
            const refusal = await rules.refusal(profile.email, orgId);
            if (refusal !== undefined) throw new SignInError(refusal);
            const user = await accounts.signIn(identity, profile, orgId);
            await rules.signedIn({ id: user.id, ...(profile.email !== undefined && { email: profile.email }), emailVerified: profile.emailVerified === true }, { provider: identity.provider, ...(orgId !== undefined && { orgId }), ...(request.socket.remoteAddress !== undefined && { ip: request.socket.remoteAddress }) });
            redirect(response, next, [pendingCookie('', 0), cookie(await sessions.start(user.id), SESSION_DAYS * 24 * 60 * 60)]);
        };
        if (method === 'GET' && path === '/settings/device') {
            // Sign in another device: a link that signs in as this person once, within ten minutes, at the address
            // other devices reach (the network listener's, when there is one)
            const who = await signedIn(request);
            if (who === undefined) {
                redirect(response, `/signin?next=${encodeURIComponent('/settings/device')}`);
                return true;
            }
            const look = await lookOf(request, who.user.id);
            const t = textsOf(look.language);
            const link = `${networkOrigin ?? publicOrigin ?? origin}/signin/link/${await deviceLinks.make(who.user.id)}`;
            sendAppPage(request, response, await linkPageOf(request, look, t['home.device'], fill(t['device.text'], { link, minutes: String(DEVICE_LINK_MINUTES) })));
            return true;
        }
        const deviceLink = /^\/signin\/link\/([A-Za-z0-9_-]{43})$/.exec(path);
        if (method === 'GET' && deviceLink !== null) {
            // Opening the link only asks to confirm, so a preview of it signs nobody in
            const token = deviceLink[1] as string;
            const userId = await deviceLinks.peek(token);
            const user = userId === undefined ? undefined : await accounts.user(userId);
            if (user === undefined) sendAppPage(request, response, await signInPageOf(request, '/', textsOf(languageOf(request.headers['accept-language']))['signin.linkUsed']), 404);
            else sendAppPage(request, response, await signInPageOf(request, '/', undefined, { id: token, label: fill(textsOf(languageOf(request.headers['accept-language']))['signin.linkAs'], { name: user.name }), post: '/signin/link' }));
            return true;
        }
        if (method === 'POST' && path === '/signin/link') {
            const form = await readForm(request);
            const userId = await deviceLinks.use(form.get('token') ?? undefined);
            if (userId === undefined) {
                signInReport('link', 'link-used');
                const used = textsOf(languageOf(request.headers['accept-language']))['signin.linkUsed'];
                if (wantsJson(request)) sendJson(response, 400, { message: used });
                else sendAppPage(request, response, await signInPageOf(request, '/', used), 400);
                return true;
            }
            signInReport('link', 'signed-in');
            options.report.info('Signed in with a link from another device', { userId, network: fromNetwork(request) });
            redirect(response, safeNext(form.get('next')), cookie(await sessions.start(userId), SESSION_DAYS * 24 * 60 * 60));
            return true;
        }
        if (method === 'GET' && path === '/signin/sso' && !fromNetwork(request)) {
            // "Sign in with your email": the org that verified the email's domain, through its own provider
            const next = safeNext(url.searchParams.get('next'));
            const email = (url.searchParams.get('email') ?? '').trim().slice(0, 320);
            const orgId = await domains.orgOfEmail(email);
            const samlProvider = orgId === undefined ? undefined : await saml.provider(orgId);
            if (orgId !== undefined && samlProvider !== undefined) {
                const started = await samlSignIn.start(orgId, samlProvider, next);
                redirect(response, started.url, pendingCookie(started.key, 10 * 60));
                signInReport('saml', 'started');
                return true;
            }
            const provider = orgId === undefined ? undefined : await sso.provider(orgId);
            if (provider === undefined && options.mailer !== undefined) {
                // Any other address: a one-time sign-in link by email, to the account that has it verified. The page says
                // the same whether or not there is one (docs/design/magnetic-orgs-and-invites.md)
                const language = languageOf(request.headers['accept-language']);
                const t = textsOf(language);
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    sendAppPage(request, response, await signInPageOf(request, next, t['signin.emailInvalid']), 400);
                    return true;
                }
                signInReport('email', await mailSignInLink(email, language));
                sendAppPage(request, response, await signInPageOf(request, next, undefined, undefined, fill(t['signin.emailSent'], { email, minutes: String(DEVICE_LINK_MINUTES) })));
                return true;
            }
            if (orgId === undefined || provider === undefined) {
                signInReport('sso', 'no-org');
                sendAppPage(request, response, await signInPageOf(request, next, NO_ORG_SIGN_IN), 404);
                return true;
            }
            let started;
            try {
                started = await signIn.startWith(provider, next, orgId);
            } catch (error) {
                options.report.info('Org sign-in could not start', { orgId, error: error instanceof Error ? error.message : String(error) });
                signInReport('sso', 'unreachable');
                sendAppPage(request, response, await signInPageOf(request, next, 'Your organisation\'s sign-in could not be reached. Please try again in a moment.'), 502);
                return true;
            }
            redirect(response, started.url, pendingCookie(started.key, 10 * 60));
            signInReport('sso', 'started');
            return true;
        }
        const samlAnswer = method === 'POST' ? SAML_ROUTE.exec(path) : null;
        const samlFinish = method === 'GET' ? SAML_FINISH.exec(path) : null;
        if (samlAnswer !== null || samlFinish !== null) {
            // An org's SAML provider posts its answer here from its own page; the browser then finishes the sign-in
            // with the cookie of the browser that started it, which a post from another site does not carry
            const orgId = (samlAnswer ?? samlFinish)?.[1] as string;
            try {
                if (samlAnswer !== null) {
                    const provider = await saml.provider(orgId);
                    if (provider === undefined) throw new SignInError(NO_ORG_SIGN_IN);
                    const requestId = await samlSignIn.answer(orgId, provider, (await readForm(request, MAX_SAML_FORM_BYTES)).get('SAMLResponse') ?? undefined);
                    redirect(response, `/auth/saml/${orgId}/finish?request=${encodeURIComponent(requestId)}`);
                    signInReport('saml', 'answered');
                    return true;
                }
                const done = await samlSignIn.finish(orgId, url.searchParams.get('request'), readCookie(request, SIGN_IN_COOKIE));
                await completeSignIn(request, response, { provider: samlIdentityProvider(orgId), subject: done.subject }, { ...done.profile, emailVerified: await rules.vouches(orgId, done.profile.email) }, done.next, orgId);
                signInReport('saml', 'signed-in');
            } catch (error) {
                if (!(error instanceof SignInError)) throw error;
                signInReport('saml', 'refused');
                options.report.info('Sign-in did not finish', { provider: 'saml', orgId, error: error.message, ...(error.detail !== undefined && { providerSaid: error.detail }) });
                // A refused answer is a post another site can make: it leaves the browser's sign-in as it was
                sendAppPage(request, response, await signInPageOf(request, '/', error.message), 400, ...(samlFinish !== null ? [pendingCookie('', 0)] : []));
            }
            return true;
        }
        const auth = /^\/auth\/([a-z][a-z0-9-]{0,31})(\/callback)?$/.exec(path);
        // An org's own provider comes back at /auth/sso/callback; its sign-in starts at /signin/sso
        if (method === 'GET' && auth !== null && (signIn.has(auth[1] as string) || (auth[1] === CUSTOM_PROVIDER && auth[2] !== undefined))) {
            const name = auth[1] as string;
            if (auth[2] === undefined) {
                let started;
                try {
                    started = await signIn.start(name, url.searchParams.get('next') ?? '/');
                } catch (error) {
                    options.report.info('Sign-in could not start', { provider: name, error: error instanceof Error ? error.message : String(error) });
                    signInReport(name, 'unreachable');
                    sendAppPage(request, response, await signInPageOf(request, safeNext(url.searchParams.get('next')), 'The sign-in provider could not be reached. Please try again in a moment.'), 502);
                    return true;
                }
                redirect(response, started.url, pendingCookie(started.key, 10 * 60));
                signInReport(name, 'started');
                return true;
            }
            try {
                const done = await signIn.finish(name, readCookie(request, SIGN_IN_COOKIE), url.search);
                // Through an org's own provider: its identities are the org's, and it vouches only for emails at its own verified domains
                const orgId = name === CUSTOM_PROVIDER ? done.tag : undefined;
                const identity = orgId === undefined ? done.identity : { provider: ssoIdentityProvider(orgId), subject: done.identity.subject };
                const profile = orgId === undefined ? done.profile : { ...done.profile, emailVerified: await rules.vouches(orgId, done.profile.email) };
                await completeSignIn(request, response, identity, profile, done.next, orgId);
                signInReport(name, 'signed-in');
            } catch (error) {
                if (!(error instanceof SignInError)) throw error;
                signInReport(name, 'refused');
                options.report.info('Sign-in did not finish', { provider: name, error: error.message, ...(error.detail !== undefined && { providerSaid: error.detail }) });
                sendAppPage(request, response, await signInPageOf(request, '/', error.message), 400, pendingCookie('', 0));
            }
            return true;
        }
        if (method === 'POST' && path === '/signout') {
            const token = readCookie(request, SESSION_COOKIE);
            if (token !== undefined) {
                await sessions.end(token);
                signInReport('session', 'signed-out');
                for (const close of [...(sessionSockets.get(sessionKeyOf(token)) ?? [])]) close('Signed out');
            }
            redirect(response, '/signin', cookie('', 0));
            return true;
        }
        if (method === 'GET' && path === '/') {
            const who = await signedIn(request);
            if (who === undefined) {
                redirect(response, '/signin');
                return true;
            }
            await homeRoute(request, response, who.user);
            return true;
        }
        if (method === 'GET' && path === '/assets/app-page.css') {
            sendAsset(response, 'text/css', APP_PAGE_CSS);
            return true;
        }
        if (method === 'GET' && path === '/assets/zoom.css') {
            sendAsset(response, 'text/css', ZOOM_CSS);
            return true;
        }
        if (method === 'GET' && path === '/assets/app-page.js') {
            sendAsset(response, 'text/javascript', APP_PAGE_JS);
            return true;
        }
        if (method === 'GET' && path === '/assets/editor-library.json') {
            if (request.headers['if-none-match'] === libraryFile.tag) {
                response.writeHead(304, { ...COMMON_HEADERS, ETag: libraryFile.tag, 'Cache-Control': 'no-cache' });
                response.end();
                return true;
            }
            response.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', ETag: libraryFile.tag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' });
            response.end(libraryFile.gzip);
            return true;
        }
        const editorPage = method === 'GET' ? EDITOR_PAGES.get(path) : undefined;
        if (editorPage !== undefined) {
            if ((await signedIn(request)) === undefined) throw new HttpError(401, 'Sign in first', 'unauthorized');
            // What an admin published, or the seed's when that does not load
            try {
                sendJson(response, 200, await seedPages.document(editorPage.name));
            } catch (error) {
                options.report.info('A published page of the editor did not load', { page: editorPage.name, error: error instanceof Error ? error.message : String(error) });
                sendJson(response, 200, await seedPages.document(editorPage.name, { blueprint: true }));
            }
            return true;
        }
        if (method === 'POST' && (path === '/editor' || path === '/editor/reset' || path === '/home' || path === '/home/reset')) {
            // The person's editor or Your apps: Edit opens their copy, made when they have none; Reset makes it Magnetic's again
            const who = await signedIn(request);
            if (who === undefined) throw new HttpError(401, 'Sign in first', 'unauthorized');
            const services = await workspaces.get(who.user.id);
            const pages = path.startsWith('/editor') ? editors : homes;
            const id = path.endsWith('/reset') ? await pages.reset(services, who.user.id) : await pages.id(services, who.user.id);
            sendJson(response, 200, { id });
            return true;
        }
        if (method === 'POST' && path === '/home/tab') {
            // The tab shown on Your apps, kept in the person's instance of the page so it opens there next time
            const who = await signedIn(request);
            if (who === undefined) throw new HttpError(401, 'Sign in first', 'unauthorized');
            const body = await readJsonBody(request, MAX_FORM_BYTES);
            const tab = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['tab'] : undefined;
            if (!isTabKey(tab)) throw new HttpError(400, 'Unknown tab', 'invalid_request');
            const services = await workspaces.get(who.user.id);
            await keepTab(services.instancesOf(who.user.id), HOME_APP_ID, tab);
            sendJson(response, 200, { tab });
            return true;
        }
        const answer = /^\/shares\/([A-Za-z0-9-]{1,64})\/(accept|reject)$/.exec(path);
        if (method === 'POST' && answer !== null) {
            // An app shared with the person, answered on Your apps: accepted, it joins their apps; rejected, it goes
            const who = await signedIn(request);
            if (who === undefined) throw new HttpError(401, 'Sign in first', 'unauthorized');
            const appId = answer[1] as string;
            if (answer[2] === 'accept') await shareAnswers.accept(who.user.id, appId);
            else await shareAnswers.reject(who.user.id, appId);
            sendJson(response, 200, { answered: answer[2] });
            return true;
        }
        if (method === 'POST' && path === '/settings/person') {
            // A change of the person's settings (docs/design/person-settings.md): the settings at `<person>/settings`,
            // and the persona in use, which is this device's and goes in its cookie only
            const who = await signedIn(request);
            if (who === undefined) throw new HttpError(401, 'Sign in first', 'unauthorized');
            const body = await readJsonBody(request, MAX_FORM_BYTES);
            const record = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
            let change = settingsChangeOf(record);
            if (change === undefined) throw new HttpError(400, 'Not a change of settings', 'invalid_request');
            await owners.ensure(who.user.id);
            let settings = await settingsOf(who.user.id);
            // One persona edited by value, as the Profile tab's form sends it: renamed or removed, the persona this
            // device uses follows it
            let asked = record['persona'];
            if (record['edit'] !== undefined) {
                if (change.personas !== undefined) throw new HttpError(400, 'Send personas or an edit, not both', 'invalid_request');
                const edit = personaEditOf(record['edit'], settings);
                if (typeof edit === 'string') throw new HttpError(400, edit, 'invalid_request');
                change = { ...change, personas: personaEditChange(edit) };
                if (asked === undefined && edit.was !== '' && edit.was !== edit.name && personaOf(request) === edit.was) asked = edit.name;
            }
            if (Object.keys(change).length > 0) {
                try {
                    settings = await personSettings.write(owners.of(who.user.id), change);
                } catch (error) {
                    if (error instanceof SettingsRefused) throw new HttpError(400, error.message, 'invalid_request');
                    throw error;
                }
            }
            if (asked !== undefined && asked !== null && asked !== '' && !(isPersonaName(asked) && Object.hasOwn(settings.personas, asked))) {
                throw new HttpError(400, 'No persona of that name', 'invalid_request');
            }
            const persona = asked === undefined ? personaOf(request) : isPersonaName(asked) ? asked : undefined;
            const look = lookOfSettings(settingsInUse(settings, persona), request.headers['accept-language']);
            response.writeHead(200, {
                ...COMMON_HEADERS,
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                ...(asked !== undefined && {
                    'Set-Cookie': httpOnlyCookie(PERSONA_COOKIE, persona ?? '', { maxAge: persona === undefined ? 0 : PERSONA_COOKIE_SECONDS, secure: secureHere })
                })
            });
            response.end(JSON.stringify({ ...look, persona: persona ?? '', personas: Object.keys(settings.personas) }));
            // The persona is this device's cookie: the person's open streams end, and each page opens its stream again
            // with the cookie it has now (another tab of this browser hears the switch; another device's is unchanged)
            if (asked !== undefined) for (const end of [...(settingsStreams.get(who.user.id) ?? [])]) end();
            return true;
        }
        if (method === 'GET' && path === '/settings/person/events') {
            // The settings in use on this device while a page is open: each change of them, from this page or another
            // page or device of the person, as the page's look and language (each page's logic applies them); it ends when
            // a page of the person switches the persona, and the page opens it again
            const who = await signedIn(request);
            if (who === undefined) throw new HttpError(401, 'Sign in first', 'unauthorized');
            const persona = personaOf(request);
            const accept = request.headers['accept-language'];
            await owners.ensure(who.user.id);
            response.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
            response.write(': open\n\n');
            const send = (settings: PersonSettings): void => {
                const look = lookOfSettings(settingsInUse(settings, persona), accept);
                response.write(`data: ${JSON.stringify({ ...look, persona: persona ?? '', personas: Object.keys(settings.personas) })}\n\n`);
            };
            // a namespace let go here ends the stream: the page opens it again and it is heard where it is ordered now
            const stop = await personSettings.listen(owners.of(who.user.id), send, () => response.end()).catch(() => undefined);
            if (stop === undefined) {
                response.end();
                return true;
            }
            // the settings now, so a page that opens the stream again (another tab switched the persona) is in step
            send(await personSettings.read(owners.of(who.user.id)));
            const beat = setInterval(() => response.write(': beat\n\n'), 25_000);
            const streams = settingsStreams.get(who.user.id) ?? new Set<() => void>();
            const end = (): void => {
                response.end();
            };
            streams.add(end);
            settingsStreams.set(who.user.id, streams);
            response.on('close', () => {
                clearInterval(beat);
                stop();
                streams.delete(end);
                if (streams.size === 0) settingsStreams.delete(who.user.id);
            });
            return true;
        }
        if (method === 'POST' && path === '/new') {
            const who = await signedIn(request);
            if (who === undefined) throw new HttpError(401, 'Sign in first', 'unauthorized');
            const json = (request.headers.accept ?? '').includes('application/json');
            const typed = (await readForm(request)).get('name') ?? '';
            const services = await workspaces.get(who.user.id);
            const name = appNameOf(typed);
            const create = toolsOf(services).find((tool) => tool.name === 'ui_app_create');
            const outcome = name === undefined || create === undefined ? undefined : await create.run({ name, app: { layout: STARTER_APP_LAYOUT }, home: starterScreen(true) });
            const created = outcome?.body as { id?: unknown; message?: unknown } | undefined;
            if (outcome === undefined || outcome.isError || typeof created?.id !== 'string') {
                const why = name === undefined ? 'Give the app a name that starts with a letter.' : typeof created?.message === 'string' ? created.message : 'The app could not be made.';
                if (json) sendJson(response, 400, { message: why });
                else redirect(response, '/');
                return true;
            }
            if (json) sendJson(response, 201, { id: created.id });
            else redirect(response, `/edit/${encodeURIComponent(created.id)}`);
            return true;
        }
        // An app of the person's own opens with the editor hidden; any other falls through to the app page of the host
        // `/screens/<name>` after either is the screen the page opens on (docs/design/magnetic-zoom.md); the page reads it
        const own = method === 'GET' ? /^\/apps\/([^/]+)(\/screens\/[a-z][a-z0-9-]*)?$/.exec(path) : null;
        if (own !== null && (await ownAppPage(request, response, decodeURIComponent(own[1] as string)))) return true;
        // Anyone else's app page is the host's, which takes the screen as `?screen=`
        if (own !== null && own[2] !== undefined) {
            redirect(response, `/apps/${encodeURIComponent(decodeURIComponent(own[1] as string))}?screen=${own[2].slice('/screens/'.length)}`);
            return true;
        }
        const edit = /^\/edit\/([^/]+)(?:\/screens\/[a-z][a-z0-9-]*|(\/events|\/turns|\/stop|\/share|\/share\/org|\/share\/[^/]+\/revoke|\/source|\/nodes|\/components|\/trace|\/screens|\/connections|\/shared-data|\/feedback|\/budget|\/views\/[a-z]+|\/mounts|\/mounts\/order|\/mounts\/m[0-9a-f]{8}\/remove|\/branches|\/branches\/[0-9a-fA-F-]{36}\/revoke))?$/.exec(path);
        if (edit !== null) {
            await editRoute(request, response, method, decodeURIComponent(edit[1] as string), edit[2]);
            return true;
        }
        if (await handleScim(request, response, method, path, url.searchParams)) return true;
        const board = /^\/orgs(?:\/(me|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/.exec(path);
        if (board !== null && method === 'GET') {
            await appsBoardRoute(request, response, board[1]);
            return true;
        }
        if (await handleOrgRoute(request, response, method, path)) return true;
        if (await handleOrgSettings(request, response, method, path, url.searchParams)) return true;
        if (await handleInvite(request, response, method, path)) return true;
        if (await handleConnections(request, response, method, path)) return true;
        if (await handleData(request, response, method, path)) return true;
        if (await handleNotices(request, response, method, path)) return true;
        if (await handleRequests(request, response, method, path)) return true;
        if (await handleAgent(request, response, method, path)) return true;
        if (await handleAdmin(request, response, method, path, url.searchParams)) return true;
        if (await handleBilling(request, response, method, path, url.searchParams)) return true;
        if (await handleGrants(request, response, method, path, url.searchParams)) return true;
        if (method === 'GET' && path === '/search') {
            const who = await signedIn(request);
            if (who === undefined) throw new HttpError(401, 'Sign in first', 'unauthorized');
            const query = (new URL(request.url ?? '/', 'http://localhost').searchParams.get('q') ?? '').slice(0, 500);
            sendJson(response, 200, { apps: search === undefined ? [] : await search.apps(who.user.id, query), semantic: search !== undefined });
            return true;
        }
        if (market !== undefined && (path === '/market' || path.startsWith('/market/')) && (await market.handle(request, response, url))) return true;
        const link = /^\/s\/([A-Za-z0-9_-]{1,64})(\/remix)?$/.exec(path);
        if (link !== null && (method === 'GET' ? link[2] === undefined : method === 'POST' && link[2] !== undefined)) {
            await linkRoute(request, response, method, link[1] as string, link[2] !== undefined);
            return true;
        }
        return false;
    }

    /**
     * The page of an app the person may edit: the editor (`editing`), which syncs with the test run's instance or the
     * org's team defaults, or the running app (Magnetic's page `magnetic-run`), which syncs with the person's own. The
     * app runs beside the page's app (`live`), whose logic shows it, hears it and asks of it; the zoom chords it takes
     * from the app come to that logic as `message.hostKey`
     */
    async function livePage(
        request: IncomingMessage,
        services: StateUiServices,
        app: NonNullable<Awaited<ReturnType<StateUiServices['instanceViews']['find']>>>,
        editing: boolean,
        look: PageLook,
        /**
         * The person whose instance the app alone syncs with: the signed-in person, the owner's own in their own
         * workspace. The editor syncs with the test run's (docs/design/stateui-test-runs.md)
         */
        person: string,
        /** The app's workspace, whose connections' direct endpoints the page gets */
        workspaceId: string,
        models: readonly string[] = agentModels,
        workspace?: string,
        org?: string,
        /** The editor's "Team defaults" mode of an org's app: the page runs the org's defaults (docs/design/instance-layers-and-history.md) */
        defaults = false
    ): Promise<{ readonly html: string; readonly connect: string[] }> {
        // The running app speaks the person's language when the app holds it, else the one their browser asks for of
        // those the app holds; the editor keeps the person's language
        const languages = appLanguages(app.body);
        const locale = editing || languages.includes(look.language) ? undefined : matchLanguage(request.headers['accept-language'], languages);
        // the page reads and uploads the stream records of the instance it syncs with: the test run's in the editor
        const instancePerson = editing ? undefined : person;
        const streams = services.mediaEdge;
        const reader = org === undefined ? undefined : { subject: await owners.nameOf(person) };
        const grant = await pathTokens.issue(services.instanceViews.owner, streams.addressOf(app.id, instancePerson), reader);
        // The direct endpoints of the workspace's connections, which the browser calls itself; none where the org turned connections off
        const direct = (await connectionsAllowed(workspaceId)) ? directConnections(await connections.list(workspaceId), person) : [];
        const live: AppPageLive = {
            appId: app.id,
            namespace: defaults ? services.instanceViews.defaultsNamespace(app) : editing ? services.instanceViews.namespace(app) : services.instanceViews.namespace(app, person),
            ...(editing && { run: defaults ? 'defaults' : 'test' }),
            paths: streams.pathsOf(app.id, instancePerson),
            grant,
            ...(chunk3d !== undefined && { chunk3d: chunk3d.hash }),
            ...(locale !== undefined && { locale }),
            hostKeys: [ZOOM_KEYS.in, ZOOM_KEYS.out],
            ...(!defaults && { me: await runtimeMe(person, services.instanceViews.owner) }),
            ...(direct.length > 0 && { connections: direct })
        };
        const connect = directOrigins(direct);
        const brand = settings.current.name;
        const address = new URL(request.url ?? '/', 'http://localhost');
        const page = { look, title: `${app.name} · ${brand}`, runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`, pageBundle, live, zoom: true, whole: true };
        if (!editing) {
            const screen = /\/screens\/([a-z][a-z0-9-]*)$/.exec(address.pathname)?.[1] ?? '';
            const data = { '$.data.run.appName': app.name, '$.data.run.screen': screen, '$.data.run.query': address.search, '$.data.run.appId': app.id };
            return { html: appPage({ ...page, page: RUN_PAGE, app: await seedPages.document(RUN_PAGE, { blueprint: wantsDefault(request) }), data }), connect };
        }
        // The person's own editor, else Magnetic's, with a notice; `?editor=default` asks for what an admin published,
        // `?editor=code` for the seed's
        const t = textsOf(look.language);
        const which = address.searchParams.get('editor');
        let editor: { readonly id?: string; readonly document: Record<string, unknown>; readonly icons: Record<string, string> };
        let fallback = which === 'default' || which === 'code';
        if (fallback) editor = await seedPages.document(EDITOR_APP, { blueprint: which === 'code' });
        else {
            try {
                editor = await editors.document(await workspaces.get(person), person);
            } catch (error) {
                options.report.info('A person\'s editor did not load', { error: error instanceof Error ? error.message : String(error) });
                editor = await seedPages.document(EDITOR_APP);
                fallback = true;
            }
        }
        const blank = isBlankApp(app.body);
        const personas = Object.keys((await settingsOf(person)).personas);
        const data = {
            [EDITOR_INPUTS.appId]: app.id,
            [EDITOR_INPUTS.appName]: app.name,
            [EDITOR_INPUTS.workspaceName]: workspace ?? t['shell.ownWorkspace'],
            [EDITOR_INPUTS.boardUrl]: `/orgs/${org === undefined ? 'me' : encodeURIComponent(org)}?app=${encodeURIComponent(app.id)}`,
            [EDITOR_INPUTS.pageLanguage]: look.language,
            [EDITOR_INPUTS.editorId]: editor.id ?? '',
            [EDITOR_INPUTS.notice]: fallback ? fill(t['editor.fallback'], { brand }) : '',
            [EDITOR_INPUTS.blank]: blank,
            [EDITOR_INPUTS.themesApp]: app.id,
            [EDITOR_INPUTS.teamDefaults]: defaults,
            [EDITOR_INPUTS.models]: Object.fromEntries(models.map((id) => [id, { _label: agent.models.find((model) => model.id === id)?.label ?? id }])),
            [EDITOR_INPUTS.personas]: Object.fromEntries([['-', { _label: t['prefs.basePersona'] }], ...personas.map((name) => [name, { _label: name }])])
        };
        const pages = Object.fromEntries([...EDITOR_PAGES].map(([url, contract]) => [contract.name, { url, title: t[PAGE_TITLES[contract.name] ?? 'editor.title'] }]));
        return { html: appPage({ ...page, page: EDITOR_APP, app: { document: editor.document, icons: editor.icons }, data, pages }), connect };
    }

    /** `GET /apps/<appId>` of an app the person owns: the app, with the editor a key chord away. False for any other */
    async function ownAppPage(request: IncomingMessage, response: ServerResponse, appId: string): Promise<boolean> {
        const who = await signedIn(request);
        if (who === undefined) return false;
        const place = await reach(who.user.id, appId);
        // An org app the person may only use or view is served as any shared app is, by the tenant
        if (place === undefined || !allows(place.permission, 'edit')) return false;
        const { services, app } = place;
        const live = await livePage(request, services, app, false, await lookOf(request, who.user.id), who.user.id, place.workspaceId, await modelsFor(place.orgId), await workspaceNameOf(place), place.orgId);
        sendAppPage(request, response, live.html, 200, undefined, live.connect);
        return true;
    }

    /** The editor of one app: the page, its event stream, a new turn, and stop */
    async function editRoute(request: IncomingMessage, response: ServerResponse, method: string, appId: string, what: string | undefined): Promise<void> {
        const who = await signedIn(request);
        if (who === undefined) {
            if (what === undefined && method === 'GET') redirect(response, `/signin?next=${encodeURIComponent(safeNext(request.url))}`);
            else sendJson(response, 401, { message: 'Sign in first.' });
            return;
        }
        const place = await reach(who.user.id, appId);
        if (place === undefined) throw new HttpError(404, 'No app with this id', 'not_found');
        // Only people who may edit an app open its editor; the others are sent to the app
        if (!allows(place.permission, 'edit')) {
            if (what === undefined && method === 'GET') redirect(response, `/apps/${encodeURIComponent(appId)}`);
            else sendJson(response, 403, { message: 'Your access to this app does not include changing it.' });
            return;
        }
        const { services, app, workspaceId } = place;
        const userId = who.user.id;
        // The Mounts sheet: the person's own instance of the app and the branches others shared that they mount over it
        if (what !== undefined && (await handleMounts(request, response, method, what, { services, app, userId, ...(place.orgId !== undefined && { orgId: place.orgId }) }))) return;
        if (what === undefined && method === 'GET') {
            // An org's app opens over the org's team defaults when asked (`?defaults=1`)
            const defaults = place.orgId !== undefined && defaultsRun(request);
            const live = await livePage(request, services, app, true, await lookOf(request, who.user.id), who.user.id, workspaceId, await modelsFor(place.orgId), await workspaceNameOf(place), place.orgId, defaults);
            sendAppPage(request, response, live.html, 200, undefined, live.connect);
            return;
        }
        if (what === '/events' && method === 'GET') {
            response.writeHead(200, { ...COMMON_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
            response.write(': open\n\n');
            const key = sessionKeyOf(who.token);
            const release = workspaces.retain(workspaceId);
            const open = sessionSockets.get(key) ?? new Set();
            const close = (): void => {
                response.end();
            };
            open.add(close);
            sessionSockets.set(key, open);
            const stopListening = await agent.subscribe(userId, appId, (event) => response.write(`data: ${JSON.stringify(event)}\n\n`), workspaceId);
            const beat = setInterval(() => response.write(': beat\n\n'), 25_000);
            response.on('close', () => {
                clearInterval(beat);
                stopListening();
                release();
                open.delete(close);
                if (open.size === 0) sessionSockets.delete(key);
            });
            return;
        }
        if (what === '/turns' && method === 'POST') {
            const body = await readJsonBody(request, MAX_TURN_BYTES);
            const fields = (typeof body === 'object' && body !== null ? body : {}) as { text?: unknown; context?: unknown; model?: unknown; focus?: unknown; translating?: unknown };
            const text = typeof fields.text === 'string' ? fields.text.trim() : '';
            if (text === '' || text.length > MAX_REQUEST_CHARS) {
                sendJson(response, 400, { message: `Write a request of up to ${MAX_REQUEST_CHARS} characters.` });
                return;
            }
            const context = Array.isArray(fields.context) ? fields.context.filter((name): name is ContextToggle => (CONTEXT_TOGGLES as readonly unknown[]).includes(name)) : [];
            const focus = Array.isArray(fields.focus) ? fields.focus.filter((entry): entry is string => typeof entry === 'string' && FOCUS_PATH.test(entry)).slice(0, MAX_FOCUS) : [];
            // The language the person translates into in the Locale view, told to the agent with the locale toggle
            const translating = typeof fields.translating === 'string' && isLanguageCode(fields.translating) ? fields.translating : undefined;
            if (fields.model !== undefined && (typeof fields.model !== 'string' || !agentModels.includes(fields.model))) {
                sendJson(response, 400, { message: 'Choose one of the models offered.' });
                return;
            }
            // An org may narrow the models its people pick; a turn that names none takes the first it allows
            const allowed = await modelsFor(place.orgId);
            const model = typeof fields.model === 'string' ? fields.model : allowed.includes(agentModels[0] as string) ? undefined : allowed[0];
            if ((model !== undefined && !allowed.includes(model)) || allowed.length === 0) {
                sendJson(response, 409, { message: `Your org does not allow this model. Choose one of: ${allowed.join(', ')}.` });
                return;
            }
            const started = await agent.start(userId, { id: appId, name: app.name, workspaceId }, text, context, model, focus, await webFor(place.orgId), translating === undefined ? {} : { translating });
            if ('refused' in started) sendJson(response, 409, { message: started.refused });
            else sendJson(response, 202, { ok: true });
            return;
        }
        if (what === '/budget' && method === 'GET') {
            // The agent use that pays for this app's turns, for the line above the chat bar, and why they may not ask now:
            // their own credit in their own workspace, the org's monthly budget in an org's
            const refusal = await agent.refusal(userId, { id: appId, name: app.name, workspaceId });
            const org = await orgs.byWorkspace(workspaceId);
            if (org === undefined) {
                const spent = await budgets.spent(userId);
                sendJson(response, 200, { used: spent.own, total: spent.credit, ...(refusal !== undefined && { refusal }) });
            } else {
                const limit = (await policies.get(org.id)).monthlyBudget;
                sendJson(response, 200, { used: await budgets.workspaceSpent(workspaceId), ...(limit !== undefined && { total: limit }), ...(refusal !== undefined && { refusal }) });
            }
            return;
        }
        if (what === '/stop' && method === 'POST') {
            sendJson(response, 200, { stopped: agent.stop(userId) });
            return;
        }
        if (what?.startsWith('/share') === true && !allows(place.permission, 'manage')) {
            sendJson(response, 403, { message: 'Only people who manage the app can share it.' });
            return;
        }
        if (what === '/share' && method === 'GET') {
            const links = (await grants.forApp(workspaceId, appId)).map((grant) => ({ id: grant.id, right: grant.right, url: linkOf(grant), members: Object.keys(grant.members).length, revoked: grant.revokedAt !== undefined, createdAt: grant.createdAt }));
            // org public: whether everyone in the app's org may open and use it
            const org = place.orgId === undefined ? null : { open: (await access.list(userId, workspaceId, appId)).openToOrg };
            sendJson(response, 200, { grants: links, org });
            return;
        }
        if (what === '/share/org' && method === 'POST') {
            const body = await readJsonBody(request, MAX_FORM_BYTES);
            const open = typeof body === 'object' && body !== null ? (body as { open?: unknown }).open : undefined;
            if (place.orgId === undefined || typeof open !== 'boolean') {
                sendJson(response, 400, { message: place.orgId === undefined ? 'Only an app in an org can be open to the org.' : 'Say whether the app is open to the org.' });
                return;
            }
            await access.setOpenToOrg(userId, workspaceId, appId, open);
            sendJson(response, 200, { open });
            return;
        }
        if (what === '/share' && method === 'POST') {
            const body = await readJsonBody(request, MAX_FORM_BYTES);
            const right = (typeof body === 'object' && body !== null ? (body as { right?: unknown }).right : undefined) as GrantRight;
            if (!GRANT_RIGHTS.includes(right)) {
                sendJson(response, 400, { message: `Choose what the link gives: ${GRANT_RIGHTS.join(', ')}.` });
                return;
            }
            if (!isMadeAppId(appId)) {
                // The starter apps have the same id in every workspace, so a link to one would open the person's own
                sendJson(response, 409, { message: 'Everyone starts with this app already. Ask the agent to make an app of your own from it, and share that.' });
                return;
            }
            const grant = await grants.create(workspaceId, { id: appId, name: app.name }, right, userId);
            sendJson(response, 201, { id: grant.id, right: grant.right, url: linkOf(grant) });
            return;
        }
        if (what === '/connections' && method === 'GET') {
            // The editor's Connections panel: the workspace's connections and endpoints, never a secret; Manage for
            // those who manage them (the person's own workspace, or an org's admins and owners)
            const role = place.orgId === undefined ? undefined : await orgs.role(place.orgId, userId);
            const manages = place.orgId === undefined || role === 'owner' || role === 'admin';
            sendJson(response, 200, {
                off: !(await connectionsAllowed(workspaceId)),
                manage: manages ? `/settings/connections?w=${encodeURIComponent(workspaceId)}` : null,
                connections: (await connections.list(workspaceId)).map((connection) => ({
                    name: connection.name,
                    host: new URL(connection.baseUrl).host,
                    endpoints: connection.endpoints.map((endpoint) => ({ name: endpoint.name, method: endpoint.method, path: endpoint.path, params: paramsOf(endpoint) }))
                }))
            });
            return;
        }
        if (what === '/shared-data' && method === 'GET') {
            // The editor's Shared data panel: the datasets other owners shared with the app's workspace, read only;
            // Manage data for those who manage the workspace
            const role = place.orgId === undefined ? undefined : await orgs.role(place.orgId, userId);
            const manages = place.orgId === undefined || role === 'owner' || role === 'admin';
            sendJson(response, 200, {
                manage: manages ? `/settings/data?w=${encodeURIComponent(workspaceId)}` : null,
                datasets: stateGrants === undefined ? [] : (await sharedWithWorkspace(stateGrants, stores.directory, (id) => workspaces.get(id), workspaceId)).map(({ owner, ownerName, dataset, fields }) => ({ owner, ownerName, dataset, fields }))
            });
            return;
        }
        if (what === '/feedback' && method === 'POST') {
            // The editor's bug button: a bug, a comment or a feature request, kept and emailed to whoever runs the
            // server (docs/design/magnetic-feedback.md)
            const body = (await readJsonBody(request, MAX_FORM_BYTES)) as { kind?: unknown; text?: unknown; context?: unknown } | undefined;
            const kind = FEEDBACK_KINDS.find((item) => item === body?.kind);
            const text = typeof body?.text === 'string' ? body.text.trim() : '';
            if (kind === undefined || text === '' || text.length > MAX_FEEDBACK_LENGTH) {
                sendJson(response, 400, { message: `Say what happened, in up to ${MAX_FEEDBACK_LENGTH} characters.` });
                return;
            }
            if ((await feedback.sentLastHour(userId)) >= FEEDBACK_PER_HOUR) {
                sendJson(response, 429, { message: 'You have sent a lot in the last hour. Try again later.' });
                return;
            }
            const raw = body?.context !== null && typeof body?.context === 'object' ? (body.context as Record<string, unknown>) : {};
            const context = Object.fromEntries(['size', 'screen', 'language'].filter((key) => typeof raw[key] === 'string').map((key) => [key, String(raw[key]).slice(0, 80)]));
            const userAgent = request.headers['user-agent'];
            await feedback.add({ userId, kind, text, workspaceId, appId, appName: app.name, context, ...(userAgent !== undefined && { userAgent }) });
            const privacy = settings.current.privacy;
            if (options.mailer?.feedback !== undefined && privacy !== undefined) {
                const email = who.user.email;
                options.mailer
                    .feedback({ to: privacy.email, kind, text, fromName: who.user.name, ...(email !== undefined && { fromEmail: email }), appName: app.name, context: { ...context, app: appId, ...(userAgent !== undefined && { browser: userAgent.slice(0, 200) }) } })
                    .catch((error: unknown) => options.report.info('feedback email failed', { error: error instanceof Error ? error.message : String(error) }));
            }
            sendJson(response, 200, { sent: true });
            return;
        }
        const view = what === undefined ? null : /^\/views\/([a-z]+)$/.exec(what);
        if (view !== null) {
            const role = place.orgId === undefined ? undefined : await orgs.role(place.orgId, userId);
            const manages = place.orgId === undefined || role === 'owner' || role === 'admin';
            if (await handleViews(request, response, method, view[1] as string, { services, app, workspaceId, user: who.user, manages })) return;
        }
        if (what !== undefined && INSPECT_ROUTES.has(what)) {
            await inspectRoute(request, response, method, services, app, what);
            return;
        }
        const revoke = what === undefined ? null : /^\/share\/([^/]+)\/revoke$/.exec(what);
        if (revoke !== null && method === 'POST') {
            const grant = await grants.revoke(workspaceId, decodeURIComponent(revoke[1] as string));
            if (grant === undefined || grant.appId !== appId) {
                sendJson(response, 404, { message: 'No such link.' });
                return;
            }
            await closeRevoked(grant);
            sendJson(response, 200, { revoked: true });
            return;
        }
        throw new HttpError(405, 'Not allowed', 'method_not_allowed');
    }

    /**
     * The app's data bindings with the datasets and models they name, read through the person's own parts: what a
     * scope offers to link to, which the assembled document does not hold. A part they do not hold is left out
     */
    async function scopePartsOf(services: StateUiServices, app: AppPart): Promise<ScopeParts> {
        return scopePartsFor(app.body as unknown as Record<string, unknown>, async (kind, name) => (await services.parts.findByName(kind, name))?.body);
    }

    /**
     * What the editor's inspector reads and writes of an app, each with the person's own tools: the app's source for the
     * reads the page computes itself (`/source`), one checked node write (`/nodes`), the component library
     * (`/components`), a part made a component of the owner's (`POST /components`, docs/design/make-component.md), the
     * latest logic runs of the server (`/trace`) and the changes to the screens (`POST /screens`)
     */
    async function inspectRoute(request: IncomingMessage, response: ServerResponse, method: string, services: StateUiServices, app: AppPart, what: string): Promise<void> {
        const tools = toolsOf(services);
        const url = new URL(request.url ?? '/', 'http://localhost');
        // The app's source for the editor's reads in the page (its `inspectSource` read): the part's revision and body, the
        // parts its bindings name, each dataset as its model only, and the parts the Code pane shows; the page computes the
        // rest from the document it holds
        if (what === '/source' && method === 'GET') {
            // An editor opened: the owner's usage index, which the first write waits for (a second with hundreds of
            // parts), is built now, while the person looks
            void services.parts.usage().catch(() => undefined);
            const parts = editorSourceParts(await scopePartsOf(services, app));
            const body = app.body as unknown as Record<string, unknown>;
            // The themes, modules and models the Code pane shows, each at its revision (editor-all-stateui.md 6x)
            const code = await editorCodeFor(body, codeModelsOf({ revision: app.revision, body, parts }), async (kind, name) => {
                const found = await services.parts.findByName(kind, name);
                return found === undefined ? undefined : { revision: found.revision, body: found.body };
            });
            sendJson(response, 200, { revision: app.revision, body: app.body, parts, code });
            return;
        }
        if (what === '/nodes' && method === 'POST') {
            const body = await readJsonBody(request, MAX_NODE_WRITE_BYTES);
            const operations = isRecord(body) && Array.isArray(body['operations']) ? body['operations'] : [];
            const trees = new Set(operations.map((operation) => (isRecord(operation) && typeof operation['path'] === 'string' ? treeOf(operation['path']) : undefined)));
            const tree = [...trees][0];
            if (operations.length === 0 || operations.length > MAX_NODE_OPERATIONS || trees.size !== 1 || tree === undefined) {
                sendJson(response, 400, { message: `Send 1 to ${MAX_NODE_OPERATIONS} operations, each with a node path of one screen ("$.screens.<name>…") or of the app node ("$.app…").` });
                return;
            }
            // The revision the person saw is part of the change: without it the write would land on a tree they have not read
            const expected = isRecord(body) ? body['revision'] : undefined;
            if (typeof expected !== 'number' || !Number.isInteger(expected)) {
                sendJson(response, 400, { message: REVISION_NEEDED });
                return;
            }
            if (operations.some(isUnsafeOperation)) {
                sendJson(response, 400, { message: 'A key or a name of a node cannot be "__proto__".' });
                return;
            }
            // A name is one node's in the whole app: the validator looks at one tree, logic finds a name on any screen
            if (operations.some((operation) => isRecord(operation) && typeof operation['path'] === 'string' && (operation['path'].endsWith('.@id') || JSON.stringify(operation['value'] ?? null).includes('"@id"')))) {
                const { document } = await services.instanceViews.message(app, 'attach');
                if (refusedClashes(response, document as Record<string, unknown>, operations)) return;
            }
            const write = tools.find((tool) => tool.name === 'ui_nodes_write');
            if (write === undefined) throw new HttpError(500, 'No node write tool', 'internal');
            const outcome = await write.run({ app: app.name, screen: tree, expectedRevision: expected, operations } as never);
            const result = (outcome.body ?? {}) as Record<string, unknown>;
            if (outcome.isError) sendJson(response, result['error'] === 'conflict' ? 409 : 400, { message: typeof result['message'] === 'string' ? result['message'] : 'The change was refused.', errors: result['errors'] ?? [] });
            else sendJson(response, 200, { revision: result['revision'], added: result['added'] });
            return;
        }
        // One change to the screens, through the same tools as the agent's: add (blank), copy, rename, delete, home, order
        // (every screen's name in the new order) or title (a screen's new title)
        if (what === '/screens' && method === 'POST') {
            const body = await readJsonBody(request, MAX_FORM_BYTES);
            const action = isRecord(body) && typeof body['action'] === 'string' ? body['action'] : '';
            const name = isRecord(body) && typeof body['name'] === 'string' ? body['name'] : '';
            const to = isRecord(body) && typeof body['to'] === 'string' ? body['to'] : '';
            const order = isRecord(body) && Array.isArray(body['order']) ? body['order'].filter((item): item is string => typeof item === 'string') : [];
            const title = isRecord(body) && typeof body['title'] === 'string' ? body['title'].trim() : '';
            const expectedRevision = isRecord(body) ? body['revision'] : undefined;
            if (typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision)) {
                sendJson(response, 400, { message: REVISION_NEEDED });
                return;
            }
            const call = async (tool: string, args: Record<string, unknown>): Promise<void> => {
                const found = tools.find((candidate) => candidate.name === tool);
                if (found === undefined) throw new HttpError(500, `No tool ${tool}`, 'internal');
                const outcome = await found.run({ ...args, expectedRevision } as never);
                const result = (outcome.body ?? {}) as Record<string, unknown>;
                if (outcome.isError) throw new HttpError(result['error'] === 'conflict' ? 409 : 400, typeof result['message'] === 'string' ? result['message'] : 'The change was refused.', 'invalid');
            };
            const { document } = await services.instanceViews.message(app, 'attach');
            const screens = isRecord((document as Record<string, unknown>)['screens']) ? ((document as Record<string, unknown>)['screens'] as Record<string, unknown>) : {};
            try {
                if (action === 'add') {
                    // An app made before the starter has an app node without a layout, which refuses a screen's grow
                    const appNode = (document as Record<string, unknown>)['app'];
                    const root = starterScreen(isRecord(appNode) && isRecord(appNode['layout']));
                    if (refusedClashes(response, document as Record<string, unknown>, [{ op: 'add', path: '$.screens', key: name, value: { root } }])) return;
                    await call('ui_screen_create', { app: app.name, name, root });
                } else if (action === 'copy') {
                    const from = screens[name];
                    if (!isRecord(from)) throw new HttpError(404, 'No such screen.', 'not_found');
                    // The copy's named parts get free names, as Rename gives, and its links and on targets follow them
                    const root = copiedTree(document as Record<string, unknown>, from['root']);
                    if (refusedClashes(response, document as Record<string, unknown>, [{ op: 'add', path: '$.screens', key: to, value: { root } }])) return;
                    await call('ui_screen_create', { app: app.name, name: to, ...(isRecord(from['params']) && { params: from['params'] }), root });
                } else if (action === 'rename') await call('ui_rename', { kind: 'screens', app: app.name, name, to });
                else if (action === 'delete') await call('ui_delete', { kind: 'screens', app: app.name, name });
                else if (action === 'home') await call('ui_app_configure', { name: app.name, start: name });
                else if (action === 'order') await call('ui_app_configure', { name: app.name, screens: order.map((screen) => ({ name: screen })) });
                else if (action === 'title') {
                    if (!isRecord(screens[name])) throw new HttpError(404, 'No such screen.', 'not_found');
                    if (title === '') throw new HttpError(400, 'A screen title is some text.', 'invalid');
                    await call('ui_app_configure', { name: app.name, screens: Object.keys(screens).map((screen) => (screen === name ? { name: screen, title } : { name: screen })) });
                } else throw new HttpError(400, 'Say add, copy, rename, delete, home, order or title.', 'invalid');
            } catch (error) {
                if (error instanceof HttpError) {
                    sendJson(response, error.status, { message: error.message });
                    return;
                }
                throw error;
            }
            const written = await services.parts.findById('apps', app.id).then((part) => part ?? app);
            const after = await services.instanceViews.message(written, 'attach');
            sendJson(response, 200, { revision: written.revision, ...screensOf(after.document as Record<string, unknown>) });
            return;
        }
        // A part made a component: the component written from the part as stored, then the part replaced by a node that
        // uses it, at the revision the person saw
        if (what === '/components' && method === 'POST') {
            const body = await readJsonBody(request, MAX_FORM_BYTES);
            const path = isRecord(body) && typeof body['path'] === 'string' ? body['path'] : '';
            const name = isRecord(body) && typeof body['name'] === 'string' ? body['name'].trim() : '';
            const expected = isRecord(body) ? body['revision'] : undefined;
            if (typeof expected !== 'number' || !Number.isInteger(expected)) {
                sendJson(response, 400, { message: REVISION_NEEDED });
                return;
            }
            const tree = treeOf(path);
            if (!makeable(path) || tree === undefined) {
                sendJson(response, 400, { message: 'Send the path of a part inside a screen or the app node; a root is not made a component.' });
                return;
            }
            if (app.revision !== expected) {
                sendJson(response, 409, { message: 'The app changed since; read it again.' });
                return;
            }
            const part = nodeAt(app.body as unknown as Record<string, unknown>, path);
            if (part === undefined) {
                sendJson(response, 400, { message: 'The part is not in the app as stored: it is inside a component of its own.' });
                return;
            }
            const made = makeComponent(name, part);
            const composedWrite = tools.find((tool) => tool.name === 'ui_composed_write');
            const write = tools.find((tool) => tool.name === 'ui_nodes_write');
            if (composedWrite === undefined || write === undefined) throw new HttpError(500, 'No component or node write tool', 'internal');
            const written = await composedWrite.run({ name, tree: made.tree, exposes: made.exposes } as never);
            if (written.isError) {
                const refused = (written.body ?? {}) as Record<string, unknown>;
                const message = refused['error'] === 'duplicate-name'
                    ? `You already have a component named "${name}": give another name.`
                    : refused['error'] === 'invalid-name'
                        ? `"${name}" cannot name a component: use lower-case letters, digits and dashes, and not the name of a library component.`
                        : typeof refused['message'] === 'string' ? refused['message'] : 'The component was refused.';
                sendJson(response, 400, { message, errors: refused['errors'] ?? [] });
                return;
            }
            const outcome = await write.run({ app: app.name, screen: tree, expectedRevision: expected, operations: [{ op: 'set', path, value: made.node }] } as never);
            const result = (outcome.body ?? {}) as Record<string, unknown>;
            if (outcome.isError) sendJson(response, result['error'] === 'conflict' ? 409 : 400, { message: typeof result['message'] === 'string' ? result['message'] : 'The change was refused.', errors: result['errors'] ?? [], component: name });
            else sendJson(response, 200, { revision: result['revision'], component: name });
            return;
        }
        if (what === '/components' && method === 'GET') {
            sendJson(response, 200, { categories: COMPONENT_CATEGORIES, components: library, layouts: LAYOUTS, icons: iconPaths(libraryIcons) });
            return;
        }
        if (what === '/trace' && method === 'GET') {
            sendJson(response, 200, await run(tools, 'ui_logic_trace', { app: app.name, limit: 20 }));
            return;
        }
        throw new HttpError(405, 'Not allowed', 'method_not_allowed');
    }

    /**
     * Answers 400 with SUI-NODE-ID-TWICE and true when the node operations give a name another node of the app has: every
     * route that writes nodes checks it, as the validator looks at one tree and logic finds a name on any screen
     */
    function refusedClashes(response: ServerResponse, document: Record<string, unknown>, operations: readonly unknown[]): boolean {
        const clashes = nameClashes(document, operations);
        if (clashes.length === 0) return false;
        const errors = clashes.map((clash) => ({
            code: 'SUI-NODE-ID-TWICE',
            severity: 'error',
            message: `The name "${clash.name}" at ${clash.path} is the name of another node of the app too, at ${clash.other}`,
            path: clash.path,
            statePath: clash.path
        }));
        sendJson(response, 400, { message: errors[0]!.message, errors });
        return true;
    }

    function pathTokenKeys(): GrantKeys {
        const memory = keys.available ? undefined : new MemoryGrantKeys();
        const permissions = stores.permissions;
        return {
            signing: (owner) => (memory === undefined ? keys.signing(owner) : memory.signing(owner)),
            keyOf: (kid) => (memory === undefined ? keys.find(kid) : memory.keyOf(kid)),
            revoked: (_owner, entries) => permissions.revokedAmong(entries)
        };
    }

    // one set of keys for the tokens the pages carry and the ones `/paths` checks
    const grantKeys = pathTokenKeys();
    const pathTokens = new PathTokens(grantKeys);
    const http = await startHttpServer({
        // the write tokens' socket is on the server's own origin
        upgrades: (request, socket, head) => writeTokens.upgrade(request, socket, head),
        host: options.host,
        port: options.port,
        runtimePort: options.runtimePort ?? (options.port === 0 ? 0 : options.port + 1),
        ...(options.network !== undefined && { network: options.network }),
        ...(runtimeOrigin !== undefined && publicOrigin !== undefined && { publicOrigins: { main: publicOrigin, runtime: runtimeOrigin } }),
        tenant,
        // A read of /paths with a grant and no cookie: the workspace of the owner the path names
        ownerTenant: async (owner) => {
            const workspaceId = owners.idOf(owner);
            if (workspaceId === undefined) return undefined;
            const services = await workspaces.get(workspaceId);
            return { useCases: services.useCases, hub: services.hub, liveViews: services.liveViews, instances: services.instanceViews, streams: services.mediaEdge };
        },
        // The tokens of /paths are signed with the owners' keys, so both servers of a host accept each other's (without a
        // secret key, with keys this server keeps in memory), and checked against the permission table
        grantKeys,
        // An org's SAML provider posts its answer from its own page
        crossOriginPost: (path) => SAML_ROUTE.test(path),
        routes: async (request, response) => {
            if (isReported('statenet.edge.http')) {
                // The route, never the query string, cookies or body
                const started = performance.now();
                const method = request.method ?? 'GET';
                const route = routeOf((request.url ?? '/').split('?')[0] as string);
                response.once('finish', () => report('statenet.edge.http', 'Answered a request', { method, route, status: response.statusCode, ms: msSince(started) }));
            }
            try {
                return await routes(request, response);
            } catch (error) {
                // A page asked for while its instance is still on another server (just after a restart): a page that
                // loads again in a moment, not a bare error
                if (!isInstanceBusy(error) || response.headersSent || request.method !== 'GET' || !/text\/html/.test(request.headers.accept ?? '')) throw error;
                options.report.info('A page waited for an instance on another server', { path: request.url?.split('?')[0] });
                // The seeded page `magnetic-busy` loads the same address again after three seconds; a page that cannot
                // be had either leaves the error as it was
                const look: PageLook = { language: languageOf(request.headers['accept-language']), mode: 'system' };
                let app: Awaited<ReturnType<typeof seedPages.document>>;
                try {
                    app = await seedPages.document('magnetic-busy', { blueprint: wantsDefault(request) });
                } catch {
                    throw error;
                }
                const data = { '$.data.busy': { again: safeNext(request.url), phase: 'waiting' } };
                response.setHeader('Retry-After', '3');
                sendAppPage(request, response, appPage({ look, title: `${BUSY_TITLES[look.language] ?? BUSY_TITLES.en} · Magnetic`, page: 'magnetic-busy', runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`, pageBundle, app, data }), 503);
                return true;
            }
        },
        // A page a browser opens that leads nowhere, is refused or fails: the seeded page `magnetic-error` in the person's
        // language, with the way back to Magnetic, in place of the error's JSON
        htmlError: async (request, response, status) => {
            const kind = errorKindOf(status);
            const look: PageLook = { language: languageOf(request.headers['accept-language']), mode: 'system' };
            const app = await seedPages.document(ERROR_PAGE, { blueprint: wantsDefault(request) });
            const title = `${ERROR_TITLES[kind][look.language] ?? ERROR_TITLES[kind].en} · Magnetic`;
            sendAppPage(request, response, appPage({ look, title, page: ERROR_PAGE, runtimeUrl: `${runtimeOriginOf(request)}/runtime/${runtime.hash}.html`, pageBundle, app, data: errorPageData(kind, safeNext(request.url)), ...(await pageEdit(request, ERROR_PAGE)) }), status);
            return true;
        },
        socketMessagesPerSecond: options.socketMessagesPerSecond ?? DEFAULT_SOCKET_MESSAGES_PER_SECOND,
        runtime,
        ...(chunk3d !== undefined && { chunk3d }),
        hostScript,
        report: options.report
    });
    runtimePort = http.runtimePort;
    origin = http.origin.replace('//0.0.0.0', '//127.0.0.1').replace('//[::]', '//[::1]');
    networkOrigin = http.networkOrigin;
    if (serverOrgs.length > 0) {
        await exclusive('server-orgs', () =>
            inviteServerAdmins(
                { orgs, policies, ...(options.mailer !== undefined && { mailer: options.mailer }), origin: publicOrigin ?? origin, inviterName: settings.current.name, report: (message, fields) => options.report.info(message, fields) },
                serverOrgs,
                options.admins ?? []
            )
        );
    }
    const sweep = setInterval(() => void workspaces.sweep(), 60_000);
    sweep.unref();
    // Revocations reach the datasets' authorities here within seconds, wherever they were made
    const readRevoked = (): void => void stateGrants?.refreshRevoked().catch((error: unknown) => options.report.info('Reading revocations failed', { error: error instanceof Error ? error.message : String(error) }));
    const revocations = setInterval(readRevoked, 5_000);
    revocations.unref();
    readRevoked();
    // Each org's retentionDays: its old chats, and the state of people no longer in it, go once an hour
    const retention = setInterval(() => void policies.applyRetention().catch((error: unknown) => options.report.info('Retention sweep failed', { error: error instanceof Error ? error.message : String(error) })), 3_600_000);
    retention.unref();
    // Each org's SAML metadata URL is read again once a day; a failed read keeps the last good copy
    const refreshSaml = (): void =>
        void saml
            .refreshDue()
            .then((done) => {
                if (done.read > 0) options.report.info('Read SAML metadata again', done);
            })
            .catch((error: unknown) => options.report.info('Reading SAML metadata again failed', { error: error instanceof Error ? error.message : String(error) }));
    const samlMetadata = setInterval(refreshSaml, 3_600_000);
    samlMetadata.unref();
    refreshSaml();
    options.report.info('Magnetic started', { origin, ...(networkOrigin !== undefined && { networkOrigin }), devUsers: devUsers.length, providers: signIn.providers.map((provider) => provider.name) });

    let stopped = false;
    return {
        origin,
        settings,
        ...(networkOrigin !== undefined && { networkOrigin }),
        stores,
        toolsOf,
        port: http.port,
        runtimePort: http.runtimePort,
        accounts,
        sessions,
        orgs,
        access,
        policies,
        domains,
        sso,
        saml,
        ...(search !== undefined && { search }),
        keys,
        ...(stateGrants !== undefined && { stateGrants }),
        workspaces,
        signIn,
        agent,
        budgets,
        connections,
        connectionTemplates,
        grants,
        ...(statenet !== undefined && { statenet }),
        writeTokens: { url: `${(publicOrigin ?? origin).replace(/^http/, 'ws')}${TOKEN_PATH}`, tokens: writeTokens.tokens },
        namespaceAt: authorityAt,
        owners,
        stop: async () => {
            if (stopped) return;
            stopped = true;
            clearInterval(sweep);
            clearInterval(hookSweep);
            await jobRunner.stop();
            await dataChangePurge?.stop();
            clearInterval(revocations);
            clearInterval(retention);
            clearInterval(samlMetadata);
            await agent.stopAll();
            await search?.stop();
            await http.close();
            // the tokens end first, so what their devices held is ordered here again and let go with the rest
            writeTokens.close();
            // what this server owns is saved and let go first, so another server takes it at once
            await statenet?.stop();
            await workspaces.close();
            if (local !== undefined) {
                await localChanges?.close();
                await local.stop();
            }
            try {
                // what the aggregate in this process holds in memory reaches the record before the server goes; a
                // record that will not take it fails the stop
                await localStorage?.flush();
            } finally {
                await agentBrowsers?.close();
            }
        }
    };
}
