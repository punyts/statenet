/**
 * The guide: one table of topics, each a short text of how-to guidance with the step it is read before. It is the one
 * source of the guidance: the server instructions are built from it (`instructions.ts`) and `ui_guide` answers one
 * topic of it (`guideTools.ts`), so no rule is written twice. A topic text may depend on the catalog's category index
 * and theme presets and on the operator's functions, which are fixed for one server build, so the same topic always
 * gives the same text
 */

import { LOGIC_FUNCTION_NAMES } from '@punyts/stateui-app/core';
import type { FunctionEntry } from '@punyts/stateui-app/core';
import type { CategoryIndexEntry } from '../../application/ports/ComponentCatalog.js';

/** What a topic text may depend on: the catalog's category index and the library's theme preset names */
export interface GuideContext {
    readonly index: readonly CategoryIndexEntry[];
    readonly presets: readonly string[];
    /** The functions the operator installed, which the topic functions lists; none when absent */
    readonly functions?: readonly FunctionEntry[];
}

/** One topic of the guide */
export interface GuideTopic {
    /** The name `ui_guide` takes, such as "logic" */
    readonly name: string;
    /** The index line: the step the topic is read before, without the word "before" ("a machine or rule") */
    readonly when: string;
    /** The guidance, plain sentences, at most `MAX_TOPIC_CHARS` characters */
    readonly text: (context: GuideContext) => string;
    /** The server instructions give the topic in full; the others get one pointer line there */
    readonly alwaysOn: boolean;
}

/** A topic is about one screen of text */
export const MAX_TOPIC_CHARS = 4000;

/** The category index: one header line, then one line per category that has members, its count and three typical members */
function categoryIndexText(index: readonly CategoryIndexEntry[]): string {
    return ['Component categories (count, typical members):', ...index.map((entry) => `- ${entry.category} (${entry.count}): ${entry.typical.join(', ')}`)].join('\n');
}

/**
 * The build steps 1 to 5, from the plan to the screens. `presets` are the library's theme preset names; with none the
 * preset clause is left out, so the text never names a preset that is not there
 */
function startText({ presets }: GuideContext): string {
    return [
        'Build steps, in this order. The order is guidance: a new app goes through all of them, and an edit starts at the step the change needs (a new field starts at data, a new screen at screens).',
        [
            '1. Plan: ui_list to see what the owner already has, then decide the screens, the shell (how people move between them, suited to the app and device; a side menu only for many sections), the sections of each, the mood of the theme (colors, type and shape that suit the subject), the data and how it behaves. Make no catalog call yet. A large app (more than three screens, or one that writes to an owner dataset other apps use): show the plan to the user and wait for their OK before you build. A small app: go straight on.',
            `2. Theme: ui_theme_create (from another theme${presets.length > 0 ? ', or from a preset' : ''}) or ui_theme_write without expectedRevision (a first theme); token names come from ui_tokens_list.`,
            '3. Data: ui_parts_search for a model the owner has (library: true searches the library, ui_version take takes from it), else ui_model_write for the fields of a record (ui_reference_write for its code and unit sets), ui_data_write for a dataset of that model with seed records.',
            '4. App: ui_patterns_search with the shell in plain words ("phone app with bottom tabs"), then ui_app_create with home { pattern, params } and the themes, data bindings and logic it uses. An app is its screens, with no frame: a header or menu shared by screens is best one composed component (ui_composed_write) in each. The result lists the slots of home: the node paths to fill.',
            '5. Screens: ui_patterns_search with kind screen and each screen of the plan ("finance dashboard with totals and a trend"), then ui_screen_create with pattern and patternParams (the path params of a pattern name the datasets bound in uses.data). The result lists the slots of the screen. With no pattern that fits, give a root node.'
        ].join('\n')
    ].join('\n\n');
}

/** The build steps 6 to 8, from the sections to the check, then what a weak search means, the theme presets and the category index */
function sectionsText({ index, presets }: GuideContext): string {
    return [
        [
            '6. Sections: for each part a pattern does not cover, ui_components_search with the need in plain words ("pick a date range", "show totals by month"), ui_component_get for the component you choose, then ui_nodes_write into a slot. ui_composed_write makes a reusable component, ui_locale_write another language (texts not in English: ui_app_configure locale first), ui_icons_write an icon the icons org does not have.',
            '7. Logic: ui_logic_write for the machines, rules and tables of the app or of a logic module.',
            '8. Check: ui_validate, then ui_preview, ui_screenshot with fullPage: true and again with width: 375 (a phone), and ui_interact to try what the user will do.'
        ].join('\n'),
        'The live view: once the app exists, call ui_preview and open its url in a browser for the user if you can, so they watch every write land.',
        'A weak search result means nothing fitted well: say the need another way, narrow a component search with a category from the index below, or build from components.',
        ...(presets.length > 0 ? [`Theme presets for ui_theme_create (preset): ${presets.join(', ')}.`] : []),
        categoryIndexText(index)
    ].join('\n\n');
}

const PARTS = 'What you build is parts the owner keeps by name: themes, models, datasets (data), logic modules, composed components and apps. An app uses parts by name (its "uses": themes, data bindings, logic modules), has an app node ("$.app": the layout of its screens, the document title, the toasts and the app events) and one or more screens. An app is its screens: each screen is a layout and its components, and a header or menu shared by screens is a component each screen places. A part is written once and every app that uses it shares it, so build a theme, model or dataset once and use it by name. Build time tools change definitions and never touch an instance; run time tools act on the default user\'s instance of an app and never change a definition. Each description starts with "Build time:" or "Run time:". The library holds released parts any owner may take: ui_parts_search with library: true finds them; ui_version with take: link and from makes a read-only part that follows a version range, take: copy your own part, released as a derived version and merged with a newer release when taken again. What a taken part needs is linked with it; a library bundle (kind bundles) names the parts of one subject, and taking it takes them all (ui_bundle_write writes one). A part name is a slug ("order-form") or up to four dotted segments ("common.party.person"); a library part\'s name is its address without library.<kind>, and a taken part keeps it. No name may start with another name of its kind and a dot.';

const PATHS = 'Paths: "$.app" is the app node, "$.app.toasts" its toasts, "$.screens.<name>" a screen (its root is "$.screens.<name>"), "$.route" the current screen and its params, "$.data.<binding>" a data binding. Tools take "$.screens.home.children.main" and "screens.home.children.main" alike. ui_tree shows the structure of an app with the path of every node, content: true what the user sees, logic: true the machines with their current state, the rules and tables (those of modules too); ui_interact clicks, types and drags in the running app. Rows of a list and cards of a board get their own paths while the app runs (...body.main.slots.0); ui_tree with rendered: true lists them, for ui_interact and ui_screenshot. A screen has params: ui_command with navigate, the screen name as target and the params as value shows it, and $.route holds where the app is. A node is named by its key, or by its @id when it has one ("@id": "username"): "#username.value" links to it from anywhere in the app ("<-value": "#username.value"), an on target or a logic path takes it alike, and inside a list row it means the copy in that row. Two nodes with one @id are an error.';

const REVISIONS = 'Revisions and warnings: every part has its own revision. Read the part you will change with ui_get (a path and a depth), write it with expectedRevision set to the revision you read, check the warnings in the result, run ui_validate, then ui_preview. On a conflict read again and repeat; a write to one part never raises the revision of another. A part something uses is not deleted (the result names its users), and ui_rename rewrites every reference to the part it renames. A linked library part (ui_get shows its link) is read-only: take it again with ui_version take: copy to edit it.';

