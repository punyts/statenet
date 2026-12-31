# @punyts/statenet

A Node service that persists [`@punyts/state-sync`](https://github.com/punyts/state-sync) namespaces and speaks the
sync protocol over a WebSocket. Browsers (Persisted mode) and app servers (Full mode) connect to it as sync clients;
it keeps each namespace's state, revision and recent changes, applies changes in arrival order and pushes them to the
other clients of the namespace. It has no logic of its own beyond validation, revisions and acks.

## Run it

```bash
npx statenet --data-dir ./data
```

| Option | Environment | Default | What |
|---|---|---|---|
| `--data-dir <dir>` | `STATENET_DATA_DIR` | `./data` | Where the namespaces are stored, one folder each |
| `--port <n>` | `STATENET_PORT` | `4200` | Port to listen on |
| `--host <address>` | `STATENET_HOST` | `127.0.0.1` | Loopback address to bind; anything else is refused |
| `--log-length <n>` | `STATENET_LOG_LENGTH` | `1000` | Recent changes each namespace keeps for catching clients up |
| `--allow-origin <url>` | `STATENET_ALLOW_ORIGINS` (comma-separated) | none | A browser origin that may connect; repeat for more |

Clients connect to `ws://<host>:<port>/sync` and speak sync protocol 4: a `hello` as a text frame, then binary frames
(`createSyncWire` in state-sync). The emit relay picks emits out by their first bytes (`wireTypeOf`) and sends each on
as the same bytes, since an emit carries no numbered path. `GET /health` answers `{ "ok": true }`. `npm start` runs `node dist/cli.js`.

### Reporting
Both bins write reports to stderr, one line each, `[statenet] <category> <message>` (`[statenet-relay]` for the
relay). They turn on `statenet.*`, `state-sync.*`, `info`, `warning` and `error`, and the categories
`PUNYTS_REPORT` lists: comma-separated, trimmed, empty entries ignored, a family as `<library>.*`
(`PUNYTS_REPORT=state.set,stateui-app.*`). Reports name namespaces, addresses, node ids, paths, revisions, counts and
durations, never a value.

| Category | Reports |
|---|---|
| `statenet.service` | namespace loads with ms, clients joining and leaving, refused connections and upgrades, emits relayed |
| `statenet.mesh` | mesh servers listening, links opened and closed, links up, reconnects with their delay, nodes dropped from the directory |
| `statenet.mesh.serving` | subscriptions served, slow nodes told to catch up, sessions, handoffs, saves and writes passed on with their outcome |
| `statenet.owner` | an owner node's start and stop, peer links, following a namespace's owner, sessions placed |
| `statenet.relay` | a relay's start and stop, the directory it learned, links to other groups' relays |
| `statenet.relay.client` | browsers' subscriptions and the outcome of their changes |
| `statenet.aggregate` | saves with ms, folded saves, fenced epochs |
| `statenet.certificate` | certificate renewals asked, given and passed on |

Refused links and saves and unanswered writes are warnings, a failed save an error; listening and stopping are info.
`state-sync.*` is listed in state-sync's README.

## Use it from code

```ts
import { startStatenet } from "@punyts/statenet";

const statenet = await startStatenet({ dataDir: "./data", port: 4200, allowedOrigins: ["http://127.0.0.1:4100"] });
console.log(statenet.url); // ws://127.0.0.1:4200/sync
await statenet.close();
```

`startStatenet` takes `host`, `port`, `dataDir`, `storage` (any `NamespaceStorage` from
`@punyts/state-sync/authority`, instead of the files), `logLength` and `allowedOrigins`. It returns `{ url, port,
namespaces, close }`; `close` closes the connections, waits for the pending saves and stops listening.

## Seeds

A seed is one owner's state as files: `seed/<owner>/<key>/<name>.json`, one per namespace at its address relative to
the owner, the state as two-space JSON with a closing newline. A dotted part name keeps its dots in the file name
(`model/common.party.person.json`); a step may not start or end with a dot or hold two in a row. The package ships the seed owners' seeds: `seed/2` (the
demo apps), `seed/4` (the pattern library) and `seed/5` (the theme org), each `seed/<owner>.embeddings.json` beside it. Two seeds ship in the library they show (`SEED_PACKAGES`): the component showcase (owner 3) in `@punyts/stateui-components`' `seed/` and the shapes org (owner 6) in `@punyts/stateui-2d`'s `seed/`, each with `seed.embeddings.json` beside it; `seedDirOf(owner)` and `seedEmbeddingsFileOf(owner)` find every seed's folder and vectors; seed owners are numbered 1 to 99. Owner 1, the system seed, is the product's (`EdgeOptions.systemSeed`; Magnetic's is `@punyts/magnetic`'s `seed/`). A seed holds only part namespaces
(`SEED_KEYS`): it leaves out `system/` (the part index, which the node derives), `instance/` (what people did) and any
other key, and never holds a root `server` or `runtime`. A released part keeps its `@version` (version, hash, base)
without `revision`, the revision of the statenet it was released in.

