# Changelog

## Unreleased
- **The agent opens the live view once.** The instructions' live view line and `ui_preview`'s description say the open page takes every write and state change as it lands, so the agent never opens, navigates or reloads it again; agents had opened the url after each check, which reloaded the person's page. Test: stateui-mcp `test/toolSet.test.ts`.
- **`ui_state_get` can wait for a value.** With `path` and `waitMs` (at most 120000) the call answers when the value at the path changes, or equals `is`, and says `waited`: false when the time ran out or the instance closed on this server. `InstanceStates.nextChange` resolves at the instance authority's next change; `GetPartState` reads again after each. Test: stateui-mcp `test/runTools.test.ts`.
- **A closed instance is no longer served.** Fix: when an edge lost its lease of an instance, the save after closing was refused and `forget` threw before it dropped the running entry, so later reads (`ui_state_get`, views) got the closed authority and the state as it stood at the loss, while the browser's later changes went unacked. `forget` now drops the entry whatever the close does, and `open` starts the authority again when the owner epoch it was started under is no longer the current one. Not covered by a new test; the sync tests in `src/stateui/infrastructure/sync` pass.
- **`ui_events_read` can wait for the next event.** `waitMs` (at most 120000) holds the call until the app raises an event newer than `since`, or the time runs out, so the agent listens for one turn instead of asking the person to write in the chat; `PreviewHub.waitEvents` wakes on `recordEvent`. Test: `src/stateui/infrastructure/preview/PreviewHub.test.ts`.
- **Edge connections stay open longer than the load balancer's.** Fix: the pages and runtime servers closed idle connections after Node's 5 s while the ALB keeps them 300 s, so a request the ALB sent on a closing connection answered 502 now and then. `keepAliveTimeout` is `IDLE_CONNECTION_MS` (310 s). Not covered by a test.
- **The scene3d-play guide names chase.** The topic gives `body.chase { target, speed }` for a creature that hunts the player. Test: `src/stateui/infrastructure/mcp` (the guide's tests).
- **`$.runtime.me` carries the person's name.** `RuntimeMe` gains `name`, the name their account shows (null when there is none); the edge reads it from the directory by owner number, and `readRuntimeMe` checks it. Breaking. Covered by statenet-server `src/server/sharing.test.ts` and `AppAuthorities.test.ts`.
- **The scene3d-play guide names jump, duck, a floor and the browser lane.** The topic gives `body.jump`, `body.duck`, `bounds.floor`, a solid that passes, the stance clips, and says a rule on a contact that moves bodies or ends the game runs on the client. Test: `src/stateui/infrastructure/mcp` (the guide's tests).
- **The scene3d-play topic names `body.faces` and a model's `moveAnimation`.** Covered by the guide's existing topic tests in `src/stateui/infrastructure/mcp/`.

- **Stripe reaches a stand-in on a loopback address.** Fix: on the http primitive, Stripe calls refused an `api` of http on 127.0.0.1, so the stand-in Stripe of the e2e suite was never called and no checkout started. An http `api` on a loopback address now gets the transport's http and private reach; any other http address is refused. Covered by `src/edge/billing/Stripe.test.ts`.
- **The `http` relay is bound to the app.** Breaking. `POST /apps/<app>/hardip` runs an `http` request only when its
  connection and endpoint are a pair the app's client-lane logic names (`boundHttp`: an `http` effect with
  `runs: "client"` whose request the assembled document writes, `callsOf(document, 'client')`); any other pair is
  `SUI-HTTP-UNBOUND`. `RelayCall` carries the app's `document` (`InstanceViews.document`). Tests:
  `src/edge/hardip/relay.test.ts`, statenet-server's `src/connections/appCalls.test.ts`.
- **`mail`, `model`, `render` and `media` are off the relay.** Breaking. They stay server-lane primitives;
  `mailEffect`, `MAILS_PER_MINUTE` and `ServerMail.forApp` are removed. Test: statenet-server's
  `src/connections/appCalls.test.ts` (a relayed `mail` is refused).
- **Relayed calls have rate limits of their own.** They count per app and person in their own `CallLimits`, apart from
  the app's server logic's; `HttpEffectOptions.limitKey` names the bucket. Test: `src/edge/connections/httpEffect.test.ts`.
- **Fix: SAML metadata reaches loopback only on a development server.** `isProviderUrl`, `parseIdpMetadata` and
  `fetchIdpMetadata` take the edge's connection guard: `http://127.0.0.1|localhost|[::1]` is a provider URL, on the
  first URL and every redirect, only where the guard allows private addresses. `OrgSaml` takes the guard. Test:
  `src/edge/auth/samlMetadata.test.ts`.
- **Fix: a timed hook signature signs its timestamp.** A scheme with `pairs` or `timestampHeader` must sign
  `timestamp-body`, else `SUI-HTTP-HOOK`. Test: `src/edge/records/stores/access/Connections.test.ts`.
- **Fix: streamed calls give up when idle.** `transportFetch` and `transportHandler` read streamed answers through
  `idleChunks`: no chunk for `idleMs` (default `STREAM_IDLE_MS`, 60 s) fails with `SUI-HTTP-TIMEOUT` and closes the
  source. Test: `src/edge/hardip/http/sdkHandler.test.ts`.
- **The edge's refusals carry catalog codes, and `http` runs on both sides.** Breaking. Every `CallRefused` of the
  connections (`Connections`, `connectionRoutes`, the agent's tools, `leave`, `sync`, templates), the transport, the
  history effect and the mail, model, render and media primitives is built from a catalog code with value-free details:
  no answer status, provider text, record key or budget text in a message. The relay answers `{ code, message, status? }`,
  the agent's tools add `code` and `status`, and the Connections page shows the API's status beside the message. A
  token endpoint's refusal names only an RFC 6749 error code. The `http` entry of `httpCatalog` runs on `server` and
  `client`, the entry the browser's `$.functions.host.http` shares, and the guide says it runs in either lane. Tests:
  `src/edge/connections/httpEffect.test.ts`, `src/edge/hardip/model/askEffect.test.ts`,
  `src/edge/hardip/render/pdfEffect.test.ts`, `src/edge/history/historyEffect.test.ts`.
- **A sign-in in flight is sealed in its cookie, and a load balancer checks `/healthz`.** Breaking. `OidcSignIn` keeps no sign-ins in memory: `start` and `startWith` seal the provider, state, nonce, PKCE verifier, where to go and the expiry with `SecretBox` under the option `secretKey` (`startEdge` passes `EDGE_SECRET_KEY`) into the `statenet_signin` cookie, so any server with the key finishes it; a provider of the caller's own is found again at the callback by its tag through the option `custom` (`startEdge`: the org's SSO provider), so no client secret goes into the cookie. `maxPending` is gone. The HTTP server answers `GET /healthz` (`HEALTH_PATH`) with 200 on both origins before the host check, for a load balancer that checks a server at its own address. Tests: `src/edge/auth/OidcSignIn.test.ts`; statenet-server's `src/server/publicOrigins.test.ts` and `src/server/providerSignIn.test.ts`.
- **A live app's page gets its workspace's direct connections.** `directConnections(connections, person)` (`src/edge/connections/direct.ts`) gives the page, for each connection name, the person's own before the workspace's (never another person's), only the endpoints with `direct: true` that read no secret, send no header, and neither send nor keep a stored file nor leave for a provider page, rebuilt field by field; a connection that signs in (a key or OAuth) or sends headers of its own gives none, and an org with connections turned off gives none. The editor's and the running app's pages (`livePage`) put them in the `live-app-connections` block (`AppPageLive.connections`, read back by `appPageOf`), the host script hands them with the app id to the runtime in the page (`LoadMessage.hardIp`), whose `http` calls them with `fetch` and relays the rest, and the page's policy lets it reach their `https:` origins (`appPageCsp(connect)`, `directOrigins`; `APP_PAGE_CSP` is `appPageCsp()`). Tests: `src/edge/connections/direct.test.ts`, `src/stateui/infrastructure/http/security.test.ts`
- **The edge's hook checks and VAPID run on the crypto primitive.** Breaking. `hookRoutes` checks a request with stateui-app's `requestPasses` and keys it with `deliveryKey` over `edgeCrypto()`; `nodeHmac` and `nodeSha256` are gone. `webPushSender` signs each push with `vapidAuthorization(edgeCrypto(), …)` and checks its keys with `vapidPrivateJwk`; the node:crypto `generateVapidKeys`, `vapidSigningKey`, `vapidAuthorization` and `VapidKeys` of `notices/webPush.ts` are gone (stateui-app's `generateVapidKeys(crypto)` and `VapidKeys` replace them). Tests: `src/edge/notices/webPush.test.ts`, statenet-server's `src/connections/hooks.test.ts`.
- **The hard IP relay runs mail, model, render and media.** `POST /apps/<app>/hardip` registers `mail` (`mailEffect`, `src/edge/hardip/mail/mailEffect.ts`: a message without `from`, sent from the server's address through `ServerMail.forApp`, only to the verified email of an account that is a member of the app's workspace, at most `MAILS_PER_MINUTE` an app, one report line without addresses), `model` (`askEffect`, the same budget as an app's server logic), `render` (`pdfEffect`, kept in the workspace's media) and `media` (`mediaLinkEffect`), each where the server has the provider, with the rights, limits and report lines of the edge's own calls. `askEffect` and `pdfEffect` take only the app and person of an instance. Test: `src/edge/hardip/mail/mailEffect.test.ts`.
- **SES and S3 go out through the http transport.** `transportHandler(transport)` (`src/edge/hardip/http/sdkHandler.ts`) is an AWS SDK v3 request handler on an `HttpTransport`: the signed request is sent streamed and the answer handed back as a Node stream. `sesDelivery` and `createS3ObjectStore` give their clients `transportHandler(pinnedTransport())`. Test: `src/edge/hardip/http/sdkHandler.test.ts`.
- **The edge's media is a `MediaStore`.** Breaking. `httpEffect`, `Feeds`, `mediaLinkRoute` and `pdfEffect` take stateui-app's `MediaStore` in place of `MediaAccess` and `ObjectStore`. Tests: `src/edge/hardip/media/mediaLinks.test.ts`, `src/edge/hardip/render/pdfEffect.test.ts`.
- **The edge has the http primitive and the hard IP relay.** `src/edge/hardip/http/`: `pinnedTransport(rules)` (`node:http`/`node:https`, the host resolved and every address checked, the connection pinned to it, redirects answered as they are), `NodeHookListener` (`POST /hooks/<id>`), `nodeHmac`, `nodeSha256`, and `transportFetch` (a `fetch` over a transport, for an SDK). Connections, hooks, feeds, the OAuth code exchange, web push sending, `Stripe` (`transport` replaces `fetch`) and the SAML metadata read (redirects followed hop by hop, each a provider URL) go through it; `connections/guard.ts`, `mapping.ts`, `signature.ts` and `reply.ts` are gone into stateui-app's core (`guardedCall` and `GuardOptions` with them; `AddressRules` replaces `GuardOptions`). `src/edge/hardip/relay.ts`: `HardIpRelay` (primitives by name; `http` registered) and `POST /apps/<app>/hardip`, which runs a page's call under the app's and the person's rights (signed in, may use the app) and reports each. A connection endpoint keeps `direct`, and a change that leaves a direct endpoint reading a secret is refused. Breaking. Tests: `src/edge/connections/*.test.ts`, `src/edge/auth/samlMetadata.test.ts`, `src/edge/notices/*.test.ts`; statenet-server `src/connections/*.test.ts`, `src/billing/billing.test.ts`.
- **The edge has the timer primitive.** `src/edge/hardip/timer/`: `edgeClock()` (wake-ups that never keep the process alive), `edgeJobStore(store)` (the stores' `PgJobStore`, else `MemoryJobStore`) and `edgeJobRunner(options)`, which `startEdge` starts with `AppWake` as its firer. `JobStore`, `JobRunner` and `MemoryJobStore` come from stateui-app's timer core; the `JobStore` port and statenet's `JobRunner` and `MemoryJobStore` are gone. `AppLogic` takes a `Clock` (default `edgeClock()`; `AppAuthorities` logic option `clock`) in place of its own `setTimeout`. Breaking. Tests: `src/edge/hardip/timer/edgeClock.test.ts`; stateui-mcp `src/config/jobRunner.test.ts`.
- **The edge has the crypto primitive.** `edgeCrypto()` (`src/edge/hardip/crypto/`) is stateui-app's WebCrypto adapter on the server side, and `startEdge` installs its host functions (`$.functions.host.cryptoHash`, `cryptoHmac`, `cryptoSign`, …) beside the mail ones. Test: `src/edge/hardip/crypto/edgeCrypto.test.ts`.
- **The Data page saves a setting whose change log it does not offer.** Fix: the page sends an empty `audit` when the dataset's log cannot be turned on, and the setting route refused it as a bad setting, so no dataset could be set to wait for approval there. An empty `audit`, like an empty `retention`, leaves it as it is. Covered by statenet-server's `src/server/dataChanges.test.ts` ("should save a setting whose log and retention the page leaves empty, keeping them as they were").
- **A storage can leave the byte sweep to another process.** `ByteStates.sweeps: false` makes `ByteCollection.schedule` do nothing, for a process beside the servers (a host task) that would otherwise read every namespace of the org after each upload. Covered by `src/stateui/infrastructure/statenet/ByteCollection.test.ts` ("should not schedule a sweep where the storage says another process sweeps").
- **A file asset's write no longer reads every asset, and finding a part's users is a lookup.** Fix: writing a model, texture or source asset assembled the owner's named assets, which listed every asset and waited for the part index to settle; only an app, a component, a pattern, a shape and a prop name assets now. `UsageIndex` keeps the users of each part, so `usedBy` and `appsUsing` no longer scan every part on each change. In an org of 30,000 assets each write had taken about 2 seconds. Covered by `src/stateui/application/UsageIndex.test.ts` ("should follow a user that is rewritten, renamed and removed").
- **The guide splits logic into logic, queries and schedules, and a topic holds up to 8000 characters.** `queries` holds query, group and aggregate; `schedules` holds timers, durable jobs, `at`, `every` and repeating records; the mail functions move to `communication`. `SUI-LOGIC-TIME` and `SUI-LOGIC-CRON` point at `schedules`, `SUI-LOGIC-MAIL` at `communication`. `MAX_TOPIC_CHARS` is 8000, so a topic keeps its examples and reasons. Covered by `src/stateui/infrastructure/mcp/errorGuide.test.ts` and stateui-mcp's guide tests.
- **Mail, texts, calls and speech are templates, not adapters.** Breaking. `src/edge/channels/` is gone: the
  `EdgeChannel`, `EdgeCall`, `EdgeTranscriber` and `EdgeSpeaker` ports and their mocks, `ChannelLedger`
  (`EdgeStores.channelLedger`), `AudioShelf`, `EdgeOptions.communication`, the `GET /channels/audio/<token>` route,
  the effects `$.functions.host.channel` and `$.functions.host.call`, a hook's delivery kind `channel`, the hook check
  kind `adapter` and `HookVerifier`. Providers are records of `universal.connection.templates` (stateui-mcp: gmail
  with send and its history feed, jmap, twilio-sms, twilio-voice, deepgram, elevenlabs), and the library module
  `common.communication.logic` turns an outbox message into a send call and feed records into messages. The host
  installs the mail functions (`hostCatalog(MAIL_HOST_FUNCTIONS)`: `$.functions.host.mailBuild`, `mailRead`). The
  guide's topic `communication` describes the templates and the module. Tests: `src/edge/connections`,
  `src/stateui/infrastructure/mcp`.
- **Providers are configuration, never code.** A connection's provider is data (docs/design/stateui-hard-ip-gaps.md,
  "Providers are templates"). Breaking.
  - Signature schemes as data: a hook's `check` is `{ kind: token, header }` or `{ kind: hmac, header, algorithm
    (sha1 | sha256 | sha512), encoding (hex | base64), signs? (body | url-form | timestamp-body), prefix?, pairs?
    ({ timestamp, signature }), timestampHeader?, base? (default `{timestamp}.{body}`), window? (seconds, default 300) }`
    (`signature.ts`, `passes`); a signed time outside the window is refused as a replay. `check: { kind: 'adapter' }`
    is gone, and the `HookVerifier` registry,
    `EdgeOptions.hookAdapters` and `stripeVerifier` are gone. Magnetic's billing keeps its Stripe check beside it:
    `src/edge/billing/stripeSignature.ts` (`stripeSignatureOf`, `stripeSignatureProblem`). Tests:
    `src/edge/connections/signature.test.ts` (Stripe, Twilio, GitHub and Slack schemes, a token, replays),
    `src/edge/billing/stripeSignature.test.ts`.
  - Hook replies: a hook's `reply: { contentType, body, headers?, reads? }` answers the sender at once, a text whose
    `{{ }}` read the request (`$.body`, the headers it names) and records the hook reads by key, escaped for the
    content type (XML for TwiML); a repeated request gets the same reply (`reply.ts`). Test: `reply.test.ts`.
  - Binary bodies: `bodyKind: 'media'` sends a stored file (`{ dataset, key, field }`, the key a `{param}` text) and
    `answer: 'media'` keeps the bytes in the workspace's media store, the value `{ media: record }` (`MediaAccess`).
    `$.functions.host.mediaLink` answers a public URL of a stored file, `/media/links/<sealed>`, which expires (at
    most a week) and works on every server of the key, keeping nothing in memory (`mediaLinks.ts`). Test:
    `mediaLinks.test.ts`.
  - Cursor sync: an endpoint's `sync: { cursor, param?, items, key, into, map?, every? }` reads it as a feed (`Feeds`,
    `sync.ts`): it follows the pages from the saved cursor, writes each item into `into` keyed by its provider id, and
    saves the cursor only after every record landed, under `exclusive('feed:<connection>')`. `every` (at most once each
    5 minutes) runs it as a job of the job store (system app `~feeds`); a hook's `sync` names the feeds it nudges.
    Cursors are kept in the connection's record (`ConnectionStore.cursorOf`, `saveCursor`). Test: `sync.test.ts`.
  - Templates as data: the connection templates are the records of the library dataset
    `universal.connection.templates` (seed 4, from stateui-mcp's `library:build`): github, openweather,
    mapbox-geocoding, gmail, google-calendar, slack, postmark and typeform. The edge reads them through `LibraryTemplates`
    (cached a minute; `RunningEdge.connectionTemplates`); `leaveHosts` comes from them. The communication
    adapters and the Stripe template are gone from code. Test: `templates.test.ts`, `leave.test.ts`.
  - The agent's tools `connection_endpoint_write`, `connection_hook_write` and `connection_feed_run`, beside
    `connection_templates` and `connection_take` (`connectionTools(..., { templates, feeds })`; `channel` is gone from
    `connection_take`), and the guide's topic `connections`. Tests: statenet-server `src/connections/hooks.test.ts`,
    `payments.test.ts`.
- **An owner node lets go of a namespace nobody uses.** `createOwnerMesh` gives its `OwnerNode` an `idleMs` of 5
  minutes (`OwnerMeshOptions.idleMs`): a namespace no write, reader or session reached for that long closes once it is
  durable, and the next write takes it again. Fix: a node kept every namespace it took until another claimed it, so a
  host task's asset load kept each part it wrote open and a pack of 10,000 files ran the host out of memory. Covered by
  state-sync's `Ownership.test.ts`.
- **Logic units say `runs: "client"`.** `ui_logic_write`, the guide, the edge Logic page's lanes and texts, and the universal scene seed use the client lane (stateui-app). Breaking. Covered by `src/edge/inspector/viewInfo.test.ts`.
- **The agent's guide names `$.runtime.view`.** The `spacing` topic says that what acts differently by width is browser
  logic reading `$.runtime.view.below.<sm | md | lg | xl>`, beside `hideBelow` and `showBelow`.
- **Stamps hold for every write of a dataset.** Fix: the authority stamps a write of the whole namespace (`$`, the part
  store's), of `$.data` and of the records map, and a merge as the map it leaves, adjusting it to that whole value, so a
  merge from a session no longer deletes the other records. The part store gives the records it adds their time
  stamps, an owner's write keeps any actor it names, and no write changes a stamp once set; a record of a stamped
  dataset must be an object. Covered by `stamps.test.ts` and statenet-server's `recordRights.test.ts`.
- **A writer's party is read before their session opens.** Fix: `StateGrants.boundAccess` reads the person's party (the
  owner's too), so the first record they add is stamped instead of refused while it is read. A party is made only for
  an id with an account: `Parties.partyOf` gives undefined for an agent, a test run or an org, and `$.runtime.me.party`
  is null for them. Covered by `recordRights.test.ts`.
- **Dataset families fail closed.** Fix: a family whose `readers` names no shared dataset binding opens no member; one
  without readers opens only members that exist and makes none; a family holds at most 1,000 members; a readers dataset
  people may write (setting `write`) admits nobody but the owner (`WorkspaceDatasetAccess.familyReader` replaces
  `partyOf`). A plain binding of a member name (`<family>--<id>`) opens nothing, and writers (`WritePart`, `WriteData`,
  `RenamePart`) may not name a dataset with a double dash. Covered by `WritePart.test.ts`, stateui-mcp's
  `datasetHub.test.ts` and `recordRights.test.ts`.
- **`$.runtime.me` is there for the first derive.** Fix: `AppAuthorities` reads who an instance acts for before its logic
  starts, so rules that derive at start see it. Covered by `AppAuthorities.test.ts`.
- **The agent's guide describes tables built up front.** The `tables` topic, `ui_logic_write` and `ui_logic_trace`
  describe cells worked out when a table is built, `generate`, `match`, `examples`, lookup inputs, `at`,
  `interpolate`, date and time breaks, `lookup('name', { input: value })` and the trace's `cell` and winning row; the
  logic outline shows a lookup input's table, a generated table and its match. Test:
  `src/stateui/application/outline/formatLogic.test.ts`.
- **Fix: a dataset's change log names the person, records its own start and stop, and only managers turn it.** An
  agent's write is logged as the person's it acts for (`withSubjects`), as the stamps name it; turning the log on or
  off is an entry (`started`, `stopped`, empty key, `toggledBy`); the agent's `ui_data_write` `audit` is refused unless
  the person is an admin or owner of the workspace (`guardAuditToggle`); the history effect refuses a binding of a
  family member (`<family>--<id>`). Tests: `src/stateui/infrastructure/sync/dataChanges.test.ts`,
  `src/edge/history/auditToggle.test.ts`, `src/edge/history/historyEffect.test.ts`, statenet-server
  `src/server/dataChanges.test.ts`.
- **Fix: hooks hold a delivery while handling it, keep a request once, and count only checked requests.** The hook worker claims one delivery at a time and marks it done or failed only while its claim holds (`HookInboxStore.done`/`failed` take the entry; `purge` deletes handled requests now and then); a request is kept by a provider's delivery id (`X-GitHub-Delivery`, `webhook-id`, `svix-id` and others) or the hash of its body, so one sent again is answered 200 and delivered once (`deliveryKey`); a hook's requests a minute are counted after its check, so unsigned requests cannot use them up. Breaking: `HookInboxStore.keep` takes `key` and answers undefined for a request kept already. Tests: `src/edge/connections/hooks.test.ts`, statenet-server `src/connections/hooks.test.ts`.
- **Fix: an endpoint's path params cannot climb out of its path.** A param of `.` or `..` is refused, and a call outside the connection's base path is refused (`urlOf`). Test: `src/edge/connections/mapping.test.ts`.
- **Notices, app badges, mail and Web Push (G5).** The server-lane commands `notice` and `badge` reach the logic host
  through the `AppNotices` port (`AppLogicOptions.notices`, `workspaceServices` option `notices`); `EdgeNotices`
  implements it: parties become members through the new `PartyStore.userOf` (a party no current member holds is
  dropped), an app sends at most 120 a minute, each notice is kept per person (`NoticeStore`, `EdgeStores.notices`,
  `MemoryNoticeStore`; 500 per person) and delivered by the person's preferences: email per notice through
  `Mailer.notice` (one template, `noticeMessage`, SES and memory mailers), or a daily digest kept as a job
  (`DIGEST_APP`, handled by `JobRunner`'s new `system` handlers), and Web Push to each subscribed browser
  (`webPushSender`: payload-less, VAPID ES256 from `EdgeOptions.vapid`; the service worker at `/notices-worker.js`
  fetches `/notices/latest`; a subscription the push service drops is removed; only endpoints of the browsers' push
  services are taken, `isPushService`). A person lists, counts, opens and is mailed only notices and badges of
  workspaces they are still a member of. Routes (`noticeRoutes`):
  `GET /notices`, `GET /notices/latest`, `GET|POST /notices/<id>` (marks read, writes the notice's `$.app` state
  into the person's instance through the new `AppWake.open`, goes to `/apps/<id>/screens/<screen>`),
  `POST /notices/read`, `POST /notices/preferences`, `POST /notices/push`. Your apps' data gains each card's
  `badge`, `$.data.notices` and the unread count, preferences and push key under `$.data.home`. Titles, bodies and
  addresses are never reported. The guide's logic and effects topics and ui_logic_write describe both commands. Tests:
  `src/edge/notices/EdgeNotices.test.ts`, `src/edge/notices/webPush.test.ts`, `src/edge/mail/noticeMessage.test.ts`.
- **Payments for apps, as data.** Stripe is a record of the library's connection templates (stateui-mcp), and that a
  payment's state only moves forward is the library's logic module `business.payment.onlinePaymentLogic`, not code.
  What the edge adds: an endpoint's `leave` names the provider page in its answer: the http effect adds
  `leave: /leave/<sealed>`, and `LeavePages` redirects `GET` of it (303) for an hour, only to a host its template names
  (`leaveHosts`); a connection of no template sends no one. `{app.page}` fills an endpoint with the running app's page,
  for return URLs. A dataset hook delivery takes `when`, and delivered records are merged, not set: a null field keeps
  the record's value. A hook's `forward` (states ranked in code) is gone. The commerce guide topic says how to take a
  payment. Tests: `src/edge/connections/leave.test.ts`; statenet-server `src/connections/payments.test.ts`;
  stateui-mcp `test/onlinePaymentLogic.test.ts`.
- **The mock procedure `payment.charge` is gone.** Breaking. `DEMO_PROCEDURES` and `demoProcedures.ts` are removed;
  Tide & Timber's checkout places an order paid on delivery (seed 2 rebuilt). Test: stateui-mcp `test/showcase.test.ts`.
- **The library's online payment.** Seed 4 adds `business.payment.onlinePayment` (title, amount, currency, state,
  reported, refunded, for, providerId, paidAt), its logic module `business.payment.onlinePaymentLogic`, the connection
  template record `stripe`, its state set `business.payment.onlinePaymentState` (pending, paid, failed, refunded) and
  sample records. Test: stateui-mcp `npm run library:check`.
- **A change log per dataset, opt-in.** A dataset whose body holds `audit: true` (ui_data_write's `audit`, or the
  Data page's switch) has its authority record who changed which record and field, and whether it was added, changed or
  deleted: `DataChangeRecorder` over the `DataChangeLog` port (`EdgeStores.dataChanges`), the party through the
  workspace's `StampParties`. No value is stored or reported. `RecordChanges` diffs per-field fingerprints only while
  the log is on; a dataset without it costs nothing. `DataChangePurge` deletes entries older than the workspace's
  retention (365 days by default, 1 to 3650, set on the Data page) each hour. Apps read it through the server-lane
  effect `$.functions.host.history` (`historyCatalog`): a bound dataset by binding name, filtered by record, party
  and time, paged by `before`, 120 reads a minute, answered as `timeline` entries. The guide's topic `history`
  describes it. Tests: `src/stateui/infrastructure/sync/dataChanges.test.ts`, `src/edge/history/historyEffect.test.ts`,
  statenet-server `src/server/dataChanges.test.ts`.
- **`$.runtime.me`: who uses the app.** The host writes `{ owner, party, workspace, role }` (`RuntimeMe`,
  `readRuntimeMe`) to `$.runtime.me` on load from the page's `data-me` (app pages, live pages and the view relay's
  directory entries); it never syncs. Server-lane logic reads the same value (`AppLogic.setMe`, from the services'
  `me` option, set as each instance starts). The edge gives role `owner`, the org role, or `guest` for a shared app.
  Test: statenet-server `sharing.test.ts` ("should tell the app who uses it"), stateui-mcp `AppLogic.test.ts`.
- **Parties: one account per person in a workspace.** `PartyStore` (`EdgeStores.parties`, edge records `Parties`
  at `parties.<userId>` of the workspace) links a person to a party id, made when they join (own workspace, org
  creation, invite, SCIM, sign-in rules) or first asked for (a guest of a shared app); kept when they leave.
- **Stamped fields are set by the dataset's authority.** `stampRecords` (`DatasetNamespaces`, with `parties`): a new
  record gets `now` and the writer's party; another value, a later change of a stamp or a field write into an absent
  stamped record is refused. Test: statenet-server `recordRights.test.ts` ("should let Bob add notes stamped").
- **The `add` dataset setting.** People may add records and change only their own: bound rights `read` and `add`, and
  each added record gives its writer a `created` right. Accepted by the Data page route, `StateGrants` and permissions
  (`shared.add` texts). Test: statenet-server `recordRights.test.ts`.
- **Dataset families.** `DatasetHub` opens a family binding's member `<family>--<id>` from its `each` path, again
  when the path changes, when `DatasetFamilies.admits` finds the person's party in the readers record (the owner reads
  all), making it with the family's model (`ensure`); the readers are checked again as their records change, and a
  write to a binding with no member open is refused. A member has its family's setting unless given its own
  (`StateGrants.datasetSetting`); `DatasetAccess.partyOf` gives the party. Test: stateui-mcp `datasetHub.test.ts`
  ("should open the member of a dataset family").
- **The agent guide** describes stamps, the add setting, `$.runtime.me` and families. Fix: it said plain ephemeral
  paths reach everyone in the app; they reach the person's own views, and `@share` shows a value to the others.
  Test: `AppAuthorities.test.ts` ("should show two people in one shared-dataset app what the other shares").
- **`ui_model_write` takes `stamp`** in a field declaration.
- **AppWake: raise an event in an app's server logic from outside.** `AppWake.raise(target, name, payload)` starts the person's instance (the workspace's own by default) when it is not running, awaits its logic and writes `$.raised.app.event.<name>` as a person's write, holding the workspace open meanwhile; `fire` runs a due job, `record` adds an event for the agent. Test: stateui-mcp `src/config/appWake.test.ts`.
- **Durable jobs and the job runner.** The port `JobStore` (`sync`, `set`, `drop` for the logic; `claim`, `complete`, `retry`, `fail`, `remove` for the runner, each at the claimed version), `MemoryJobStore`, and `JobRunner`, which claims due jobs each second and fires them through AppWake: at least once with a run key per run, failed runs retried with a doubling backoff (30 s to 1 h) up to five tries, then failed and recorded as a `job.failed` event; an `every` moves on to its next time. `AppLogicOptions.jobs` and `WorkspaceServicesOptions.jobs` make each instance's server-lane timers jobs; saving an app or logic part with timers starts the owner's instance so its jobs are stored (`AuthorityInstanceStates.scheduleJobs`). The edge runs one runner over `EdgeStores.logicJobs` (memory when absent). The guide's logic topic and `ui_logic_write` describe the triggers. Test: stateui-mcp `src/config/jobRunner.test.ts` (a pending job fired by a server started after the one that stored it).
- **The library has a chat inbox.** The composed parts `conversationRail` and `threadList`, the screen pattern `chatInbox` (a rail, the threads of the open room and its messages; tabs on a phone), its sample models and datasets, and `chatView`'s `children.messages.typing` (stateui-mcp `library:build`). Covered by the library seed check.
- **Connections are a configurable REST system.** A connection and each endpoint carry headers whose values are filled from params and may name a secret of the connection (`{secret.<name>}`, kept sealed with `setNamedSecret`); an endpoint sends a JSON, form or text body, reads a JSON, text or CSV answer, maps each record by `@punyts/expression` expressions (`map`, `src/edge/connections/mapping.ts`), and reads cursor, page, offset or Link pages up to 20 a call (`callPages`, a next link on another origin refused). GET, PUT and DELETE are retried on 429 and 5xx, up to three tries, after `Retry-After` or a doubling wait under 10 s (`withRetry`). Breaking: `callEndpoint` takes `{ guard, signal?, sleep? }`; an endpoint answers records only when `records` is not empty. Tests: `src/edge/connections/mapping.test.ts`, statenet-server `src/connections/hooks.test.ts`.
- **A person's own connections.** A connection made `person` is used only by logic running for that person, over the workspace's of the same name (`ConnectionStore.get(workspaceId, name, person)`, the effect passes the instance's person); the Connections page shows a member of an org they do not manage only their own and lets them make one ("Just for me"). Test: statenet-server `src/connections/hooks.test.ts`.
- **Connection templates and the agent's tools for them.** `CONNECTION_TEMPLATES` (GitHub, OpenWeather, Mapbox geocoding, Gmail, Google Calendar, Slack, Postmark, Typeform), `takeTemplate`, and the agent tools `connection_templates` and `connection_take` (`connectionTools`; a workspace connection only for a person who manages the workspace). The connection facts and the logic guide describe them, the http effect, and hooks. Test: statenet-server `src/connections/hooks.test.ts`.
- **Hooks: inbound requests on a connection.** `POST /hooks/<id>` (an unguessable id): checked by an HMAC over the raw body in a named header (sha1, sha256 or sha512, hex or base64, with a prefix), a token, or a named `HookVerifier` (`EdgeOptions.hookAdapters`, the interface for Twilio-, mail- or Stripe-style adapters); at most 256 KB and 120 requests a minute a hook; kept first in the `HookInboxStore` port (`EdgeStores.hookInbox`), answered 200, then delivered: mapped into records of a workspace dataset (a key expression, or the delivery's own key), or raised as an event on an app's server logic through `AppWake` at `$.raised.app.event.<name>` with `{ delivery, body }`. Failed deliveries are retried five times with a growing wait. Bodies are never logged. The Connections page lists, adds and removes hooks and keeps their secrets. Tests: `src/edge/connections/hooks.test.ts`, statenet-server `src/connections/hooks.test.ts`.
- **A model call from app logic: `$.functions.host.ask`.** A server-lane effect (`askCatalog`, `askEffect`) that sends a prompt part with the request's input to a model behind the new port `EdgeModel` (`EdgeOptions.model`), with the answer model's schema as structured output, and answers the reply after `checkRecord` checked it against that model. Refused before any call: an unknown or broken prompt, an answer model a model cannot answer, an input over 100,000 characters, an app over 20 questions a minute, a payer whose agent budget is spent. Each call is charged to the agent budget (the workspace's owner in an own workspace, the person asking against the org's budget in an org's), a billed failure too. The report names the prompt and the dollars, never the prompt's text, the input or the answer. `MockEdgeModel` answers in tests. Test: `src/edge/model/askEffect.test.ts`.
- **Prompt parts and `ui_prompt_write`.** The library kind `prompts` (`UiPartBodies`, `PART_KEYS`, references and renames of its answer model), checked by `partErrors`, written whole by the tool `ui_prompt_write`; the logic guide's effects text describes `ask` and `pdf`. Test: stateui-mcp `test/libraryTools.test.ts` ("ui_prompt_write").
- **A document or slide deck printed to PDF on the server: `$.functions.host.pdf`.** A server-lane effect (`pdfCatalog`, `pdfEffect`) that prints the `document` or `slideDeck` node at a state path under a screen through the port `EdgePrinter` (`AgentBrowsers.printer`), on letter, A4 or legal paper, portrait or landscape, keeps the PDF as a media record of the workspace (`MediaEdge.keep`, stored at once) and answers that record, which the effect's `value` writes into state. Six prints an app a minute. `MockEdgePrinter` prints in tests. Test: `src/edge/print/pdfEffect.test.ts`.
- **The usage index is built without opening every part.** `UiPartRepository.readEach(kind, visit)` reads each
  part's body as stored (or as it is open here), sixteen at a time, and `UsageIndex.build` uses it. Fix: the first
  write in a workspace opened every part of the owner and kept each namespace in memory for the life of the process;
  an org of ten thousand assets held hundreds of MB, and the host's asset load ran out of heap on a large file.
  `StatenetPartRepository.test.ts` ("should read each part of a kind as stored without keeping it open …").
- **The part index rebuild loads only what the index lacks.** A part storage may give `heads(prefix)`, each saved
  address with its revision; the rebuild on a node's first index read then loads only the parts whose saved revision
  the index lacks or has older (an entry lost when a server stopped between a part and its derive), not every part.
  Fix: a storage without `addresses` (the servers' own) never rebuilt the index, so a lost entry stayed lost.
  `StatenetPartRepository.test.ts` ("should rebuild an entry the index lost …").
- **Parts are written together.** `UiPartRepository.writeAll` writes several parts, made or replaced from the revision
  read, all or none, under one write token (one save each of their namespaces and of the part index);
  `WritePart.executeAll` checks each part as `execute` does and stores them with it; `ReleasePart.executeAll`
  publishes releases of several parts in one write; `WriteAssets` writes each run of sets together. The edge's
  `writeFileAssets` writes many files as assets in writes of at most 8 MiB of text, and again one at a time when the
  authority refuses a batch, so a full store still answers `quota`. Tests: `StatenetPartRepository.test.ts`, the
  statenet-server asset tests.
- **The colours topic says every colour on a node comes from the theme.** A node's `theme` references tokens; a
  colour the theme lacks, such as a header bar that keeps one colour in every mode, goes into the theme first as a ranked
  colour set alike in the light and dark overlays, and the bar's node points at it. Only artwork keeps literal colours.
  The topic's index entry names node colours. Covered by `src/stateui/infrastructure/mcp/kits.test.ts`.
- **A node keeps an answered save until the aggregate has written it.** `MeshUpstream` sends each save the aggregate
  answered again on every new link until the aggregate says it holds it no longer (the coordination ask `held`, asked
  every `RECORDED_CHECK_MS`), instead of for 5 seconds, so two nodes hold a save however long the record refuses
  writes. `createCoordinator` takes `holds`; `RECORD_WINDOW_MS` is gone. Breaking. Test: `src/mesh/aggregate.test.ts`.
- **A removal without an epoch is made at the epoch the aggregate holds.** The `remove` message's epoch is optional;
  the aggregate fills in the epoch it holds the namespace at (held saves included) and answers it
  (`{ result: 'removed', epoch }`). `StateWriter.remove` and `move` use it instead of the index, which lags a
  takeover; `NamespaceWorkspaces.epochOf` is gone. Breaking. Test: `src/mesh/aggregate.test.ts`.
- **Liveness in the mesh.** The directory of nodes and the namespace leases live in the aggregate's memory
  (`Coordinator`); nodes reach them with the mesh messages `coordinate` and `coordinated`, and Postgres no longer
  holds them. A stopping server ends its leases before its link up closes (`OwnerMeshOptions.leaving`), so
  another takes its namespaces at once. A restarted aggregate adopts the leases nodes renew for `recoverMs` before it
  gives any out. Breaking. Test: statenet-server's `src/server/statenet.test.ts`.
- **`S3ByteObjects` is `createS3ObjectStore`, with `FileObjectStore` for a folder on the machine.** Breaking.
- **`createS3ObjectStore`, byte contents in an S3 bucket.** A `ObjectStore` over `@aws-sdk/client-s3`: multipart
  writes in 8 MiB parts, ranged reads, copy, delete and paged listing, under an optional prefix; exported from
  `./edge`. Test: `src/media/S3ObjectStore.test.ts`.

- **The logic guide names where a row's events land.** A node in a row template raises at its row's runtime path, `$.raised.runtime.nodes.<repeating node>.slots.<position>.…`, so a trigger takes `*` for the row; the value is `true`, so a rule reads the row from the selection. Before this, a rule on the template's own path never fired and nothing said why. Text only; covered by the guide tests.

- **The library's chat view is rebuilt.** Its records description names `own` (stateui-mcp `library:build`). Covered by the library seed check.

- **The presentations that draw bubbles are rebuilt.** material, cupertino, playful and roomy and their card looks set `message.appearance: bubbles`; tide takes white on its accent. Covered by ThemeOrgPresets.test.ts.

- **An asset file over 8 MiB is written in steps.** `writeFileAsset` sends at most 8 MiB of new segments per asset
  write, each step naming the segments earlier steps wrote by reference, so no sync message passes 16 MiB; a 23 MB
  Unity scene failed before. Tested by loading Synty's Dark Fantasy pack; no unit test.
- **A host task does not install the seed owners.** `startEdge` takes `installSeeds` (default true); a command run
  beside the live server (an org grant, an asset load) passes false, so it does not wait on the system owner the
  server holds ("The part is busy on another server"). Covered by statenet-server's `src/server/assets.test.ts`.

- **A theme write reports the base tokens its own overlay hides.** `WriteTheme`'s report and `ui_theme_write`'s answer carry `shadowed` (`{ path, overlay }`) when a base write sets a token the theme's own light, default or full overlay also sets, so the write would not show. The guide adds `hideBelow`/`showBelow` placements and currency placeholder formats. Test: `src/stateui/application/use-cases/WriteTheme.test.ts`.
- **Orgs grant their library to other workspaces.** `OrgLibrary` (`stores.library`) keeps `libraryGrants.<reader>`
  and the org's `storage` bytes as edge records, audited; only an org owner or the server grants, only the server
  sets bytes. Test: `src/edge/records/stores/orgs/OrgLibrary.test.ts`.
- **The library reads the publishers that grant the workspace.** `LibraryReleases` takes `granted()`, read again at
  most once a minute (`refresh`); a link to a publisher that no longer grants resolves to nothing. A granted
  publisher's parts are addressed `<slug>/asset/<name>` and `<slug>/bundle/<name>`. Test:
  `src/stateui/application/LibraryReleases.test.ts`.
- **An org's workspace keeps the bytes the server lets it.** `workspaceServices` takes `byteLimit` (cached a minute)
  for the tier's `limitOf`; `bytes.refreshLimit` reads it again. Covered by statenet-server's `assets.test.ts`.
- **Model, texture and source files are assets read and uploaded at `/assets`.** `GET|HEAD /assets/<owner>/<name>/<steps>`
  serves an asset's file as `/paths` serves a record (ranges, 206, 416, an `ETag` of the piece hashes, 304,
  `nosniff`), to the owner's members and to workspaces its library reaches (a public owner, or a publisher granting
  one of the viewer's workspaces); a release is `private, max-age=31536000, immutable`, the owner's own current
  asset `private, no-cache`. `POST /assets/<owner>/<name>?type=model|texture|source&meta=<JSON>` takes a file from a
  person who manages the owner (`writeFileAsset`: a GLB 2, a PNG or JPEG with its size, or any bytes for a source,
  split into 1 MiB segments the authority holds); 201, 200 unchanged, 413 past the limit or 100 MiB, 415, 400.
  Tested by statenet-server's `src/server/assets.test.ts`.
- **The assembled document names each file asset's owner.** `loadPartSource` fills `PartSource.assetOwners`: a
  linked asset's library owner, else the repository's `ownerId` (a workspace id, which `/assets` takes). Test:
  `src/stateui/application/partSource.test.ts`.
- **The edge serves a market.** `startEdge` takes `market: { make, seed }`: the `EdgeMarket` port is exported, its
  `MarketLibrary` is `edgeMarketLibrary` (`marketAssetUrl`), `/market` and below go to it, and its seed is
  installed into the system owner beside the product's. Covered by statenet-server's `assets.test.ts`.
- **The page reads runtime assets from `/assets`.** A media window on `$.runtime.assets.<name>.<steps>` reads its record from the document's `assets` and fetches `/assets/<owner>/<name>/<steps>` with the same one-range fetch and piece writes as `/paths` (`assetRecord`, `fillPieces`'s `url`). Tests: `src/stateui/browser/mediaWindow.test.ts` (assetRecord).
- **A model asset references its textures.** `partReferences` adds each texture a model asset names, so they load with it. Covered by the assemble tests in stateui-app.
- **The theme org's palettes are rebuilt.** White text on the mid accents of six light palettes, and zinc's muted chart colours (stateui-mcp `themes:build`). Covered by ThemeOrgPresets.test.ts.

- **The guide has a screen's inputs seeded so it never opens empty.** The data step says to seed what a screen filters or searches by (the dates of a stay, a search, a month) with values that show results: a trial inn opened on "Choose your dates" and no rooms. Fix: the presentation topic ran over its 4,000-character cap with the character guide; its list of what a presentation draws is shorter. Tests: `src/stateui/infrastructure/mcp` tests, stateui-mcp `test/toolSet.test.ts`.
- **The guide derives an app's look from its character, not its subject.** The plan says in a line who uses the app, the place, its price, its age and how it speaks (from the request, the rest invented to fit), and the palette, type, presentation and card look follow from it; the presentation topic lists each presentation by the character it carries, with places of any subject that have it; `ui_theme_create`'s `preset` says to choose by character, not the subject's usual colour. Two trials had every build of a request choose the same palette and presentation (docs/design/component-looks.md). Test: `src/stateui/infrastructure/mcp` tests.
- **The theme org's presentations carry the new component looks.** The presentations in `seed/5/theme` set the second and third tiers of component looks (stateui-components); their versions are bumped. Test: the seed tests.
- **A theme made from a platform preset keeps its presentation.** Fix: `ui_theme_create` with `preset` copied the preset's tokens and overlays but dropped the presentation facet it names, so a theme from `cupertino`, `material` or `fluent` drew every component with its defaults. A preset now carries its presentation's address, and the copy links that facet and names it. Tests: `WriteTheme.test.ts` ("should keep the presentation a preset names, linking its facet into the copy"), `ThemeOrgPresets.test.ts`.
- **The presentation topic lists each presentation's card looks.** It names the seven card looks, the two each presentation offers and when each suits, and says the presentation's own look is one choice of three. The theme seed gains the 24 card-look presentations and `universal.presentation.bundle` names them. Test: the guide tests (`npm test`).
- **The material and cupertino presentations are rebuilt** with the stateui-mcp fixes (`seed/5/theme`).
- **The agent chooses a presentation by the theme's mood.** The guide's presentation topic gives each presentation a mood beside its subjects and names the new looks, and build step 2 says to choose by mood, so two apps of one subject with different moods get different presentations. The theme org's 12 presentations are rebuilt with them (`seed/5/theme`).
- **`ui_component_get` takes a library part's dotted name, and `ui_model_write` shows a validators example.** A name such as `universal.composed.confirmDialog`, which no component has, is looked up by its last segment; the `validators` description shows `oneOf` as the list itself, which agents gave as `{ values }`. The library seed's booking and chat-first slot texts name the component. Test: stateui-mcp `patternCreate.test.ts` ("should give an owner component by its name or a dotted name ending in it…").
- **`ui_state_get` says what the closest part holds.** An unknown path's refusal lists up to 12 keys of the closest part that exists (`holds`), such as a dataset's record keys or a node's children. Test: stateui-mcp `test/runTools.test.ts` ("…name the closest node and what it holds for one that is nowhere").
- **A frame goes with its app, keeps its paths, and shows them.** Fix: `ui_delete` of an app left its `<app>-frame`, so an app of that name could not be framed again; the app's own components no longer block its delete (`deleteRule`'s `goesWith`) and are deleted with it. `ui_composed_write` refuses a frame's tree without children at its content or menu path. `ui_screen_create` takes over a screen only when its root is a bare panel or a bare frame, not any component placed whole. `ui_component_get` gives a frame's `frame` paths. Tests: stateui-mcp `patternCreate.test.ts` ("should delete the frame with its app…", "should refuse a frame write that drops its content path…").
- **`ui_component_get` gives the owner's components.** Fix: a component of the owner (a pattern's `confirmDialog`, a frame), which component search lists with `source: owner`, was an unknown component. `GetComponent` reads the owner's `components` part after the library and gives its tree, `exposes`, `app` and `source: owner`; the nearest names include the owner's. Test: stateui-mcp `patternCreate.test.ts` ("should give an owner component by its name, with the app it belongs to").
- **A refused call lists its blocking errors before its warnings.** `fail` puts the entries that are not warnings first, each kind keeping its order, so the first error of a refused write is the one that refused it. Covered by the tool tests in stateui-mcp.
- **The guide picks the shell from the app's use.** Step 1: a site visitors browse takes the website shell, a tool used at a desk a top or side menu, a phone app bottom tabs, entries read in turn a feed. Step 4: the frame's arrangement and header choice suit the subject. `ui_interact` and `ui_data_query` say that a test run saves records to its copy of a shared dataset (docs/design/framed-screens.md). Covered by stateui-mcp `toolSet.test.ts` (the instructions' size).
- **The library seed's top navigation and website shells have arrangements, and settings tabs stay tabs on a phone.** `seed/4` is rebuilt from stateui-mcp's library sources. Test: stateui-mcp `patternCreate.test.ts` (every arrangement and choice of every library pattern).
- **A node drops its link to a peer the directory stops naming, answering what waits on it.** Fix: a claim queued on the
  link to a server that was stopping waited, unsent, while the link tried a port that was gone, until the 15 s write
  timeout; every later claim of the namespace waited on it, so another server took over a stopped one's instances only
  after 15 s. `directoryChanged` now closes the links to peers no longer named, or named at another endpoint
  (`PeerLinks.prune`). Test: `src/mesh/ownerMesh.test.ts` (a claim waiting on the link to a node that stopped).
- **A component that belongs to an app may link that app's data.** Fix: `ui_composed_write` checked every composed component in a probe app with nothing bound, so a frame's header that showed a cart count from `$.data.session` was refused with `SUI-LINK-MISSING`, though the same link passed on a screen. A component with `app` is now checked with that app's `uses` bound and the parts they name loaded (`WritePart`, `validatePart`'s `uses`); a component of no app is checked as before. Test: stateui-mcp `patternCreate.test.ts` ("should let the frame link the data of its app, which a component of no app cannot").
- **An app can frame every screen with one shell.** `ui_app_create` takes `frame: { pattern, params?, arrangement? }`, a shell pattern with `frame`: it is copied once into the owner component `<app>-frame` (scoped to the app, written with the app as one change), its menu lists home and each placeholder (`menu: false` leaves one out), and home's pattern or tree and every placeholder are placed in it; the result adds `frame: { name, slots }`. `ui_screen_create` puts a new screen, or a placeholder it fills, in the start screen's frame, with slot paths under the frame's content; `frame: false` leaves it out, a name picks another frame, and the result's `menu` says whether the frame's menu lists the screen. A pattern that is not a shell is refused with those that are. `ui_pattern_write` takes `frame`, a pattern search hit shows it, `ui_composed_write` keeps a component's frame, and the guide's app and screens steps use the frame (docs/design/framed-screens.md). Tests: stateui-mcp `patternCreate.test.ts` ("framed screens").
- **A create follows the arrangement the search matched.** `ui_screen_create` and `ui_app_create`'s `home` that name a pattern without an `arrangement` take the one the tool set's latest `ui_patterns_search` matched to its need for that pattern (`MatchedArrangements`), else the first, and name it in the result (`arrangement`). The guide's step 5 says so. Test: stateui-mcp's `patternCreate.test.ts`.
- **Each page keeps its own values, and the unused texts are gone.** `appPage` takes the page's name (`page`, written as `data-page`), which the page's boot hands the host as `kept`, so the values a page keeps in the browser are apart from other pages'. The 164 texts of `text.ts` that no source names (left from the editor's removed script) are removed from every language. Tests: `HomeApp.test.ts`; stateui-app's `requests.browser.test.ts`.
- **A data write is checked against the stored model, not only the one read before.** Fix: a server checked a dataset's records against the model as it last read it, until another server's notice of a model change came, so a write of a new field right after a model change elsewhere was refused. When the model as read before refuses the records of a part write, `DatasetModels.refresh` reads it again and the records are checked once more; a live write it refuses has the model read again, so the write tried again finds it. Test: `src/stateui/infrastructure/statenet/StatenetPartRepository.test.ts`.
- **The view routes answer only what the server holds.** Breaking. `GET /edit/<id>/views/locale` and `GET /edit/<id>/views/code` are gone and `GET views/logic` answers `{ revision, failures, connections, functions }`: the page reads the rest from the app's document. `GET /edit/<id>/source` carries `code`, the stored themes, modules and models the app uses at their revisions. Covered by statenet-server's `viewRoutes.test.ts`.
- **A search names the closer arrangement of a tie.** When two arrangements' matched purpose phrases share as many words with the need, `ui_patterns_search` names the one whose phrase has fewer words the need lacks. The library seed adds a figures rail to the dashboard, a key-fields band to the record detail, tabs to settings, and the heading in the toolbar row to the record table and cards; its record cards and details no longer repeat a field already shown. Covered by stateui-mcp's `src/infrastructure/StateUiPatternCatalog.test.ts`.
- **The guide names the warning for screens laid out alike.** Step 8 says `ui_validate` warns of two screens laid out alike (`SUI-LAYOUT-ALIKE`), to keep only when they are meant to look alike. The library seed adds arrangements to sign-in (`centred-card`, `split-with-welcome`, `welcome-over`) and settings (`side-sections`, `one-page`), and a `cards` choice (`fit`, `pairs`, `rows`) to the card grids.
- **Screens start from a pattern's arrangement.** `ui_screen_create` takes `arrangement` and `ui_app_create`'s `home` takes `arrangement`, laid out by `treeOf`; an arrangement the pattern lacks is refused on that argument. `ui_patterns_search` finds a pattern by its arrangements' purposes too, lists each hit's `arrangements` (name to summary), names the one the need matched (`arrangement`), and shows a `choice` param's `options`. `ui_pattern_write` takes `arrangements` and `choice` params. The guide's plan step decides what each screen puts first and gives the most room, step 5 picks the arrangement, and step 8 asks that two screens on one pattern and arrangement be meant alike. The library and theme seeds hold the arrangements, the header choice and the presentations' section framing (docs/design/varied-screens.md). Tests: stateui-mcp `StateUiPatternCatalog.test.ts`, `patternCreate.test.ts`.
- **`OrgApp` writes `builder`; the data page's no-rights line is always its text.** Breaking. `OrgApp` writes
  `builder` instead of `notBuilder` and no longer writes `scimIsOn` or `scimIsOff`; `DataApp` writes `noRightsLine`
  whether or not the dataset has rights, which the page's logic shows while it has none. Test: `src/edge`.
- **The page writers send the tab a page opens on as `opensOn`.** Breaking. `homeData` writes `opensOn` instead of
  `tab` and `tabNow`; `OrgApp` and `AdminApp` write `opensOn` instead of `section`. Test: `src/edge/home/HomeApp.test.ts`.
- **The page writers send facts, not flags.** Breaking. `OrgApp`, `HomeApp`, `BillingApp`, `ConnectionsApp` and
  `DataApp` no longer write `no*`/`has*` flags; the org page gets `ssoAvailable`, `scimOn` and `scimMember` instead
  of `hasSso`, `noSso`, `noScim` and `noLeave`. Test: `src/edge/home/HomeApp.test.ts`.
- **Every palette of the theme org gives each colour a readable text.** The palettes' tones and categorical colours carry `text`, readable at 4.5:1 on their soft fill and the page in both modes, and the demo theme is rebuilt. The guide's theme colours name `text` and when to set it. Tests: stateui-mcp `test/showcase.test.ts`, `test/toolSet.test.ts`.
- **The theme org's presentations and palettes as tried on new apps.** The editorial, nativeForm, stage and Cupertino presentations underline their fields instead of hiding them; no presentation sets a shared elevation (editorial and minimal set flat cards), so classic, editorial, minimal, playful and stage are 2.0.0. The shadcn, zinc, Fluent and Cupertino palettes give their neutral tone a `base` apart from its `soft`, so a soft neutral chip shows its text. The guide's presentation text names `underline` and says elevation is set per component. Tests: stateui-mcp `test/themes.test.ts`, `test/showcase.test.ts`.
- **The settings script is gone; each page hears and writes the person's settings itself.** Breaking.
  `settingsScript.ts` (`/assets/settings.js`), `appPage`'s `settings` option, `app-page.js`'s `message.settings` and menu
  writes, and `stateuiHost.view` are removed. The `live` browser effect takes `settings: { mode, motion }`, the
  person's settings in use: shown in the live app unless an app pinned a mode, and kept as the page's `data-mode` and
  `data-motion` (`stateui/browser/liveAsk.ts`). A persona switch (`POST /settings/person` with `persona`) ends every
  settings stream of the person on this edge, so each page opens its stream again with its browser's cookie; this
  replaces the `BroadcastChannel`. Tests: `src/edge/http/pageScripts.test.ts`; statenet-server `agentRoutes.test.ts`.

- **`@punyts/statenet/stateui` exports `partContent` and `partHash`.** So a migration hashes a rewritten release as
  the tools do, without importing stateui-app. Test: `stateui-pg/src/migrations/propertyRenames.test.ts`.
- **`ui_tree` shows what the theme gives each node.** `themed: true` (not with `rendered`) puts each node's unset look
  properties on its line with their value and source, under the instance's active theme and the nodes above a tree started below the root, leaving out shape defaults;
  `UiAppValidator.themedReader`
  reads them. Test: `src/stateui/application/outline/formatTree.test.ts`.
- **`ui_tokens_list includeThemed` drops `shared`.** Breaking. Every themed property may take a shared default, so the
  flag said nothing.
- **The Theme view's read carries a presentation's settings.** `themeLayerParts` adds each resolved presentation's
  look properties to `values` as `presentation.<component>.<property>`.
- **The guide's `presentation` topic names the new settings and `ui_tree themed`.**
- **The theme and library seeds follow the new themed properties.**
- **The guide's theme step chooses a presentation.** Step 2 ends by choosing how the theme draws components, by the
  app's subject; the new topic `presentation` names the theme org's facets and the kind of app each suits, how to name
  one on a theme (`ui_theme_create` facets, or `ui_version` link then `set-facet`), `set-default` for a setting of the
  app's own, and to leave themed properties off nodes. Test: stateui-mcp's `src/infrastructure/mcp/instructions.test.ts`.
- **The theme seed holds the theme org's presentation facets.** `seed/5` gains twelve presentation facets and their
  pack, and the platform themes name theirs (stateui-mcp's `themes:build`).
- **The theme tools write and list presentation defaults.** `ui_theme_write` takes `set-default` and
  `remove-default` (`property`, `value`, `component`, `narrow`); `ui_tokens_list` with `includeThemed` lists each
  themed property with its values, node-only values and components. Test:
  `src/stateui/application/use-cases/WriteTheme.test.ts`.
- **A pattern's look values become suggestions in the screen it starts.** `treeOf` splits the pattern's tree with
  `UiAppValidator.suggestThemed`, keeping its `fixed` paths; `ui_composed_write` and `ui_pattern_write` take `fixed`.
  The library seed lists every button's `variant` as fixed. Test: `src/stateui/application/partAppCheck.test.ts`.
- **A translation change refused part way answers how far it got.** Fix: `POST views/locale` writes one tree at a time;
  a refusal after the first was saved left the page at a revision the app had moved past. It now answers the revision
  reached and the trees saved (`appRevision`, `saved`). `textBlock` and `SCRIPT_TEXTS`, which no page used since the
  editor's scripts went, are removed. Breaking. Test: `npm test` (src/edge).
- **Working values in `ui_logic_write`.** A unit `work.<name>` sets a working value of the logic and the value it
  starts with (`$.work.<name>`); `$.work` never syncs (each side keeps its own), and the logic guide says `$.data`
  holds only data. Test: the logic tools' tests.
- **The editor's inputs are its data.** Breaking. `EDITOR_INPUTS` names only facts: `noNotice`, `notBlank` and
  `noPersonas` are gone (the editor's rules set them from the notice and the personas), and `EDITOR_MODELS` lists
  the editor's five remaining models. Tests: statenet-server's `agentRoutes`, `inspectRoutes`, `statenet`.
- **The editor's shell removed.** Breaking. `/edit/<id>` and `/apps/<id>` are `appPage` pages: the editor
  document (the person's own, else Magnetic's with a notice) or the product's `magnetic-run` page, with the app beside
  it. `AppPageOptions` gains `live` (the app's id, namespace, run, stream paths, grant, 3D chunk, language and the
  chords it hands on), `pages` (the pages it places, by name) and `whole`; `appPageOf` reads a page back. The page
  raises `message.settings` when the person's settings change or a write of them is refused, and the host
  `message.hostKey` for a chord the live app took; a panel gains `read(path)` and `event(name, payload)`.
  `EDITOR_INPUTS` names where the server writes what it knows into the editor, `ZOOM_KEYS` the chords.
  `shell.ts`, `screens.ts`, `inspect.ts`, `raised.ts`, `history.ts`, `pages/own.ts`, `ownMaps.ts`, the pages'
  `*_HEARING` tables, `EDITOR_FIELDS`, `PAGE_OWN` and `/assets/{shell.css,shell.js,screens.js,inspect.js,editor.json}`
  are gone. Tests: `src/edge/http/pageScripts.test.ts`; statenet-server's `agentRoutes`, `inspectRoutes`,
  `sitePages` and `statenet` tests.

- **The live app leaves the page script.** The host raises `message.live` (what the live view shows) to
  the apps it mounts and answers their `live` effect (`liveAsk`: navigate, view, draw a node write ahead, undraw,
  follow a node and the data, set a value in the running app); a mode the editor pins wins over the person's
  settings. The document and revision reads, the write queue, the language shown, the State and Data tabs, the
  inspector's write drawing and the unit asks are the editor's logic. Breaking: `window.magneticReads`,
  `/assets/reads.js` (`editorReads.ts`) and the shell's `send`, `revision`, `request`, `showIn`,
  `previewLocale`, `openUnit` and `showView` are gone; `drawWrite` moved to `src/stateui/browser/`. Covered by
  `src/stateui/browser/liveAsk.test.ts` and `drawWrite.test.ts`.
- **The editor's canvas and views leave the page script.** The free area, the frame, the zoom drivers, the view
  switch, the window's media queries, Statenet's inset and the views' Back are the editor's logic;
  `magneticShell.canvas`, `noScreens`, `appView`, `showContext` and `window.magneticViews` are gone, and
  `screens.js` no longer hands the board its areas, frame or zoom. The panes' flags and the own-map entries of the
  flags the logic now writes by id are gone, and the Theme, Logic and Locale views hear nothing. The editor's data
  gains `viewLed`, `viewBack`, `componentsLook`, `componentsWritten` and the view kept. Breaking. Covered by the
  seed's build and the route tests.

- **The editor's address leaves the page script.** The address, Back and Forward, what it opens and the zoom
  chords in the editor are the editor's logic; `magneticShell.address` and `onZoomIn` are gone, and `screens.js` no
  longer carries the board's address. The editor's data gains `boardUrl` and `pageLanguage`. The running app's
  Ctrl+Shift+- back to the editor stays in the page script. Breaking. Covered by the seed's build and the route tests.
- **The editor's keys are out of the page.** Breaking. `/assets/shell.js` no longer hears the editor's keys (V, H, S,
  =, -, 0, 1, A, P, C, D, Undo, Redo, Delete, Alt+Arrow, Escape) or writes `keyHeard`, and `magneticShell.escape` is
  gone; the screens board no longer forwards Escape (`keys`). The editor binds them itself. The zoom chords stay, and
  `inspect.js` keeps only an Escape typed in the open Link chooser. Covered by magnetic's `test/systemSeed.test.ts`.
- **The agent's events are out of the page.** Breaking. `/assets/shell.js` no longer opens an `EventSource` on
  `/edit/<id>/events` or hands the editor its events (`talk.chatInbox` is gone): the editor's logic reads them as a
  streaming read. The page reads the app again when the conversation's count of turns done moves on. The
  `chat.disconnected` text moved to Magnetic. Covered by statenet-server's `agentRoutes.test.ts`.
- **The Blocks and placing are out of the page.** Breaking. `/assets/inspect.js` no longer lists the library, shows a
  layer, ranks the cards, places a component, a layout or a library block, or draws the zones of a block on the board:
  the editor's logic does (`BLOCKS_LOGIC`). The script draws the Blocks' node writes (`placeWrite`) in the live app
  before the server answers, as it does the inspector's, and tells the shell the app changed after a `blocksWrite`.
  `/assets/screens.js` no longer relays the live card's drop zones or the Layout layer's +, and hands the board its page's
  size; `magneticShell` loses `showBlocks`, `placeInto`, `dropInto` and the board layers, and hands the Blocks'
  icons to the editor's runtime. `/assets/layers.css`, `libraryRank.ts` and `HISTORY_JS` are removed, and the
  hearing table loses the Blocks' ids. Covered by `src/edge/http/history.test.ts` and statenet-server's
  `inspectRoutes.test.ts` and `ScreensPage.test.ts`.
- **The inspector's writes are out of the page.** Breaking. `/assets/inspect.js` no longer saves a property or the
  theme, removes or moves a part, or sends a section's node, logic or translation writes: the editor's logic does. The
  script draws each of those node writes in the live app before the server answers, takes it back when it is refused,
  opens a view or a logic unit a section asks for, and tells the shell the app changed. The Layout layer's remove is an ask of the logic. `/assets/shell.js` hears Ctrl+Z, Ctrl+Shift+Z, Delete and
  Alt+Arrow as the editor's keys (`undo`, `redo`, `delete`, `moveUp`, `moveDown`); Delete and Alt+Arrow take the
  key only while a part is selected. `EditorApp` mirrors the new fields. `localeRefusal` and ten texts the inspector
  no longer says are removed. Test: `src/edge/http/history.test.ts`.

- **The inspector's selection is out of the page.** Breaking. `/assets/inspect.js` no longer reads the selected part
  or draws its breadcrumb, heading and mark: the editor's logic does. The script hands it each document of the live
  app (`inspectLive`), also after a write it draws ahead of the server, asks for a part by `inspectPath`, stamps
  `inspectAgain` after a refusal, and follows the selection for the writes it still makes. `crumbs.ts`,
  `magneticScreens.markSelected`, the `crumb` hearing, the selection's own maps and five `inspect.*` texts are gone.
  Test: magnetic's `test/systemSeed.test.ts` (the editor's own map and records match).

- **The screens board is out of the page.** Breaking. `/assets/screens.js` no longer draws or changes the board:
  the board page's own logic does. The script reads the screens, the frame, the areas, the address and the
  inspector's marks into the editor's fields, moves the address, the zoom control and the live app as the board asks,
  and relays the inspector's presses on the live card. `SCREENS_HEARING` is empty, the board's own map and the
  Screens panel's hearing are removed, and the unused `screens.*` texts are gone. Test:
  magnetic `test/systemSeed.test.ts`, statenet-server `src/screens/ScreensPage.test.ts`.

- **Code mode is out of the page.** `/assets/code.js` and `src/edge/http/code.ts` are removed, with the Code
  pane's hearing and texts: the editor's logic lists, reads and writes the parts. The board's Code switch writes the
  editor's `codeMode` and reads it back. Breaking. Covered by magnetic's `test/systemSeed.test.ts`.
- **The editor's window is its own logic.** The shell no longer copies links, opens the running app, leaves for the
  board or keeps the frame, layers, model and screens' mode in `localStorage`: the editor's logic does, through browser
  effects and `navigate` with `tab`. The editor is mounted with `window`, and a panel's `leave` is now `window`
  (`PanelApp.window`). Breaking. Test: magnetic's `test/systemSeed.test.ts` (the mirror).

- **The editor's keys and what is open are its own logic.** The shell script no longer opens and closes the sheets,
  the Blocks modal or a side panel from a key or the address, nor carries out the editor's keys: it hands the editor a
  key it hears (`$.data.place.keyHeard`) and what the address asks to open (`openAsked`), keeps what the editor says is
  open (`openNow`) in the address and history, and lets go of placing, the selection or the chat when Escape comes back
  to it (`escapeAt`). Zooming between the editor, the running app and the board stays in the page, which the running
  app's page loads without an editor. The tool, layer and Blocks buttons and the Blocks modal are no longer own state of
  the page. The hearing loses 12 entries. Test in magnetic `test/systemSeed.test.ts`.
- **The editor's frame and choices are its own logic.** The shell script no longer chooses the frame's size, turns
  it, draws the tools and layers, opens and closes the chat, the agent's activity and the blank app's hint, or writes the
  Appearance sheet's choices: it keeps the frame and the layers in this browser and tells the board, carries out the
  zoom the editor asks (`$.data.choices.zoomGo`), tells the editor the look in use, whether the app has screens and
  whether a view other than Screens shows, and applies the answer of a settings write (`lookGo`) through
  `window.magneticSettings.written`, which settings.js now offers beside `write`. The hearing loses 34 entries; the chat,
  drawer and hint panes are fields of the editor's data. Test in magnetic `test/systemSeed.test.ts`.
- **The editor's chat is its own logic.** The shell script no longer folds the agent's events, sends requests,
  keeps what the next request is about or reads the agent use: it hands each event it hears, numbered, to
  `$.data.talk.chatInbox` and lets go of those the editor folded in, listens again each time an editor mounts, keeps
  the activity drawer's timer and the model chosen in this browser, and `magneticShell.ask` and `request` write the
  editor's `chatFocus` and `chatSent`. `contextOf` and `translatingOf` are gone; the hearing loses the chat's ten
  entries; `$.data.talk.` reaches the editor's logic. Test in magnetic `test/systemSeed.test.ts` (the fields and
  hearing match the seed's editor).
- **The editor's sheets are its own logic.** The Share, Mounts and feedback sheets and the Connections and Shared data
  panels no longer load or send from the shell script: the shell opens and closes the sheets for the address, and
  carries out what the sheets' logic hands it in `$.data.sheets.shellGo` (copy a link, open a page in a new tab, leave
  for the team defaults, ask the agent). The editor's data carries `teamDefaults`; writes to `$.data.sheets` and
  `$.data.canvas.sideHidden` reach the editor's logic (the side page hid only through its own logic before). The sheets'
  panes left the editor's own map. Test: magnetic's `test/systemSeed.test.ts`.
- **Fix: the editor's fields and hearing match the seed's editor again.** `EditorApp.ts` had drifted from magnetic's
  editor: the shell wrote `sideHidden` where no rule heard it, so Escape left the side page open, and threw on
  `sideUnitAsk`, so the Logic view could not open a unit at the side. The records, panes and hearing now match it.
  Test: magnetic's `test/systemSeed.test.ts` ("should give the editor's page script the fields and hearing the seed's
  editor was built with").

- **`views.ts` is gone: the side panel reads, shows and writes through its own logic.** The side's editors, the
  logic unit forms and the page script's writes to the panel moved to magnetic's side page and stateui-components'
  side functions. What only the page can do (the view selector and layers, the editor's zoom over a page's canvas,
  what the side covers of Statenet's canvas, the app scope for the unit forms, the board's language and where the side
  and the Locale view ask to go) is a block of `SHELL_JS`; `/assets/views.js` is no longer served. The graph route
  answers the theme `presets` the side's new-theme form offers. Breaking: `SIDE_HEARING` is empty and
  `SidePage.ts` exports only `SIDE_APP`, `SIDE_HEARING` and `SIDE`; `computedValue.ts`, `pressActions.ts`,
  `logicForms.ts` and `side/recordLabel.ts` are removed, and `PAGE_OWN` has no side panel. Covered by
  statenet-server's `sitePages.test.ts` and `src/edge/http/pageScripts.test.ts`.
- **Statenet's page reads and draws the tree through its own logic.** `views.ts` no longer reads the graph for the page, writes its cards, keeps its view or hears it: it opens the side's editors on the page's asks (`statenetAsk`), tells it the card the side shows, what covers its canvas, the parts made and when to read again, and drives its canvas from the editor's zoom. `STATENET_HEARING` is empty and `magnetic-statenet` has no own map. Breaking. Tests: statenet-server `sitePages.test.ts`, `viewRoutes.test.ts`.
- **The Logic view reads and writes through its page's own logic.** `views.ts` no longer draws its lanes or hears its
  cards: the page moves and deletes units through the editor's `logicWrite` and asks to open a unit at the side
  (`logicAsk`), where `views.ts` keeps the forms until the side panel moves (5d); it lights the unit open
  (`logicChosen`) and says the forms' line through the page (`logicSays`). Breaking: `LOGIC_HEARING` holds Back only.
  The editor's `writes` gain `logicWrite`. Covered by statenet-server's `sitePages.test.ts`.
- **The Locale view reads and writes through its page's own logic.** Its section of `views.ts` and `LOCALE_FIELDS_JS`
  are gone: the page script hears only Back, keeps the language translated into and the languages held from the
  editor, and acts on Show on the board and Open the run page. `localeFields.ts` is gone (its fields moved to
  stateui-components' `localeView`); `localeRefusal`, which the inspector uses, is in `src/edge/locale/localeRefusal.ts`.
  Breaking: `LOCALE_LANGUAGES` and `LOCALE_PAGE_ROWS` are gone and `LOCALE_HEARING` holds Back only. Tests in
  `localeRefusal.test.ts`.
- **A locale change writes several trees.** `POST /edit/<id>/views/locale` takes writes of any trees, writes each tree
  in turn at the revision the last answered, and answers the last revision with every warning; it refused a change
  of two trees before. Test in statenet-server's `src/server/viewRoutes.test.ts`.
- **The editor's agent is a port.** The turn loop, Magnetic's system prompt, `ClaudeModel`, the model menu, the web
  tools, the image-host rule and `MockAgentModel` moved to magnetic-agent (docs/design/magnetic-agent-repo.md).
  `src/edge/agent/EdgeAgent.ts` holds the port: `EdgeAgent` (`start`, `refusal`, `stop`, `isRunning`, `subscribe`,
  `stopAll`, `models`), `AgentHost` (what the edge lends the agent: budgets, chats, the browser flag, each workspace's
  services, tools and kits, the org's refusal, the connection facts), `EdgeAgentFactory` and `noAgent`, and what both
  sides share (`CONTEXT_TOGGLES`, `AgentEvent`, `TurnApp`, `TurnView`, `AGENT_WEB_MODES`, `TurnWeb`, `NO_WEB`,
  `BROWSER_TOOLS`, `withheldTools`, `KNOWLEDGE_INSTRUCTIONS`). `EdgeAgentOptions` takes `make` in place of `model`,
  `modelName`, `models`, `effort` and `limits`; `RunningEdge.turns` is `agent`; `DEFAULT_AGENT_MODEL` and
  `AgentEffort` moved. An edge given no agent refuses every turn with `NO_AGENT_MESSAGE`. `asAgent` and
  `MAGNETIC_AGENT_ID` are exported. statenet no longer depends on `@anthropic-ai/sdk`. Breaking. Test:
  `src/edge/agent/AgentSessions.test.ts` (the withheld tools); the loop's tests moved with it.
- **The editor is handed its app when it mounts, and its pages through their inputs.** The editor page carries the
  editor's data (`magnetic-editor-data`: the app's id, name and workspace) and writes it as changes the editor's logic
  hears once it is ready. A page the host attaches for an `embeddedApp` takes `write` (changes its logic hears) and
  gives `state`, what its own logic changed, so the editor hands its pages data through `inputs` and keeps theirs through
  `outputs`. The Theme view's glue left `views.ts`: the page gets its app, name, revision, the view shown, the way back
  and the theme Statenet opens from the editor, which keeps the theme it shows (`themeChosen`); the shell takes a
  revision a page keeps in the editor. Test: `npm test` (src/edge); the workspace's `e2e/` editor specs.
- **The agent's tools come as a core and archetype kits.** `kits.ts` (docs/design/mcp-archetype-kits.md) gives each
  archetype a kit: the tools of its groups (office, scene, play, drawing; none has tools yet) and its instructions, the
  archetype's guide and the pointer lines of its topics. The guide topics marked `kit` (slides, documents, the
  spreadsheet, diagram-shape, 2D play and 3D topics) leave the core instructions; `ui_guide <archetype>` answers the
  kit's instructions, and every topic stays readable. `KitSession` keeps one session's loaded kit: a successful
  `ui_app_create` or `ui_app_configure` with `archetype`, or `ui_guide <archetype>`, loads it, the two app tools answer
  it as `kit`, a tool of a kit not loaded fails with `kit-not-loaded`, and mode `all` lists every kit's tools from the
  start. The edge's agent adds the kit of the app's archetype to each turn's tools and system prompt and swaps it when a
  call sets another archetype; `GET /agent/tools` answers every kit beside the core. Breaking: `TurnWorkspace` and
  `AgentWorkspace` need `kits`. Tests: `src/stateui/infrastructure/mcp/kits.test.ts`, stateui-mcp's
  `test/toolSet.test.ts` and `src/infrastructure/mcp/instructions.test.ts`.
- **The edge backend's carry-over is removed.** `EdgeBackend` no longer has the optional `carryOver`, and `startEdge`
  no longer runs it before the server's orgs are made: the hosted database was reset after the edge state move, so no
  database holds the old edge tables. Breaking. Test: statenet-server's route tests.
- **A unique lookup key two owners claim at once goes to one of them.** Fix: `StateEdgeRecords.change` checked a
  unique key with `find` and then wrote, so two changes at once could both pass and the second owner's record was saved
  without its lookup row. It now claims the change's new unique keys through `EdgeRecordStorage.claim` first, throws
  `LookupTaken` when another owner's change claims one, then checks with `find` and writes, and gives the claim up
  (`EdgeRecordStorage.release`) once the save is durable or the change fails. Breaking: `EdgeRecordStorage` adds
  `claim` and `release`. Test: statenet-pg's
  `src/state/edgeRecords.test.ts`.
- **Show data in… a field's Value opens its chooser where it is drawn.** Fix: a property the part's events write (a
  field's Value) is drawn on the inspector's Events tab, while Show data in… and Change showed the Properties tab, where
  no chooser opened. The inspector now shows the Events tab for such a property. Test: the workspace's
  `e2e/build-by-hand.spec.ts`.
- **A refused translation shows what the app holds.** Fix: after a conflict or a refusal of a translation typed in the
  inspector, its typed text was kept: the write let go of nothing and the part read again as before. It now lets go
  of what was typed (`dropTyped`) and draws the fields again. Test: the workspace's `e2e/locale-view.spec.ts`.
- **Statenet's + adds a part again.** Fix: the page's write effect sends `what` as the view of its route, so the
  add's `what` (dataset, model, module, binding) overwrote `add` and the page posted to `views/dataset`, refused
  with 405. The add's kind is now `part` (`views/add` reads `part`). Tests: statenet-server's
  `src/server/viewRoutes.test.ts`, the workspace's `e2e/views.spec.ts`.
- **Assets: `ui_assets_search` and `ui_assets_write`.** Breaking. They replace `ui_icons_list` and `ui_icons_write`
  (`SearchAssets`, `WriteAssets`; `ListIcons` and `WriteIcons` are gone). The search narrows by type, taxonomy code, set
  and own or library, ranks with BM25 and fills with images by meaning, and counts by taxonomy code with no query;
  with no seed owners installed it falls back to the icons org in the component catalog (`ComponentCatalog.orgIcons`,
  `orgIconPack` replace `searchIcons` and `iconPacks`). `loadPartSource` loads the assets an app names, and an app's
  node names reach its assets in part references and the missing-parts check, and a link into `$.runtime.assets` inside
  an expression loads its asset. A shape or a prop may not take a library component's or an owner component's name,
  nor a composed component a shape's or a prop's. Tests:
  `src/stateui/application/partSource.test.ts`, `src/stateui/domain/partReferences.test.ts`, stateui-mcp's
  `test/assetTools.test.ts`.
- **The seeds are assets.** The icons org's icons, the universal org's shapes, props and clips, and the images org's
  images are `asset/` parts with a taxonomy, and their packs name `parts.assets`. A seed owner's parts the seed no
  longer holds are removed when its hash changes (`SeedTarget.partAddresses`). Test: `src/seed.test.ts`.
- **The Statenet tree addresses a dotted part name whole.** Fix: `$.assets.universal.bpmn.task` read its header and
  revision at `<owner>/asset/task`. Test: `src/edge/inspector/viewInfo.test.ts`.
- **The editor's Assets layer and branch.** The Blocks modal lists the public owners' shapes, props, images and clips
  (`GET views/blocks?layer=assets`), one chip per taxonomy root; pressing one links it into the owner's assets and
  places it as a component (`placeAsset`), and a clip says a figure plays it. The Statenet tree has `$.assets`. Tests:
  `src/edge/server/blocks.test.ts`, `src/edge/inspector/viewInfo.test.ts`.
- **The tool list says each thing once.** The working loop and its rules go on `ui_list` only (the server instructions
  hold them); the archetype, kind, part name and run-target app arguments are shorter; `ui_theme_create` refers to
  `ui_theme_write` for its result fields, `ui_app_configure` describes `uses` on its argument, and `ui_app_create` on
  `themes`, `data` and `logic`; `ui_model_write` leaves the field types and validators to their arguments; the theme
  presets drop their repeated titles and say the shadcn/ui family's shared phrase once (`describePresets`); the longest
  descriptions are reworded with every fact kept. The local server's tool list went from 95,827 to 89,494 characters.
  Tests: stateui-mcp `test/toolSet.test.ts`, `test/themePresets.test.ts`.
- **Searches and the guide follow the archetype.** `ui_app_create` and `ui_app_configure` take `archetype`.
  `ui_components_search`, `ui_patterns_search` and `ui_parts_search` take `archetype`: what fits comes first, the rest
  is marked `outside: true`, and a result whose best hit is outside is weak; `any` ranks them alike. Breaking:
  `ui_patterns_search` no longer takes `kind`. The topic `archetypes` lists them and `ui_guide <archetype>` answers one
  archetype's steps (`ARCHETYPE_GUIDES`); build step 1 starts with choosing it, and Magnetic's agent sets it on the
  first turn. Tests: `src/stateui/application/archetypeGuides.test.ts`, `use-cases/SearchComponents.test.ts`.
- **Children may be written as a list.** `ui_nodes_write`, `ui_app_create`, `ui_screen_create`, `ui_composed_write` and
  `ui_pattern_write` take a node's `children` as `[{ "@key", component, ... }]` and store it as the ordered map, so an agent
  whose JSON keys get sorted keeps the order; a value merged into a node and the app node take one too. The list key is
  `@key`, since `key` is a property of tables and lists; a duplicate or integer-like key is refused
  (`childrenListsToMaps`, `childrenOfNode`).
  `ui_nodes_write` returns `order`, the child keys of each map it changed in stored order. Test: stateui-mcp's
  `test/nodeTools.test.ts`.
- **Every tool takes the app paths it gives.** `ui_get` on an app reads the runtime form `screens.<s>.children…`,
  node operations take the stored form `screens.<s>.root.children…`, and `ui_tree` takes `root…`
  (`storedAppPath`, `runtimeNodePath` in `toolKit.ts`, `treePath`). Test: stateui-mcp's `test/nodeTools.test.ts`.
- **`ui_app_create` takes placeholder screens.** `screens: [{ name, title?, params? }]` adds each with a bare panel, so
  a menu can navigate to screens not built yet without `SUI-ROUTE-SCREEN`; `ui_screen_create` fills a placeholder,
  keeping its title and params. Test: stateui-mcp's `test/partAppTools.test.ts`.
- **A bare new screen names the screen patterns that fit it.** `ui_screen_create` returns `patterns` (up to three, by
  the screen's title or name) when the root has at most one child and the search is not weak. Test: stateui-mcp's
  `test/partAppTools.test.ts`.
- **Theme results list only the failing contrast pairs.** Breaking: `ui_theme_create` and `ui_theme_write` return
  `contrast: { checked, modes, failing }`, and the edge's theme routes `contrast` as the failing pairs; an unresolved
  pair counts as failing. A preset name given as `from` is refused with "give it as preset, not from". Tests:
  stateui-mcp's `test/themeTools.test.ts`, `test/themePresets.test.ts`.
- **Icon and component search match any word.** Results rank by how many words match, and a plural falls back to its
  singular, so "shopping bags cart" finds the cart icons. `ui_tokens_list` with no group or query returns the token
  names by group, without their values. Test: stateui-mcp's `test/tools.test.ts`.
- **The guide topic `commerce`, and shorter tool descriptions.** The topic covers the store patterns, products, adding
  to a bag with a rule, totals with `sumWhere` and checkout with `save-data`. The build steps say to name planned
  screens as placeholders and to write a screen one section per call. The external uses text moved from
  `ui_app_create` to the topic `parts`, and computes and effects in `ui_logic_write` point to their topics. Tests:
  stateui-mcp's `src/infrastructure/mcp/instructions.test.ts`, `test/toolSet.test.ts`.
- **The inspector's section writes go one at a time, each from the part as the one before wrote it.** Fix: an action added while another write was on its way was computed from the part before that write, so Redo added while Undo was being saved dropped the Undo. A section write waits for the one before; an Events write has the part read again as soon as it is drawn in the live app. A read answered after a later one was asked for is dropped, so a switch or field drawn from the part before a write no longer writes that part's value back (`e2e/inspector.spec.ts`).
- **The guide topic `drawing-play`.** How a drawing game runs: `play`, bodies, copies, contacts, keys and trying
  it with `ui_interact`; the instructions point to it. Tests: stateui-mcp's `src/infrastructure/mcp/instructions.test.ts`
  and `test/toolSet.test.ts`.
- **The inspector shows the app's value after a conflict or a refusal of a property's write.** Fix: the field kept the
  text typed, and the part read back as before started no compute. The property inspector's `drop` lets go of what
  was typed, and the part is drawn again even when it reads as before (`ed(fields, again)` in `shell.ts`,
  `inspect.ts`). Covered by the e2e `inspector.spec.ts` conflict and revision tests.
- **The editor's live screen shows each new revision again.** Fix: the attached app's `document` follower handed the
  host's own document to the embeddedApp, whose store merged the next revision into it, so the host planned that
  revision against itself, found nothing to write, and the tile kept the first revision until a reload. The follower
  now hands out a copy, and the runtime in the page is posted a copy as a frame is (`host.ts`). Covered by the e2e
  `EditorPage.ask`, which waits for the agent's words on the live screen.
- **A name typed in the Screens panel's Rename survives a reload of the list.** Fix: each reload wrote the screen's own
  name into the field, which came back as a change and replaced what was typed, so Rename renamed nothing. The field
  is now written what was typed, which is the screen's name until something else is typed (`screens.ts`). Covered by
  the e2e `screens.spec.ts` "a screen is copied with its parts, renamed, opened on, and the other deleted".
- **The Screens board's settings, and the rail's layers in a menu on a short window.** The Screens view's rail has a
  "..." at its top for the board's settings: Screens in a row (a slider, 1 to `SCREEN_COLUMNS_MOST`, 10) and the zoom
  below which the screens show only their names (a slider, 10% to 80%, 40% at first; a choice holds as it is, not
  capped by the share of the fit zoom), both kept in the browser. Below
  750px of height the page sets `isShort`, and the rail folds its layers into a menu whose buttons end in `Menu`.
  Breaking: `SCREEN_COLUMNS` is `SCREEN_COLUMNS_MOST` and `screenColumns` is a number. Tests: `src/edge/http`,
  magnetic's `test/systemSeed.test.ts`.
- **Every person has their own workspace; an org's budget or a person's credit pays for the agent.** The org policy
  `personalWorkspaces`, its refusal and its text are gone: `/new` and a remix make the app in the person's own
  workspace, and the agent's `ui_workspace` always lists it with each org where they build (owner, 2026-12-20). A turn
  in an org's app needs the org's `monthlyBudget` (`ORG_NO_AGENT` without one, `ORG_BUDGET_SPENT` once spent); the
  daily limit and the server's monthly cap hold only those. A turn in a person's own app needs agent use they bought or
  were given. `BudgetStore.check(userId, workspaceId)`; `AgentSpend` is `{ today, own, month, credit }`; `BudgetLimits`
  has no `perUserTotal`. Breaking. Docs: `docs/design/agent-use.md`. Tests: statenet-server's
  `src/server/enterprise.test.ts`, `agent.test.ts`, `agentRoutes.test.ts`, `billing.test.ts`.
- **The beta is gone.** `stores/beta.ts`, `server/betaRoutes.ts`, the `magnetic-beta` page, the sign-in's full notice,
  the free allowance on Admin and Agent use, the settings `places` and `betaOrgName`, `ServerOrg.kind` and the switch
  that closed making orgs are removed. Breaking. Tests: `src/edge/settings/Settings.test.ts`, statenet-server's
  `src/server/admin.test.ts`.
- **Search starts its background work after the seed install.** `EdgeSearch` has `start()`, which the edge calls once
  the seed owners are installed; the backend begins embedding and loading the product's knowledge there, so that work's
  memory never adds to the install's on a first start. Breaking: an `EdgeSearch` implements `start`. Test:
  statenet-server's `src/server/startEdge.test.ts`.
- **The inspector's breadcrumb stops at the selected part's parent.** The heading under it names the part; a screen or
  the app, which has no parent, shows no breadcrumb (`noCrumbs`). Test: magnetic's `test/systemSeed.test.ts` (the
  editor's own map).
- **The guide topic links.** How a node links to data: a `<-` key against a plain value, a list or grid linked to a
  dataset with `$row` in its row template, and one record on its own screen (a press copies `$row` and navigates; a
  screen param is loaded by a rule with `{ record: "$.data.products.{{ $.route.params.id }}" }`, since a link cannot
  read `$.route`). `SUI-LINK-*` errors name it; the spacing topic says only some components take a layout, and
  `SUI-LAYOUT-UNSUPPORTED` names spacing. `ui_nodes_write` says to write a large screen a section per call, since a
  long call can be cut off before it is sent. Tests: `src/stateui/infrastructure/mcp/errorGuide.test.ts`, stateui-mcp's
  `src/infrastructure/mcp/instructions.test.ts`.
- **The icons and images orgs ship their vectors.** `seed/7.embeddings.json` and `seed/8.embeddings.json` hold the
  vectors of the icons org's and the images org's parts, and those of the demo, library and themes orgs are made again
  for their seeds as they are now, so a server on an empty database copies every seed's vectors instead of embedding
  about 6,000 parts at start. Test: `statenet-server seed-embeddings`, then a start on an empty database that embeds
  nothing.
- **The Components view's previews.** `GET /edit/{app}/views/previews?names=[...]` draws up to 48 components as
  resolved, inert nodes: a built-in from its example in the component showcase app, a composed one (the workspace's in
  the app's scope, else the universal org's) from its tree with every composed component inside resolved; `on`, `@id`,
  links, own maps and `{{ }}` text are taken out, and shapes are left out. `?name=` gives one with its settings: a
  built-in's settable properties, or a composed component's exposed paths. Test:
  `src/edge/server/componentPreviews.test.ts`.
- **A component can belong to one app.** `ui_composed_write` takes `app` (`""` gives it back to the owner); naming an app
  the owner lacks, or one while other apps use the component, is refused. Assembling or writing any other app leaves
  the component out, so using it reads as an unknown component; renaming the app renames the scope. Test:
  stateui-mcp's `test/composedTools.test.ts`.
- **The universal org.** Breaking. Owner 6 is the universal org: the shapes org's seed (stateui-2d's) and the scene
  org's (`seed/9` moved to `seed/6`), with `UNIVERSAL_WORKSPACE_ID` and `SEED_OWNERS.universal` replacing the shapes and
  scene names. Only that owner installs from a package and the folder here together. Tests: `src/seed.test.ts`,
  `src/stateui/config/seeds.test.ts`.
- **The Components view as a board.** Its read gives the view's app, whether the owner is a person or an org, the
  universal org's components (read once per start) and each component's app; the library's entries carry their tier.
  Create takes a category and a scope (the view's app unless `owner`), details a scope, and a refusal says "The
  component was refused: …". The editor's zoom drives the view's canvas and shows its zoom. Test: statenet-server's
  `src/server/viewRoutes.test.ts`.
- **The editor's Components view.** `GET /edit/{app}/views/components` answers the owner's components with their
  trees, exposed paths, search fields and the apps and components that use each; `POST` creates one (a column panel
  holding a text), writes its details or tree, or deletes it, at its revision. A taken or library name and a component
  in use answer 400 with a reason, a stale revision 409. The view selector gains Components (`magnetic-components`,
  `/assets/components.json`, the `componentsPane`), whose page reads and writes through its own logic; `views.ts` only
  hands it the app and a stamp. Test: statenet-server's `src/server/viewRoutes.test.ts`.
- **`POST /edit/{app}/components` makes a part a component.** It writes the owner component from the part as stored,
  then replaces the part with a node that uses it, at the held revision. A root, a part inside a component and a taken
  or reserved name answer 400, a stale revision 409. The editor's `inspect` records gain `makeOpen`, `makeGo` and
  `makeWrite`. Test: statenet-server's `src/server/inspectRoutes.test.ts`.
- **The guide lists every logic function.** Operator functions are described while the paths of the rest still fit the
  topic, then "Also:" names the rest by path. Test: `src/stateui/infrastructure/mcp` tests.
- **The agent's instructions, the testing fixtures and the hand seeds title a panel with a heading child.** The
  to-do example, `sampleFormAndListApp`, `lumen-desktop` and `northwind-ops` no longer use the panel's header; the
  generated seeds are rebuilt. Test: `src/edge/http/actionSweep.test.ts` reads commands from a `disclosure`.
- **The inspector writes the selected part's links to state for the Data tab.** Breaking. `showPartData` writes
  `$.data.partData` from the state read when the tab opens, again on a selection and on a change of `$.data`; the paths
  tree, the path detail, the Changes feed and their `path` and `ask` hearings are gone. Test: `src/edge` tests.
- **Fix: selecting a part whose written-on values the live app does not hold yet no longer throws.** The live node's
  `read` copied each value before leaving out the undefined ones, and copying undefined threw, so the inspector did not
  open. Test: `src/stateui/browser` tests.
- **The inspector no longer hears Add to chat, Move or Delete presses.** Breaking. The editor's Properties tab dropped those
  buttons: `addToChat`, `moveSelected` and `remove` are gone from the hearing, `cannotRemove` is replaced by `hasSelection`
  (which hides the select hint), and the Delete key still deletes. Test: `src/edge` tests.
- **A screen's row gives the x-ray an `overlayZoom` of 0.667.** The x-ray is laid out at two thirds of the app's pixels and
  drawn back up, half as large again, at any zoom. Test: `src/edge/http` tests.
- **A screen's row has no `overlayZoom`.** The x-ray scales with the board's zoom, so nothing sets the overlay's zoom.
  Breaking. Test: `src/edge/http` tests.
- **The Link chooser's tests follow SUI-LINK-SETTING.** A part's setting is no longer offered to a link; an event's set still offers it. Tests: `src/edge/http/linkChoices.test.ts`, `pressActions.test.ts`, `linkSweep.test.ts`.
- **Fix: an attached site page no longer keeps a scrollbar's width free.** The panel a site page fills in an
  `embeddedApp` drops `scrollbar-gutter: stable`, so a page that fits, such as the editor's board, reaches the frame's
  right edge instead of stopping about 15px short; a page that overflows still scrolls. Test: none (layout only).
- **The Locale view offers stateui-app's `TRANSLATION_LANGUAGES`.** `LOCALE_LANGUAGES` is that list, so the view and
  the inspector's "Add a language" offer the same languages. Test: `src/edge/locale/localeFields.test.ts`.
- **The editor's inspector has Style, Events values and Data.** The component view keeps `writtenOn`;
  `inspect.ts` gives the Style tab the component's tokens and the node's theme (`styleTokens`, `styleTheme`,
  `styleNoteHidden`), saves the node theme on `style` as one node edit, and follows the written-on values into
  `liveState` for the Events tab; `ui_component_get`'s description names `writtenOn`. The old `inspector.state`
  texts are gone. Test: `npm test` (`src/edge/http`), `e2e/editor.spec.ts`.
- **Sync frames follow the sync message limit, and a link message may be 24 MiB.** The statenet service, the
  client server and the StateUI sync socket take frames up to `DEFAULT_SYNC_LIMITS.maxMessageSize` (16 MiB, from 4 MiB);
  `MAX_LINK_MESSAGE_BYTES` went from 16 MiB to 24 MiB so a link carries a message at that limit. Test:
  `src/stateui/domain/limits.test.ts`.
- **The inspector is a side panel, board tags are chips on the outline, and the host sends plain copies.** The editor's
  inspector opens from the rail as one of the side panels (`inspectorOpen` is gone) and unselects when another panel
  opens; a board shape's tag is a square accent chip on its outline; `host.ts` structured-clones what it sends and
  posts, so no store proxy crosses. Test: statenet-server's editor routes.
- **The editor's inspector reads and sets the running app's state.** `stateuiHost.liveNode` reads, sets and follows a
  node's values in the live app; `inspect.ts` follows the selected node's `state` properties into the editor's
  `liveState` and sets them on the property-inspector's `state` event. The library's component views keep
  `appliesWhen` and the `state`, `part`, `wording` and `written` flags, and `ui_component_get`'s description names
  them. Fix: `limits.test.ts` expects the 20000 node limit stateui-app has. Test: `src/stateui/domain/limits.test.ts`.
- **A screen pattern reads the models of the app's data.** `patternModels` reads each `uses.data` binding's dataset, model
  (its base merged) and code references, and `ui_screen_create` and `ui_app_create` pass them to `applyPattern`, so a
  general pattern's field params are checked against the model and filled from it. The library seed has the nine
  general screen patterns and eight general drawn parts, and drops 290 per-model patterns and 131 family parts. Test:
  `src/stateui/application/partAppCheck.test.ts`.
- **The Theme view's layers and the Themes panel are served, and page copies stop piling up copies of parts.** The
  theme route gives every theme and facet with its light and dark values (`themeLayers.ts`, dark now including
  `elevation.`) and takes `facet`, `add`, `default`, `remove` and `delete` (a theme no app uses). A person's copy of
  a Magnetic page reuses an earlier numbered copy of a part whose body is the same (`earlierCopy`), and a remade copy
  deletes the parts its last copy made that nothing uses (`PersonPages.sweep`). The screens board carries the live
  card's Preview and Code (`screens.ts` calls `code.js`'s enter and leave; `code.js` redraws the board); the top
  bar's switch is gone. The seed's duplicate shape, spacing and elevation facets are merged. Test:
  `src/stateui/application/copyAppParts.test.ts`; checked in the editor.
- **Placing and moving a part are drawn by the board, and Undo is the write effects' history.** The live card's
  `dropZones` are drawn in the board's inspect drawing, which hears a zone's hover, press and drop; `inspect.ts`
  only makes the node write (`commitDrop`). The inspector's Move button places the selected part again. The
  inspector's own layer, shield, overlay and follow loop are removed. Writes carry their step as `undo`
  (`history.ts`: `effectWrite`, `undoOf`); placing names the new node so its step removes it, and a move's step
  moves the part back. Ctrl+Z and Ctrl+Shift+Z write `history.run` (`shell.stepHistory`); a replayed step reads
  the part again. Breaking: `recorded`, `undone`, `redone`, `UNDO_STEPS` and `shell.keepLogicStep` are removed.
  Test: `src/edge/http/history.test.ts`; checked in the editor.
- **Fix: the inspector draws no boxes over an x-ray.** While Layout, Data or Logic covers the app (`shell.appCovered`), the
  selected node's tag and the hover and drop boxes are not drawn over the x-ray; Boxes still shows them. Checked in the
  editor.
- **Fix: a press on an x-ray's backdrop no longer reaches the hidden app.** The backdrop takes presses and stops them
  there. Checked in the editor.
- **The x-ray layers hide the app under them.** The backdrop of Layout, Data and Logic is solid (`.xdim`), so the
  components no longer show through around the x-ray; Boxes shows the app as laid out. Checked in the editor.
- **The Boxes layer shows the real layout of the live app.** A fourth layer on the rail outlines every node at its measured
  box (`inspect`): containers dashed with a tag of their key, layout and settings, parts thin with their tag on hover. The
  pointer over a box shades the padding and the gaps between children of its container, and its own when it is one; a
  press selects it in the inspector. The agent is told the Layout context for it. Checked in the editor
  (`docs/design/editor-boxes-layer.md`).
- **Fix: the x-ray's + is centred in its circle.** It is a plus drawn as two strokes (`plusMark`), not a text "+", which sat
  on the font's baseline off the centre. Checked in the editor.
- **An x-ray card's children sit inside it, and the screen has a ⚙.** A card's head stands over a rule and its children
  and + are set in behind a line down the left, so a part reads as inside its container, not beside it. The focus's
  breadcrumb has a ⚙ at the root too, which selects the screen's node in the inspector. Checked in the editor.
- **A part of a toolbar has no Place in its parent.** A parent that arranges its children itself (`takesChildren` or
  `childComponents` without `layout`) gives them no parent layout, so the inspector draws no placement fields for them.
  Test: `reads.test.ts` ("should give a part of a parent that arranges its children itself, a toolbar, no parent
  layout").
- **A component that arranges its children itself is an x-ray container.** A toolbar, tabs, a menu, an accordion and
  the other components whose shape takes children (`takesChildren` or `childComponents`) are cards with a + in the
  Layout layer, their layout named by the component (`LayoutBox.accepts` lists what their children may be). Aimed at
  one that lists its children's components, the library shows only those. Test: `viewInfo.test.ts` ("should make a
  component that arranges its children itself a container …").
- **The inspector's properties are in groups that open and close.** Text, Settings, Options, Look, Motion and
  interaction, Layout and Place in its parent, each a disclosure; Text and Settings open at first, and what the person
  opens or closes is kept in the browser for every part. A property's Look or Motion group comes from the editor
  library (`InspectorComponent.groups`, from the catalog's shared properties and partials). Every property is drawn:
  the cap of 30 is gone. Test: `reads.test.ts` ("should group the properties a component merged from a shared
  set …").
- **The x-ray's rows open their properties and, in Layout, delete.** A ⚙ and a ✕ beside each row, card head and the
  focus (not the screen's root), shown while the pointer is over them: the ⚙ selects the box in the inspector, a
  container included, and the ✕ removes it from its container (`shell.removePart`), unselecting it when it held the
  selection. Checked in the editor; no test covers it.
- **Data and Logic layers as x-rays, one layer at a time, and an aimed library of components only.** Breaking. The
  Screens view's layers are one at a time and share one focus per screen. Logic lists the parts whose component fires
  events, with what their handlers run and the rules that run on their press, and a part with none dimmed; its badges
  on the real boxes are gone. Data lists the parts that link state paths, with each link, and a field or records part
  with none dimmed. Containers with nothing of the layer are left out. The library opened by a Layout + shows its
  Components only, its tabs hidden (`$.data.blocks.blockAimed`). `LayoutBox` gains `events`, `links` and `takesData`.
  Test: `src/edge/inspector/viewInfo.test.ts` ("should give each box the events its component fires …").
- **The Layout layer is an x-ray of the screen's containers.** Breaking. The layer no longer outlines every node or
  draws a schematic: it shows one container at a time over the app dimmed, its child containers as cards and its parts
  as rows, a breadcrumb back to the root, and a + on each container that opens the library's Components aimed at it;
  the component pressed is added at the container's end and selected. Pressing a part selects it in the inspector;
  pressing a container focuses it. On a live tile the focus lies over the container's real box. `LayoutBox` gains
  `container` (a layout of its own, or a shape with `layout: true`), and `layoutOf` takes the library's shapes.
  Test: `src/edge/inspector/viewInfo.test.ts` ("should mark the containers …").
- **Two composed parts for a twelfth hundred businesses.** The library seed adds the drawings the twelfth hundred
  businesses' screens needed that no part already served: `lightningProtectionPlan` (air terminals, the conductor loop,
  down conductors and ground rods on a roof) and `courtLayout` (a court's lines, net posts, fence and drainage slope).
  The other 198 screens are patterns or reuse 38 existing parts. The library holds 473 parts.
  Test: `src/seed.test.ts`.
- **Composed parts consolidated: pattern-shaped parts removed, near copies merged.** Breaking. The library seed drops the
  1,148 parts whose components a screen pattern already places (a table, filters, stats, alerts, a chart, a calendar, a
  board or a form, with made-up rows), keeping those that fill three or more screens, those on a shared app's screen and
  the building blocks; merges 64 parts that copied another for a different trade into the one they copied; and drops 6
  that no screen uses. Parts renamed for the job: `bookmobileStops` is `stopRouteMap`, `chimneyReport`
  `inspectionReport`, `airfieldInspection` `inspectionChecklist`, `horseHaulStops` `haulStops`, `poolWaterTest`
  `waterTestDose`, `aquariumReadings` `waterReadingsChart`, `beadWall` `stockBinWall`, `culinaryStations`
  `kitchenStations`, `intakeDiagnostics` `deviceIntake`, `sheriffPatrolZones` `patrolZones`, `treeBlocks` `blockMap`,
  `rentalFleetBoard` `fleetStatusBoard`, `complaintMap` `caseMap`, `discCourseMap` `holeCourseMap`, `cheeseCase`
  `displayCase`, `stallBoard` `horseStalls` and `hoopPlacement` `embroideryPlacement`. The library holds 471 parts.
  Test: `src/seed.test.ts`.
- **Sixteen composed parts for an eleventh hundred businesses, filled reuse first.** The library seed adds the parts
  the eleventh hundred businesses' screens needed that no part already served: `skidSpeed`, `expertReport`, `pileDrivingLog`, `siteForecast`, `roundRobinPool`,
  `terrazzoFloor`, `pondLinerPlan`, `pilePlan`, `securementPlan`, `cabinDeckPlan`, `gemGradingReport`, `crashSceneDiagram`, `corneaEvaluation`, `spineCurve`, `bmxTrackMap`, `masterKeyChart`. `expertReport` is a signed report written for the job rather than one trade, and fills five
  businesses' report screens. The hundred's other screens are patterns (97) or existing parts (87).
  Test: `src/seed.test.ts`.
- **A hundred and ninety-seven composed parts for a tenth hundred businesses.** The library seed adds the
  screens of the tenth hundred businesses in the catalog: forms and entries (`velvetAntlerHarvest`, `greenRiceBuys`,
  `barrelMeasurements`, `letterpressTicket`, `playgroundAudit`, `foamTakeoff`, `foamThicknessCheck`, `coinGrading`,
  `reptileFeeding`, `honorBoxTally`, `wigHeadMeasure`, `placardCheck`, `crateQuote`, `recruitScreener`,
  `installmentPlanCalc`, `apostilleOrder`, `fireAssayBatch`, `sweepDebrisLog`, `ventAirflowReadings`,
  `nannyPlacementSteps`, `poleClimbLog`, `culinaryPracticals`, `eslPlacement`, `curfewLog`, `pantryVisits`,
  `dragTimeSlips`, `cartDailyTally`, `treeInspections`, `houseboatCheckout`, `hookTimingCheck`, `phoneIntake`,
  `ringResize`, `easementMonitoring`), documents (`truckSpecSheet`, `hazmatShippingPaper`, `soilNutrientReport`,
  `assayCertificate`, `timeshareListing`), lists, boards, calendars and charts (`quailHatchRates`, `shrimpTankWater`,
  `truffleHunts`, `sorghumBrix`, `canoeBuildLog`, `gunsmithJobs`, `mosaicCommissions`, `patternStorage`,
  `reflowProfile`, `saunaKitOrders`, `tideWorkWindows`, `particleCounts`, `sidingOrder`, `hideLots`, `tanningDrums`,
  `bellPartials`, `coinBuyOffers`, `stampApprovals`, `fishLandings`, `standHarvestBoard`, `kiteRepairs`,
  `riverFlowReport`, `hearingFollowUps`, `wigOrders`, `scrubOrders`, `trophyTeamOrders`, `trailerLotStock`,
  `forkliftLoadChart`, `forkliftServicePlans`, `truckRecon`, `oilDegreeDays`, `packageHoldLog`, `cardRackReorders`,
  `engravingQueue`, `sheetRoyalties`, `foleyCueSheet`, `roleBreakdown`, `auditionSlots`, `giftRangeChart`,
  `campaignMilestones`, `comparableDeals`, `catalogEarnings`, `catalogBids`, `taxNoticeTracker`, `apostilleRoute`,
  `trademarkDocket`, `markClearance`, `towerRentLadder`, `hangarWaitlist`, `soilSampleIntake`, `timeshareWeeks`,
  `taxAppealTracker`, `assessedValueCompare`, `mappingDeliverables`, `subtitleTiming`, `subtitleQueue`, `pollQuotas`,
  `pollCallShifts`, `birdSiteVisits`, `cleaningOutputGain`, `sharpsKioskPickups`, `sharpsContainers`, `cleanoutRooms`,
  `keepItems`, `nannyMatches`, `eslLevels`, `reentryGoals`, `gripStrengthChart`, `prostheticFittings`, `lasikDayList`,
  `geneticTestResults`, `limbVolumeChart`, `compressionGarmentOrders`, `mohsDayCases`, `medicalEquipmentLoans`,
  `nurseAssignmentBoard`, `nurseCredentials`, `pinballFaults`, `dragElapsedTimes`, `dogVaccineCheck`,
  `farmSchoolVisits`, `orchestraRehearsals`, `jazzSetTimes`, `wineByGlass`, `openBottleTracker`, `tortillaCounts`,
  `supperSeatings`, `fishFryCounts`, `sewingRepairQueue`, `phonePartsStock`, `jewelryEnvelopes`, `petMemorials`,
  `societyArtifacts`, `civilProcessPapers`) and drawings and maps (`quailBrooderPens`, `elkPastureRotation`,
  `shrimpRaceways`, `truffleTreeGrid`, `wildRiceBeds`, `sorghumEvaporator`, `canoeStations`, `mosaicCartoon`,
  `letterpressForm`, `castingPattern`, `pcbPlacement`, `saunaPlan`, `playgroundFallZones`, `seawallSection`,
  `cleanroomLayout`, `sidingElevation`, `bellProfile`, `stampAlbumPage`, `reptileRack`, `fishIceCase`, `kiteFrame`,
  `flyBins`, `audiogramChart`, `scrubEmbroideryProof`, `trophyPlateLayout`, `horseTrailerPlan`, `horseVanStalls`,
  `horseHaulStops`, `boatTrailerLoad`, `boatTransportRoute`, `exportCrateDrawing`, `oilDeliveryRoute`, `mailboxWall`,
  `cardFoldLayout`, `foleyPits`, `focusRoomSetup`, `valuationBridge`, `leasedTowerSites`, `hangarRow`,
  `droneFlightGrid`, `birdNettingPlan`, `lotSweepRoute`, `panelArrayCleaning`, `poleYard`, `culinaryStations`,
  `pantryShelves`, `handSplintMeasure`, `residualLimbMeasure`, `cornealMap`, `familyPedigree`, `mohsStageMap`,
  `pinballFloor`, `dogParkYards`, `pettingBarns`, `orchestraSeating`, `jazzTables`, `salsaBarWells`,
  `hotDogCartSpots`, `treehouseMap`, `houseboatDock`, `browMapping`, `petPlotMap`, `historyWalkTour`, `easementMap`,
  `sheriffPatrolZones`).
  Test: `test/library.test.ts`, `test/libraryTake.test.ts`.
- **A hundred and eighty-five composed parts for a ninth hundred businesses.** The library seed adds the
  screens of the ninth hundred businesses in the catalog: forms and entries (`leafGrades`, `slabMoistureTest`,
  `poleBarnQuote`, `headFitting`, `climbChecklist`, `runnerFitSession`, `refillSales`, `skateSetupBuilder`,
  `inflatableSetup`, `bikeReturnCheck`, `benefitsChecklist`, `wetlandPlotForm`, `vetVisitRecord`, `pumpOutManifest`,
  `barrierTreatment`, `groomSkillSignoffs`, `qualificationScores`, `naturopathIntake`, `catchWeighOut`,
  `tableStampCards`, `winterizingChecklist`, `intermentRecord`), documents (`lightingQuote`, `jewelryLineSheet`,
  `oysterMenuBoard`), charts (`firingCurve`, `smokeTemperatures`, `moromiReadings`, `flowAndOutput`, `horseWorkHours`,
  `speciesTally`, `eggGradeResults`, `sortStations`, `scanPageCounts`, `lienRedemptions`, `reserveFundingPlan`,
  `recoveryClassSplit`, `analyteResults`, `mattressMaterials`, `commoditySales`, `barberStudentHours`,
  `readingLevelGains`, `tubingSessions`, `aquariumReadings`), lists, boards and calendars (`kindlingDates`,
  `logHomeStages`, `bootBench`, `gamePrintRun`, `scanBatches`, `treatmentTimeline`, `robotBuilds`, `advocateCaseload`,
  `drinkQueue`, `dollRepairWard`, `summerWeeks`, `certificateRequests`) and drawings and maps (`hutchRows`,
  `shadeBeds`, `tobaccoBarnTiers`, `spawnShelves`, `logCourses`, `postLayout`, `stairSection`, `boreProfile`,
  `towerAntennaStack`, `kilnCarSetting`, `smokerRacks`, `toyCutList`, `guideSpacing`, `footTracing`,
  `penstockProfile`, `hairColorWall`, `footPressureScan`, `beadWall`, `homeSalesLot`, `modelFloorPlan`,
  `dispenserLevels`, `lakeHops`, `weightAndBalance`, `launchSites`, `carriageRoute`, `sightingChart`, `fuelingRoute`,
  `eggPalletPack`, `baleYard`, `gameComponentSheet`, `rvSpaceMap`, `huntingTractMap`, `modelSiteBase`,
  `failureSiteSketch`, `delineationMap`, `testPitGrid`, `houseCallRoute`, `teardownStations`, `yardSprayRoute`,
  `clinicFloorChairs`, `hvacLabStations`, `droneCourseField`, `primaryToothChart`, `loungeChairs`, `graftZones`,
  `furnitureFloor`, `tubingLanes`, `emergenceCase`, `payPondMap`, `dimSumCarts`, `cottageMap`, `meadowPlots`,
  `unitStatusMap`, `wardenZones`, `infestationMap`).
  Test: `test/library.test.ts`, `test/libraryTake.test.ts`.
- **The agent and a remote stateui-mcp are told how to use knowledge_search.** `KNOWLEDGE_INSTRUCTIONS` is appended
  to the agent's system prompt (`agentSystemPrompt`'s `knowledge`) and to `/agent/tools`' instructions when the
  server's search tools include `knowledge_search`: search for the business or need before planning an app, and for
  the design before choosing a theme or designing a screen. Test: `src/edge/agent/AgentSessions.test.ts`.
- **A hundred and twenty-nine composed parts for an eighth hundred businesses.** The library seed adds the
  screens of the eighth hundred businesses in the catalog: forms and entries (`uPickTally`, `fleeceGrades`,
  `peanutGrades`, `pipeVoicing`, `hoseAssembly`, `moveSurvey`, `refurbGrades`, `crateReturns`, `poolWaterTest`,
  `stickLog`, `dailySheet`, `boardScores`), documents (`stopList`, `estateBinder`, `floodCertificate`,
  `screeningReport`, `procedureQuote`), charts (`frostProtection`, `flockRecord`, `weightLoss`, `fermentLog`,
  `drawWeightTest`, `cureProfile`, `strengthGain`, `planPayments`, `taskSuccess`, `voidingDiary`, `seizureLog`,
  `prenatalFlow`, `weighIns`, `unitHeadcount`), lists, boards and calendars (`bowBench`, `lensJobs`, `vehicleRuns`,
  `machineRepairTickets`, `taxCaseBoard`, `parentingCalendar`, `dentureCases`, `placementBoard`, `housekeepingBoard`,
  `clockBench`) and drawings and maps (`curingBarn`, `greenhouseBays`, `paddockRotation`, `charcuterieRoom`,
  `saltPans`, `shedElevation`, `boxBlank`, `ovenRacks`, `platingLine`, `frameTrace`, `waterTaxiStops`, `trolleyLoop`,
  `fuelIslands`, `showroomLayout`, `toolCribBins`, `cheeseCase`, `cellarBins`, `ventingLayout`, `serverRack`,
  `spliceMap`, `floodZoneMap`, `roomStaging`, `parcelLayers`, `rampSlope`, `sprinklerCoverage`, `treeSurvey`,
  `keyBoard`, `lightPlan`, `rangeLayout`, `mazeMap`, `ziplineCourse`, `triCourse`, `boardMovement`, `agingCabinet`,
  `catSuiteBoard`, `mooringField`, `bookmobileStops`).
  Test: `test/library.test.ts`, `test/libraryTake.test.ts`.
- **Building an app by hand in the editor works end to end.** Fixes found building a car parts store in the editor
  alone, with no agent:
  - The Data view names a dataset's facets by their fields' titles; a taken name answers 400; an empty dataset is
    made by setting and removing a temporary record; parts made from a dataset stay drawn on the board. Tests:
    `statenet-server/src/server/viewRoutes.test.ts`.
  - A model field has a Required switch in the side panel.
  - Link offers a text or number field for a field of either type, and a computed value (an expression over the app's
    data, such as `sum(map, price, qty)`); pending property saves are flushed before Link opens. Test:
    `src/edge/http/computedValue.test.ts`.
  - `nameFrom` lowercases an all-capitals word: "SKU" is `sku`, "Order ID" `orderId`. Test:
    `src/edge/inspector/editInfo.test.ts`.
  - Fix: Save a record writes its press and result rules with `runs: 'browser'`. On the server, the fields they read
    could be empty: a table's `current` record never syncs. The server still checks the record saved. Tests:
    `editInfo.test.ts`, `statenet-server/src/server/inspectRoutes.test.ts`.
  - Removing a save's press rule removes its result rule too (`ScopeUnit.results`). Before, the removal was refused,
    because the result rule would name a missing `as`. Test: `editInfo.test.ts`.
  - The inspector names a part with no name (Name it), so logic and links can reach it.
  - Fix: the Logic view's form lines take ids from their keys. Positional ids put a line in another line's row, so a
    choice showed the options of the line that was there before. Test: `src/edge/http/logicForms.test.ts`.
  - Fix: the run page opens the screen its address names. The stored route of the person's instance no longer wins
    over it (`stateuiHost` holds the asked screen until the instance is laid).
  - Fix: on a load, the host takes each top-level data value the synced state holds from the state whole
    (`syncedData` in `src/stateui/browser/host.ts`). The runtime lays the state's data over the document's key by
    key, so a record removed since the app was assembled stayed shown: an emptied cart still listed its lines after
    a reload. Checked in the browser.
  - Fix: Name it rewrites the links and `on` targets that named the part by its key. The Required switch and a type
    change keep the rest of a field's declaration (all of it, or its label, description and sensitive after a type
    change).
- **A hundred and thirty-four composed parts for a seventh hundred businesses.** The library seed adds the
  screens of the seventh hundred businesses in the catalog: forms and entries (`gradeOut`, `stillRuns`, `plateTuning`,
  `unitTally`, `colorOrder`, `tradeInGrading`, `dishAim`, `rescueReport`, `repoCondition`, `endScores`), documents
  (`blendSheet`, `stitchOut`, `benefitEstimate`, `placementSlip`, `rateIndication`, `haccpPoints`, `mediationAgenda`,
  `termsSheet`, `homeStudyChecklist`, `skillSheet`), charts (`storageTemps`, `chillHours`, `smokehouseLog`,
  `springLoadTest`, `reeferTrace`, `sizeRun`, `fittingResults`, `drawSchedule`, `coverageReport`, `radonResult`,
  `spirometry`, `tympanogram`, `licenseHours`, `sweatEquity`, `bloodSupply`, `fryPlan`, `scaleHouseTickets`), lists,
  boards and calendars (`hullerReceipts`, `violinBench`, `riderBoard`, `bestByList`, `shotBoard`, `pitchTracker`,
  `petClaims`, `virtualWaitingRoom`, `benefitClaims`, `procedureBoard`, `courtBookings`, `counterQueue`) and drawings
  and maps (`shakeMap`, `flightPens`, `trapLines`, `panelNesting`, `trussProfile`, `crateDrawing`, `hoopPlacement`,
  `flatPattern`, `armoredStops`, `truckLoadPlan`, `stowagePlan`, `tireRackMap`, `paperCutDown`, `bayPlanogram`,
  `roomMeasure`, `tinWall`, `sheetIndex`, `programLayers`, `exchangeTimeline`, `boothPlan`, `facadeSurvey`, `beamCheck`,
  `soundingsMap`, `registerPlan`, `jointCount`, `pocketChart`, `puttingCourse`, `preserveFields`, `houseTourRoute`,
  `boatLineups`, `curlingDraw`, `glampMap`, `boatYardMap`, `lashMap`, `landfillCells`).
  Test: `test/library.test.ts`, `test/libraryTake.test.ts`.
- **A remote stateui-mcp gets the server's search tools.** `/agent/tools` lists `data_search`, `data_similar` and
  `knowledge_search` beside the workspace's tools, as the edge's own agent has them. Covered by statenet-server's
  `src/server/search.test.ts`.
- **A hundred and fifty composed parts for a sixth hundred businesses.** The library seed adds the
  screens of the sixth hundred businesses in the catalog: forms and entries (`roundupSheet`, `hullLayup`,
  `sailMeasurements`, `gearInspection`, `bindingRelease`, `seatingAssessment`, `merchantApplication`, `workingLengths`,
  `diveLog`, `claimingSlips`, `inspectionResult`), documents (`packoutReport`, `cycleRecord`, `repairBilling`,
  `scheduleOfAccounts`, `bindingAuthority`, `experienceMod`, `scheduleOfLoss`, `holterSummary`, `beneficiaryBudget`),
  lists and boards (`inBondLog`, `standingOrderGrid`, `surfacingQueue`, `submissionQueue`, `echoWorklist`, `taxRoll`,
  `delinquentNotices`) and drawings and maps (`berryRows`, `baleStack`, `tubeLayout`, `deckLayout`, `sailPlan`,
  `dieLayout`, `harnessBoard`, `ringCourses`, `seatMap`, `escortRoutes`, `deliveryPath`, `adPlacement`, `tourRoute`,
  `trailerYard`, `scaffoldElevation`, `fundsTracing`, `plantingPlan`, `turningCounts`, `signalTiming`, `boringPlan`,
  `boringLog`, `photometricGrid`, `seatAssignments`, `veinMap`, `targetScores`, `tableFloor`, `ropesLayout`,
  `tableSeating`, `carSpots`, `stationAssignments`, `dippingCabinet`, `engravingProof`, `gutterRun`, `inspectionRoute`,
  `canalMap`).
  Test: `test/library.test.ts`, `test/libraryTake.test.ts`.
- **The edge opens the shapes org's own showcase.** Every signed-in person uses the shapes org's board, brought up to
  its seed at each start, instead of a copy in their workspace that a changed seed never reached. `reach` tries the
  shapes org first (`use`), the tenant serves it as an org app, Your apps lists it as "Shapes · use", and the edge
  installs the starters with the new `shapeShowcase: false`. A copy a workspace already holds opens the org's board.
  Fix: `seeds.test.ts`, deleted by mistake in the fifth hundred businesses commit, is back.
  Test: `src/stateui/config/seeds.test.ts` ("should leave the shapes showcase out of a workspace when shapeShowcase is
  off"); statenet-server `src/server/startEdge.test.ts`.
- **A hundred and forty-one composed parts for a fifth hundred businesses.** The library seed adds the
  screens of the fifth hundred businesses in the catalog: forms and entries (`kilnLog`, `phLog`, `lambingRecord`,
  `cuppingScores`, `provisionOrder`, `lamenessExam`, `visitObservation`, `scaleTests`), documents (`scheduledProcess`,
  `orthoticPrescription`, `escrowAnalysis`, `divisionOrder`, `splitSheet`, `editDecisionList`, `wardAccounting`,
  `simulationOrder`), lists and boards (`lossTriangle`, `interestDeck`, `delinquencyQueue`, `respiteBookings`,
  `recordingQueue`, `indexBook`, `caseloadBoard`) and drawings and maps (`bogMap`, `trellisMap`, `bladeSpec`,
  `panelCartoon`, `frameGeometry`, `hideNesting`, `railingElevation`, `turbineLayout`, `uldPlan`, `kitchenLayout`,
  `boothMap`, `stoneLayout`, `ladderDiagram`, `towerElevation`, `stackingPlan`, `noiseContours`, `dewarMap`,
  `discCourseMap`, `midwayMap`, `bodyChart`, `audioWiring`).
  Test: `test/library.test.ts`, `test/libraryTake.test.ts`.
- **A hundred and twenty-six composed parts for a fourth hundred businesses.** The library seed adds the
  screens of the fourth hundred businesses in the catalog: forms and entries (`hiveInspections`, `serveAttempts`,
  `intakeDiagnostics`, `saddleFit`, `shoeingRecord`, `feedingLog`, `screeningOrder`), documents (`deviceHistoryRecord`,
  `hazmatBol`, `eobDocument`, `affidavitOfService`, `banquetEventOrder`, `adverseAction`, `custodyForm`), lists and
  boards (`switchList`, `newsRundown`, `shareRegister`, `evidenceLog`, `zoningCases`, `lifeguardRotation`,
  `immunizationSchedule`) and drawings and maps (`udiLabel`, `lawTag`, `capacityPlate`, `irrigationZones`, `standMap`,
  `tapLines`, `tileLayout`, `compartmentLoad`, `towMakeup`, `rampMap`, `familyTree`, `parcelMap`, `shellfishTags`,
  `leaseGear`, `boardShape`, `dockLayout`, `frameDesign`, `stallBoard`).
  Test: `test/library.test.ts`, `test/libraryTake.test.ts`.
- **A hundred and forty composed parts for a third hundred businesses.** The library seed adds the screens
  of the third hundred businesses in the catalog: forms and entries (`feedCall`, `grainShrink`, `goldBuy`,
  `lensOrder`, `principalLimit`, `infusionRecord`, `driverBank`, `smokerLog`), documents (`batchTicket`,
  `ginSettlement`, `exciseReturn`, `ownerStatement`, `postageStatement`, `hoodReport`, `birthRecord`, `nightAudit`),
  lists and boards (`penSheet`, `runList`, `courtDocket`, `ballotTracking`, `prenatalFlowsheet`, `amortizationSchedule`)
  and drawings and maps (`orchardRows`, `seamPlan`, `deckFraming`, `pickPlan`, `binLevels`, `cartLoad`, `panelLayout`,
  `vinCertLabel`, `stallMap`, `rollGang`, `skinTestGrid`, `rackMap`, `rollOffs`, `pipelinePatrols`, `roadCondition`).
  Fix: stat values in 76 parts were text with commas, signs or units ("60,500", "$3.87", "37%"), which the stat shows
  as a dash; they are numbers now, with `format`, `currency`, `fractionDigits` and `_unit`.
  Test: `test/library.test.ts`, `test/libraryTake.test.ts`.
- **Library seed 4 takes a hundred and eighteen composed parts for a hundred new businesses**
  (`universal.composed.bundle` 1.14.0). Test: `src/seed.test.ts`.
- **A write of an app no longer loads every component its owner has.** `loadPartSource` took a library component an
  app names (`panel`, `text`) as a missing part and loaded every component of the owner, so an owner with 393 made each
  node write, and each assembly of its live document, take about 800 ms. For a name the owner has no part of, it now loads
  only the owner's parts of near names (`nearestNames`), which the error names. A node write takes about 150 ms. Fix.
  Test: `src/stateui/application/partSource.test.ts`.
- **An editor that opens builds its owner's usage index.** `GET /edit/<id>/source` starts the build, which the first
  write waited for (1.4 s for an owner with hundreds of parts). Fix.
- **A dropped block is selected as soon as it is drawn.** `drawnDocument` returns the document and the node paths its
  adds made, `window.magneticReads.draw` returns those paths, and the inspector selects the dropped node from them
  without waiting for the server's answer. Test: `src/edge/inspector/drawWrite.test.ts`.
- **Library seed 4 takes a hundred and sixty-one composed parts for a second hundred businesses**
  (`universal.composed.bundle` 1.13.0). Test: `src/seed.test.ts`.
- **A Saved line stays its full time after a quick second save.** Each line the editor's views say cancels the clearing an
  earlier Saved set up, so a save made within 1.5 s of the one before keeps its Saved instead of losing it at once to
  the earlier save's timer. Fix. Covered by e2e `build-by-hand.spec.ts`, "Statenet: a model with fields of three types, one
  removed, and a dataset of it with records added and edited, bound to the app".
- **Record and field rights on a workspace's datasets.** A dataset's setting gains "Only what you allow" (`read`).
  The Data page lists and gives rights to change, or ask to change, the dataset, a record, a field of every record or a
  field of a record, to a person, the org's members, a role or a group, and takes them back (`do: give`, `do:
  remove`; at most 64 per holder and dataset). Whoever adds a record gets a `created` write entry on it under
  "Only what you allow" and "Wait for your approval". `StateGrants.boundAccess` carries a token for every right the
  person holds, signed to the person for a right of their org; `datasetAccessFor` gives the workspace services the
  access, a watch that renews the dataset's sessions when its rights change, and the `created` hook. The hub emits
  `sync.access` `{ write, bound }` to an instance's clients in its binding names, and the view host writes it to
  `$.runtime.access`. Breaking: `Access.grant` is `grants` throughout. Covered by `DatasetSession.test.ts`
  ("writablePatterns") and statenet-server's `src/server/recordRights.test.ts`.
- **The editor reads the app it edits in the page.** `window.magneticReads` (`/assets/reads.js`,
  `src/edge/browser/editorReads.ts` over `src/edge/inspector/reads.ts`) computes a node, what it may name, the screens,
  a screen's layout and the State tab from the document the live view holds, the editor library
  (`/assets/editor-library.json`, gzipped with an ETag) and the app's source (`GET /edit/<id>/source`, datasets as their
  model only). The app view message carries the part revision (`part`), the host raises `stateui:document`, and the
  shell takes its revision from it. A node write is drawn at once (`drawWrite.ts`, the host's `draw` and `undraw`)
  before the server confirms it. An instance reuses its assembly until its app or a part of the owner changes
  (`AuthorityInstanceStates.watchParts`). Breaking: `GET /edit/<id>/node`, `scope`, `screens`, `state` and
  `views/screen` are removed. Covered by `reads.test.ts`, `drawWrite.test.ts`, statenet-server's `inspectRoutes.test.ts`
  and stateui-mcp's `instanceStates.test.ts`.
- **The spreadsheet topics cover who may edit.** `sheet-commands` lists `canEdit`, `viewOnly`, `locked`,
  `protect`, `unprotect` and `protectedRanges`; `spreadsheets` names the viewer's Edit link. Library seed 4 carries the
  viewer with it. Covered by the guide's size test and the seed check.
- **The spreadsheet topics cover the new functions, conditional formats and range charts.** `spreadsheets` lists the
  functions, the part `universal.sheets.chart` and pages over a dataset (`sources`, `source`); `sheet-commands` lists `conditionalFormats`, `highlight`,
  `clearHighlights` and the range data. Library seed 4 carries the chart part and the editor 2.3. Covered by
  `src/stateui/config/seeds.test.ts`.
- **The `spreadsheets` guide topic covers workbooks.** Sheets in tabs, references across sheets, the workbook model, a
  sheet linked to a record and the viewer part `universal.sheets.viewer`; library seed 4 carries them. The styles, exposed
  state and commands move to a new topic, `sheet-commands`, so each stays under the topic cap. Covered by
  `src/stateui/config/seeds.test.ts` and stateui-mcp's guide tests.
- **Fix: a placed composed part keeps its nodes when another view changes one.** The live view host descended an
  instance change only along the app document, which holds just the placing node's overrides, so the first change below
  a node the part brings (the spreadsheet editor's toolbar after Undo) was written whole and replaced that node. It now
  descends along the document with its composed parts expanded (`expandComposed`). Test:
  `src/stateui/browser/documentUpdate.test.ts`.
- **Library seed 4 takes sixty-four composed parts for a hundred more businesses** (`universal.composed.bundle`
  1.12.0). Test: `src/seed.test.ts`.
- **Library seed 4 takes twelve composed parts for a machine shop, an airport services desk, home health, a mine and a
  courier** (`universal.composed.bundle` 1.11.0). Test: `src/seed.test.ts`.
- **Library seed 4 takes four composed parts for a dry cleaner** (`universal.composed.bundle` 1.10.0). Test:
  `src/seed.test.ts`.
- **Library seed 4 takes twelve composed parts for an auto repair shop, a bakery and an accounting firm**
  (`universal.composed.bundle` 1.9.0). Test: `src/seed.test.ts`.
- **Library seed 4 takes two composed parts for a plumber and a daycare** (`universal.composed.bundle` 1.8.0): the
  takeoff on a plan and the staffing schedule against ratios. Test: `src/seed.test.ts`.
- **Library seed 4 takes eleven composed parts for farms, a vending operator and a uniform service**
  (`universal.composed.bundle` 1.7.0): the task timer, chute-side entry, milk shipments, field operation, grain bins,
  scale weighing and ticket, piece-rate tickets, floor plan, visit proof and garment scanning. Test: `src/seed.test.ts`.
- **Library seed 4 takes six composed parts for a veterinary clinic** (`universal.composed.bundle` 1.6.0): the rabies
  and travel health certificates, the dispensing label, the inpatient treatment sheet, the anesthesia record and a
  pet's report card. Test: `src/seed.test.ts`.
- **Library seed 4 takes nine composed parts for a dental office** (`universal.composed.bundle` 1.5.0): the tooth
  chart, perio chart, clinical images, visit coding, eligibility check, prescription entry, controlled substance
  signing, note signing and chart access audit. Test: `src/seed.test.ts`.
- **A dataset dropped on a bare table or chart fills its columns or series.** A table without columns takes a column
  for each field of the dataset's model it shows as it is, up to six; a chart without series takes the first text or
  date field as x and up to three number fields as series. `POST views/blocks` with `component` answers the `fill`
  (`fieldsFill`), and the editor writes it with the link; the screen's records parts say `bare`. Tests:
  `src/edge/server/blocks.test.ts`, `src/edge/inspector/editInfo.test.ts`, statenet-server's `blocksRoutes.test.ts`.
- **Library seed 4 takes fifty composed parts for single businesses** (`universal.composed.bundle` 1.4.0): from the ID
  check, receiving check and cash count of a liquor store to the deal worksheet and F&I menu of a car dealership, the
  trust reconciliation and offer comparison of a realtor, the drug review and controlled register of a pharmacy, and
  the room grid, rate calendar, kitchen tickets and spot map of a hotel or resort. Test: `src/seed.test.ts`.
- **A block is placed in drop zones that fit it.** Pressing any card of the Blocks modal closes it and outlines where
  that block can go. A component goes in a layout section, as before. A dataset goes on a part of the screen that shows
  records: dropped there, it is bound in the app and that part's records property is linked to it. A screen with no
  such part takes the dataset on the board. A theme or a logic module goes on the whole board. A screen goes in a gap
  before or after the screens' cards, and the agent is asked to put it there. Board zones are a layer of the board page
  that follows it. The screen's info (`GET views/screen`) lists its `records` parts, found by `recordsProperty`. Placing
  a block returns to the tool it was picked with, and the blank app's hint goes while anything is placed. Breaking: a theme or a dataset is no longer used on the press alone.
  Tests: `src/edge/inspector/editInfo.test.ts` ("should find the property a component shows records from…"),
  `src/edge/inspector/viewInfo.test.ts` ("should list the parts of a screen that show records…"), `e2e/editor.spec.ts`
  ("has a tab for each layer of blocks, and makes a theme pressed and dropped on the board the app's theme").
- **Library seed 4 holds the spreadsheet editor as the composed part `universal.sheets.spreadsheet`.** The pattern
  `universal.sheets.editor` places it, and the `spreadsheets` guide topic says to place the part and reach the sheet
  as `#spreadsheet.children.grid.trigger`. Test: `library:build` in stateui-mcp regenerates and validates the seed.
- **An app page writes a settings menu's change only when it differs from the look in use.** A menu linked to the look or language raises `change` when the page sets it (a persona applied, another page), and that is not the person's choice: `settingsMode`, `settingsMotion` and `settingsLanguage` now write only a value other than the page's `data-mode`, `data-motion` or `lang`. Fix: applying a persona's look no longer saved it as the base setting. Test: `e2e/personas.spec.ts`.
- **The live view page says when its changes are not saved.** `statenetChannel` takes `onSaving`, called from the
  server's `saving` messages and from `statenet.left` for the server's client; the view page writes `data-saving`
  (`on`, `off`, off as well when nothing is heard within 3 seconds) and `PAGE_CSS` draws a notice above the app while
  off. A change made then was silently undone when the server came back. Test:
  `src/stateui/browser/statenetChannel.test.ts`.
- **Northwind Ops shows its latest orders without empty rows, and its tables as cards on phones.** Fix: the dashboard's
  query took a window of six orders but left the table's total at every order, so the table drew grey placeholders for
  the rest; a set after it caps the total at six. The orders, products and latest-orders tables stack below `md`, with
  quantity, priority, created and SKU hidden there. Test: `src/stateui/config/seeds.test.ts`.
- **Library seed 4 takes the thirteen composed parts for business screens** (`universal.composed.bundle` 1.2.0):
  filter bar, object header, KPI tile, activity timeline, approval panel, line-item editor, POS keypad, slot picker,
  barcode field, pivot table, reconciliation matcher, gantt chart and import mapper. Test: `src/seed.test.ts`.
- **A line over the board while a component is placed.** Pressing a component's card in the Blocks modal shows
  "Click where the <component> goes. Escape cancels." with a Cancel button over the board, not only in the inspector's
  status. A click outside every layout keeps the component in hand and says to point inside a layout. The editor's
  `blocks` records add `placingHint` and `notPlacing` (`placingPart.hidden`), and `placingCancel` is heard. Test:
  `e2e/editor.spec.ts` ("a component pressed and then clicked in the app lands there", "the placing line's Cancel lets
  go of the component").
- **The spreadsheets guide names the border sides and the border, rowHeight and columnWidth commands.** Library seed 4
  takes the editor with its Borders menu and Format submenu. Test: `src/stateui` (the seed digest).
- **Fix: a page no longer flips between two layouts at some widths.** A page's scroller (`.page-app > .stateui-panel`,
  and a filled site page's) keeps the scrollbar's room with `scrollbar-gutter: stable`. Before, at a width where a
  layout collapsing below `md` made the page short enough to lose its scrollbar, the scrollbar's 15px moved it back
  above `md`, and the page flipped for ever (Magnetic's home at 776px). Checked in the browser.
- **The editor's blocks in a modal.** The rail's Blocks button (A) opens a modal with a tab for each layer the library has
  parts for (components, screens, themes, data, logic), a chip for each group, and a grid of cards, each an icon over a
  name. `GET views/blocks?layer=` lists the library's blocks of a layer with their icons' path data. `POST views/blocks`
  makes a theme preset the app's default theme, or writes a library dataset as the owner's own, its model linked, and
  binds it under the name the library's screens read. Screens and logic modules are asked of the agent. Escape closes
  the modal first. A panel's
  `write` carries icons' path data (`$.runtime.icons`), and `/components` names each component's icon. Breaking: the
  components panel beside the rail and its `magnetic.library` setting are gone, and `library` is no longer an editor
  pane. Tests: `src/edge/server/blocks.test.ts`, `src/edge/http/libraryRank.test.ts`.
- **The editor's page scripts are parsed in a test.** A name declared twice at a script's top stops the whole editor;
  `src/edge/http/pageScripts.test.ts` compiles the shell, inspect and views scripts.
- **Two more shape showcase apps as starters.** `shape-showcase-work` and `shape-showcase-world` install with the others. Test: `src/stateui/config/seeds.test.ts`.
- **The spreadsheets guide covers the context menu.** The topic names the menu around the sheet, `wholeRows`,
  `wholeColumns`, the commands `copy`, `cut` and `paste`, and `after` for inserts; library seed 4 carries the
  editor with its menu. Test: `src/stateui/infrastructure/mcp/errorGuide.test.ts` (the topics).
- **Two more shape showcase apps as starters.** `shape-showcase-clipart` and `shape-showcase-infographics` install with the other four. Test: `src/stateui/config/seeds.test.ts`.
- **The spreadsheets guide covers sort, filter, frozen panes, import and export.** The topic names `frozenRows`,
  `frozenColumns`, `filter`, `filteredRows`, the commands `sort`, `filter`, `clearFilter`, `freeze`, `import` and
  `export` and the events `imported` and `exported`; library seed 4 carries `universal.sheets.editor@1.2.0` with
  their buttons. Test: `src/stateui/infrastructure/mcp/errorGuide.test.ts` (the topics).
- **The StateUI services take documents up to stateui-app's limit.** `MAX_DOCUMENT_BYTES` and `MAX_NODE_COUNT` are now stateui-app's `MAX_DOCUMENT_BYTES` (4 MiB) and `MAX_NODES`, not a copy that stayed at 1 MiB when stateui-app raised it; a document over 1 MiB was refused with `SUI-DOC-LIMIT-BYTES`. Fix. Test: `src/stateui/domain/limits.test.ts`.
- **The spreadsheets guide covers fills, undo and the new functions.** The `spreadsheets` topic names the conditional, lookup and date functions, `$` and how pasted and filled formulas move, `#N/A`, `undoEdit`, `redoEdit` and `fill`; library seed 4 carries `universal.sheets.editor@1.1.0` and `universal.sheets.preview@1.1.0`. Test: the library seed check (`npm run library:check -w @punyts/stateui-mcp`).
- **Duotone and tritone colour each shape's parts.** The theme org's diagram schemes set the slots' second and third tones: duotone a shape's body in the accent and its parts in the secondary, tritone its details in the tertiary. The `colours` guide topic describes the tones. Test: `src/stateui/config/seeds.test.ts`.
- **A `spreadsheets` guide topic.** Cells and formulas, styles on columns, rows and cells, the `style` and `input` links a toolbar uses, and the editor pattern. Library seed 4 holds the `universal.sheets` pattern, preview and bundle. Test: stateui-mcp `src/infrastructure/mcp/instructions.test.ts`.
- **The outline test names a modal for the removed drawer.** Test: `src/stateui/application/outline/formatOutline.test.ts`.
- **The shapes showcase brings its scheme themes.** `shapeStarters()` adds the shapes org's `shape-showcase-*` themes
  beside the apps. Test: `src/stateui/config/seeds.test.ts`.
- **A `colours` guide topic.** When to use accent, secondary and tertiary, meaning colours for status only, `category`
  and `categoryField`, and the `diagram` facet for shapes. Test: stateui-mcp `src/infrastructure/mcp/instructions.test.ts`.
- **`ui_validate` checks the new colour pairs.** `contrast.ts` checks secondary and tertiary `on` on `base`, each
  categorical colour's `on` on its `base`, and `text.base` on every family's `soft`. Test:
  `src/stateui/infrastructure` tests.
- **The Theme page names the shape colors facet** (`views.facet.diagram`). The theme org seed's palettes are at 1.1.0
  with the five diagram schemes.
- **Every person's workspace gets the shapes showcase.** `installStarters` installs a second seed after the starters,
  `shapeStarters()`: the shapes org's three `shape-showcase-*` apps and a link (`@link`, range `^<version>`) to the
  shapes org's release of every shape they draw, never copies of the shapes. It is installed `alongside`
  (`SeedInstallOptions`), so a workspace that holds parts gets it on its next open, and one whose showcase part was
  ever written, a deleted one included, is left alone. Logged as `SHAPES_INSTALLED`. Tests:
  `src/stateui/config/seeds.test.ts`.
- **The showcase and shapes seeds ship in their libraries.** `SEED_PACKAGES` names the package that ships a seed
  owner's seed: the component showcase (3) is `@punyts/stateui-components`' `seed/` and the shapes org (6)
  `@punyts/stateui-2d`'s. `seedDirOf(owner)` resolves those packages (`require.resolve('<package>/package.json')`) and
  the new `seedEmbeddingsFileOf(owner)` gives a seed's vectors' file (`seed.embeddings.json` beside a library's seed,
  `seed/<owner>.embeddings.json` for statenet's own). `seed/3`, `seed/3.embeddings.json` and `seed/6` moved out;
  `@punyts/stateui-2d` and `@punyts/stateui-components` are dependencies, read as folders only. Breaking. Test:
  `src/seed.test.ts` ("should find the seed a library ships in its package").
- **The `documents` guide topic.** It says how to build a document of pages: the patterns and pages of
  `universal.docs`, paper, the page slots and `#page`, headings, figures and their wraps, a contents list linked to the
  outline, print and export. Seed 4 holds the `universal.docs` bundle and seed 3 the showcase examples. Test:
  stateui-mcp `src/infrastructure/mcp/instructions.test.ts`.
- **The drawing guide teaches connectors.** The `drawing-shapes` topic describes `connector` (ends, anchors, routes,
  marks, labels, repeat rows), `arrange`, the `arrange` command and `snap`, and no longer the anchor formula or the
  lines notation; `drawing` lists the connector. Breaking: `ui_composed_write` has no `anchors` input and
  `WriteComposed` stores none, since anchors are in the tree. Seed 6 holds 387 shapes, each with its anchors on its body
  group, rebuilt at 1.0.0; seed 3 has the connector's showcase example. Tests: stateui-mcp `test/composedTools.test.ts`,
  `test/shapes.test.ts`, `test/showcase.test.ts`.
- **Licensed under Apache-2.0 instead of MIT.** Apache-2.0 is as permissive as MIT and adds a patent grant. Releases
  before this one remain under MIT.
- **The slides guide describes narration as built.** The topic names the clip types (mp3, m4a or webm, not wav), the library model `universal.slides.narration` with each slide's `file` linked to its record's `clip`, the presenter view's clip row and Play automatically checkbox, and `editableNarration`; `seed/4` holds the model and `universal.slides.bundle` 1.1.0. Test: stateui-mcp `src/infrastructure/mcp/guide.test.ts`, `npm run library:check`.
- **Stored media plays in the app frame.** `runtimeCsp` and `APP_PAGE_CSP` allow `blob:` in `media-src` (and nowhere else), the URL Media Source Extensions give a `mediaPlayer` streaming a stored record; before, the browser refused every stored audio and video record in the frame (owner, 2026-12-10). Fix. Test: `src/stateui/infrastructure/http/security.test.ts`.
- **A library search finds images by meaning.** When BM25 fills fewer hits than the limit, `SearchParts` ranks the
  library's images (`imageMeaningText`: title, alt text, purposes and tags) through `CatalogMeanings`, now with the
  `image` kind, and adds the closest ones not already found, marked `byMeaning` with score 0. Test: stateui-mcp
  `images.test.ts` ("should fill the places words leave with the images closest in meaning").
- **The Agent use page offers packs.** `billingData` writes `$.data.packs` (title, price in the person's language
  through `priceOf`, status) and `$.data.packOffers` (a Buy or Lease label and its `/library/buy` link) from the
  edge's `packsOnOffer`, for the person's own workspace; `BUY_PACK_PATH` moved to `BillingApp.ts`. Breaking for a
  caller of `billingRoutes`: `packsOnOffer` is needed. Covered by statenet-server's `src/billing/billing.test.ts`.
- **The slides guide covers typed notes and narration.** Topic `slides` is rewritten shorter: the presenter's notes live in the deck's `notes`, never `_notes`, and a slide's `narration` clip plays by the deck's `narration` (auto, advance, manual). Test: stateui-mcp `src/infrastructure/mcp/guide.test.ts`.
- **A guide topic may be 4,000 characters.** `MAX_TOPIC_CHARS` doubled from 2,000 (owner, 2026-12-10). Tests: stateui-mcp `src/infrastructure/mcp/guide.test.ts`, `test/toolSet.test.ts`.
- **The `slides` guide topic says how a deck under a header gets its height.** Give the deck placement `height`,
  such as `calc(100dvh - 4rem)`; alone as a screen's root it takes the window's height.
- **Slide decks: full screen in the runtime frame and a `slides` guide topic.** The host's runtime iframes carry
  `allow="fullscreen"`, so a `slideDeck` can fill the screen. `ui_guide` topic `slides` covers the deck, the
  library layouts (`universal.slides`), builds, notes, keys and presenting from a second window. The library seed
  (`seed/4`) holds the slides bundle; the showcase seed (`seed/3`) shows `slide` and `slideDeck`.
  `src/stateui/infrastructure/mcp/errorGuide.test.ts`, stateui-mcp `instructions.test.ts`.
- **Icons set through a composed component's overrides reach the view.** Fix: `collectIconNames` read only
  properties of nodes that name their component, so an override such as `children.icon.name` on a node of a composed
  component (owner or library) sent no path data and the icon drew blank. It now reads such a node as the component's
  default tree with the node's overrides merged in. `src/stateui/application/collectIconNames.test.ts`.
- **Packs sold and leased.** `TakeLibraryPart` takes a sold or leased pack, or a part such a pack names, on its terms
  through `PackLicences` (`packLicences` of the services), each part it needs too; a link to a priced pack's part
  resolves only while the owner holds the pack (`LibraryReleases.pricedPackOf`), and `copyAppParts` copies a linked
  part as its link (`UiPart.storedLink`), so a remix gets no paid part free. A refund of a pack's payment ends it. The edge starts a Stripe Checkout of a pack at `GET /library/buy?pack=&w=` (payment
  for a sale, a monthly or yearly subscription for a lease) and records and ends licences from the webhook
  (`PackLicenceStore`, a new store of `EdgeStores`). Breaking for a backend: `EdgeStores.packLicences` is needed.
  Covered by stateui-mcp's `test/libraryTake.test.ts` and statenet-server's `src/billing/billing.test.ts`.
- **Raster renders bounded.** `RasterSizes` renders two pictures at once and shares a render among readers of the
  same size. Covered by `RasterSizes.test.ts`.
- **Fix: a file byte store syncs a file before linking it**, so a move to the cold tier never leaves a short file.
- **Raster images at a width.** `GET /paths/…?w=<width>` of a raster image answers one WebP picture at a width step
  (`WIDTH_STEPS`), scaled down, lossy for a lossy image and lossless otherwise, with an `ETag` of its blocks and the
  width; another width is 400 `bad_width`. New dependency `@jsquash/webp`. Covered by
  `src/stateui/infrastructure/http/RasterSizes.test.ts` and statenet-server's `src/server/sharing.test.ts`.
- **The byte collection settles the cold tier.** After a sweep, a `TieredByteStore` moves bytes unread for 90 days to
  its cold store; the sweep reports how many (`cold`).
- **A media record is copied on the server.** `POST /paths/<target>` with JSON `{ "from": "/paths/<source>" }`
  (`MediaEdge.copy`) reads the source with the session or the grant `?g=` in `from`, holds every byte for the
  target's owner and writes the record whole at a path of the session's own instance; a live record is not copied.
  `201 { path, record }`, `404` for a source the reader may not read or that holds no record. Covered by
  statenet-server's `src/server/sharing.test.ts`.
- **Fix: a refused upload's bytes leave memory at once.** `MediaEdge` flushes the pieces it held when the owner's
  quota or the record write refuses the upload, and schedules the collection. Covered by statenet-server's media
  route tests.
- **`SYSTEM_OWNERS` lists every owner that is nobody's account.** The system owner, the seed owners and Magnetic's
  pages, with their names and numbers, from `SEED_OWNERS`; `EdgeBackend.assertReady` makes them known to its storage.
  Covered by statenet-server's `src/storage/ownerNumbers.test.ts`.
- **Media records replace stream records.** An upload to `POST /paths/<owner>/<path>` is checked by magic number and
  split without transcoding into a media record `{ type, codec, size, duration?, width?, height?, init?, segments }`
  whose byte values the owner's byte tier keeps (`MediaEdge`); a file is at most 100 MiB. `GET /paths` joins
  `init` and the segments in order, with byte ranges, and revalidates with a tag of the pieces' hashes, since a live
  record grows. `ui_state_get` shows a picture's record joined. Breaking: `StreamEdge`, `StreamStore`,
  `FileStreamStore`, stream records (`source: 'sha256:…'`), `guardStreamRecords`, `StreamAdmissions` and
  `<owner>/system/streams` are removed. Tests: `src/media/media.test.ts`, statenet-server's `src/server/sharing.test.ts`.
- **The owner's bytes are a byte tier over `FileByteStore`.** Every authority of a workspace (parts, datasets,
  instances) shares one `ByteTier` (`WorkspaceServices.bytes`); the file store keeps `bytes/<owner>/<hash>`.
  `ByteCollection` removes bytes no state, history, change or pending request refers to after the 24 h grace
  (`collectBytes`); the grace restarts with the process. Tests: `src/stateui/infrastructure/statenet/ByteCollection.test.ts`,
  `src/media/media.test.ts` ("collectBytes").
- **Seeds carry byte values inline.** `statenet seed export --bytes-dir` resolves an owner's references to their bytes
  (`resolveSeedBytes`); a seed's inline values become references when an authority loads them. Breaking: the
  `streams/` folder of a seed, `readSeedStreams`, `installSeedStreams`, `seedStreamsOf` and `--streams-dir` are
  removed. Tests: `src/seed.test.ts` ("seed bytes").
- **Imported JSON may not hold a byte reference.** `importedJsonProblem` refuses an `@bytes` key. Tests:
  `src/media/media.test.ts`.
- **Taking a pack honours its terms.** `TakeLibraryPart` reads the terms of the bundle that releases a part: a sale or
  lease pack is refused with `SUI-BUNDLE-TERMS` (`ui_version` take answers `pack-terms`), and a taken part carries the
  pack's `credit`. `ui_bundle_write` writes `terms`, and `ui_parts_search` hits show them. Covered by stateui-mcp's
  `test/libraryTake.test.ts`.
- **Screen patterns are parts only.** Breaking. `PartPatterns` (replacing `ownerPatterns`) lists an owner's own
  patterns, then the library's latest released ones, an own pattern winning over a library one of its name;
  `StateUiPatternCatalog` takes those entries, and finds a pattern by the words of its dotted camelCase name. The
  `library` `PatternSource`, `withOwner` and the catalog file's `patterns` are gone; a hit carries `from` (the
  release address) instead of `source`, search by meaning ranks the library's released patterns, and `ui_pattern_write`
  no longer refuses a library name. `ui_components_search` always allows the `composed` tier, which the code catalog no longer has. Tests: stateui-mcp's `src/infrastructure/StateUiPatternCatalog.test.ts` and
  `test/patternCreate.test.ts`.
- **The seeds hold the packs.** The library seed (4) has 167 free packs, among them `universal.screen` (22 patterns) and
  `universal.composed` (8 composed components), with a credit where a CC BY source asks for one; the themes seed (5)
  ten packs and the shapes seed (6) one per notation. The demo seed (2) owns the `confirmDialog` its apps place. The
  showcase (3) no longer shows the composed components.
- **Owner 9, the scene org, seeds figures, clips and props.** `SEED_OWNERS.scene` is `9` and `seed/9` holds the
  scene org's 89 parts (docs/design/scene-org.md), built by stateui-mcp's `npm run scene:build`. Test:
  `src/seed.test.ts`.
- **ui_composed_write stores a figure's rig and a prop's sockets.** `rig` names a rig family and `sockets` the named
  points of a 3D prop; both are kept when a write leaves them out and removed given empty. Test: stateui-mcp's
  `test/composedTools.test.ts`.
- **The guide has a scene3d-blocks topic.** It says how to find and use the scene org's parts: figures and their attach
  groups, rig families and extra bones, playing clips, the walker, pacer, flyer and swimmer controllers, sockets, light
  rigs, camera moves and material tokens. Test: stateui-mcp's `src/infrastructure/mcp/instructions.test.ts`.
- **The images org, owner 8.** `SEED_OWNERS.images` is `"8"` (workspace `00000000-0000-4000-8000-000000000008`,
  address owner `images`), a public owner installed with the seed owners and fixed in the edge's workspaces. A built
  seed in `seed/built/<owner>` (git-ignored, `builtSeedDirOf`) is installed in place of the committed `seed/<owner>`
  (`installedSeedDirOf`); `seed/8` is the committed sample. Library search with no kinds reads the images org's
  images (datasets of `universal.media.image`), named by title, summarized by alt text, with their purposes and tags;
  other datasets only when `data` is asked for. Tests: `src/seed.test.ts`; stateui-mcp `test/images.test.ts`.
- **The icons org and owner icon parts.** `SEED_OWNERS.icons` is `"7"` (workspace `00000000-0000-4000-8000-000000000007`, address name `icons`, public, installed at start); `seed/7` holds Tabler's 4,825 icons and six semantic names as icon parts in 41 free packs. `icons` is a part kind across `PART_KEYS`, library releases, take and search. `ui_icons_write` writes the owner's icon parts (`{ operations }`, `set` with `outline`, `filled?`, `category?`, `tags?`, or `remove`; returns `{ set, removed, warnings }`), and `ui_app_create` takes no icons. `loadPartSource` loads the owner's icon parts an app or its components name, so they win over the org's; other names resolve through the org, read from its seed (`readIconSeed`) by `StateUiComponentCatalog` (no aliases; `pack` filter, `iconPacks`). `ui_icons_list` lists the owner's icons then the org's, takes `pack`, and gives the packs' counts when asked for nothing. `copyAppParts` copies the icon parts an app names. A composed component or pattern may name an owner icon, and an icon part's name must be lower-case words joined by hyphens (`isAppIconName`). Breaking. Tests: `seed.test.ts`; stateui-mcp `iconTools.test.ts`, `icons.test.ts`, `StateUiComponentCatalog.test.ts`.
- **The guide has a scene3d-travel topic.** It says how a character walks to a spot along `route` (mesh nodes and
  groups as obstacles, a run timed by its length), how a key raises a marker, what settle carries, how layers play on
  some bones, how `overlaps` and `hits` check nodes against each other, and that sin, cos and atan2 work in degrees
  and nowMs is the clock. The character topic points to it, and the logic topic is back under its size cap. Tests:
  stateui-mcp `src/infrastructure/mcp/guide.test.ts` (every topic under its size cap), `test/toolSet.test.ts`.
- **The guide tells agents to stack for a phone.** The spacing topic says which components take `stackBelow`, what
  each does while stacked (a table's cards, sort bar and filters; a form's titles on top) and what a horizontal card
  does. Test: stateui-mcp `src/infrastructure/mcp/guide.test.ts` (every topic under its size cap).
- **The character guide names the animation blend.** The `scene3d-character` topic says `blend` eases from the
  clip an `animate` replaces into it. Covered by stateui-mcp's `test/toolSet.test.ts`.
- **The character guide names the look chain.** The `character` topic gives `look { bone, most?, chain? }`: the
  look eases the bone and `chain - 1` bones above it to the camera and lets go of one behind. Covered by stateui-mcp's
  `test/toolSet.test.ts`.
- **The shapes org, seed owner 6.** `SEED_OWNERS.shapes` holds 405 diagram shapes in 19 notations (flowchart, BPMN,
  UML, C4, ER, data flow, statechart, network, floor plan, seating, electrical, logic, P&ID, lean, org, genogram,
  thinking, safety, line ends) as composed components named `universal.<notation>.<name>`, addressed
  `shapes.component.…`. The edge installs it in its own workspace beside the library and the theme org, and the take
  links or copies a shape as any library part (docs/design/shapes-org.md). Covered by `src/seed.test.ts` and
  stateui-mcp's `test/shapes.test.ts` and `test/libraryTake.test.ts`.
- **`ui_composed_write` takes a shape's anchors.** `anchors` (`{ <name>: [x, y] }`, at most 32) are stored beside the
  tree as the search fields are, kept when a write leaves them out and removed by `{}`; a bad map is
  `invalid-argument` naming `anchors`. Covered by stateui-mcp's `test/composedTools.test.ts`.
- **The guide topic drawing-shapes.** How to find, link and place a shapes org shape: its centre, `children.body.scale`,
  its label, its anchors and line ends. Four other pointer lines are shorter to keep the instructions under their cap.
  Covered by stateui-mcp's `test/toolSet.test.ts` and `instructions.test.ts`.
- **The scene3d-surface topic names fur droop and bones.** The `material.fur` line gives `droop`, `bones` (a short face
  under a long coat) and a density that reads as hair, in fewer words. Fix: the scene3d-character topic had grown to
  2,159 characters with the look and heading lines, over the 2,000 cap; it is worded shorter. Test: stateui-mcp
  `test/toolSet.test.ts` (every topic under the cap).
- **Theme facets in the tools, the theme org and the Theme page.** `ui_theme_write` with `facet` creates a facet, and
  its operations `set-facet` and `remove-facet` name or drop a theme's facet of a kind; a facet is checked through a
  probe theme, and the contrast report measures the theme with its facets applied. `ui_theme_create` takes `facets`,
  linking theme org addresses first. `ui_tokens_list` gives each token its facet. A theme references its facets, so
  linking, rename and usage follow them. The theme org seed (`seed/5`) holds 99 facets, and its 23 themes are
  compositions of them, released as 2.0.0; presets stay flat copies, and `ThemePresets.facets()` lists the org's
  facets. The Theme page has one picker per kind (the workspace's facets and the org's, an org facet linked on choice),
  shows token values with the facets applied, and leaves facets out of its theme lists. Tests:
  `src/stateui/application/use-cases/WriteTheme.test.ts`, stateui-mcp `test/themeTools.test.ts`.
- **The scene3d-character topic names look.** The guide's skeleton line tells a builder that `look { bone, most }` turns a
  bone toward the camera. Test: none; the topic is text.
- **A synced list that grows or shrinks no longer loads the app again.** Fix: the browser host's `diffComplete` wrote
  lists only item by item, and gave up on one whose length changed, so the view mounted the whole app afresh: a 3D
  scene was made again and every animation in it started over (a keyframes `animate` whose key count changed played
  late and from its start). A list of another length is now one write of the whole list. Test:
  `src/stateui/browser/documentUpdate.test.ts` ("grew or shrank").
- **The guide's scene3d-character topic tells of `heading`**, and of sending a character to a clicked floor point.
  Tests: the topics in stateui-mcp's `test/toolSet.test.ts`.
- **The statenet view page takes a streams URL.** `data-streams` on the body (`{app}` is the app's id) becomes the
  view's `data-paths`, so the runtime's `streams` names it and a media player loads stored audio and video by URL.
  Covered by stateui-mcp's `streamRoute.test.ts` and the preview.
- **The edge serves the product's system seed.** `EdgeOptions.systemSeed` is the folder of owner 1's seed, installed
  at every start; `seedSettings(dir)` and `personSettingsModel(dir)` read it, `settingsProblem` takes the model and
  `PersonSettingsNamespaces` is given it, and `Settings` takes its defaults. Breaking: `seed/1` and
  `seed/1.embeddings.json` moved to `@punyts/magnetic` (`seed/`, `seed.embeddings.json`). Tests:
  `Settings.test.ts`, `settings.test.ts`, `PersonSettingsNamespaces.test.ts` over `src/edge/testing/systemSeed/`.
- **Fix: the dataset write guard reads only what a write touches.** `recordsReason` (the instance's guard in
  `DatasetHub`, and the dataset authority's) copied the dataset's whole records map for every change, then checked
  every touched record whole. A record holding a 4,000-vertex mesh geometry (about 175 KB) cost about 16 ms per
  change, so a stream of small writes (a pose, a pick, a slider) kept a shared daemon at full CPU. Writes of a whole
  record now read that record; writes that set or reach below fields of an existing record read only those fields
  (with the subtype, the dates and one required field when the check needs them) and check those fields with the
  messages a whole check gives. Writes at or above the map are checked as before. A record the model requires
  fields of and that holds none of them is still checked whole. A problem in a field no write touches no longer
  refuses the write. Such a change now costs under 1 ms in the guard. `src/stateui/infrastructure/sync/DatasetModels.test.ts`
  ("should rewrite a 4,000-vertex geometry and write a pose without copying the record or the records").
- **Fix: the live view copies only what a write touches.** `applyTo` in `src/stateui/browser/host.ts` copied the whole
  view state for each write; it now copies the containers along the written path (docs/design/stateui-3d-fur-and-speed.md).
  Covered by the magnetic route tests and the e2e suite.
- **Guide: fur.** The scene3d-surface topic says what `material.fur` takes.
- **Fix: a dataset no longer deadlocks the server that opens it after its model changed.** A model change reloads
  each dataset with a model, and the reload reads the dataset's part. When the dataset's namespace was not open on that
  server, the read started its authority, which primed the model by waiting for that same reload. The server kept
  renewing the namespace's lease and refused every handoff, so every other server's write to the dataset and every read
  of an instance bound to it failed with "The part is busy on another server". `DatasetModels.prime` now reads only the
  model the namespace's state names and never waits for a read under way.
  `src/stateui/infrastructure/sync/DatasetModels.test.ts`; magnetic's `statenet.test.ts` covers the two servers.
- **Guide topics scene3d-surface and scene3d-character** (docs/design/stateui-mesh-editor.md, V7): uvs, the bump
  map, sculpt mode and `sculpt`, `displace` and `blend`; skeletons, `posedBones`, `reach`, springs, keyframes,
  paths, camera motion, the animated GLB and `recordRequest`. Four pointer lines are shorter to keep the instructions
  under their cap. Tests: `stateui-mcp/test/toolSet.test.ts`, `stateui-mcp/src/infrastructure/mcp/instructions.test.ts`.
- **ui_state_get shows a stored picture.** With a path that holds the stream record of a png, jpeg, gif or webp (at
  most `MAX_STATE_IMAGE_BYTES`, 4 MiB), the answer carries the picture as image content beside the record, so an
  agent sees what a person uploaded; a larger picture gets a note instead. Tool images may be any of those types
  (`ToolImageType`). Test: `stateui-mcp/test/glbUpload.test.ts` ("should return a stored picture at the path as an
  image").
- **The guide stages a 3D scene.** New topic `scene3d-staging`: shadows, a ground, the environment presets, fog,
  `backgroundImage`, a reference photo, one mesh per colour, and a walk with `transition` and a machine's `after`.
  `scene3d-shapes` gains loft `up` and `twist`, pieces with `mirror`, and `scatter`. Some pointer lines are
  shorter to keep the instructions under their cap. Tests: `stateui-mcp/test/toolSet.test.ts`,
  `stateui-mcp/src/infrastructure/mcp/instructions.test.ts`.
- **An instance keeps only its own roots.** Fix: saving an instance kept every root of its running state but the
  server's, the data and the route, so a page's raised events (`$.raised`) were stored, and the next load ignored the
  whole instance ("the key "raised" is not part of an instance"). It now keeps `app`, `screens` and `theme` beside
  the route and data. Test: `src/stateui/infrastructure/sync/InstanceNamespaceStorage.test.ts`.
- **The agent picks a shell for an app instead of a side menu.** Build step 1 of the StateUI guide decides the shell
  (how people move between screens, suited to the app and its device; a side menu only for many sections), step 4
  searches patterns with it, and `ui_app_create`, `ui_patterns_search` and the `home` parameter no longer name
  side-navigation as the example; `ui_patterns_search` lists the shell patterns. Tests:
  `stateui-mcp/test/toolSet.test.ts`, `stateui-mcp/src/infrastructure/mcp/guide.test.ts`,
  `stateui-mcp/src/infrastructure/StateUiPatternCatalog.test.ts`.
- **A guide topic for 3D shapes from parameters.** `scene3d-shapes` shows `loft`, `revolve`, `customOf`, `mirror`
  and `combine` and the rule that sets a geometry from parameters in data. `scene3d-modeling` names the `mirror`
  operation and says undo is the scene's `undo` and `redo` commands in their own page, and that an agent takes back
  its change by writing the geometry it had. Tests: `stateui-mcp/test/toolSet.test.ts`,
  `stateui-mcp/src/infrastructure/mcp/instructions.test.ts`.
- **A seed owner whose seed is unchanged is not compared at each start.** The batch that installs or updates a seed
  owner writes the seed's hash at `<owner>/seed/installed` (`SEED_HASH_PATH`, `seedHashOf`); an update whose seed has
  that hash compares only the kept datasets. Magnetic's seed step drops from about 30 s to about 3 s, since the library
  (2,526 namespaces) is no longer loaded one by one. An edit made in a seed owner now stays until its seed changes.
  `PartNamespaces` hosts the hash as plain state. Covered by `src/seed.test.ts` ("should leave a seed owner whose seed
  is unchanged alone, keeping an edit made in it, until its seed changes", and the update test's batches).
- **A seed update checks its datasets against the models it updates with them.** Fix: a restarted server updating a
  seed owner whose model gained a field refused the dataset that uses it ("the token ended fenced"), since the dataset
  authority checked a whole replace against the model it had cached for the dataset, and priming that cache overwrote
  the body `prepare` had read from the step. A whole replace is now checked with the prepared model, also under the
  dataset's own model name, and a read keeps a body `prepare` set meanwhile (`DatasetNamespaces`, `DatasetModels`).
  Covered by `StatenetPartRepository.test.ts` ("should check the records of an updated seed against the new body of
  the model it updates with them").
- **Ctrl+Shift+- opens a seeded page in the editor.** `appPage` takes `edit`, where a `POST` opens the page's app in
  the editor (`data-edit`); `/assets/app-page.js` posts there on Ctrl+Shift+- (Cmd on a Mac) and opens the `next` or
  `/edit/<id>` it answers, so the page loads no editor before. Your apps names `/home`, the person's own copy; every
  other seeded page names `/admin/pages/<name>/edit` to an admin only (`pageEdit` in `startEdge.ts`). Covered by
  magnetic's `sitePages.test.ts`.
- **Sign-in link and invite emails speak the person's language.** Their words are `mail/mailTexts.ts` in en, de, fr
  and es. Breaking: `InviteMail` and `SignInMail` take `language`, and `InviteMail.role` is the role's name
  (`builder`), not its words; `ROLE_WORDS` is gone. A sign-in link is in the language the sign-in page spoke, an
  invite in the inviter's (`lookOf` moves into `OrgRouteContext`, and `mailInvite` takes the language); the server's
  invites to its admins and feedback to the operator stay English. Covered by magnetic's `mail.test.ts`.
- **The screens board keeps its state on its nodes.** The canvas's `view`, `inset` and `hand` and the board's
  `tiles`, `lanes` and `names` are their own state (`PAGE_OWN` `magnetic-screens`), and `screens.ts` writes all of
  them through `ownWrites`. The board has no data and no model `magnetic-screens`. Covered by magnetic's
  `ScreensPage.test.ts`.
- **A page that leads nowhere, is refused or fails is a page.** `startHttpServer` takes `htmlError`, asked for an
  error of a `GET` a browser opens as a page on the main origin; the edge answers it with the seeded app
  `magnetic-error` (`http/errorPage.ts`) in the person's language, with Back to Magnetic and, for a failure, Try
  again. Requests that ask for JSON still get `{ error, message }`. Covered by magnetic's `sitePages.test.ts`.
- **The screen menu is the board's dialog.** A card's ⋯, a right click and the panel's Delete open `screenMenu` on
  the `magnetic-screens` page, whose fields are its nodes' own state (`PAGE_OWN`); `screens.ts` writes them and hears
  its buttons (`SCREENS_HEARING`) instead of drawing a menu with `createElement`. The menu opens in the middle of the
  window, no longer by the pointer, and its styles in `shell.ts` are gone. Covered by e2e `screens.spec.ts`.
- **Every page of Magnetic is a StateUI app of the system seed** (docs/design/magnetic-pages-stateui.md). Breaking:
  the pages written as HTML in `src/edge/http/` are gone (`orgSettings.ts`, `billingPage.ts`, `connectionsPage.ts`,
  `dataPage.ts`, `requestsPage.ts`, `betaPage.ts`, `privacy.ts`, `busyPage.ts`, `sendPage`, `MAGNETIC_PAGE_CSP` and
  `/assets/magnetic.css`). Your orgs, an org, a member's state for support, an invite, Shared by me, Agent use,
  Connections, Data, Requests, the beta link, Privacy and Busy are the apps `magnetic-orgs`, `magnetic-org`,
  `magnetic-support`, `magnetic-invite`, `magnetic-shared`, `magnetic-billing`, `magnetic-connections`,
  `magnetic-data`, `magnetic-requests`, `magnetic-beta`, `magnetic-privacy` and `magnetic-busy`, listed in
  `SEEDED_PAGES` so admins can edit them. Each route sends its app with `sendSeedPage` and the data it builds in the
  person's language (`orgs/OrgApp.ts`, `settings/BillingApp.ts`, `ConnectionsApp.ts`, `DataApp.ts`,
  `RequestsApp.ts`); a page's change is a JSON request answered `{ next }`, `{ message }` with the refusal's status,
  or, shown once, an invite's `{ invited }` or a SCIM `{ scimToken }`. An org's page opens on the screen of the
  person's role (`home` for members and builders, `admin`, `owner`), with its sections as tabs and Your apps in its
  head. Checkout and a connection's sign-in leave through `GET /settings/billing/pay` and
  `/settings/connections/connect`, which refuse a request from another site. The texts tables keep only what the
  server writes. Covered by magnetic's `orgSettings.test.ts`, `scim.test.ts`, `billing.test.ts`,
  `requests.test.ts`, `sharedData.test.ts`, `beta.test.ts` and `busy.test.ts`.
- **Fix: the part index is read without copying it.** `PartNamespaces` keeps the index's entries and follows each
  applied change of one entry; it reads the index whole only when it is new or changed otherwise. Every part lookup
  copied the whole index, so the lookups after the library seed's install (2,525 parts) took a hosted server past
  800 MB and the OOM killer. `index()` answers a `ReadonlyMap`. Covered by `StatenetPartRepository.test.ts`
  ("should follow creates, renames and deletes in the part index without reading the whole index again").
- **The seeds' vectors.** `seed/<owner>.embeddings.json` holds the vectors of every seed part in all-MiniLM-L6-v2,
  written by `magnetic seed-embeddings` and loaded by `magnetic migrate`. Regenerate them after rebuilding a seed.
- **Fix: a batch holds its namespaces' lanes until it ends.** A second batch, a save or a removal of a namespace a
  batch was saving waited on work that had already settled and spun in microtasks, so the aggregate read no more
  database replies and answered no link: the hosted aggregate held the library seed's transaction open and the relay
  dropped it. The lanes now wait on the batch itself (`aggregate.test.ts`, "a batch").
- **Fix: a relay follows the directory only to relays and aggregates.** A relay whose aggregate went silent fell back to
  a node it read in the directory, which keeps nothing for it, and every save and load of the nodes below it failed.
  Its configured parents may still be of any role. Covered by the mesh tests.
- **Fix: the part index derives one entry without copying the index.** Each part's derive read the whole index (a
  copy of every entry) for its own entry, and the derives of a seed ran as one chain of microtasks: installing the
  library seed blocked the event loop for about ten seconds. It reads the part's entry alone and yields a turn before
  each derive. Covered by the stateui tests.
- **The local ownership store renews leases in a batch** (state-sync's `OwnershipStore.renew(node, leases, leaseMs)`).
  Breaking for an `OwnershipStore` written against the old call. Covered by the mesh tests.
- **The library seed has bundles and previews.** `seed/4` holds 165 bundle parts (`seed/4/bundle/`), a preview app per
  bundle with screen patterns, the `universal.preview.theme` theme, totals kept by `sumWhere` rules, `where` filters on
  detail screens, the observation-to-vital lens, `incompatibleStorage`, `criticalPath` and composed models and
  components (stateui-mcp, docs/design/library-bundles.md). Test: stateui-mcp's `test/library.test.ts`.
- **Bundles.** `bundles` is a part kind kept under `bundle` (`STATE_KEYS`, `PART_KEYS`, `SEED_KEYS`). A bundle
  references every part it names, so `ui_version` take of a bundle takes them all (linked, datasets copied), the usage
  index counts them and a rename rewrites them. A write refuses a bundle naming a part the owner lacks
  (`SUI-BUNDLE-PART`), a release one whose parts are missing. Search indexes its title, summary, sources and part
  names; library search takes `kind: bundles`. New tool `ui_bundle_write`. Tests: `src/stateui/domain/partReferences.test.ts`,
  stateui-mcp's `test/libraryTools.test.ts` and `test/libraryTake.test.ts`.
- **The seeds use overflow collapse.** `seed/1`'s Your apps tab strip and `seed/3`'s showcase `tabs` and `toolbar`
  cards collapse the items that do not fit into a more menu. Tests: stateui-mcp's seed staleness checks.
- **The theme org's themes set spacing and fonts.** `seed/5` releases 22 themes at 1.1.0: the platform and shadcn/ui
  themes with their own `space.*` tokens, every theme with a sans and a mono font family; `seed/3`'s showcase themes
  and `seed/2`'s Tide & Timber theme are rebuilt from them. Tests: stateui-mcp `test/themePresets.test.ts`.
- **The library seed holds the science verticals.** `seed/4` gains 368 parts released at 1.0.0 under
  `science.<vertical>.<subject>`, from stateui-mcp's `scripts/library/science/`; no earlier part changed. Tests:
  stateui-mcp `test/library.test.ts`.
- **`ui_component_get` returns property descriptions** and says that properties set behaviour (overflow, truncate,
  widths) and tokens set the look; the spacing guide topic covers sizing a row or column child, `justify` and
  `overflow`. The seeds use the renamed component properties (docs/design/component-behaviour-vocabulary.md). Tests:
  `src/stateui/application/componentView.test.ts`, stateui-mcp's seed checks.
- **The library seed holds the industry verticals.** `seed/4` gains 699 parts released at 1.0.0 under
  `industry.<vertical>.<subject>`, from stateui-mcp's `scripts/library/industry/`; no earlier part changed. Tests:
  stateui-mcp `test/library.test.ts`.
- **The theme org: seed owner 5 holds 23 themes every workspace can link, copy or start from**
  (docs/design/shared-themes.md). `SEED_OWNERS.themes` is 5 (`THEMES_OWNER_ID`, `themes` in a dotted address) and
  `seed/5` its seed: Material, Fluent and Cupertino for the platforms, shadcn/ui's eight themes and twelve editor themes,
  each with a light and a dark mode. `LibraryReleases` now reads every public owner (`PublicOwner`), so `ui_version`
  take links or copies `themes.theme.universal.editor.nord@^1.0.0` as it does a library part, and `ui_parts_search` with
  `library: true` finds the org's themes. The edge installs seed 5 into its own workspace at start. Breaking:
  `ui_theme_create`'s `preset` takes the org's themes by short name (`zinc`, `material`, `rosePine`), read from
  `seed/5` through `ThemePresets` (`ThemeOrgPresets`); `PatternCatalog` has no presets and `clean`, `moody`,
  `playful` and `professional` are gone. The Theme page and the Studio's new-theme form list the org's themes by
  name, zinc first and the default. Tests: `ThemeOrgPresets.test.ts`, `WriteTheme.test.ts`, `themeTools.test.ts`,
  `seed.test.ts`.
- **The build steps tell an MCP client to open the live view for the person.** After step 8 the server instructions
  now say: once the app exists, call `ui_preview` and open its url in a browser for the user if you can, so they
  watch every write land. Magnetic's own agent is told the person already watches the app beside the chat and not to
  open one. Covered by `src/edge/agent/AgentSessions.test.ts` and stateui-mcp's `test/toolSet.test.ts`.
- **`ui_preview` gives the public address of the app behind a proxy.** Fix: the agent tools were given the address
  the headless page opens, built from the server's loopback origin, so the hosted MCP answered
  `http://127.0.0.1:4300/apps/<id>`, which no one outside the host can open. The tools now get
  `<publicOrigin>/apps/<id>` (the loopback origin without one); the headless page still loads over loopback. Covered
  by stateui-pg's `agentBrowser.browser.test.ts`.
- **The system seed's editor rail stays clear of the top corners and the chat bar on a short window.** Fix:
  `seed/1/component/magnetic-editor.json` regenerated from stateui-mcp: the centred rail gets a maximum height and
  scrolls. Covered by stateui-mcp's `test/systemSeed.test.ts`.
- **A reconnected view says ready again, so `ui_screenshot` on the agent's page renders.** Fix: after a definition
  write or an instance move restarted the authority, the headless page's socket reconnected and the hub attached it
  again as not ready; the page then reported only `rendered`, never `ready`, unless it loaded the app again, so
  `ui_screenshot` without `screen` answered `not-rendered` until a `goto`. `renderedReport.ts`: a view whose runtime is
  mounted reports `ready` with the revision it shows (the attach after a reconnect, a document written in place);
  `host.ts` uses it. Test: `renderedReport.test.ts`.
- **A part another server holds is waited for, not answered busy at once.** Fix: `partNodeOf` gave up on the first
  refused claim (the other server handing the namespace over, or a device holding its write token), so a call right
  after a write or a screenshot on the other server answered "The part is busy on another server; try again". The
  claim is now tried again with a growing wait (50 ms to 1 s) for up to `PART_CLAIM_WAIT_MS` (5 s) before it answers
  busy. Test: `partNode.test.ts`.
- **Your apps' tiles show the app's initials beside its name.** `seed/1/component/magnetic-home.json`: each tile of
  the apps grid is an initials avatar (square), the name (up to two lines) with its note under it, and the Shared badge
  at the row's end; the card no longer carries `_title` and `_subtitle`, and the badge's translations moved with it.
  Built and checked on a person's own Your apps through the hosted MCP. Tests: `HomeApp.test.ts`, stateui-pg
  `sitePages.test.ts`; e2e `share.spec.ts` finds the tiles as before.
- **The editor's Code mode: every part of an app as JSON, edited and saved through the agent's tools.**
  `viewRoutes.ts`: `GET /edit/<id>/views/code` lists the app's screens, app node, logic, and the modules, themes and
  models it uses; `?kind=&name=` reads one part with its revision and its Expanded (what the app runs, read only);
  `POST` writes a part as edited: `codeDiff.ts` turns the difference into `ui_nodes_write`, `ui_logic_write`,
  `ui_theme_write` or `ui_model_write` operations (a screen's title and params through `ui_app_configure`), a stale
  revision answers 409, and a refusal answers its problems at their paths in the part. `/assets/code.js`
  (`http/code.ts`) runs the pane: drafts per part, Stored and Expanded, Format, Reload, Save, and the inspector's
  selection followed both ways. Reports carry kinds and counts only. Tests: `codeDiff.test.ts`, stateui-pg
  `viewRoutes.test.ts` (the Code pane's four).
- **A signed-in agent works in any workspace the person builds in.** `agentRoutes.ts`: `ui_workspace` lists the
  person's places (their own unless an org of theirs keeps apps in the org, and each org where they are a builder or
  above) and chooses one by id, slug or `own`; `/agent/tools?workspace=` and `/agent/call` `{ workspace }` run there,
  checked at every call, else the default (own, else the only org). `startEdge.ts` gives `places` and opens any of
  them. Breaking: `AgentRouteContext.workspace` takes the workspace id. Test: stateui-pg `agent.test.ts` ("should work
  in the org where the person builds, list their workspaces, and refuse a member and a role taken away").
- **Allowing an agent goes to its own allow address.** Fix: the sign-in page's button for allowing stateui-mcp
  navigated to `/agent/allow/{id}` unfilled (a `navigate` to a target read from state takes no params) and answered
  "not found"; `startEdge.ts` now fills the id into `peopleGo`. Test: stateui-pg `agent.test.ts` ("should show the
  person what the agent asks, and send the agent its code once they allow it").
- **Branches are shared with a person on the editor's Share sheet** (docs/design/instance-layers-and-history.md,
  "Mounts"). `mountRoutes.ts`: `GET /edit/<id>/branches` answers the people of the app's org who can be chosen and
  the branches of the person's own instance shared now; `POST /edit/<id>/branches` `{ person, path, right }` shares
  one (a person of the org, a mount path, `read` or `write`) and `POST /edit/<id>/branches/<grant>/revoke` revokes
  one and tells the relays; each answers as `GET` does. `StateGrants.branchesSharedBy` lists the live shares of a
  person's instance of an app. `shell.ts` and `text.ts` (en, de, fr, es): the sheet loads them when it opens, shares
  and revokes (with a confirmation); `EditorApp.ts` adds the `sharing` record's `branchPerson`, `branchPeople`,
  `branchPath`, `branchRight`, `noBranchPeople`, `hasBranchPeople` and the `branch*` events; `ownMaps.ts` their
  places. Test: stateui-pg `mounts.test.ts` ("should share a branch of the person's own state with a person of the
  org, list it and revoke it", "should refuse a branch share with someone outside the org, at a path that is no
  branch, or with no right"), e2e `mounts.spec.ts`.
- **Fix: the mount routes serialize their changes per person and app.** `KeyedQueue` in `mountRoutes.ts` runs the
  `POST` routes of one person's mounts of one app one at a time, so two changes at the same moment no longer lose
  one. Test: stateui-pg `mounts.test.ts` ("should keep both of two mounts asked for at the same moment").
- **Fix: the editor's Appearance sheet shows the look in use.** The `appearance` record has `lookMode`, `lookMotion`
  and `lookLanguage`, which `shell.ts` writes from the page (`lookNow`) when the editor is ready, after each change
  of the settings and after a choice that was not saved; the menus no longer show empty while a setting is the
  system's (docs/design/person-settings.md). Test: e2e `personas.spec.ts`.
- **Mounts** (docs/design/instance-layers-and-history.md, "Mounts"). A person mounts a branch of another person's
  instance of the same app that was shared with them by a grant. `$.mounts` in their instance lists the mounts in
  order (`m<8 hex>` keys, `own` for the instance), written only by the server and kept out of history;
  `MountLayer` follows each mount through the relay into `$.mounted.<key>` (ephemeral), checks its grant on attach
  and every 10 seconds (`MountAccess`, from `StateGrants.mountRights`), and passes a committed write under a write
  mount to the sharer's instance. `StateGrants.branchesSharedWith` lists the shares of an app a person may mount.
  The host lays the mounts over the instance (`composed`), sends them in `load`, loads again when `$.mounts`
  changes, and routes the app's writes by `mountOf`: a write under a read-only mount is put back. Routes:
  `GET /edit/<id>/mounts`, `POST /edit/<id>/mounts` `{ grant }`, `POST /edit/<id>/mounts/order` `{ keys }`,
  `POST /edit/<id>/mounts/<key>/remove` (`mountRoutes.ts`). The editor's Mounts sheet (the layers button) lists the
  layers lowest first with Up, Down and Remove, and the shares with Mount, in en, de, fr and es. Tests:
  `MountLayer.test.ts`; stateui-pg `mounts.test.ts`; e2e `mounts.spec.ts`.
- **Motion and persona menus on the editor's Appearance sheet** (docs/design/person-settings.md). The page script
  writes `motion` and `persona` through `window.magneticSettings`, fills the persona menu from `magnetic:settings`
  (`persona`, `personas`) and shows the note while a persona is in use; `EditorApp`'s `appearance` record gains
  `persona`, `personas`, `noPersonas` and `noPersonaNote`. Test: e2e `personas.spec.ts` ("The editor's Appearance
  sheet").
- **Personas are edited by value** (docs/design/person-settings.md). `POST /settings/person` takes `edit`:
  `{ was, name, mode, motion, language }`, `was` '' for a new persona and `name` '' to delete one, a setting '' or
  null left to the base. The route checks the names (`personaEditOf`), that the persona edited exists and that a new
  name is free, and refuses `edit` beside `personas`; renaming or deleting the persona this device uses moves its
  cookie along. Your apps' data carries `personaSets`, each persona with what it sets in words (`personaNote`), and
  `HomeData.personas` is the sets by name. Breaking. Tests: `src/edge/person/settings.test.ts`,
  `src/edge/home/HomeApp.test.ts`.
- **The system seed's Your apps has a motion menu and a Personas section**: "This device uses", New persona, a card per
  persona and the persona form. Test: stateui-mcp's `systemSeed.test.ts`.
- **Fix: the editor's Team defaults switch shows.** The page script's own map (`ownMaps.ts`) hid only the org switch
  while an app is outside an org, not the Team defaults switch and its note, which stayed hidden in an org too. Test:
  stateui-mcp's `systemSeed.test.ts` (the own map equals the seed editor's); e2e `defaults.spec.ts`.
- **Fix: the Team defaults switch loads the page only when the mode changes**, not when the editor writes the
  switch's value on opening. Test: e2e `defaults.spec.ts`.
- **Team defaults** (docs/design/instance-layers-and-history.md). An org keeps values for each of its apps at
  `<org>/defaults/<app>` (state key `defaults`, the person `defaultsPersonOf(org)`): an instance of its own, values only,
  refusing `$.data` and the definition's `@local`, `@secret` and `@transient` paths, its route never stored. In an org's
  workspace (`teamDefaults`), every member's instance follows them through the relay (`DefaultsLayer`) at `$.defaults`,
  read only and ephemeral, and the host loads them under the instance, again whenever they change. The editor's Share
  sheet has a Team defaults switch (`?defaults=1`) that runs the preview over them. Tests:
  `src/stateui/infrastructure/sync/DefaultsLayer.test.ts`, `AppAuthorities.test.ts`, `src/stateui/domain/StateAddress.test.ts`.
- **An instance's history is saved and its catch-up log is as long** (100). The file and namespace storages keep
  `history` with the instance, so undo survives a reload and a restart; `@history = "none"` paths reach the authority
  as `noHistory`. `createLocalNode` gives instance and defaults namespaces the same window (`instanceHistory`).
- **Peers across servers.** With a placement, the servers running an app meet at `<owner>/peers/<appId>` (state key
  `peers`), a memory-only namespace (`PeerMeetings`); each publishes its members there on a 30-second lease
  (`SyncPeerMeeting`), and `PeerShares` takes a `PeerMeeting` and lays the members it hears beside its own. Test:
  `src/stateui/infrastructure/sync/PeerShares.test.ts`.
- **The browser keeps `@transient` values off the device.** The host passes the document's `ephemeral` paths and
  `$.defaults` to the sync client, which never saves them.
- **A person's settings are state** (docs/design/person-settings.md). The look and language move from the
  `user_preference` table into the namespace `<person>/settings` (`src/edge/person/`): `mode`, `motion` and
  `language`, a closed list checked at the authority against the system seed's `personSettings` model
  (`settingsProblem`), and personas as sparse named sets at `personas.<name>`, laid over the base with
  `layValues`. The edge's node hosts the namespaces itself (`PersonSettingsNamespaces`, a `ServerNamespaces`
  passed to `namespaceHost` and `startStatenetNode` as `own`) and saves them through the aggregate in the person's
  workspace; `PersonSettingsStore` reads, writes (one root replace) and listens. The persona in use is per device
  (the model marks `persona` `@local`): it lives in the `magnetic_persona` cookie, never in the namespace, and the
  authority refuses it. `POST /settings/person` writes settings, personas (a set or null) and the device's persona,
  and answers the look in use; `GET /settings/person/events` streams the look in use on opening and after each
  change. `/assets/settings.js` applies a new mode or motion to the page and raises `magnetic:settings`, and loads the
  page again for a new language; Your apps, the boards and the editor shell carry it. Pages carry `data-motion`. The
  statenet heads leave settings namespaces out. Breaking: `PreferenceStore`, `EdgeStores.preferences` and
  `POST /prefs` are gone; `homeData` takes the page's look and the person's personas, and Your apps' record has
  `persona`, `personas` and `noPersonas` in place of `mode`, `modeNow`, `language` and `languageNow`; the
  editor's `preferences` record is `appearance` and holds only `prefsStatus`. Covered by `settings.test.ts`,
  `PersonSettingsNamespaces.test.ts`, `HomeApp.test.ts` and stateui-pg's `agentRoutes.test.ts`.
- **The live view layers the person's settings under their instance.** `LiveView` sends the mode and motion of the
  page (`data-mode`, `data-motion`) with each load only where the synced instance holds no `$.theme.active` of
  that kind, so a theme chosen inside one app wins there and a reset returns it to the settings; `?mode=` still wins.
  `stateuiHost.view` and a panel's `view` take `mode` and `motion` too, applied as view-only overlays.
- **Dotted part names** (docs/design/statenet-library.md, "Part names"). A part's name may be dotted, and a library
  part's name is its address without `library.<kind>.`. The name's dots are path steps: `addressOfNamespace` reads a
  namespace's first two steps as owner and key and the rest as the name (`4.model.common.party.person`), a seed step
  takes dots between words (`model/common.party.person.json`), the file storages and `fileSeedSource` read a folder
  `<owner>.<key>.<name>` back with the name's dots kept (`addressOfFolder`), and a dataset grant's steps after `data` are the
  dataset's name. The part repositories refuse a name that would lie inside or around another of its key
  (`common.party` beside `common.party.person`) or differ from one only in case (`nestedNameProblem`), at create and
  rename. `libraryAddressOf` and `parseLibraryTarget` no longer map `<scope>--<subject>--<name>`: the address is
  `library.<kind>.<name>`, and `from` takes the dotted address, `4/model/<name>` or the library name. Screens are
  checked with `screenNameProblem`. The name descriptions of `ui_rename`, `ui_get`, `ui_app_create`,
  `ui_theme_create` and `ui_version`, and the `parts` guide topic, give the rule. Breaking: the `--` library names
  are gone. Tests: `src/stateui/domain/UiPart.test.ts`, `src/stateui/infrastructure/statenet/StatenetPartRepository.test.ts`,
  `src/mesh/clientServer.test.ts`, `src/edge/grants/StateGrants.test.ts`, `src/seed.test.ts`, stateui-mcp
  `test/libraryTake.test.ts`.
- **The library seed under dotted names.** `seed/4` is rebuilt: every part is at `<key>/<scope>.<subject>.<name>.json`
  with the starter id of its new name, released at 1.0.0. Test: stateui-mcp `npm run library:check`.
- **Magnetic's settings are data.** The service's name, the beta's places, the amounts of agent use to buy, the names
  the server orgs are made with and the operator and privacy contact are the system owner's dataset `settings`
  (record `site`), read through the new `Settings` (`src/edge/settings/Settings.ts`): the system seed's record until
  the seed owners are installed, then the dataset's, read again after half a minute. `RunningEdge.settings` exposes it.
  Admins edit it on Admin, Settings (`/admin/settings`, `POST /admin/settings`, refused with the problem of each
  field). The texts' `{brand}` (`signin.title`, `home.pageTitle`, `feedback.note`, `editor.fallback`), the editor's
  title, the privacy page and a server invite's sender take the name. Breaking: the options `privacy`,
  `payments.topUps` and `agent.budgets.allowanceUsers` and the constants `MAGNETIC_NAME`, `BETA_ORG_NAME` and
  `DEFAULT_TOP_UPS` are gone; `ServerOrg` has a `kind` instead of a `name` and `ensureServerOrgs` takes the names;
  `inviteServerAdmins` takes `inviterName`; `Invitation.invitedBy` and `PendingInvite.invitedBy` are absent for the
  server; `privacyPage`, `textBlock` and `shellPage` take the name; the admin routes' `allowance` and the billing
  routes' `topUps` are functions. Tests: `src/edge/settings/Settings.test.ts`, stateui-pg `server/admin.test.ts`.
- **A seed keeps a dataset it lists.** A seed folder's `kept.json` lists datasets (`data/<name>`) the seed only fills:
  `installSeed` with `update` writes a kept dataset while it holds no records and leaves it once it does, so what an
  owner wrote there stays across new seeds. `readSeed` marks them (`SeedNamespace.kept`), `writeSeed` writes the
  file and refuses a kept part that is not a dataset, `exportSeed` keeps the folder's list (`ExportSeedOptions.kept`).
  The system seed keeps `data/settings`. Test: `src/seed.test.ts`.
- **Your apps opens on the tab the person showed last.** `POST /home/tab { tab }` keeps it in the person's instance of
  Your apps (`keepTab`, binding `home`), and `/` opens on it (`keptTab`; `homeData` takes the tab and writes `tab`
  and `tabNow`). A tab that is not a key is refused. The tab is kept under the seed's Your apps id, so it stays when
  the person copies the page. Tests: `src/edge/home/HomeApp.test.ts`, stateui-pg `server/sitePages.test.ts`, e2e `home.spec.ts` ("keeps
  the tab last shown").
- **Space-held panning moved from the shell script to the screens board's bindings.** The shell's `spaceHeld` is gone:
  the screens board binds `key.space` and `keyup.space` to the canvas's `hand` (stateui-mcp's seed), `screens.ts`
  sets `data-hand` while it is on, `LAYERS_CSS` lets presses through the shield then, and a blur releases it. Test:
  stateui-mcp `test/systemSeed.test.ts`.
- **Fix: `hearingIds` cuts an id at its first dot.** An event holding a dot (`canvas.key.space`) left part of itself in
  the id (`canvas.key`), which a copy of the page was then asked to keep. Test: stateui-mcp `test/systemSeed.test.ts`.
- **The guide's `shortcuts` and `texts` topics cover key release and plural forms** (`keyup.<chord>` bindings, a
  text's `{ one, other }` forms), within the guide's size caps. Test: stateui-mcp
  `src/infrastructure/mcp/instructions.test.ts`.
- **Fix: the inspector shows a plural text read only.** A text of plural forms keeps its Text field read only, with a
  note (`inspect.pluralForms`, in en, de, fr and es) that its forms are edited in Locale. Test:
  `src/edge/http/pluralField.test.ts`.
- **Your apps is each person's own page again.** `/` serves Magnetic's Your apps until the person edits theirs, then
  their copy (`PersonPages`, as the editor; `?page=default` serves the seed's). `POST /home` makes the copy and answers
  its id, `POST /home/reset` puts it back to Magnetic's. `PersonPages` gains `has` and `document` (moved from
  `EditorApps`); the copy is left out of the boards, and the inspector leaves Your apps' models (`HOME_MODELS`) out of it,
  as it does the editor's. Restores the owner's 2026-11-18 decision that Your apps is editable per person. Test: e2e
  `pages.spec.ts`.
- **Boards zoom like the editor.** A board page links `/assets/zoom.css` (`appPage`'s `zoom` option), so the zoom
  between a board, the editor and the running app is one cross-document view transition. Test: e2e `apps.spec.ts`.
- **Fix: an action's choice drawn again is not written again.** The inspector drops a choice of an action's row that
  reports the value it was drawn with (`drawnChoice`). A choice heard while a write was being sent was queued and run
  after it, against the action as written, so two parts chosen in turn wrote each other without end. Test: e2e
  `inspector.spec.ts` ("Tell a part to… lists the parts…").
- **Fix: a text that may take plural forms keeps its Text field and its computed values.** `linkDrawn` draws a
  property of type `["string", "map"]` as a field, and `computedTakes` offers it "Shows a computed value"; text's
  `_text` became that type with plural forms, and the inspector had dropped it. Tests:
  `src/edge/http/linkChoices.test.ts` ("should draw a text that may take plural forms as a field…"),
  `src/edge/http/computedValue.test.ts`, e2e `inspector.spec.ts` ("a text shows a computed value…").
- **Fix: Undo and Redo outlive the page's own write.** The shell holds a revision read while a write of the page is
  being sent until the write's answer, so the write's own revision, read first, no longer empties Undo and Redo as a
  change made elsewhere. Test: e2e `inspector.spec.ts` ("three Undos…").
- **The system seed's admin rows fit their height, and Your apps has Edit and Reset** (`seed/1`, built by
  stateui-mcp's `system:build`). Tests: e2e `admin.spec.ts`, `pages.spec.ts`.
- **Fix: the system seed's requests and confirmations** (`seed/1`, built by stateui-mcp's `system:build`). The
  pages' request rules set their effect's holder, which the server's data does not carry, instead of a path below it,
  and the Your apps confirmations listen on the modal's `footer` slot. Tests: e2e `home.spec.ts`, `profile.spec.ts`.
- **A write to a linked library part is `SUI-VERSION-LINKED`.** It was `SUI-PART-SHAPE`. `partWriteError(reason)`
  (`domain/partLink.ts`) gives every part write use case the code of a refused write: `SUI-VERSION-LINKED` for a
  linked part (`LINKED_PART_CODE`), else `SUI-PART-SHAPE`. Test: stateui-mcp `test/libraryTake.test.ts` ("should
  find a library part by search and link it...").
- **Checked: `@punyts/stateui-components` stays a dev dependency.** Only `src/stateui/testing/library.ts`, which only
  test files import, loads it; `src/stateui/testing/index.ts` does not export it.
- **`startEdge`, the browser edge's routes, pages and agent service** (docs/design/statenet-seed.md, stage 5c).
  Moved from Magnetic into `@punyts/statenet/edge`: the HTTP routes (sign-in, orgs, SCIM, grants, requests,
  connections, search, streams, billing, budgets, data, views, admin, beta), the token socket, `SeedPages`,
  `PersonPages`, the editor's server and pages, the texts, and the agent service (`AgentModel`, `AgentSessions`,
  `AgentTurns`, web tools). It reaches storage, search, the component library and the agent's browsers through one
  `EdgeBackend` (`src/edge/server/backend.ts`, the store interfaces in `src/edge/stores/`, `AgentBrowsers`), so it
  imports no Postgres code and not stateui-mcp. `MockAgentModel` and `homeOf` are in `./edge/testing`. Covered by
  the moved unit tests (`src/edge/**/*.test.ts`) and stateui-pg's route tests over HTTP.
- **The StateUI tools, guide, seeds and HTTP server from stateui-mcp** (stage 5c). `@punyts/statenet/stateui` holds
  the use cases, the tools that need no browser (`createWorkspaceTools`, `createAgentTools`), `createBrowserTools`
  over a preview, the guide and the server instructions, `startHttpServer` and the stream edge, the seeds,
  `installStarters` and `copyAppParts`; `scripts/build-host.mjs` builds the host page's script. Tests moved with them.
- **Neutral names at the edge.** Breaking: the cookies are `statenet_session` and `statenet_signin` (were
  `magnetic_session`, `magnetic_signin`); outside calls send `User-Agent: statenet`; `inviteMessage`,
  `signInMessage` and `feedbackMessage` take the service's name and `sesMailer` takes `service`; the report
  categories are `statenet.edge.http`, `.signin`, `.agent`, `.pages`, `.statenet`, `.billing`, `.scim` (were
  `magnetic.*`) and the services report as `statenet.preview`, `.index`, `.releases`, `.storage` (were
  `stateui-mcp.*`); the server as an inviter is `SERVER_ACTOR` (was `MAGNETIC`). Covered by stateui-pg's `reporting.test.ts`, `mail.test.ts` and the sign-in route tests.
- **Fix: the demo apps' logic forms test reads `seed/2` from this package.** Test: `src/edge/http/logicForms.test.ts`.
- **`@punyts/statenet/node`, the node services** (docs/design/statenet-seed.md, stage 5b). Moved from Magnetic:
  `startStatenetNode` and `namespaceHost`, `startStatenetAggregate` (was `startMagneticAggregate`),
  `StatenetAuthority`, `OwnerNumbers`, `StateWriter` and the write tokens' socket. They reach storage through
  interfaces declared here (`NodeDirectory`, `AuthorityKeys`, `OwnerStore`, `NamespaceWorkspaces`,
  `PartChangeFeed`), which `@punyts/statenet-pg` implements. The report category of the loads, saves, removals and
  moves through the aggregate is `statenet.namespaces` (was `magnetic.statenet`). Covered by statenet-pg's
  `src/state/nodeStores.test.ts` and Magnetic's `statenet.test.ts`.
- **`@punyts/statenet/stateui`, the per-workspace StateUI services** (stage 5b). Moved from stateui-mcp: parts and
  the part index, instances, instance views, the preview hub, datasets and dataset sessions, the stream edge, library
  releases, their ports and domain types, and `createWorkspaceServices` (the per-workspace half of stateui-mcp's
  `createServices`), plus `workspaceNode` from Magnetic. The component library, icon catalog, core icon names and
  component functions are passed in. statenet now depends on `@punyts/stateui-app`. Breaking for importers of those
  names from stateui-mcp. Tests: the 22 moved files under `src/stateui/`.
- **`@punyts/statenet/edge`, the browser edge's first part** (docs/design/statenet-seed.md, stage 5a). A Node-only
  subpath with what Magnetic's server had that needs no storage and no StateUI: `OidcSignIn` and `linkedInProvider`,
  SAML metadata, `SecretBox`, session cookies, the SCIM protocol (filters, PATCH, resources), `Mailer` (SES),
  `Stripe`, `guardedCall`, local TLS, `routeOf`, and the identity types `User`, `Identity`, `Profile` and
  `EMAIL_PROVIDER`. `@punyts/statenet/edge/testing` has `startMockOidcProvider` and `startMockSamlProvider`. The
  package now declares `exports` (`.`, `./edge`, `./edge/testing`, `./package.json`) and depends on openid-client,
  jose, @xmldom/xmldom, xml-crypto and @aws-sdk/client-sesv2. Tests: `src/edge/auth/samlMetadata.test.ts`,
  `src/edge/scim/filter.test.ts`, `src/edge/scim/patch.test.ts`, `src/edge/http/localTls.test.ts` (moved from
  Magnetic).
- **Write tokens name who acted on what a device ordered** (docs/design/statenet-write-token.md, Decisions 2026-12-01).
  The node sets each streamed change's `actor`: the writer of a change it forwarded to the device, else the token's
  holder (its agent, or its subject); an actor the device sent is replaced. `WriteTokens.session(send, subject,
  agent?)` takes the agent acting for the person, kept on the token's claims (`agent`) and in `held()`; a held
  message from a session of another agent is refused as `proof`. `createTokenSockets` takes `agentOf(request)`, and
  `inProcessDevices` and `LocalNode.device(subject, agent?)` make one device per subject and agent. Writes through
  `OwnerNode.write` and client sessions get their actor from the access they carry (state-sync). Tests:
  `src/mesh/writeTokens.test.ts` ("actor").
- **Seeds 1 and 2 mark their deriving rules `onLoad`.** Rules run on change now (stateui-app); the 56 rules of the
  system pages and the demo apps that derived at start carry `"onLoad": true`. Seed 4's library models carry `fits`
  and are released at 1.0.1. Tests: stateui-mcp's seed tests.
- **Seed 1, the system seed.** `seed/1/` holds Magnetic's `magnetic` theme and its sign-in and link pages
  (`magnetic-signin`, `magnetic-link`) with their models, written by stateui-mcp's `npm run system:build`. Tests:
  stateui-mcp's `test/systemSeed.test.ts`.
- **A stream store's removal and puts hold under contention.** `StreamPut` answers `storedAt`; `remove(owner, hash,
  storedAtMost?)` removes only when the stream was not stored again after `storedAtMost`; `cleanUp(owner, before)` removes
  the bytes of puts cut short; the optional `exclusive(owner, work)` runs one collection at a time across servers
  (`STREAM_PARTIAL_MS`, 1 hour). Fix: the file store places a stream with a hard link, so two puts of the same bytes
  at once make one created, retries `EPERM`, `EBUSY` and `EACCES` on Windows, and removes stale temporary files.
  Breaking for implementers. Tests: `src/streams/streams.test.ts` ("file stream store under contention").
- **`importedJsonProblem(value)`** answers why imported JSON may not become state: a key `__proto__`, `constructor` or
  `prototype`, an integer-like key, a stream source (`source: 'sha256:…'`) or more than `MAX_IMPORTED_DEPTH` (64)
  levels. Test: `src/streams/streams.test.ts`.
- **`statenet seed export` exports streams.** `--streams-dir` (or `STATENET_STREAMS_DIR`) names the owner's file stream
  store, and the bytes of the seed's records go to `<dir>/streams`; a seed that holds records is refused without it.
  Test: `src/seed.test.ts`.
- **Stored media are streams** (docs/design/statenet-media.md, stage 2). A stream record
  `{ type, size, source: 'sha256:<hex>', name?, duration?, width?, height? }` (`isStreamRecord`, `sourceOf`,
  `hashOfSource`) names bytes in the owner's stream store. `StreamStore` (put while hashing, with a byte limit; stat;
  open a range, both ends included; remove; list) keys streams by owner and hash, never across owners; the same bytes
  are kept once. `createFileStreamStore(dir)` is the file adapter (`<dir>/<owner>/<hash[0..2]>/<hash>`, written under `tmp/`
  and renamed into place). Limits: `MAX_STREAM_BYTES` 100 MiB, `MAX_OWNER_STREAM_BYTES` 1 GiB, grace `STREAM_GRACE_MS`
  24 hours. `detectStreamType` checks types by magic number and never by the claimed type or name: PNG, JPEG, GIF,
  WebP, PDF, Word and Excel (ZIP with `[Content_Types].xml`), GLB 2 (header length must be the size), MP3, M4A, MP4,
  WebM, Ogg and WAV; HTML, XML, SVG and executables are refused. `streamReferencesIn` counts the records that hold each
  hash anywhere in a state, and `collectStreams` derives the owner's index (`<owner>/system/streams`, key `streams`,
  entries `s<hash>`) and which unreferenced streams the grace has let go. Text uploads are imported as state instead
  (`importText`): CSV as `{ columns, records: { r1… } }` (at most `MAX_IMPORTED_ROWS`, 10,000), Markdown and text as
  `{ paragraphs }`, JSON as it is, at most 1 MiB (`MAX_IMPORTED_TEXT_BYTES`). Tests: `src/streams/streams.test.ts`,
  `src/streams/detect.test.ts`.
- **Seeds carry streams.** `writeSeed(dir, seed, { streams })` writes each stream's bytes to `streams/<hash>` (the name
  must be the SHA-256 of the bytes); `readSeedStreams(dir)` reads and checks them, `installSeedStreams(store, owner,
  streams)` puts them in an owner's store, and `readSeed` skips the folder. `seed/3` (the showcase) carries the two
  shipped files, `landscape.png` and `box.glb`, as stream records and their bytes. `statenet seed export` does not
  export streams yet. Test: `src/seed.test.ts`.
- **Seeds keep releases; the library seed owner 4** (docs/design/statenet-seed.md, "The library seed"). Breaking. A
  seed keeps a part's `@version` (version, hash, base) and leaves out only its `revision`, which names a revision of the
  statenet it was released in: `seed export` strips the revision, and a seed holding one (or a `@version` that is not
  an object) is refused by `readSeed`, `installSeed` and `writeSeed`. `installSeed` stamps each released part with the
  revision its namespace lands at (1, written as that literal), so the release names the installed body. A seed that
  holds a release installs only with a `checkRelease` option, the check of the edge that knows the part kinds
  (stateui-mcp's `seedReleaseProblem`); a problem throws `SeedReleaseError` before the token is taken. With `update`, a
  seed owner that holds its seed gets every namespace that differs from the seed replaced in one batch, each release
  stamped at the revision it lands at (`{ result: 'updated', namespaces }`); namespaces the seed dropped stay.
  `SEED_OWNERS.library` is 4, and `seed/4` holds the pattern library's universal and common bundles (311 parts, each
  released), built by stateui-mcp's `npm run library:build`, with `seed/4.digest.json` beside it. `SEED_REVISION_KEY`,
  `SeedReleaseError` and `InstallSeedOptions` are exported. Tests: `src/seed.test.ts` ("should install a released
  part with the revision its namespace lands at in its release stamp", "should refuse a seed with a release unless a
  checkRelease passes it, installing nothing", "should update a seed owner's changed namespaces in one batch…", the
  export and refusal tests).
- **Seeds: install and `statenet seed export`** (docs/design/statenet-seed.md, stage 2). A seed is one owner's
  namespaces as files, `seed/<owner>/<key>/<name>.json`, relative to the owner. `installSeed` installs one for an owner
  that holds nothing, as one batch under a prefix write token, and never overwrites (a namespace written before, even
  emptied, counts); an order that throws discards the token with what it ordered. `statenet seed export <owner> <dir>
  [--data-dir] [--allow-empty]` writes an owner from a statenet's data folder: only part keys (`SEED_KEYS`; every other
  key is skipped and reported), `@version` stripped, a root `server` or `runtime` refused, an empty owner refused
  unless `--allow-empty`, a snapshot taken while no batch journal is there (it waits up to 2 seconds), written to
  `<dir>.tmp` and renamed into place, and the working, data or root folder refused. Install refuses what export
  refuses. A path step is letters, digits, `_` and `-`. The seed owners are system 1, demo 2 and showcase 3, within 1
  to 99 kept for seeds; `seed/2` (the demo apps) and `seed/3` (the component showcase) ship in the package. Covered by
  `src/seed.test.ts` (the built CLI spawned).
- **A local node and the file storage's journal and lock** (docs/design/statenet-seed.md, stage 1).
  `createLocalNode` orders an owner's namespaces in one process with no links; `inProcessDevices` holds write
  tokens for the process's own devices; the local ownership store lets a node take a record in its own name.
  `createFileEpochStorage` writes a batch over several namespaces to `batch.json` first and replays it at the next
  start, and with `lock: true` refuses a folder another live process holds (`statenet.lock`) and takes over the lock
  of a dead one. Tests: `src/FileEpochStorage.test.ts`, `src/mesh/LocalNode.test.ts`,
  `src/mesh/writeTokens.test.ts`.
- **Undo and redo reach the owner's authority.** The client server passes a browser's `undo` and `redo` through the
  authority tunnel, as it does decisions (`src/mesh/ClientServer.ts`). The owner node makes its authorities without a
  history yet, and a browser's change reaches them through `OwnerNode.write`, which keeps none, so an undo through a
  relay finds nothing to undo until both do. Covered by state-sync's `src/authority/History.test.ts`.
- **A secret change is acked as `passed`**. The client server passes state-sync's new `passed` write outcome to the
  browser as it is (`src/mesh/ClientServer.ts`). Covered by state-sync's `src/authority/Secret.test.ts`.
- **Mesh protocol 5: links carry CBOR** (docs/design/statenet-wire-format.md, W3). Breaking: past the handshake, which
  stays JSON text, every link message is CBOR before it is sealed (`encodeLinkMessage`, `decodeLinkMessage`), and a
  node of protocol 4 is refused, so every node of a statenet deploys together. A `say` carries its sync message as
  `data`, text for `hello` and `error` and the wire's bytes for the rest; the base64 `Said`, `sayOf` and `saidOf`
  are gone. A frame that holds bytes anywhere but a `say`'s data, or is not CBOR, closes the link (4400). A message
  that cannot be encoded (a value JSON would not hold) is left out of its frame with a warning naming its type, where
  JSON text had written it anyway. `LinkSeal`
  seals and opens bytes. Links take messages up to `MAX_LINK_MESSAGE_BYTES` (16 MiB) at both ends. Tests:
  `src/mesh/protocol.test.ts`, `src/mesh/network.test.ts` ("mesh protocol 5").
- **Sync protocol 4 to browsers and app servers** (docs/design/statenet-wire-format.md, W2). Breaking: the statenet and
  a relay's `ClientServer` speak state-sync's protocol 4 (a `hello` as text, then binary frames), and a hello of 1 to 3
  is refused as `invalid-message`; binary frames are no longer refused. Each browser socket has its wire, and so does
  each requests-only session it tunnels. The emit relay finds emits with `wireTypeOf` and passes them on as bytes, the
  `statenet.left` notice too. Tests: `src/Statenet.test.ts`,
  `src/mesh/clientServer.test.ts`, `mesh.test.ts`, `groups.test.ts`, `ownerMesh.test.ts` over the wire.
- **A relay's browsers get their requests** (docs/design/statenet-requests.md, follow-ups). `ClientServer` takes `open` (a session with the owner's authority; `RelayNode` passes `MeshUpstream.open`) and `requestsWaitMs`: for each protocol 3 browser it opens a requests-only session as the browser's access, holds the subscription's welcome until that session's requests arrive (at most 5 seconds) and sends them in it, passes `requested` and `decided` on, and sends the browser's `approve`, `reject` and `withdraw` to it. Test: `src/mesh/clientServer.test.ts`.
- **Writes carry their access to the owner, which may keep one as a request** (docs/design/statenet-requests.md, R1). Breaking: mesh protocol 4; a node of protocol 3 is refused, so every node of a statenet deploys together. A write forwarded between owner nodes keeps the writer's access (`OwnerMesh` passes it to `OwnerNode.write` and over a peer's link), and so do the writes queued in a handoff (`handoff.queued[].access`). A write's outcome may be `requested`: the owner's authority keeps the change for the owner to decide. A relay's browser server acks it `requested`. Tests: `src/mesh/groups.test.ts` ("requests across groups").
- **Relays under relays are listed, so routing reaches the nodes below them** (docs/design/statenet-relay-chains.md). Breaking: mesh protocol 3; a node of protocol 2 is refused, so every node of a statenet deploys together. A relay whose child relay's first link opens sends up `relay-linked { certificate, via }`, and `relay-unlinked { id, via }` when its last one closes; the relays above pass them on (`MeshUpstream.relayLinked`, `relayUnlinked`) and send every relay below again when their link up opens again. The aggregate checks the certificate itself, lists the relay with `parent` = `via` when `via` is in the branch of the relay on that link, and unlists a relay with every relay under it (`relayTree.ts`); `AggregateNode.relays()` lists the whole tree, parents first. A relay's link to another relay for routing says so in its hello (`routing`, `MeshUpstreamOptions.routing`) and is not taken as a child. Breaking: `MeshServerOptions.onLinkOpened` and `onLinkClosed` take the link's `OpenedLink` (`certificate`, `routing`) as well; new `relayLinked` and `relayUnlinked`. Tests: `src/mesh/groups.test.ts`, "relays under relays".
- **A restarted aggregate writes nothing for a save that already landed** (docs/design/statenet-network.md, S8). `createFileEpochStorage` keeps the revision and serial that landed beside the epoch (`epoch.json` is `{ epoch, revision, serial }`; one without `revision` reads as 0, one without `serial` as its revision) and writes nothing for a save that landed already under the same epoch (`isResave`); a removal keeps the epoch and forgets the rest. The aggregate keeps the serial too, so a save that takes no revision (a `$.server` write, a request) is written, not taken for one sent again. The aggregate's own memory of what landed was lost with a restart; the storage's is not. Tests: `src/mesh/aggregate.test.ts` ("should write nothing for a save sent again after the aggregate restarted, nor take the state back, in memory or in files", "should write a save that takes no revision ($.server, a request) by its serial, through the aggregate, in memory and in files").

- **A revocation names the permission entry** (docs/design/statenet-permissions.md, S14a). Breaking: the mesh message is `{ type: 'revoked', entry, expires }`. Test: `src/mesh/mesh.test.ts`.
- **An aggregate lists the relays linked to it** (docs/design/statenet-relay-directory.md, S13). `AggregateNodeOptions.relays` (`RelayListing`: `list`, `unlist`) is told of a relay when its first link opens and when its last one closes, as a `ListedRelay` whose id, region, group, endpoint and key come from its certificate and whose parent is the aggregate; `AggregateNode.relays()` lists those linked now. `NodeCertificateClaims.endpoint` is where other relays reach a relay, and a renewal keeps it with the group. `MeshServerOptions.onLinkOpened` and `onLinkClosed` hear links open and close; `MeshUpstreamOptions.onLinked` and `OwnerMeshOptions.onUplinked` tell a node which relay its link reached, to list as its parent. Tests: `src/mesh/aggregate.test.ts` ("an aggregate that lists its relays"), `src/mesh/network.test.ts` ("should keep the group and endpoint of a relay in its renewed certificate"), `src/mesh/groups.test.ts` ("should carry a write to a node of another group with a directory the aggregate and the nodes wrote themselves").

- **A browser's rejected ack carries the rejection code.** The client server passes `WriteOutcome.code` on in the `ack` it sends, so the browser learns that a node with no link refused a change as `unsaved`. Needs state-sync's `RejectionCode`. Tests: `src/mesh/*.test.ts` (unchanged, passing).

- **The mesh, owner and aggregate nodes take no `report` option.** Breaking: `MeshUpstreamOptions`, `OwnerMeshOptions`, the owner node's options, `createAggregate` and `startAggregateNode` lost `report`; what they told it is reported under `statenet.*` and as warnings through @punyts/core, which hosts listen to. Tests: `src/mesh/groups.test.ts`, `src/mesh/mesh.test.ts`, `src/mesh/network.test.ts` (now listen to the reporter).
- **Reporting by area, and `PUNYTS_REPORT`.** Breaking: the `statenet` category is replaced by `statenet.service` (namespace loads with ms, clients joining and leaving, refused connections and upgrades, emits relayed), `statenet.mesh` (links opened, closed and dropped from the directory, linking up, reconnects with their delay), `statenet.mesh.serving` (subscriptions served, slow nodes told to catch up, sessions, handoffs, saves and writes passed on with their outcome), `statenet.owner` (peer links, following a namespace's owner, sessions placed), `statenet.relay` (start, directory learned, links to other groups' relays), `statenet.relay.client` (browser subscriptions and their changes' outcomes), `statenet.aggregate` (saves with ms, folds and fences) and `statenet.certificate` (renewals asked, given and passed on). Refused links, refused saves and unanswered writes are `report.warning`, a failed save `report.error`, listening and stopping `report.info`. Both bins turn on `statenet.*`, `state-sync.*`, `info`, `warning` and `error` plus what `PUNYTS_REPORT` lists, and write `[statenet] <category> <message>` (or `[statenet-relay]`) to stderr; the relay bin no longer passes its own `upstream.report`. Fix: a namespace that fails to load reports the error's name, not its message. Tests: `src/hostReporting.test.ts`, `src/Statenet.test.ts` ("should report namespaces, clients and revisions …"), `src/mesh/aggregate.test.ts` ("should report the links, the relay and the save …").

- **Removing a namespace goes through the aggregate.** New mesh messages `remove` / `removed` (`RemoveOutcome`), `MeshUpstream.remove(address, epoch)` (asked again after a dropped link), `ServingOptions.remove`, and relays pass it up. `Aggregate.remove` runs after the saves of the namespace that came before it, refuses an epoch older than the newest (by its own count or the storage's), and answers `failed` when its storage has no `remove` (`AggregateStorageBackend`). `createAggregateStorage` has `remove`, and `createFileEpochStorage` removes a namespace's file and keeps its epoch. Tests: `src/mesh/aggregate.test.ts`, "removing a namespace".

- **Nodes link up to relays, in groups, and relays route between them** (docs/design/statenet-network.md, S9). A link now carries asks both ways: the serving of a link is `createServing` (`ServingOptions`, `Serving`, taken out of `startMeshServer`), the end that did not open the link asks through a `LinkClient` (`createLinkClient`, `MeshServer.peer(nodeId)`) with its messages wrapped as `rev`, and a node that dialled serves them with `MeshUpstreamOptions.serve`. A node's certificate names its `group` (`NodeCertificateClaims.group`, `MeshServerOptions.group`, `MeshUpstreamOptions.group`), and a node refuses a node of another group at either end. `subscribe`, `write`, `open`, `claim` and `take` may name the node they are for (`to`; `from` on `write` and `claim`), `MeshUpstream`'s methods take them, `reachThrough(link, nodeId)` binds them, and `startRelayNode` routes such an ask down the node's link or to the relay the directory says it is under (`DirectoryView.nodes[].group` and `parent`, `ServingOptions.route`, `RouteTarget`). `startOwnerMesh` takes `group` and `relays` and has `uplink`. Breaking: `PeerLinks.link` answers a `RouteTarget`, not a `MeshUpstream`. Tests: `src/mesh/groups.test.ts`.

- **The aggregate: the only writer of state** (docs/design/statenet-network.md, S8). `createAggregate(storage)` saves the namespaces nodes send it through an `EpochStorage`, one save of a namespace at a time: saves that arrive meanwhile are folded into the newest, a save sent again writes nothing, and a save under an older epoch is answered `fenced`. `createAggregateStorage(link)` is the storage of a node that keeps nothing itself: its save is done when the aggregate says so, and a fence throws `FencedError`. New mesh messages `persist` / `persisted` and `load` / `loaded` (`PersistOutcome`, `LoadOutcome`), `MeshUpstream.persist` and `load` (sent again after a dropped link), `MeshServerOptions.persist` and `load`; a relay passes them up, and `startAggregateNode` runs the mesh server of role `aggregate`. `createFileEpochStorage` keeps namespaces and their epochs in files. Needs state-sync's `FencedError` with its fields. Tests: `src/mesh/aggregate.test.ts`.

- **Mesh protocol 2: roles, sealed links, listed nodes and certificate renewal** (docs/design/statenet-network.md, S7). Breaking: a node of protocol 1 is refused, so every node of a statenet is upgraded together. `mayLink` says which role may dial which, and both ends of a link refuse the rest; a hello must name its certificate's role. The handshake agrees a key (`newShare`, `sealOf`, `transcript`: X25519, each share signed in the proofs) and every message after `link-proof` is sealed with AES-256-GCM and a counter per direction; a message in the clear, changed, replayed or out of order closes the link. The directory moved from `link-welcome` (now carrying `share`) to the first sealed frame. `MeshServerOptions.requireListed` asks that nodes of the named roles be in the directory with their key (`DirectoryView.nodes[].publicKey`), `reread` reads it again for a newcomer, and `directoryChanged` closes the link of a node that left it. A node asks its parent for its next certificate before the old one ends (`certify`, `renewWithinMs`, `onCertificate`, `MeshUpstream.certificate()` and `certify()`; `renewNodeCertificate` for the authority; relays pass the ask up), and `statenet-relay` writes it over its certificate file. `certificate` may be a function. Tests: `src/mesh/network.test.ts`.

- **Relays from Magnetic's files.** `statenet-relay` reads the authority key from a file (`--authority-key-file`, `STATENET_AUTHORITY_PUBLIC_KEY_FILE`), as `magnetic relay-certificate` writes it, and a mesh upstream reports each link it opens.
- **Owner nodes over the mesh.** `startOwnerMesh` runs an owner node of an app server with its links: `createPeerLinks` links to the other owner nodes the directory names (forwarded writes, claims and handoffs, and a peer asked to claim, as `claim`, `handoff`, `handed`, `take` and `taken` messages), `connect` serves a client session with the authority here or tunnels it to the owner (`open`, `say`, `shut`), so a view keeps its writes and emits both ways, and `createPlacedUpstream` keeps a relay subscription following a namespace as it moves. A mesh server takes `sessions`, `handoff` and `take`, and passes the node a write came from to `write`; a mesh upstream with `followDirectory: false` stays on its parents. Tests: `ownerMesh.test.ts`.

- **The mesh: links between nodes, and relay processes.** `startMeshServer` is a node's side of the links below it: one
  WebSocket per node, opened with a certificate Magnetic's authority signed (`issueNodeCertificate`) and a proof of the
  node's key each way, then frames of `subscribe`, `renew`, `changes`, `durable`, `write`, `revoked`, `credit` and
  `directory` messages. A subscription's changes cost a credit each; without credit they are folded, and past `maxHeld`
  the node below is told to catch up instead. `createMeshUpstream` is the side looking up: it learns the directory from
  its parent, reconnects to the next parent when a link goes silent, and subscribes again from each subscription's
  revision. `startRelayNode` (and the `statenet-relay` command) runs a relay with no database, serving relays below over
  the mesh and browsers over the sync protocol (`startClientServer`). Tests: `mesh.test.ts`.
- **Emit relay.** An `emit` from an app server (a client without `Origin`) is relayed to every other client of the
  namespace, an `emit` from a web page to the app servers only; nothing of it is stored. `@punyts/stateui-mcp` sends
  its view messages (documents, commands) this way and its pages their reports, app events and file requests.
- **Leaving.** When a client of a namespace disconnects, the others get the emit `statenet.left` with its `{ clientId }`
  (`LEFT_EMIT`).
- README: how stateui-mcp uses the statenet; the stale `$.sealed` relay description is gone.
- **Dataset queries group and aggregate.** `QueryData` and `ui_data_query` take `group` and `aggregate` as the logic `query` command does; the logic guide and `ui_logic_write` describe grouping and the recurrence functions (`recurrences` on a calendar's `range` event). Test: `src/stateui/application/use-cases/QueryData.test.ts`.
- **Word and workbook uploads come in as state.** An uploaded `.docx` or `.xlsx` keeps its bytes as a stream record and also gets `content` (`importOffice`, `src/media/officeImport.ts`, through stateui-folio's readers): a Word file as the `document` component's `{ _title, paper, orientation, margins, children }`, a workbook as the `sheet`'s `{ sheets, activeSheet }`, formulas as their saved values. The package is read in a worker thread (`importOfficeApart`) with a 384 MB heap, a 20-second timeout and at most two at once, so a package made to unpack huge cannot stall or exhaust the server; one that cannot be read is held without content. Test: `src/media/officeImport.test.ts`.

## 0.1.0

- First version: `startStatenet` and the `statenet` CLI (`--port`, `--host`, `--data-dir`, `--log-length`,
  `--allow-origin`) run one `@punyts/state-sync` authority per namespace, with no server logic, behind a WebSocket at
  `/sync`. A namespace starts empty and creates missing parents.
- `createFileNamespaceStorage`: one folder per namespace with `namespace.json`, written atomically, one writer at a
  time per namespace; temporary files a crash left are removed on load.
- Listens on loopback only; refuses a non-loopback `Host` and browser origins that are not allowed.
- README: how an app server relays to the statenet (`$.server` as `$.sealed`) and how Persisted pages are admitted.
- Logs through the `@punyts/core` reporter, never change values.