/** The rules that cost a failed call: names come from their tools, keys are not integer-like, a set needs its parent */
const KEYS = [
    'Icon names come from ui_icons_list. Never guess an icon name. For a glyph it lacks, draw the owner an icon with ui_icons_write (24×24 outline path data); every app of the owner may name it, and it wins over an org icon of the same name.',
    'Token names for "theme" overrides and overlay names for theme switches come from ui_tokens_list; component token names come from ui_component_get. Never guess a token or overlay name.',
    'Keys of records and of keyed maps (children, options, columns, items, steps, messages, and objects under data) must not be integer-like: use "o42", not "42". JavaScript would reorder them and the order is part of the application.',
    'A set through a missing parent fails. Add the parent first or use merge, which creates missing keys. Read the path with ui_get before writing under it. ui_nodes_write and ui_data_write also take move, which keeps the key and the whole subtree of an entry: prefer it to remove and rewrite.',
    'ui_get with resolved: true is read only. Never write a resolved value back; write only what you change.'
].join('\n\n');

const SCENE3D_BLOCKS = [
    '- The scene org (owner scene, library: true in ui_parts_search) holds ready parts to take with ui_version take: rigged figures (components), their clips (datasets), walker, pacer, flyer and swimmer logic, prop kits, light rigs and camera moves, and a pack (bundle) per family and kit.',
    '- A figure keeps to one rig family (rig on ui_composed_write: biped, quadruped, bird, chain, hand or arm): the family\'s bones by name and parent, each within 20 degrees of its rest direction (a biped stands facing +z, arms down). A bone of its own starts with x (xCape). So any clip of the family plays on any figure of it; a clip keying a bone outside the family is SUI-RIG-CLIP, a skin that breaks the family SUI-RIG-BONES.',
    '- A figure exposes position, rotation, scale and children.body.{material, pose, animate}. Its attach groups (head, handL, handR, back, hips) are siblings of body that follow a bone: put a hat in children.head.children, a tool in children.handR.children.',
    '- Play a clip: bind the family\'s clips dataset as clips and set children.body.animate from a record. A controller (walker for bipeds, pacer for quadrupeds, flyer for birds, swimmer for chains) needs clips and a dataset of the mover model under its own name (walker): write each figure\'s speed, vy and airborne there, and link the figure\'s children.body.animate and rotation to its record\'s animate and heading.',
    '- A prop names its sockets (sockets { seat: { at, facing } } on ui_composed_write): where a figure sits, a hand holds or another prop stands. A light rig is a group of lights to drop in a scene; a camera move is a keyframes record for the camera.',
    '- Material tokens: a mesh\'s material takes {material.wood.color}, {material.wood.roughness} and {material.wood.metalness}; a theme\'s material facet restyles every prop at once.'
].join('\n');

const MODULES = 'Modules and params: a logic module names no node or screen and touches only the data in its needs; an app uses it by name with values for its params ("uses.logic"), and every data name a module needs must be bound under "uses.data". A screen declares params by name and type; a pattern or a link passes them.';

const TABLES = 'A table (logic.tables.<name>: { inputs, outputs, rows }) is a lookup table that only writes values: an input is a path (read in output values as $name) or { path or value (one {{ }} expression), values (a list, "*" for any other, or { keys: a data map }) or breaks (ascending numbers that split it into buckets) }; outputs name the paths they write; a row gives conditions for inputs (a value, a list, "*", ">=50" or "<100" with a break) and values for outputs, and the first matching row wins. A change to an input runs the table (per record when its paths capture {id}), and only outputs that change are written. Every combination needs a row (SUI-LOGIC-GAP names the missing ones; a last row with no conditions is the default), a row that never wins is a warning, and tables that feed each other are SUI-LOGIC-CYCLE. rows: { from: a data map } keeps the rows in data that users edit. lookup(\'name\', inputs...) in an expression gives the outputs of the winning row. Side effects (notify, save-data) go in rules that listen to the outputs of a table. Example: { "inputs": { "country": { "path": "$.data.order.country", "values": ["NL", "*"] }, "total": { "path": "$.data.order.total", "breaks": [50] } }, "outputs": { "fee": "$.data.order.shipping" }, "rows": [{ "country": "NL", "total": ">=50", "fee": 0 }, { "fee": 5 }] }.';

const EFFECTS = 'Three tiers of logic: tables for quick lookups, expressions ({{ }}) for small scripts, and code for the rest. Code is a function the operator of the server installs, named by its path: $.functions.<group>.<name>, the host functions under $.functions.host, or $.components.<component>.functions.<name> for a function of a component. A document never holds code. A compute (logic.computes.<name>: { inputs, run, outputs }, run a function path) runs a sync function: inputs are paths or { path | value }, the function gets them by name and returns an object whose fields go to the outputs; a missing input skips the unit, and it runs in the chain like a table. An effect (logic.effects.<name>: { request, run, status, records?: { into, key }, window?, value?, cache? }) does async work with a request token. A cell sets the request (a value at the request path, such as { page, size, filter }); the token is a hash of that value. A new token aborts the call that runs and drops its answer when it comes; the status path holds { token, state: loading | ready | error, total?, reason?, at }. The answer { records, first, total, value } commits at once: records merge into the data map records.into by their key (the primary key, under $.data or $.server), the window node (a #name or path) shows rows first+i keyed by that key, and a later change to a record rewrites the rows that show it. cache: n keeps the last n answers by token, so going back to a page shows it with no call. Removing the request makes the status idle. An expression calls a function by its path: {{ $.functions.text.upper($.data.name) }}. A run or call of a function this server does not run is a warning (SUI-LOGIC-FUNCTION) and fails when it runs; in Full mode the server asks the agent instead: a logic.effect event { id, name, token, request } in ui_events_read, answered with ui_effect_answer. ui_logic_trace lists each effect with its token, running and cache size.';

const SAVING =
    'A save-data or delete-data with "as" gives its accepted result once the write is durable: stored where it survives the server, the shared dataset record included. So a machine that moves to "saved" on that result shows Saved only when it is, and a write that could not be stored comes back rejected with the reason. "await": "applied" gives the result as soon as the write is in the state, for steps nobody waits on. Some state is shared but never worth storing: a pointer, presence, who is typing, a drag in progress. List those paths in the ephemeral list of the app (ui_app_configure; "$.data.presence.*", * for any one segment): their changes reach everyone using the app at once, are never written to the database, and never hold up a save. Do not make a record or anything a person would miss ephemeral: it is gone when the server restarts. A node marks its own state the same way: "@transient": true (or a list of its properties) is shared and never stored, "@local": ["collapsed"] stays on the device of the person and is never sent, "@secret": ["value"] (a password) goes to server logic only, never stored, logged or shown to others. "@share": { "cursor": "peers of .board" } with "<-all": "$peers.cursor" shows the cursors on the same .board. A person who may only suggest changes (shared with request, not write) sends ordinary changes that wait for the owner: the app\'s toasts say Sent for approval (an on entry for sync.requested on $.app replaces that), and $.runtime.requests lists the requests by id ({ id, path, op, value, status: pending, approved, rejected, expired or withdrawn, mine, by, note }). Link a list to it and give its rows buttons that run request.approve, request.reject or request.withdraw with "value": "$row.id" (request.reject also takes { id, note }); approving applies the change through the app\'s logic. Undo and redo buttons (no target or value) step through the last 100 changes of a person and run no logic; "@history": "none" leaves a node out.';

const SIMILAR =
    'A server with embeddings can find records by meaning. Mark a string field of a model embed: true (ui_model_write), and the server embeds that field of every record of the datasets and person bindings of that model as it changes; other servers ignore embed. Logic asks with call (machines only): target similar, value { binding, field, text, limit? } (binding: a data binding of the app; limit: 10 by default, at most 50), and an "as" name. The answer is accepted with the value { results: [{ key, score }] }, the closest records first (score 1 is the same meaning), or rejected with a reason (no such binding, or the field is not embedded). Over a person binding only the records of the person whose instance runs the logic are searched. The answer gives keys, not records: read each record at $.data.<binding>.<key>, or copy the keys into a list the screen shows. A record just written is found a moment later, once it is embedded.';