```sh
statenet seed export <owner> <dir> [--data-dir ./data] [--bytes-dir ./bytes] [--allow-empty]
```

`seed export` writes an owner's part namespaces from a statenet's data folder (`--data-dir`, or `STATENET_DATA_DIR`)
into `<dir>`, replacing it: it writes `<dir>.tmp` and renames it into place, and refuses the data folder, the working
folder, a drive's root and any folder holding them. It reads what the running statenet saved and takes no lock, waiting
up to 2 seconds while a batch journal is there. An owner that holds nothing is refused unless `--allow-empty`. Skipped
keys are reported; a `@version` loses its `revision`. A seed carries its byte values inline as text: each byte
reference is replaced by its bytes, read from the owner's file byte store (`--bytes-dir`, or `STATENET_BYTES_DIR`); a
seed that holds a reference is refused without it. A seed is changed in a statenet and exported, never edited by hand.

From code, `installSeed(seed, target)` installs a seed (`readSeed(dir)`) for an owner that holds nothing, as one batch
under a write token over its addresses, and answers `present` without writing anything when the owner holds a
namespace or one of the seed's was ever written; a namespace export would refuse is refused (`seedNamespaceProblem`).
A released part lands with `@version.revision` set to the revision its namespace lands at (1), so the release names
the installed body, and the next release diffs against it.
`exportSeed(storage, owner, dir)` exports over any storage with `addresses(prefix)`, Postgres included (one
`REPEATABLE READ` snapshot).

`exportSeed(storage, owner, dir, { bytes })` writes the seed's byte references as their bytes from a `ByteStore`
(`resolveSeedBytes(seed, store, owner)`); a reference whose bytes the owner does not hold is refused. An authority that
loads a seed's inline byte text keeps it as references again. The showcase's seed holds its two files (`landscape.png`
and `box.glb`) as media records with their bytes inline.

## Media and bytes

Every byte an app uses is state at a path (docs/design/statenet-media.md). Pictures, audio, video, PDF, Word, Excel and
GLB are media records, `{ type, codec, size, duration?, width?, height?, init?, segments: { s<n>: { at, bytes } }, live? }`
(stateui-app's `MediaRecord`), and a raster image keeps its blocks. A string over 1 KiB at a byte path (`init`, a
segment's `bytes`, an image block) is a byte value: the authority keeps it as a reference by hash in state, the change
log, history and sync, and the owner's byte tier (state-sync's `ByteTier`) keeps the bytes. A record is at most
100 MiB and an owner's byte values at most 1 GiB.

- `createFileByteStore(dir)` is state-sync's `ByteStore` over files, `<dir>/<owner>/<hash[0..2]>/<hash>`, the warm tier
  under the hot one; statenet-pg's `PgByteStore` keeps the same in Postgres. The authorities of a workspace (parts,
  datasets, instances) share one tier, `WorkspaceServices.bytes`.