const LOGIC = 'Behavior goes in the logic of an app or of a logic module (ui_logic_write): machines (a state path, an initial state and transitions between states when a trigger matches) and rules (a trigger and commands). A trigger is a state path ("$.data.contacts.{id}"; * and {name} match one segment) or the result of a save-data or delete-data command ("result": its "as" name; a machine waits for its own commands, a rule for those of rules), narrowed by "is" and "if". Within one step a unit runs after the units whose commands write under its trigger path. Commands: set, merge, copy, toggle, increment, reset, save-data, delete-data, pull-data, query, notify, reject, node-command (shortcuts topic). A rule whose only command is reject is a guard: it refuses the change. Events are state: each event a node raises is written to $.raised.<node path>.<event> (true, or its data) each time, so a trigger on "$.raised.screens.home.children.save.press" runs on each press; hover only when the logic names it. save-data copies the form into $.data. An on command takes "from", a path whose value it uses instead of "value". Lookup tables: topic tables; computes and effects: topic effects. "was" compares the value a change replaced ($previous); "is" and "was" may list values, any of which matches. Rules run on change, not at start: "onLoad": true makes a rule of path triggers and set, merge, copy or query also run at start for each record. "debounce": ms waits for a path to be quiet; "after": ms on a machine transition with "from" fires that long after the machine entered the state; "after": "{{ expression }}" reads the ms on entering it (not a number: not armed). call asks a server procedure (a rule can trigger on its "as" result); one the server does not know arrives as a logic.call event in ui_events_read, answered with ui_call_answer. ui_tree with logic: true lists the machines, their states and the tables; failures arrive as logic.failed events.';

const LIVE_VIEW = [
    'Every app has a live view at the url ui_preview returns. A person can open it in a browser; it follows every part write, ui_state_set and ui_command at once. ui_preview also opens a headless Chromium page of the same url, which ui_screenshot, ui_interact, ui_state_get and ui_command use.',
    'ui_state_get reads the state of the default user\'s instance of the app from the server (source "instance"), whether or not a view is open (with path, a node property nothing changed yet comes from the definition, source "definition"), and includes a preview block: whether a view is open (attached) and the runtime errors the views reported.',
    'To test behavior from a known state: ui_state_reset puts the instance back to the definition, ui_state_set with logic: false sets up values without firing rules, and ui_logic_trace shows what every machine, rule, table and guard did with each change and why one did not fire.',
    'ui_command runs a component command (a toast, a focus, a scroll) in the open views. With no view open it answers "no preview is open; the command was not delivered" and nothing happens: call ui_preview first.',
    'No chat turn carries the events a running app raises. When the user may have acted in the app, call ui_events_read with the cursor from the last call. An event named <id>.<event> is the user acting on a node with that @id, not a message to answer.'
].join('\n\n');

const FILES = 'A file a user uploads (fileField, composer, richTextField) is written into the state at the path of the node by the server: a picture, audio, video, PDF or model becomes a stream record { type, size, source, name? } (source is sha256:<hash>; the bytes are read by the path of the record, never by the hash), and a text file (CSV, Markdown, plain text, JSON, up to 1 MiB) is imported as state, { type, size, name?, content }: CSV as { columns, records }, Markdown and text as { paragraphs }, JSON as it is. Read either with ui_state_get at that path. A client cannot write a stream record it does not already hold.';

/** The shape vocabulary of drawings and its rules (G1.10 and G1.11 of the graphics epic 1) */
const DRAWING = [
    'Drawings: a drawing node (category graphics) holds shape nodes in its children: rect, circle, ellipse, line, polyline, polygon, path, drawText, drawImage, drawGroup (shapes in its own children), drawRepeat (one copy of its row shape per record) and connector (a line joining two shapes; topic drawing-shapes). A shape is accepted only inside a drawing, a drawGroup or a drawRepeat row; ui_component_get gives the properties of each.',
    '- viewBox ({ x, y, width, height }) sets the drawing units the shapes use; fit says how it fills the box.',
    '- A shape value is a literal, a theme token ("fill": "{color.accent.base}") or a link ("<-cx": "$.data.chart.x"). No expressions: a value that changes is linked to state that logic writes.',
    '- A colour that depends on a record comes from the record: in a drawRepeat row, "<-fill": "$row.fill", where a rule or table writes the record\'s fill field. $row links read the record, as in a list row.',
    '- interactive: true makes a shape pressable and focusable; give it a _label (its accessible name). Its "on" entries run on press and hover (once each time the pointer enters), like a button\'s.',
    '- drawImage: "<-raster" links a raster image in state, or src is the reference { id, name, size, type } of a png, jpeg, gif or webp file of the app\'s store (an SVG is refused); fit (contain, cover, stretch) fills width and height. An unreadable file is reported as SUI-RUN-FILE. image and avatar draw a linked vector image ({ viewBox, children }) or raster over src.',
    '- draggable ("x", "y" or "both") moves a shape that also has interactive: true (without it draggable does nothing); the drag writes the final position once, on release, through its <-x and <-y links when it has them (a drawRepeat row links "<-x": "$row.x").',
    '- Check a drawing with ui_screenshot of its path. ui_tree with rendered: true lists its interactive shapes with their paths (...rows.<recordKey> for a repeat copy), and ui_interact takes click, press, hover, focus, key and drag on those paths (drag value "+dx,+dy" moves it by page pixels, such as "+40,0").'
].join('\n');

/** The shapes org's diagram shapes, and how connectors join and arrange them (docs/design/shapes-org.md, stateui-2d-connectors.md) */
const DRAWING_SHAPES = [
    'Diagram shapes: the shapes org (address owner shapes) has about 400 ready-made shapes in 18 notations: flowchart, bpmn, uml, c4, er, dataflow, statechart, network, floorplan, seating, electrical, logic, pid, lean, org, genogram, thinking and safety. Find one with ui_parts_search and library: true ("a BPMN user task", "a pump for a P&ID"), link it with ui_version take "link" from shapes.component.universal.<notation>.<name>@^1.0.0, then put it in a drawing as a node whose component is that name.',
    '- A shape is drawn round its centre: x and y place the centre in the drawing\'s units, rotate turns it. children.body.scale sizes the outline (1 is its own size, [sx, sy] stretches it); the label keeps its size. children.label._text is its text. children.body.children.outline.fill and stroke recolour it, with theme tokens only.',
    '- Join shapes with a connector node: from and to are the key paths of the shapes in the drawing\'s children ("start", "pool.task"), or [x, y] points; fromAnchor and toAnchor name an anchor of the shape (children.body.anchors lists them; auto, the default, picks the best, and a shape with no anchors has n, e, s and w). The line follows the shapes when they move. route is straight, orthogonal (at right angles, round other shapes) or curved; waypoints are points it passes through. start and end are its marks (none, arrowFilled the default end, arrowOpen, arrowHollow, diamondFilled, diamondHollow, circle, dot, bar, one, many, oneOrMany, zeroOrOne, zeroOrMany, cross, halfArrow, socket, ball); _label is its text at labelAt (0 to 1). In a drawRepeat row, "<-from": "$row.from" draws one connector per record. ui_validate reports a connector whose shape or anchor does not exist (SUI-STATE-CONNECT).',
    '- arrange on a drawGroup places its shapes itself from the connectors among them, so they need no x and y: { kind: layered, direction: down, right, up or left, gap, layerGap } for a flow, tree for a hierarchy, grid ({ columns }) or circle. Arranged shapes do not drag. The drawing\'s arrange command ({ group, kind, ... }) writes the positions once instead, and the shapes stay free to move.',
    '- snap on the drawing ({ grid: 10, shapes: true }) lands dragged shapes on a grid and lines them up with the others. A connector with interactive: true and draggable: "both" lets a person drag its ends onto another shape; the drawing writes from or to and the anchor, and raises connect with { shape, end, target, anchor }.'
].join('\n');