- `detectMagicType` and `detectMediaType` check a type by magic number, never by the claimed type or the name;
  `detectBodyType` recognises Word, Excel and text; HTML, XML, SVG and executables are refused. Text (`.txt`, `.md`,
  `.csv`, `.json`, at most 1 MiB) is imported as state by `importText` (CSV as `{ columns, records: { r1… } }`,
  Markdown and text as `{ paragraphs }`, JSON as it is); imported JSON may not hold an `@bytes` key
  (`importedJsonProblem`). A Word file or workbook (`.docx`, `.xlsx`) is held as a stream record and also gets
  `content` from `importOffice`, read in a worker thread with its own heap limit and a timeout (`importOfficeApart`) (`src/media/officeImport.ts`, stateui-folio's readers): the `document` component's
  `{ _title, paper, orientation, margins, children }` or the `sheet`'s `{ sheets, activeSheet }`.
- `collectBytes` names the stored bytes no reference in the owner's state, history, logged changes or pending requests
  has held for the grace (state-sync's `BYTES_GRACE_MS`, 24 hours). `ByteCollection` (`@punyts/statenet/stateui`)
  runs it after uploads, removes those bytes from the store and the hot tier, and removes puts cut short; without a
  list of the states it removes nothing. The grace is kept in memory, so a restart starts it over.
- `MediaEdge` (`@punyts/statenet/stateui`) serves and uploads media by path, under that path's grants.
  `POST /paths/<owner>/<path>` checks the magic number and splits the file without transcoding into a media record
  written through the instance's authority (a list at the path gets it appended); `GET /paths/<owner>/<path>` joins
  `init` and the segments in key order, with one byte range, `private, no-cache` and a tag of the pieces' hashes. In
  the browser, the page's host fills the runtime's media windows (the `mediaWindow` message) from `/paths`.

## How it works

- **Namespaces.** A connection names its namespace with its first message, the protocol's `hello`; any other first
  message is answered with an `error` and the socket is closed (1008). The namespace is loaded from storage the first
  time it is asked for, and one authority serves every client of it. An address `<owner>/<key>/<name>` is the
  namespace `<owner>.<key>.<name>` (`namespaceOfAddress`); a dotted part name keeps its dots, which are path steps too,
  and `addressOfNamespace` reads the first two steps as owner and key and the rest as the name
  (`4.model.common.party.person` is `4/model/common.party.person`).
- **Shape.** A namespace starts empty and the statenet creates missing parents of a change, since it does not know the
  app's shape.
- **Emit relay.** The protocol's `emit` (a named event outside the state) is relayed between the clients of a
  namespace and never stored: an emit from an app server (a client without `Origin`) goes to every other client of the
  namespace, an emit from a web page to the app servers only, so one page cannot speak for the server to another. A
  client that is not connected misses it.
- **Leaving.** When a client of a namespace disconnects, the others get the emit `statenet.left` (`LEFT_EMIT`) with
  `{ clientId }`, the id it gave in its `hello`, so an app server can forget a page that closed.
- **Storage.** `createFileNamespaceStorage({ dataDir })` keeps one folder per namespace, named by the namespace, with
  `namespace.json` (state, revision, change log and applied change ids). A save writes a temporary file and renames it
  over the last one, so a crash leaves the last good file; the saves of one namespace run one at a time, in order, and
  temporary files a crash left are removed when the namespace loads. The storage is a port: a database adapter can take
  its place.
- **Logging.** Through the `@punyts/core` reporter (categories `statenet` and `state-sync`): namespaces, revisions and
  errors, never change values.

### Who acted
Every change the node orders names its `actor`, a person or agent id (never a name), kept in the log, the aggregate's
saves and the database: the access a write or session carries (`Access.agent` when an agent acts for the person, else
`subject`), and for a write token's changes the writer of a change the node forwarded, else the token's holder. A host
passes the agent with `agentOf` on the token sockets and `device(subject, agent)` for its own steps. A client or device
never sets it.

## With an app server
An app server connects as a client without an `Origin` and keeps its own authority with the server logic.
`@punyts/stateui-mcp` does this: it serves no HTTP and writes every app's live state here, and its view pages (static
files from Vite or a CDN) connect here directly, so start the statenet with `--allow-origin` set to the origin of
those pages (`npm run dev` in stateui-mcp does). Per open app it bridges the namespace and its own authority both ways:
the changes its authority makes (logic, tools) are written here, and a page's change, pushed to it like to any client,
goes to its authority, which may put the value back. The document, commands, reports and files go over the emit relay.
It keeps a directory of the apps in the namespace `stateui.apps`. `$.server` never leaves the app server.

## The browser edge
`@punyts/statenet/edge` (Node only) is how browsers and other programs reach the statenet over HTTP
(docs/design/statenet-seed.md, "The browser edge"). It never imports stateui-mcp, which is the agents' edge, nor any
Postgres code.

- `startEdge(options)`: the server, serving the product whose system seed `options.systemSeed` names. Sign-in (OIDC, LinkedIn, SAML, email links), sessions and device links; orgs,
  domains, policies, SSO, SCIM; grants, requests, share answers and permissions; connections and their calls; search,
  media, billing (Stripe), budgets and credits; datasets, live views and the editor's server; the write tokens'
  socket; the seed pages (`SeedPages`: home, sign-in, admin, the apps boards, the editor's pages) and the person
  pages (`PersonPages`); the editor's chat (`/edit/<id>/turns`, `/events`, `/stop`) and the agent's browser sessions
  (`AgentSessions`).
- `EdgeAgent` (`src/edge/agent/EdgeAgent.ts`, docs/design/magnetic-agent-repo.md): the port of the editor's agent.
  The edge lends it an `AgentHost` (the budgets, the chats, each workspace's StateUI tools and kits, the org's
  refusal, the connection facts) and calls `start`, `subscribe`, `stop` and `refusal` from its routes. A provider
  passes the agent as `agent.make` (statenet-server passes magnetic-agent's `magneticAgent`); without one the edge
  has none (`noAgent`) and its chat says so. The port also holds what the edge and an agent share: the context
  toggles, the event stream's `AgentEvent`, the web modes and `withheldTools`.
- `EdgeBackend` (`src/edge/server/backend.ts`): what the composer passes: the stores (`src/edge/stores/`: accounts,
  orgs, permissions, grants, billing, agent, connections, feedback, beta, admin, pages, apps, state,
  storage, directory), the node's storage pieces, the component library, search with its tools and procedures, and
  the agent's browsers (`AgentBrowsers`). `@punyts/statenet-pg/edge` implements the stores; `@punyts/magnetic`
  composes the whole over Postgres and runs it (`magnetic serve`).
- the host's effects for app logic, each a server-lane `$.functions.host.*` catalog bound to the running app:
  `http` (a connection's call), `ask` (`askCatalog`, `src/edge/hardip/model/`: a prompt part and an input sent to the
  model primitive's provider `EdgeModelProvider`, `EdgeOptions.model`, the answer checked against the prompt's answer
  model with `readAnswer` and charged to the agent budget; prompts and answers are never logged; stateui-app's
  `MockModelProvider` for tests) and `pdf` (`pdfCatalog`, `src/edge/hardip/render/`: a `document` or `slideDeck` node
  printed through the render primitive's `EdgePrinter`, `AgentBrowsers.printer`, and kept as a media record through
  the media primitive's `ObjectStore.keep`; stateui-app's `MockPrinter` for tests). An app
  runs one as an effect: `logic.effects.summary: { request: "$.data.ask", run: "$.functions.host.ask", status:
  "$.data.askStatus", value: "$.data.summary" }` with `{ prompt: "summarize", input }` at the request path;
- a person's settings (`src/edge/person/`, docs/design/person-settings.md): `mode`, `motion` and `language` at
  `<person>/settings`, checked against the system seed's `personSettings` model, with personas as sparse named sets
  laid over the base. The edge's node hosts them (`PersonSettingsNamespaces`) and saves them in the person's
  workspace; `PersonSettingsStore` reads, writes and listens. The persona in use is the device's (`magnetic_persona`
  cookie). Pages write them with `POST /settings/person` and hear them on `GET /settings/person/events`
  (`/assets/settings.js`); a running app gets the outcome as its load's `active` and `locale`, under the person's
  own choice inside that app;
- sign-in protocols: `OidcSignIn` (OpenID Connect with PKCE, `linkedInProvider`, `safeNext`), SAML metadata
  (`parseIdpMetadata`, `fetchIdpMetadata`), and a person's identity types `User`, `Identity` and `Profile`;
- `SecretBox` (AES-256-GCM under the server's key) and the cookies `statenet_session` and `statenet_signin`
  (`readCookie`, `sessionCookie`);
- the SCIM 2.0 protocol: filters, PATCH operations, and the user and group resources;
- `ServerMail` (`src/edge/hardip/mail/`: invites, sign-in links, feedback and notices, named for the service they come
  from, sent through the mail primitive's `MailDelivery`: `sesDelivery({ region })`, or stateui-app's
  `memoryDelivery()` in tests), media links (`src/edge/hardip/media/`: `MediaLinks`, `mediaLinkRoute`), `Stripe` (checkout and signed webhooks), and `guardedCall`, which refuses outside calls to
  private addresses (`User-Agent: statenet`);
- local TLS for development (`localTls`) and the route reports (`routeOf`, the categories `statenet.edge.http`,
  `.signin`, `.agent`, `.pages`, `.statenet`, `.billing`, `.scim`).

`@punyts/statenet/edge/testing` holds stand-ins for tests: `startMockOidcProvider` and `startMockSamlProvider`.

The brand texts (`src/edge/http/text.ts`), the inviter's name in org mail and the logo are still Magnetic's; they
become the system owner's settings later (docs/design/statenet-seed.md, "Proposed, not yet decided").

### People, stamps and private datasets
An app knows who uses it: the edge writes `{ owner, party, workspace, role }` to `$.runtime.me` on each app page
(`data-me`; role `owner`, the org role, or `guest` of a shared app), and server-lane logic reads the same value. The
party is the person's account in the workspace (`PartyStore`, edge records `parties.<userId>`), made when they join it
or first open a shared app, so records name a party, never a user id or an email.

A model field with `stamp: 'actor'` or `stamp: 'now'` is set by the dataset's authority when a record is added
(`stampRecords`): the writer's party or the time, refusing any other value and any later change. The dataset setting
`add` lets people add records and change only their own (bound rights `read` and `add`, and a `created` right on each
record they add).

A dataset family (`uses.data.messages: { dataset: 'chat', each: '$.app.room', readers: 'rooms.members' }`) is opened
at run time: `DatasetHub` opens the member `chat--<id>` named by the `each` path for a person whose party the readers
field of record `<id>` lists (the owner reads all), making it with the family's model the first time, and checks the
readers again when they change. A member has its family's setting unless it is given its own.

### Connections and hooks
A workspace's connections (`src/edge/connections/`) are the outside APIs its apps call with `$.functions.host.http`. A connection has a base URL, a sign-in (a key, OAuth 2 client credentials or a Connect sign-in) and headers; each endpoint has a method, a path, query, headers and a body (JSON, form or text) whose `{param}`s are filled from the request, and `{secret.<name>}` in a header names a sealed secret of the connection. An endpoint answers a value, or records at a path, mapped by `@punyts/expression` expressions (`title = $.name`) and read over cursor, page, offset or Link pages. Idempotent calls are retried on 429 and 5xx. A connection made for a person is used only by logic running for that person. `CONNECTION_TEMPLATES` are ready connections the agent lists and takes (`connection_templates`, `connection_take`).

A hook of a connection takes requests at `POST /hooks/<id>`: each is checked by its signature scheme, written as data (an HMAC over the body, the URL and form, or a timestamp and the body, or a token), capped at 256 KB and 120 a minute, kept in `EdgeStores.hookInbox`, answered 200, then delivered into a dataset of the workspace or as an event on an app's server logic (`AppWake`, at `$.raised.app.event.<name>`). Bodies are never logged. A dataset delivery's `when` expression keeps only the items it is true for, and a delivered record is merged into the record of its key: a field mapped to null keeps what the record had.

Payments: the library's `stripe` template record creates a Checkout Session (`checkout`), reads one (`payment`), and its `payments` hook merges what each paid, failed, expired or refunded event reports (`reported`, `refunded`) into the record of the `payments` dataset that the session's `metadata.payment` names. Card details never reach the app. `{app.page}` in an endpoint is filled by the server with the running app's page (`/apps/<id>`), so the return and cancel URLs land on the app's screens. An endpoint with `leave` names the field of its answer that holds a page of the provider. The http effect answers `leave: /leave/<sealed>`, a path of the server that is sealed with its key and good for an hour, and the app navigates there. `LeavePages` answers `GET` of the path with a 303 to that page. It sends a person only to an https page on a host the connection's template names (`leaveHosts`); a connection someone made sends no one. The library's logic module `business.payment.onlinePaymentLogic` moves a payment's state only forward (pending, then paid or failed, then refunded on a full refund), so an event Stripe sends late or again changes nothing and `paidAt` stays the first.

### Communication
`src/edge/channels/` holds the ports for email, texts and calls: `EdgeChannel` (send, receive, report delivery),
`EdgeCall` (answer, play, listen, hang up), `EdgeTranscriber` (speech to text) and `EdgeSpeaker` (text to speech),
each with a mock adapter. The server names its adapters in `EdgeOptions.communication`; a connection's `template` is
the adapter's name, and the adapter reaches its provider only through `providerAccess` (the connection's secrets,
OAuth token, guarded calls on its host, its channel hook's URL and a cursor). Provider names and ids stay in the
adapter, except a delivery's `providerId`.

Apps use them through server-lane effects. `$.functions.host.channel` sends `{ connection, to, address, body,
subject?, message?, answers?, deliveries }`: it writes a delivery record `{ message, contactMechanism, state,
providerId }` into `deliveries`, which moves queued → sent → delivered or read, or failed. `$.functions.host.call`
answers a call, plays text spoken by a speaker connection, listens through a transcriber connection, or hangs up,
which ends the call's thread. A connection's hook with the delivery kind `channel` takes what the provider posts:
messages received become records of `messages` (`answers` names the record replied to), delivery reports move the
delivery records forward, and a call becomes a thread of `threads` whose words are written as its messages; each
raises an event on the app when `app` and `event` are named. `ChannelLedger` maps provider ids to records. A new
channel adds an adapter, not a model or a screen. Message bodies and addresses are never logged.

### Jobs
An app's server-lane timers (`after`, `at`, `every`) are durable jobs: each instance's logic gives them to the
timer primitive's `JobStore` (`EdgeStores.logicJobs`, Postgres's `PgJobStore`; `MemoryJobStore` when absent; `edgeJobStore`), and the edge's `JobRunner` (`edgeJobRunner` on `edgeClock`)
claims due jobs each second, one server per job, and fires each through `AppWake`, which starts the instance when it is
not running. A run is at least once, with one key per run (`$trigger.run`); a failed run is retried with a doubling
backoff up to five tries, then recorded as a `job.failed` event of the app. Saving an app with timers starts its owner's
instance, so its jobs are stored before anyone opens it. `AppWake.raise` writes `$.raised.app.event.<name>` the same way
for hooks.

### Change logs
A dataset whose body holds `audit: true` keeps a change log (`EdgeStores.dataChanges`, the `DataChangeLog` port;
Postgres's `PgDataChangeLog`). Its authority hands each applied batch to `RecordChanges`, which compares per-field
fingerprints of the records and names the record, the field path, the kind (added, changed, deleted), the actor and
the time; `DataChangeRecorder` adds the actor's party and appends. No value is stored or reported. A dataset without
`audit` gets no listener. `DataChangePurge` drops entries past the workspace's retention (365 days by default) each
hour. Server-lane logic reads the log with `$.functions.host.history` (`historyCatalog`):
`{ data, key?, party?, from?, to?, before?, limit? }`, where `data` names a dataset binding of the app, answers
`{ entries, next }` with entries a `timeline` shows.

### Notices
Server-lane logic tells members of its workspace with `notice { value: { to, title, body?, screen?, state? } }`
(`to` a party or a list of parties, never an address) and sets its own count for a person with
`badge { value: { count, to? } }`. `EdgeNotices` (the `AppNotices` port of `AppLogicOptions.notices`) turns parties
into current members (`PartyStore.userOf`, then membership), keeps each notice (`EdgeStores.notices`, Postgres's
`PgNoticeStore`; `MemoryNoticeStore` when absent) and delivers it as the person prefers: by email at once
(`Mailer.notice`), in a daily digest at 08:00 UTC (a job of the job store under the app id `~notices`, handed to
`EdgeNotices.digest` by `JobRunner`'s `system` handlers), and by Web Push when `EdgeOptions.vapid` is set: a push
carries no payload, and the service worker `/notices-worker.js` fetches `/notices/latest` to show it. Your apps lists
the notices (`GET /notices`); opening one (`/notices/<id>`) marks it read, writes its `state` (paths under `$.app`)
into the person's instance and goes to its screen. `POST /notices/read`, `/notices/preferences` and
`/notices/push` mark read, save the preferences and keep a browser's subscription. Titles, bodies and addresses are
never reported.

## The node services
`@punyts/statenet/node` (Node only) is a server's part in the statenet (docs/design/statenet-seed.md, stage 5b):

- `startStatenetNode`: registers in the directory and heartbeats, signs its own certificate, runs an owner node with
  the mesh, takes namespaces over in the workspace each address is recorded in (`namespaceHost`, which asks the
  server's own namespaces first: `ServerNamespaces`, given as `own`), and hears the part
  changes the other servers announce. It gives the workspaces their `InstancePlacement`.
- `startStatenetAggregate`: the one process that writes people's state, which relays link up to.
- `StatenetAuthority` (the certificate authority), `OwnerNumbers` (owners by number in addresses and grants),
  `StateWriter` (loads, saves, removals and moves through the aggregate, each address's workspace recorded first;
  report category `statenet.namespaces`), and the write tokens' socket (`writeTokenHost`, `meshWriteTokens`).

Their storage is behind interfaces declared here (`NodeDirectory`, `AuthorityKeys`, `OwnerStore`,
`NamespaceWorkspaces`, `PartChangeFeed`) and kept in Postgres by `@punyts/statenet-pg`.

`@punyts/statenet/stateui` holds the StateUI services of one workspace: `createWorkspaceServices` builds the parts
and the part index, the people's instances and their views, the preview hub, datasets and their sessions, the media
edge and library releases over a `ServicesStorage`. It takes the component library, the icon catalog and the
component functions from its caller, so statenet depends on stateui-app (the logic engine) but not on
stateui-components. A person's instance is laid over their org's team defaults (`DefaultsLayer`, at `$.defaults`) and under
the branches others shared that they mounted (`MountLayer`: `$.mounts` in order, each followed through the relay into
`$.mounted.<key>` while its grant holds, a write under a write mount passed to the sharer; docs/design/
instance-layers-and-history.md). `workspaceNode` is the server's owner node as one workspace's services see it. The use cases and the tools
that need no browser (`createWorkspaceTools`, `createAgentTools`, `createBrowserTools` over a preview), the guide, the
server instructions, the seeds, `installStarters`, `copyAppParts` and the HTTP server (`startHttpServer`) are here too;
stateui-mcp builds its MCP server and live views on top of them.

## The mesh

Nodes of a larger statenet link to each other (`docs/design/statenet-relays.md`, "The mesh protocol"): an owner node
serves its namespaces down, and relays cache what is subscribed through them and serve browsers at the edge.

- Every node has its own Ed25519 key and a certificate from Magnetic's authority (`issueNodeCertificate`); a link opens
  only between nodes that show one and prove they hold their key, and only between roles that link (`mayLink`: a node
  to a relay or a node beside it, a relay to an aggregate or a relay). A server can also ask that a node be in the
  directory (`requireListed`).
- Everything on a link after its handshake is sealed with a key the two ends agree in it, with or without TLS
  underneath (`docs/design/statenet-network.md`). The handshake is JSON text; what is sealed is CBOR (mesh protocol 5,
  `docs/design/statenet-wire-format.md`), and a tunnelled session's sync messages go in it as the sync wire wrote them.
- A node links up to a relay (`startOwnerMesh` with `relays`), and a link carries asks both ways, so the relay
  reaches the nodes below it. Nodes are in groups (`group`, in their certificates): those of one group link to each
  other directly, and what is for a node of another group goes through the relays, which find it by the directory:
  the node's `parent` (the relay its link reached, `onUplinked`) and that relay's `endpoint`. An aggregate with
  `relays` (`RelayListing`) lists each relay linked to it from its certificate (`endpoint` and `group` are claims) while
  its link is up, so the directory needs no row written by hand (`docs/design/statenet-relay-directory.md`). A relay
  passes up the relays linked below it, and the aggregate lists each under the relay it is linked to, so a relay
  under a relay is routed to as any other (`docs/design/statenet-relay-chains.md`).
- A write goes to the namespace's owner node with the writer's access, so the owner's authority can check it; one from
  someone who may only request the path comes back `requested` and waits there for a decision
  (`docs/design/statenet-requests.md`). A decider anywhere decides over a session tunnelled to the owner. A relay's
  browsers get their requests from a requests-only session tunnelled to the owner, in their welcome and
  as they are made and decided, and decide through it.
- An aggregate is the only writer of state: `startAggregateNode` (or `createAggregate` in the node's own process) saves
  what nodes send it, and `createAggregateStorage` is the storage a node uses to save through one. With no database,
  `createFileEpochStorage` keeps the namespaces in files.
- A node asks its parent for its next certificate before the old one ends; `statenet-relay` writes it over its file.
- `startMeshServer` serves the links below a node; `createMeshUpstream` is a node's link up, which reconnects to another
  parent and catches up from where it was. Credits per link keep a slow node from growing its parent's memory.
- `statenet-relay` runs a relay process: it reaches no database and learns the owners, the nodes and the keys that sign
  grants from its parent.

```bash
statenet-relay --node-id relay-eu --parents wss://core.example/mesh --node-key key.json --certificate relay-eu.cert --authority-key <base64url>
```

## Security

- **Loopback only.** The statenet has no authentication, so it refuses to start on an address that is not loopback
  (`127.0.0.0/8`, `::1`, `localhost`).
- **Host check.** A request whose `Host` is not a loopback name is refused (403), so a page on another name that
  resolves to 127.0.0.1 cannot reach it.
- **Origins.** A browser always sends `Origin` with a WebSocket. A connection with an `Origin` is accepted only when
  the origin is in `allowedOrigins`; clients without one (Node, app servers) are accepted. With no origins allowed, no
  web page can connect.
- **`$.server`.** The statenet, like every authority, refuses client changes to `$.server`; an app server keeps it to itself.
- **Emits.** A web page's emits reach the app servers of its namespace only.