/** The painting field (G2.11 of the graphics epic 2) */
const PAINT_FIELD = [
    'Painting: paintField (category forms) is a form field where a person paints a signature or a sketch with a pointer; it saves itself as a PNG in the app\'s file store and its value is that file\'s reference { id, name, size, type } (link it with "<-value"), and a form waits for the save before it submits.',
    'Painting needs a pointer: when the form must work without one, put a textField beside it for a typed alternative (a typed signature).'
].join('\n');

/**
 * 3D scenes (graphics epic 3, releases 3A and 3B; G3.11), a header and one bullet per subject in the order an agent
 * builds a scene, in three topics so each stays one screen: the scene, its node values and its camera; model files,
 * texture files and `repeat3d`; press and hover, `label3d`, motion and the screenshot check
 */
const SCENE3D = [
    '3D: a scene3d node (category graphics) draws a WebGL scene from the 3D nodes in its children: camera, light, mesh, model, label3d, group3d (3D nodes in its own children) and repeat3d. A 3D node is accepted only inside a scene3d or a group3d; ui_component_get gives the properties of each.',
    '- Give every scene3d a _title (the scene\'s accessible name) and a _fallback (the text shown where the scene cannot draw: no WebGL, or the renderer did not load). Chromium keeps at most 16 WebGL contexts a page: ui_validate warns past 16 scenes on one page, and the oldest show _fallback.',
    '- position, target, rotation (degrees) and scale are [x, y, z]. A mesh has a geometry ({ kind: box, sphere, cylinder, cone, plane, torus or capsule, and its sizes; or kind custom with vertices [[x, y, z], ...] and faces, each a list of 3 to 32 vertex indices counter-clockwise seen from outside, flat and convex, shading flat or smooth, at most 4,000 of each; topic scene3d-modeling shapes one }) and a material ({ color, metalness, roughness, opacity, emissive, map }); colours are literals or theme tokens.',
    '- With no camera node the scene frames what it draws; environment (studio by default, daylight, neutral, none) adds preset lights and a background to the light nodes. controls: "orbit" (turn and zoom) or "pan" lets a person move the camera with a pointer or the arrow keys; the scene writes the active camera node\'s position and target once, when the gesture is released (through their links when they have them), so a reload keeps the view. Give the scene a camera node: the default camera moves but keeps nothing.'
].join('\n');

const SCENE3D_MODELS = [
    '- model.src is the file reference { id, name, size, type } of a GLB (model/gltf-binary, binary glTF 2.0, at most 10 MiB) a person uploaded to the app\'s files, as listed by ui_state_get. Its embedded textures draw; a .gltf, a Draco, Meshopt or KTX2 compressed model or one with external files is refused (SUI-RUN-3D), a file that cannot be read is SUI-RUN-FILE, and the other nodes still draw. A set exportRequest on a scene3d (any value, such as a counter or the turn, set by logic) saves what the scene draws as <_title>.glb in the app\'s files once per new value (meshes, repeat copies and models with world positions and plain colours; no textures, lights or labels). The scene writes exported { request, file } and raises exported with { file }, or writes exported { request, error } (too_large, quota, offline).',
    '- material.map is the file reference of an uploaded png, jpeg, gif or webp image, wrapped around the mesh and tinted by its color; another type is SUI-STATE-INVALID, and a file that cannot be read is SUI-RUN-FILE with the colour drawn.',
    '- repeat3d draws its row once per record of records (a list or a keyed map), linked like a list row ("<-position": "$row.at", "<-material": "$row.paint"). The row is a mesh, or a group3d of meshes and groups (a piece of several parts; at most 16 meshes), each mesh drawn as one instanced mesh. Each node of a record has its own position, rotation, scale, visible and material.color; geometry and the rest of material are shared, so records that differ there are SUI-RUN-DRAW. At most 20,000 records (more are cut, SUI-RUN-CAP); keep them small, as an app\'s data is at most 512 KiB.'
].join('\n');

const SCENE3D_BEHAVIOR = [
    '- interactive: true on a 3D node (with a _label) makes it pressable: its "on" entries run on press (a click, not a drag that turns the camera) and hover (on entering), and on a repeat3d copy with $row at its record. ui_tree with rendered: true lists those nodes (...rows.<recordKey> for a copy) and ui_interact clicks, hovers, focuses and presses keys on their paths; drag turns the camera of a scene with controls, or moves a node with draggable ("x", "z" or "ground"; bounds, step, snap), which writes its position once on release, then dragEnd; gizmo (move, rotate, scale) adds handles writing position, rotation or scale so; a repeat3d copy writes the field "<-position": "$row.<field>" names. keys on a scene3d (arrows, Space, Enter, Escape, a-z, 0-9) makes the focused scene raise key { key } for a listed key, not move the camera; each press is written to $.raised.<scene path without $.>.key, so a rule with when { path } there reads $trigger.key. random(seed, n) gives 0 to n - 1, fixed by the seed: seed it from state (game id, turn) so all players roll alike.',
    '- label3d draws its _text (plain text, linkable) in the page font, always facing the camera, at its position; fontSize is in scene units (0.3 by default) and color defaults to the theme text colour. An empty _text draws nothing.',
    '- A node with transition ({ duration, easing } as for 2D shapes) eases position, rotation, scale, material color and opacity, a light\'s intensity and a camera\'s position and target when state changes them; with reduced motion it jumps. animate ({ name: spin, bob or pulse, duration, loop, delay }) plays on a node, and a model plays its GLB clip named by animation while playing is true; neither writes state, an unknown clip is SUI-RUN-3D naming the file\'s clips, and with reduced motion neither plays.',
    '- Check a scene with ui_screenshot of its path: it waits until the scene, its models and textures are drawn and its transitions have arrived (a playing animate or clip does not hold it back).'
].join('\n');

/** The game loop of a scene3d (docs/design/stateui-game-loop.md): play, body, velocity, contact, and trying a game */
const SCENE3D_PLAY = [
    '- A scene3d game: play { running, gravity } on the scene (gravity [0, -9.8, 0] by default). While running is true, each mesh, group3d, model or repeat3d copy with a body moves itself 60 times a second by its velocity ([x, y, z] per second, a node property beside position), the keys held on body.control ({ "ArrowLeft": [-6, 0, 0] }, scene keys only) and gravity when body.falls. body.solid makes it collide with the solids of the same parent as its box, or as a sphere for a sphere mesh scaled evenly; body.onContact is stop (default), bounce or pass. bounds ({ x, z, width, depth }) keeps it on a board. Walls and floors are solid bodies with no velocity.',
    '- State is written only when bodies meet (both position and velocity), when one comes to rest and when running turns false; never per frame. Each body that met raises contact { key, with, repeat, side }: with is the other node key, a copy record key (repeat names its repeat3d) or bounds; side is left, right, bottom, top, back or front. on.contact on the node (on the row for a copy, with $row at its record) scores, removes a record or ends the game; it is written to $.raised.<path without $.>.contact for a rule. A set of velocity or position while the game runs is taken up: a jump is set velocity [0, 6, 0] on key Space.',
    '- A copy that moves needs "<-position": "$row.<field>" (and "<-velocity" to keep its speed) so the game writes its record; without it the copy is no body (SUI-RUN-DRAW). Spawn with after, a repeating machine transition, adding a record.',
    '- Try a game with ui_interact: focus the scene, then key with value ArrowRight and hold in ms (at most 5000); the call waits for the bodies to rest and lists in moving the scenes still moving. ui_state_get reads where they stopped.'
].join('\n');

/** The mesh editor (docs/design/stateui-mesh-editor.md): custom geometry, edit mode, the operations and their limits */
const SCENE3D_MODELING = [
    '- Model a shape as a mesh with geometry kind custom: vertices [[x, y, z], ...] and faces of 3 to 32 vertex indices, counter-clockwise seen from outside, flat and convex (at most 4,000 of each; numbers keep 4 decimals). Start from a box: vertices [[-0.5,-0.5,-0.5],[0.5,-0.5,-0.5],[0.5,0.5,-0.5],[-0.5,0.5,-0.5],[-0.5,-0.5,0.5],[0.5,-0.5,0.5],[0.5,0.5,0.5],[-0.5,0.5,0.5]], faces [[0,3,2,1],[4,5,6,7],[0,1,5,4],[3,7,6,2],[0,4,7,3],[1,2,6,5]] (face 3 is the top). Write geometry with ui_nodes_write, or ui_data_write when "<-geometry" links it to a record.',
    '- A person shapes it in the page: interactive: true and edit { mode: vertex, edge or face, picked } show the vertices and edges; a press picks (Shift adds), written to edit.picked (vertex or face indices, edges [a, b]). gizmo (move, rotate, scale) then moves the pick, writing geometry once on release; Ctrl+Z and Ctrl+Shift+Z undo and redo with the scene focused. Link edit to data ("<-edit": "$.data.workshop.edit") so buttons set edit.mode.',
    '- editRequest { op, amount, axis, n } runs one operation on the pick when it changes: extrude (faces, amount in units, 0.2), inset (faces, amount 0 to 1), delete (any mode), merge (vertices), fill (3 or more vertices, a face in pick order), flip (faces), subdivide (whole mesh, one Catmull-Clark level), mirror (whole mesh, axis x|y|z). The scene writes geometry and edit.picked once and records the request in edit.done; it runs again only for another value, so a rule increments n per request ({ op: "$trigger", n: "<count path>" }). One that does not fit the mode or pick writes only edit.done and is SUI-RUN-3D.',
    '- Undo: the scene3d commands undo and redo (on press { command: "undo", target: "#scene" }) and Ctrl+Z step the history of their own page. To take back your change, write the geometry you had.',
    '- Save a finished model as a GLB with the exportRequest of the scene3d (topic scene3d-models). Try it with ui_interact (press to pick, press the buttons), then ui_state_get.'
].join('\n');

/** Staging a scene3d: shadows, a ground, fog, the background, a reference picture, colours and a walk */
const SCENE3D_STAGING = [
    '- Shadows: a directional or spot light with shadows: true casts them from meshes with castShadow: true onto meshes with receiveShadow: true. A ground is a plane mesh rotated [-90, 0, 0], receiveShadow: true, its material.map an uploaded picture of grass or stone.',
    '- environment: studio is a soft key, fill and rim light; daylight a sky colour and a sun; neutral even light; none only your lights. fog { color, near, far } fades what is far into the colour (the background by default). backgroundImage is an uploaded picture behind the scene, filling it and cut to its shape (a sky, a backdrop); background is the colour behind it.',
    '- A reference photo: a plane mesh with material { map: <its file>, opacity: 0.5 }, placed and turned to face the camera you model from (a side view at x = 0, rotation [0, 90, 0]), not interactive; set visible: false when done. ui_state_get of the path where a person uploaded a picture shows you the picture.',
    '- Several colours: one mesh per part (body, eyes, nose), each with its own material, in a group3d that moves them together. The parts can share data: each "<-geometry" links its own record.',
    '- A walk of rigid parts: a group3d per leg with transition { duration: 300 } on it, its rotation linked to data; a machine with two states whose transitions have after: 300 swaps the legs\' rotations in data ([20, 0, 0] and [-20, 0, 0]), and moves the body\'s position a step each turn.'
].join('\n');

/** Surfaces (docs/design/stateui-mesh-editor.md, V7): texture coordinates, the bump map, sculpting, noise and the smooth merge */
const SCENE3D_SURFACE = [
    '- A texture on a custom mesh: uvs [[u, v], ...], one per vertex (0 to 1 across the picture), lays material.map on it; loft, revolve and customOf give them (a ring repeats its first vertex with u 1, the seam); without uvs it draws its colour only. material.bumpMap is an uploaded greyscale picture whose light parts stand out under the light (bumpScale 0 to 10, 1 by default): skin, bark, brick, with no more vertices. material.fur { length, density, curl, droop, bones, shells, color, tipColor } grows fur: length in scene units (0.02 to 0.2 for an animal), density strands a unit (150 to 300 reads as hair), curl and droop 0 to 1, bones { <bone>: 0 to 1 } shortens it where a bone moves the skin (a short face, so the eyes show), shells 8 to 32 (more is softer), color at the root and tipColor at the tips; one draw.',
    '- Sculpt in the page: edit { mode: "sculpt", brush: { kind: raise, lower, smooth or pinch, radius (0.2), amount (0.05) } } on an interactive custom mesh; a drag across it is one stroke, written to geometry once on release and undone as one step with Ctrl+Z. Link edit to data so buttons set the brush.',
    '- Sculpt from logic: sculpt(geometry, { at: [x, y, z], radius, amount, brush }) or sculpt(geometry, [dab, ...]) (at most 256) moves the vertices within radius of at along their normals. displace(geometry, amount, scale?: 0.5, seed?: 0) moves every vertex along its normal by a smooth noise: bumpy skin, rough stone; the same seed gives the same mesh. Add vertices first (subdivide, or more sides) so they have something to move.',
    '- blend(pieces, { smooth?: 0.2, cell? }) melts spheres, boxes and capsules into one closed mesh, as clay: { kind: "sphere", at, radius }, { kind: "box", at, size: [x, y, z] }, { kind: "capsule", at, to, radius }, at most 64 in a list or keyed map; smooth is how far apart they start to join (0 a plain union). A cartoon body is a blend of a capsule body, a sphere head and capsule legs, set by a rule as for loft (topic scene3d-shapes).'
].join('\n');

/** A character that travels (docs/design/stateui-animation-events.md): routes, animation events, layers, overlap */
const SCENE3D_TRAVEL = [
    '- To walk to a clicked spot: a rule on an interactive floor\'s $.raised...press point sets a keyframes animate there, then position and rotation [0, heading(from, to), 0]. route(from, to, obstacles) gives those keys around obstacles taller than 0.4 (options jump) and over lower ones, with its length and jumps: an obstacle is { at, radius, height }, a mesh node sized from geometry, position and scale, or a group of meshes, so a group\'s children go as they are. Time a run as length / speed. sin, cos and atan2 take and give degrees, sqrt a root; nowMs() is the clock in ms.',
    '- Animation events, at $.raised.<node path without $.>: a key with event: "name" raises marker { marker, at } as the clip passes it (route marks a jump\'s keys takeoff and land). A keyframes or path raises settle { reason: replaced, removed or ended, values: { position, rotation, scale } } with where the node was: a rule copies it into state, so Stop leaves him where the walk had him.',
    '- layers { <name>: { ...an animate, bones?: [names], weight? } } play over animate on those bones only, fading in and out over blend: a leap layer of the leg bones set on takeoff and cleared on land. One with loop false holds its last key until taken off.',
    '- overlaps(a, b) is true when two nodes share volume, as boxes in the space they share (siblings): a mesh from its geometry (a custom one from its vertices), a group from its meshes, with position, rotation and scale; a point [x, y, z] or a box { at, size } works too. hits(a, nodes) gives the keys of the nodes a overlaps (a group\'s children). Both read nodes as state holds them, not where an animation draws them; in a running game, solid bodies raise contact instead (topic scene3d-play).'
].join('\n');

/** Characters and motion (docs/design/stateui-mesh-editor.md, V7): skeletons, keyframes, paths, the animated GLB and the video */
const SCENE3D_CHARACTER = [
    '- A skeleton: skin { bones: { <name>: { parent?, head: [x, y, z], tail: [x, y, z] } } } on a custom mesh (at most 32 bones, in the mesh\'s own units). pose { <bone>: [x, y, z] degrees } turns each bone about its head, with every bone below it. springs { <bone>: { stiffness: 120, damping: 12 } } makes a tail or ear lag and swing. look { bone: "head", most?: 60, chain?: 2 } eases it and chain - 1 bones above to the camera, at most most degrees from its front (+z); one behind is let go.',
    '- posedBones(skin, pose) gives each bone\'s posed { head, tail } in the mesh\'s space; reach(skin, pose, ["hip", "knee", "paw"], [x, y, z]) gives the pose with that chain turned so the last bone\'s tail reaches the target, the other bones kept. A rule sets pose with them. heading(from, to) is the y turn in degrees facing +z from one floor point to another; walking there is topic scene3d-travel.',
    '- animate { name: "keyframes", duration, loop, keys: [{ at: 0 to 1, position?, rotation?, scale?, pose? }, ...] } plays the values between keys (at most 256), pose blending bone by bone: a walk cycle is four keys of the legs\' bones. blend: ms on any animate eases from the clip it replaces. animate { name: "path", path: [[x, y, z], ...], smooth, closed, face, duration, loop } moves the node along the points at an even speed, face turning it the way it goes. A camera plays both (keys with target: a fly-through). Neither writes state; reduced motion plays none.',
    '- exportRequest { animated: true } saves the scene as a GLB whose animate motion and poses are sampled at 30 frames a second (up to 10 s), a skinned mesh with its bones. recordRequest { seconds } (5 by default, at most 30) records the scene as <_title>.webm in the app\'s files, then writes recorded { request, file } and raises recorded, or recorded { request, error } (unsupported_type where the browser cannot record).'
].join('\n');

/** The mesh generators (docs/design/stateui-mesh-editor.md, V5): a shape from parameters, through logic */
const SCENE3D_SHAPES = [
    '- Build a custom mesh from parameters, not vertex by vertex, with built-in logic functions any expression calls: loft({ path: [[x, y, z], ...], radii, sides?: 12, caps?: true }) is a tube along the path, radii one number or one per point (a number or [width, height]; 0 closes an end to a tip); revolve({ profile: [[radius, y], ...] bottom to top, sides?: 16, angle?: 360 }) turns a profile about y (radius 0 closes it); customOf({ kind: "sphere", radius, segments? }) makes any primitive a custom mesh; mirror(geometry, "x") adds the mirror image, joined on the plane; combine(a, b, ...) makes one mesh of several.',
    '- loft takes up ([x, y, z], one or one per point: where the height of each oval faces) and twist (degrees, one or one per point). loft and revolve take a list or keyed map of their inputs for one mesh, each with mirror: "x" to add its mirror image: loft({ body: {...}, leg: { ..., mirror: "x" } }). scatter(geometry, count, seed?) gives count points { at, rotation } on the surface (at most 2,000), the rotation standing a copy\'s +y on it: records for a repeat3d of grass, spikes or stones.',
    '- Keep the parameters in data and let a rule set the geometry: { when: { path: "$.data.dog.shape" }, do: [{ command: "set", target: "$.data.dog.geometry", value: "{{ combine(loft($.data.dog.shape.body), mirror(loft($.data.dog.shape.leg), \'x\')) }}" }] }, with the mesh "<-geometry": "$.data.dog.geometry". ui_state_set of a parameter runs it with no page open; a bad input fails the rule with the reason (ui_logic_trace).',
    '- A set value is a path only when it is a bare "$.path"; arithmetic goes in {{ }}: "{{ $.data.n - 1 }}". increment takes its step as value.'
].join('\n');

const REQUESTS = 'A request effect (logic.effects.<name>: { request, method?, route, status, error?, value?, records?, window?, cache? }) calls a route of the browser edge instead of a function: route is a path relative to the origin of the page ("/apps/{app}/screens"), never a host, scheme or query; each {name} step is the field of the request of that name, and the other fields go as the query (GET, DELETE) or the JSON body (POST, PUT, PATCH). method is GET by default. A 2xx answer is written to value, or merged as records ({ first?, records, total? }) with records or window; any other status writes { reason, status } at error, which is removed when an answer comes, and status holds the state as for any effect. It calls as the person, so it runs in the browser only: runs: "server" and a $.server path in it are SUI-LOGIC-RUNS. Only same-origin calls are made. An app embedded in another (embeddedApp, appFrame) calls nothing unless its host gives it a request adapter: the effect fails with a reason. To leave the app for another page of its origin, navigate with a target that starts with "/" ("/apps/{id}", or a state path holding such a path): {name} steps are filled from the value and its other fields go as the query. Only an app that is the page itself may leave it (its host gives it a way); anywhere else the navigate fails.';

const FRAMES = 'An appFrame shows another app by its statenet address (address, appScreen for its first screen) and reads its live state into its own state, as reads lists: data, route, app, screens, theme (data and route by default); link to it with "<-state" paths or read it in expressions. Its commands are grant (value: a grant the framed app may use, such as a file grant) and message (value: { name, payload? }), which raises the app event message.<name> in the framed app, where a rule with trigger $.raised.app.message.<name> takes it. Navigation stays inside the frame; its events are press, menu, navigated and raised. A framed or embedded app makes no request calls unless its host gives it an adapter. A screen with keep: true keeps the params a person last had on it in $.route.kept (their instance): a navigate that names no params returns to them while they still fit, else to the defaults.';

const SHORTCUTS = 'A key binding is an on entry named key.<chord> on the app node, a screen root or any node: { "key.mod+s": { command: "submit", target: "#form" } }. A chord is modifiers in the order mod, ctrl, meta, alt, shift, then one key: a to z, 0 to 9, f1 to f12, enter, escape, space, tab, backspace, delete, insert, home, end, pageup, pagedown, up, down, left, right, or a character key (plus, minus, equal, comma, period, slash, backslash, semicolon, quote, backquote, bracketleft, bracketright, question, underscore). mod is Ctrl, or Cmd on a Mac. A character key names no shift (mod+plus is Ctrl+Shift+= on most keyboards), nor does a digit; tab and shift+tab stay with the focus. A press runs the binding of the focused node, else of its ancestors up to the screen root, then the app node. While the person types in a field only escape, the f-keys and chords with mod, ctrl, meta or alt fire, never a field chord (mod+a/c/v/x/z). A binding no node holds reaches logic when a rule triggers on $.raised.app.key.<chord>. An on entry keyup.<chord> runs when the key is released (a held key: key.space sets a mode, keyup.space ends it), with the same chords, scope and typing rules, the chord read from the modifiers still held; an unbound release reaches logic at $.raised.app.keyup.<chord>. $.runtime.keys lists every binding with its label for a help screen, release: true for a keyup binding. Logic runs a command the component of a node declares (ui_component_get lists them) as an on entry would: { "command": "node-command", "target": "#board" or a node path, "name": "fit", "value"? } in a unit with "runs": "browser".';

const TEXTS = 'A text can hold named placeholders that values in state fill: a text node with _text "{used} of {limit:integer} parts" and "<-values": "$.data.usage" (an object holding used and limit), or values written as an object. A placeholder is {name} or {name:format}; formats: text, number, integer, percent (0.25 is 25%), date, dateTime, time, language (a code written as its name). Values are formatted in the language of $.locale and written as text, never markup; a missing value is empty. Each language of the app (ui_locale_write) translates the text and must keep the same placeholder names, in any order. Plural forms: _text may be an object of forms, { "one": "{count} part", "other": "{count} parts" }, forms from zero, one, two, few, many, other, other required. The value named count chooses the form by Intl.PluralRules in the language of $.locale; a form the text lacks, or no numeric count, gives other, and {count} shows the count. A translation gives exactly the forms its language uses (de: one, other; es and fr: one, many, other), each with the same placeholders. Logic fills a text with fill(text, values, $.locale).';

const COLOURS = 'Theme colors: an accent with a secondary and a tertiary beside it, ranked (color.accent, color.secondary, color.tertiary), four meaning colors for status only (color.danger, color.warning, color.success, color.info), neutral, and eight categorical colors for telling things apart (color.data.categorical.1 to 8). Each has base (a fill or line), soft (a quiet background) and on (text on base); a theme may set any of them, and the theme check keeps on on base and text on soft readable in every mode. A component takes a color family by tone (neutral, accent, secondary, tertiary, danger, warning, success, info) or by category ("1" to "8"); every component that declares tone takes category too, and category wins. Never use a meaning color for anything but its status. Records colored by kind: calendar, timeline, recordList, recordGrid, chipList and avatarGroup take categoryField (the record field whose value picks the color) and categories: a map of value to category ({ "sales": "1", "ops": "3" }), or a list of the field\'s closed values, each taking the category of its position; other values take the free categories in order of first appearance, and an empty value is neutral. Diagram shapes paint from slots, not colors: each shape names one of step, decision, event, data, actor, system, group, note, fixture, line, and the theme\'s diagram tokens (diagram.<slot>.fill, .stroke, .text) color every shape in that slot. A shape with parts paints them in up to three tones: its body from fill and stroke, its other parts from fill2 and stroke2, its details from fill3 and stroke3 (a gear pair\'s second gear and its pitch circle); a simple shape is one tone. A theme names a diagram scheme as its diagram facet (ui_theme_create facets, ui_theme_write set-facet): universal.diagram.mono (the default, one tone), outline (ink lines), duotone (each shape\'s body in the accent, its parts in the secondary), tritone (and its details in the tertiary) or spectrum (each slot in a categorical color); a diagram facet references color roles only, so it works over every palette. Shapes whose color is their meaning (safety signs, a taken seat, a SWOT quadrant) keep it in every scheme.';

const SAFETY = 'ui_delete cannot be undone, and ui_rename rewrites every part that names the part it renames. Ask the user before you call them, and pass the revision you read as expectedRevision; a conflict means it changed and nothing was deleted or renamed.';

const FUNCTIONS_INTRO = 'Two sorts of function. The built-ins, listed first, are part of every logic expression and are called by name with no path. The functions of the operator, listed after them by path, are the ones this server runs: an expression calls one ({{ $.functions.host.tax($.data.total) }}), a compute or an effect names one in run, by its kind. The operator installs them: a path that is not listed is one to ask the operator for, and an app that names it gets SUI-LOGIC-FUNCTION. A function a component brings sits at $.components.<component>.functions.<name>. A step into a result reads its field: at($.data.prices, $.sku).cost.';

/** The names of a schema's properties, or none */
function schemaNames(schema: FunctionEntry['inputs']): string {
    const properties = (schema as { properties?: unknown }).properties;
    return properties !== null && typeof properties === 'object' ? Object.keys(properties).join(', ') : '';
}

/** One line per function: path, kind, sides, summary and the names of its inputs and outputs */
function functionLine(entry: FunctionEntry): string {
    const inputs = schemaNames(entry.inputs);
    const outputs = schemaNames(entry.outputs);
    const shape = [inputs === '' ? '' : `inputs ${inputs}`, outputs === '' ? '' : `outputs ${outputs}`].filter((part) => part !== '').join('; ');
    return `- ${entry.path} (${entry.kind}, ${entry.runs.join(' and ')}): ${entry.summary}${shape === '' ? '' : ` (${shape})`}`;
}

/**
 * The functions every logic expression calls by name, with no path (`count`, `round`, `lookup`, …): the logic engine's
 * own, listed from `LOGIC_FUNCTION_NAMES`, so the line follows the engine
 */
export function builtInFunctionsLine(): string {
    return `Built into every logic expression, called by name with no path: ${LOGIC_FUNCTION_NAMES.join(', ')}.`;
}

/** The built-in functions, then the operator's, as many as fit under the cap, then how many more there are */
function functionsText({ functions = [] }: GuideContext): string {
    const intro = `${FUNCTIONS_INTRO}\n\n${builtInFunctionsLine()}`;
    if (functions.length === 0) return `${intro}\n\nThis server runs no functions.`;
    const lines: string[] = [];
    let length = intro.length + 2;
    for (const [index, entry] of functions.entries()) {
        const line = functionLine(entry);
        if (length + line.length + 40 > MAX_TOPIC_CHARS) {
            lines.push(`and ${functions.length - index} more`);
            break;
        }
        lines.push(line);
        length += line.length + 1;
    }
    return `${intro}\n\n${lines.join('\n')}`;
}

const SPACING =
    'Leave spacing to the components. Put content in a padded panel and it gets one inset; plain panels, forms, toolbars and navs inside it sit flush on its edge, so do not set padding on nested panels. Use padding: none only on a panel that just arranges others. Give a group its own inset by making it a surface: bordered: true, a card, or elevation: raised. Use the layout gap for space between children: md (the default) inside a section, lg between the sections of a screen. Do not add spacer nodes or empty texts. Check every screen at full width and at 375 px: text should start on one vertical line down the screen, and nothing should touch the screen edge. For a phone, give a table, form, splitPane, descriptionList, stepper, buttonGroup, segmented or actionBar stackBelow (sm, md, lg or xl; a table and a form usually sm): below that layout width a table draws its rows as cards with a sort bar and its filters above, a form puts its titles on top and the rest stand in one column. A card with orientation: horizontal puts its media beside the text and above it below stackBelow (sm by default). In a row or column, size a child with placement: grow takes the free room, shrink (0 keeps it at its width) gives room up, basis, minWidth and maxWidth are sizes such as 12rem; a region child takes minWidth and maxWidth too. A row spreads its children with justify (start, center, end, between). A row or column with overflow: scroll scrolls instead of squeezing its children. Wrapping, scrolling and truncating are component properties too (overflow on strips and boxes, truncate on labels, width on fields and buttons): read them with ui_component_get, not the tokens.';

const DOCUMENTS = 'A document to print or export to Word is a document as the root of a screen, one page child per page, placed by you: a page does not split, and one whose text is taller than its paper shows a dashed line where the paper ends (its runtime overflowing is true), so move text to the next page. The pattern universal.docs.report starts a report and universal.docs.letter a letter; the library bundle universal.docs holds pages to place as children (titlePage, contentsPage, chapterPage, twoColumnPage, referencesPage, letterPage; ui_parts_search with library: true, then ui_version take). Document paper: letter, a4 or legal; orientation portrait or landscape; margins normal, narrow or wide; font theme, heading, body or code (every page in that theme family); fontSize small, medium or large (10, 11, 12 points). Its children are pages only. Its toolbar slot holds controls above the pages, never printed, best one row: a select with "<-value": "#doc.font" (or #doc.fontSize, #doc.margins) and icon-only buttons (iconPosition only) whose press sends { "command": "print", "target": "#doc" } or export; the report pattern has one. A page sizes its text by its width like a slide: use textRole and no rem sizes; give it layout flow for text with wrapped figures (columns: 2 or 3 for newspaper columns), or column. Page slots: header and footer in the margins, watermark faint across the page (a text with textRole display, such as DRAFT). A node on a page reaches its page as #page: a footer text "Page {page} of {count}" with values { "<-page": "#page.position", "<-count": "#page.count" }, a header text with "<-_text": "#page.section" (the page _section, else its first level-1 heading). heading (level 1 to 3, numbered) gets its outline number from the document; figure holds one content node (an image, drawing, chart or table) with _caption, label figure or table (numbered apart), wrap inline, square, tight (with shape ellipse or circle), behind or front, side start or end, width 25%, 33%, 50% or 100%. The document outline lists the headings, figures and tables with their pages: a list with "<-items": "#doc.outline" (the document @id doc) and where { kind: heading } is a table of contents, its row reading $row.label and $row.page. Below a width of 30rem a page drops its paper and reflows. Commands on the document: print, export (writes a Word file named _exportName); event exported.';

const SLIDES = 'A presentation is a slideDeck as the root of a screen, one slide child per slide. It fits the height it is given (the window height as the root); under a header give it placement height, such as calc(100dvh - 4rem). The pattern universal.slides.deck starts one; the library bundle universal.slides holds layouts to place as children (title, section, titleAndPoints, twoColumns, comparison, imageLeft, imageRight, fullImage, statement, quote, codeAndPoints, pointGrid, agenda, closing; ui_parts_search with library: true, then ui_version take). A slide is landscape (deck aspect 16:9, 4:3 or 16:10) and sizes text by its width: use a column or grid layout and textRole display, title and heading, no rem sizes. Slide background: surface, sunken, accent or inverse; align: start, center or end; backdrop: an image node behind it, darkened by dim. Slide placement: _slide names it, _notes holds your speaker notes, build: n on a child of a slide reveals it at step n. The presenter types notes in the presenter view into the notes of the deck (slide, language, { text, at }), never _notes; link notes to a dataset to share them. A note written later in another language marks the others out of date. Slide narration is a node, usually a mediaPlayer with kind audio, hidden while it has no clip; in a deck the bar plays it; a clip is an mp3, m4a or webm (not wav). Keep the clips in a dataset of the library model universal.slides.narration, one record per slide, and link each slide narration file to its record clip ("<-file": "$.data.narration.<slide>.clip"); the clip default is {}, as a link needs its target. The presenter view adds, replaces and removes the shown slide clip through that link. Deck narration: auto (plays on the shown slide), advance (also moves on at the end) or manual; the presenter view checkbox Play automatically turns it to manual and back. editableNarration: false hides those controls. Keys: arrows, Space, Home, End; O overview, P presenter view, F full screen, Escape back. active and step sync between windows of an owner app: press P in a second window to present. Commands: next, previous, select (a key), show (audience, presenter, overview); event change. controls: false hides the toolbar.';

/** A topic whose text depends on nothing */
function fixed(text: string): (context: GuideContext) => string {
    return () => text;
}

/**
 * The topics, in index order. The server instructions give the always-on ones in full in this order (K1.2 of the
 * guide-tool epic): the build steps with the category index and presets (start, sections) and the rules that cost a
 * failed call (keys); every other topic, the graphics ones included, is one pointer line there. ui_guide answers the
 * topic start with the whole instructions, for a client that does not show them
 */
export const GUIDE_TOPICS: readonly GuideTopic[] = Object.freeze([
    { name: 'start', when: 'you build an app, only if your client did not show you the server instructions (it repeats them in full; skip it when you have them)', text: startText, alwaysOn: true },
    { name: 'sections', when: 'you fill the sections of a screen, add logic or check an app (the later build steps, the theme presets and the component categories)', text: sectionsText, alwaysOn: true },
    { name: 'parts', when: 'you plan the parts of an app', text: fixed(PARTS), alwaysOn: false },
    { name: 'paths', when: 'you write a node, screen or route path, or look at a running app with ui_tree', text: fixed(PATHS), alwaysOn: false },
    { name: 'revisions', when: 'you change a part that exists', text: fixed(REVISIONS), alwaysOn: false },
    { name: 'spacing', when: 'you lay out a screen (padding, gaps, sizing)', text: fixed(SPACING), alwaysOn: false },
    { name: 'keys', when: 'you name an icon or token, give a record key or set a value under a path', text: fixed(KEYS), alwaysOn: true },
    { name: 'modules', when: 'a logic module or the params of a screen', text: fixed(MODULES), alwaysOn: false },
    { name: 'logic', when: 'a machine or rule', text: fixed(LOGIC), alwaysOn: false },
    { name: 'saving', when: 'a save the person waits for, a change awaiting the owner, or shared state never stored (a pointer)', text: fixed(SAVING), alwaysOn: false },
    { name: 'similar', when: 'records found by meaning', text: fixed(SIMILAR), alwaysOn: false },
    { name: 'tables', when: 'a lookup table', text: fixed(TABLES), alwaysOn: false },
    { name: 'effects', when: 'a compute unit, an effect, a request token or paged records', text: fixed(EFFECTS), alwaysOn: false },
    { name: 'functions', when: 'a function an expression, compute or effect calls', text: functionsText, alwaysOn: false },
    { name: 'live-view', when: 'you preview, test or watch a running app', text: fixed(LIVE_VIEW), alwaysOn: false },
    { name: 'files', when: 'you read an uploaded file or bind a node to one', text: fixed(FILES), alwaysOn: false },
    { name: 'drawing', when: 'a drawing and its shapes', text: fixed(DRAWING), alwaysOn: false },
    { name: 'drawing-shapes', when: 'a diagram shape', text: fixed(DRAWING_SHAPES), alwaysOn: false },
    { name: 'paint-field', when: 'a paintField (a painted signature or sketch)', text: fixed(PAINT_FIELD), alwaysOn: false },
    { name: 'scene3d', when: 'a scene3d, its node values and its camera', text: fixed(SCENE3D), alwaysOn: false },
    { name: 'scene3d-models', when: 'a 3D model file, a repeat3d or a GLB export', text: fixed(SCENE3D_MODELS), alwaysOn: false },
    { name: 'scene3d-behavior', when: 'a pressable 3D node, scene keys, a label3d or motion', text: fixed(SCENE3D_BEHAVIOR), alwaysOn: false },
    { name: 'scene3d-play', when: 'a real-time game in a scene3d (play, body, contact)', text: fixed(SCENE3D_PLAY), alwaysOn: false },
    { name: 'scene3d-modeling', when: 'a 3D shape modelled by vertices and faces (edit mode, extrude)', text: fixed(SCENE3D_MODELING), alwaysOn: false },
    { name: 'scene3d-shapes', when: 'a 3D shape from parameters (loft, revolve, scatter)', text: fixed(SCENE3D_SHAPES), alwaysOn: false },
    { name: 'scene3d-staging', when: 'staging a 3D scene (shadows, fog, a backdrop, a photo)', text: fixed(SCENE3D_STAGING), alwaysOn: false },
    { name: 'scene3d-surface', when: 'a mesh texture, bump map or sculpting', text: fixed(SCENE3D_SURFACE), alwaysOn: false },
    { name: 'scene3d-character', when: 'a 3D character, keyframes, a path or a video', text: fixed(SCENE3D_CHARACTER), alwaysOn: false },
    { name: 'scene3d-travel', when: 'a 3D walk, leap or hit check', text: fixed(SCENE3D_TRAVEL), alwaysOn: false },
    { name: 'scene3d-blocks', when: 'ready 3D parts', text: fixed(SCENE3D_BLOCKS), alwaysOn: false },
    { name: 'requests', when: 'a request effect that calls a route of the server', text: fixed(REQUESTS), alwaysOn: false },
    { name: 'frames', when: 'an appFrame, a message or grant into an app, or a screen with keep', text: fixed(FRAMES), alwaysOn: false },
    { name: 'slides', when: 'a slide deck', text: fixed(SLIDES), alwaysOn: false },
    { name: 'documents', when: 'a document of pages to print or export to Word', text: fixed(DOCUMENTS), alwaysOn: false },
    { name: 'shortcuts', when: 'a keyboard shortcut (a key binding) or logic running a node-command', text: fixed(SHORTCUTS), alwaysOn: false },
    { name: 'texts', when: 'a text with values filled in (placeholders, formats, plurals)', text: fixed(TEXTS), alwaysOn: false },
    { name: 'colours', when: 'you color by rank, status or kind, or give diagram shapes a color scheme', text: fixed(COLOURS), alwaysOn: false },
    { name: 'safety', when: 'you delete or rename a part', text: fixed(SAFETY), alwaysOn: false }
] satisfies GuideTopic[]);

/** The topic names, in table order */
export const GUIDE_TOPIC_NAMES: readonly string[] = Object.freeze(GUIDE_TOPICS.map((topic) => topic.name));

/** One topic by name, or undefined */
export function guideTopic(name: string): GuideTopic | undefined {
    return GUIDE_TOPICS.find((topic) => topic.name === name);
}

/** The text of a topic for one server build's catalog; throws for a name that is not in the table (a programming error) */
export function guideText(name: string, context: GuideContext): string {
    const topic = guideTopic(name);
    if (topic === undefined) throw new Error(`No guide topic named "${name}"`);
    return topic.text(context);
}
