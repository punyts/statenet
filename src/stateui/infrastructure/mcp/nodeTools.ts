import { LANGUAGE_CODE } from '@punyts/stateui-app/core';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import type { MissingPart } from '../../application/partAppCheck.js';
import type { AssetOperation } from '../../application/use-cases/WriteAssets.js';
import type { LocaleOperation } from '../../application/use-cases/WriteLocale.js';
import { MAX_OPERATIONS_PER_WRITE } from '../../domain/limits.js';
import { PART_KIND_WORDS } from '../../domain/partReferences.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import { treePath, APP_TREE } from '../../domain/nodeOperations.js';
import type { NodeOperation, TreeTarget } from '../../domain/nodeOperations.js';
import { WRITES, defineInput, fail, succeed, withGuides } from './toolKit.js';
import type { ParsedArguments, ToolOutcome, UiToolDefinition } from './toolKit.js';

const APP = { type: 'string', required: true, description: 'The app name from ui_list (kind "apps")' } as const;
const SCREEN = {
    type: 'string',
    required: true,
    description: 'The tree to write: a screen name of the app (ui_list kind "screens"), or "app" for the app node (its layout, toasts and app events)'
} as const;
const EXPECTED = {
    type: 'integer',
    minimum: 1,
    required: true,
    description: 'The app revision you last read (a screen and the app node are parts of their app). When it has changed since, nothing is written'
} as const;
const PATH_TEXT =
    'A path in the tree that starts with root, such as "root.children.hero._title" ("root" is the screen\'s root node, or the app node). The run-time form ("$.screens.product.children.buy", "$.app.toasts") and the stored form ("screens.product.root.children.buy") also work';

const NODE_ITEMS = {
    op: {
        type: 'string',
        required: true,
        enum: ['add', 'set', 'remove', 'merge', 'move'],
        description:
            'add puts a node into the children of the node at path (under key, or one made from its component) and returns its path; set replaces or appends a key; remove deletes it; merge deep-merges an object, creating missing keys; move relocates an entry with its key and subtree (before or after reorders it, to moves it into another map)'
    },
    path: { type: 'string', required: true, description: `${PATH_TEXT}. For add: the parent node. For move: the entry to move` },
    value: { type: 'json', description: 'The node for add; the new value for set; an object for merge; not allowed for remove or move' },
    key: { type: 'string', description: 'add only: the key of the new child; letters first, never integer-like ("o42", not "42"). Without it the component name, then name2, name3...' },
    to: { type: 'string', description: 'move only: the keyed map to move the entry into, such as "root.children.panel.children"; it goes at the end unless before or after is given' },
    before: { type: 'string', description: 'add and move: a sibling key to place the entry before' },
    after: { type: 'string', description: 'add and move: a sibling key to place the entry after' }
} as const;

const NODES_WRITE = defineInput({
    app: APP,
    screen: SCREEN,
    expectedRevision: EXPECTED,
    operations: {
        type: 'list',
        required: true,
        minItems: 1,
        maxItems: MAX_OPERATIONS_PER_WRITE,
        description: `The changes, applied in order as one checked write (at most ${MAX_OPERATIONS_PER_WRITE}). Nothing is written unless the whole app is valid`,
        items: NODE_ITEMS
    }
});

const LOCALE_ITEMS = {
    op: { type: 'string', required: true, enum: ['set', 'remove'], description: 'set writes the text of a content path, remove takes it out of the overlay' },
    path: { type: 'string', required: true, description: 'A content path, written as ui_nodes_write paths are ("root.children.hero._title"), ending in a content property such as "_title" or "_text"' },
    value: { type: 'json', description: 'set only: the translated text (or content map)' }
} as const;

const LOCALE_WRITE = defineInput({
    app: APP,
    screen: SCREEN,
    language: {
        type: 'string',
        required: true,
        pattern: { regex: LANGUAGE_CODE, says: 'a code such as "de" or "pt-BR"' },
        description: 'A language code such as "de" or "pt-BR", never the app\'s default language (SUI-LOCALE-BASE): its locale, or "en" for an app with none'
    },
    expectedRevision: EXPECTED,
    operations: {
        type: 'list',
        required: true,
        minItems: 1,
        maxItems: MAX_OPERATIONS_PER_WRITE,
        description: 'The texts set or removed, as one checked write',
        items: LOCALE_ITEMS
    }
});

const ASSET_ITEMS = {
    op: { type: 'string', required: true, enum: ['set', 'remove'], description: 'set adds the asset or replaces it whole, remove deletes it' },
    name: {
        type: 'string',
        required: true,
        description: 'The asset name: a part name ("universal.flowchart.step", "brand.logo"); an icon\'s is lower-case letters, digits and dashes ("chat"), and wins over the icons org icon of the same name'
    },
    asset: {
        type: 'json',
        schema: { type: 'object' },
        description:
            'set only: the whole asset. Every asset has type (icon, shape, prop, image or clip), taxonomy (a code under ui, diagrams, illustration, nature, people, objects, places, textures or scenes, such as "ui.arrows" or "diagrams.flowchart"), and optional title, summary, tags and purposes (what a search finds it by). An icon adds outline: its paths in a 24×24 view box, each the d of an SVG <path> or { d, fill: true, stroke: false, opacity }, and optional filled (path data only: a circle of radius 8 at 12,12 is "M4 12a8 8 0 1 0 16 0a8 8 0 1 0 -16 0"). A shape (a drawGroup tree) or a prop (a group3d tree) adds tree and exposes, as a composed component, and a prop optionally rig and sockets. An image or a clip adds model and records (an image\'s one record is "image")'
    }
} as const;

const ASSETS_WRITE = defineInput({
    operations: {
        type: 'list',
        required: true,
        minItems: 1,
        maxItems: MAX_OPERATIONS_PER_WRITE,
        description: 'The assets set or removed, in order, as one checked write',
        items: ASSET_ITEMS
    }
});

type AssetItem = ParsedArguments<typeof ASSET_ITEMS>;

/** One parsed item as an asset operation, or the argument error for a field the operation does not take */
function toAssetOperation(item: AssetItem, index: number): AssetOperation | ToolOutcome {
    if (item.op === 'remove') {
        if (item.asset !== undefined) return misplaced(index, 'asset', 'is not allowed for remove');
        return { op: 'remove', name: item.name };
    }
    if (typeof item.asset !== 'object' || item.asset === null || Array.isArray(item.asset)) return misplaced(index, 'asset', 'is required for set: the whole asset, { type, taxonomy, … }');
    return { op: 'set', name: item.name, asset: item.asset as unknown as Extract<AssetOperation, { op: 'set' }>['asset'] };
}

function invalidArgument(parsed: { argument: string; message: string }): ToolOutcome {
    return fail('invalid-argument', parsed.message, { argument: parsed.argument });
}

function misplaced(index: number, name: string, message: string): ToolOutcome {
    return fail('invalid-argument', `operations[${index}].${name} ${message}`, { argument: `operations[${index}].${name}` });
}

function targetOf(screen: string): TreeTarget {
    return screen === APP_TREE ? { kind: 'app' } : { kind: 'screen', screen };
}

/** A path made relative to the tree, or the argument error for a path of another tree */
function relative(text: string, target: TreeTarget, index: number, name: string): string | ToolOutcome {
    const path = treePath(text, target);
    if (path !== undefined) return path;
    const where = target.kind === 'app' ? 'the app node ("root..." or "$.app...")' : `the screen "${target.screen}" ("root..." or "$.screens.${target.screen}...")`;
    return misplaced(index, name, `is not a path in ${where}`);
}

type NodeItem = ParsedArguments<typeof NODE_ITEMS>;

/** One parsed item as a node operation, or the argument error for a field the operation does not take */
function toNodeOperation(item: NodeItem, index: number, target: TreeTarget): NodeOperation | ToolOutcome {
    const path = relative(item.path, target, index, 'path');
    if (typeof path !== 'string') return path;
    if (item.key !== undefined && item.op !== 'add') return misplaced(index, 'key', `is only allowed for add, not ${item.op}`);
    if (item.to !== undefined && item.op !== 'move') return misplaced(index, 'to', `is only allowed for move, not ${item.op}`);
    if (item.op !== 'add' && item.op !== 'move') {
        for (const name of ['before', 'after'] as const) if (item[name] !== undefined) return misplaced(index, name, `is only allowed for add and move, not ${item.op}`);
    }
    const place = { ...(item.before !== undefined && { before: item.before }), ...(item.after !== undefined && { after: item.after }) };
    switch (item.op) {
        case 'move': {
            if (item.value !== undefined) return misplaced(index, 'value', 'is not allowed for move');
            const to = item.to === undefined ? undefined : relative(item.to, target, index, 'to');
            if (to !== undefined && typeof to !== 'string') return to;
            return { op: 'move', path, ...(to !== undefined && { to }), ...place };
        }
        case 'remove':
            if (item.value !== undefined) return misplaced(index, 'value', 'is not allowed for remove');
            return { op: 'remove', path };
        case 'add':
            if (item.value === undefined) return misplaced(index, 'value', 'is required for add');
            return { op: 'add', path, value: item.value, ...(item.key !== undefined && { key: item.key }), ...place };
        default:
            if (item.value === undefined) return misplaced(index, 'value', `is required for ${item.op}`);
            return { op: item.op, path, value: item.value };
    }
}

function missingParts(missing: readonly MissingPart[]): ToolOutcome {
    const lines = missing.map((part) => `no ${PART_KIND_WORDS[part.kind]} "${part.name}"${part.nearest.length > 0 ? ` (nearest: ${part.nearest.join(', ')})` : ''}`);
    return fail('not-found', `The app names parts the owner does not have: ${lines.join('; ')}; nothing was written`, { missing });
}

type SharedResult =
    | { readonly kind: 'not-found'; readonly nearest: readonly string[] }
    | { readonly kind: 'screen-not-found'; readonly nearest: readonly string[] }
    | { readonly kind: 'conflict'; readonly currentRevision: number }
    | { readonly kind: 'invalid-operation'; readonly index: number; readonly error: UiBuildError }
    | { readonly kind: 'missing-parts'; readonly missing: readonly MissingPart[] }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

function sharedOutcome(result: SharedResult, app: string, screen: string): ToolOutcome {
    switch (result.kind) {
        case 'not-found':
            return fail('not-found', `No app named "${app}"${result.nearest.length > 0 ? `; nearest: ${result.nearest.join(', ')}` : '; ui_list lists the apps'}`, {
                argument: 'app',
                nearest: result.nearest
            });
        case 'screen-not-found':
            return fail('not-found', `The app "${app}" has no screen "${screen}"${result.nearest.length > 0 ? `; nearest: ${result.nearest.join(', ')}` : ''}; "app" names the app node`, {
                argument: 'screen',
                nearest: result.nearest
            });
        case 'conflict':
            return fail('conflict', `The app is at revision ${result.currentRevision}, not the revision expected. Read it again with ui_get; nothing was written`, {
                currentRevision: result.currentRevision
            });
        case 'invalid-operation':
            return fail('invalid-operation', `Operation ${result.index} could not be applied: ${result.error.message}`, { index: result.index, errors: [result.error] });
        case 'missing-parts':
            return missingParts(result.missing);
        case 'invalid':
            return fail('invalid-app', 'The app would have blocking errors or the call is over a limit; nothing was written. Each error names its part and path', {
                errors: result.errors
            });
    }
}

/** `ui_nodes_write`, `ui_locale_write` and `ui_assets_write`, when the server has parts */
export function createNodeTools(useCases: Pick<UiBuilderUseCases, 'writeNodes' | 'writeLocale' | 'writeAssets'>): readonly UiToolDefinition[] {
    const { writeNodes, writeLocale, writeAssets } = useCases;
    if (writeNodes === undefined || writeLocale === undefined || writeAssets === undefined) return [];
    return [
        {
            name: 'ui_nodes_write',
            description: `Build time: change the nodes of one tree of an app: a screen (screen: its name) or the app node (screen: "app": its layout, toasts and on; an app is its screens, so a header or menu goes in each screen), with up to ${MAX_OPERATIONS_PER_WRITE} operations (operations.op) on paths from root, applied in order to a copy, each seeing the paths earlier ones made. A set through a missing parent fails: write the parent first or use merge. The app is then checked as a whole with every part it uses and written as one change, or not at all; the shell must keep its one outlet. Write a large screen in several calls, a section or slot each (a long call can be cut off): empty sections first, then each one; a card repeated in rows or screens is one row template or one ui_composed_write part. Give children as a list, [{ "@key", component, ... }], to keep their order, since a map's keys can be reordered on the way. Links to data (<-records, $row): ui_guide topic links. Returns { app, screen, revision, warnings, added: [{ index, path }], order?: [{ path, keys }] }: order lists the children of each map the write changed, in their stored order.`,
            inputSchema: NODES_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = NODES_WRITE.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { app, screen, expectedRevision } = parsed.value;
                const target = targetOf(screen);
                const operations: NodeOperation[] = [];
                for (const [index, item] of parsed.value.operations.entries()) {
                    const converted = toNodeOperation(item, index, target);
                    if (!('op' in converted)) return converted;
                    operations.push(converted);
                }
                const result = await writeNodes.execute({ app, target, expectedRevision, operations });
                if (result.kind === 'written') return succeed({ app, screen, revision: result.revision, warnings: withGuides(result.warnings), added: result.added, ...(result.order.length > 0 && { order: result.order }) });
                return sharedOutcome(result, app, screen);
            }
        },
        {
            name: 'ui_locale_write',
            description:
                'Build time: write the translations of one language for one tree of an app: a screen (screen: its name) or the app node (screen: "app"). Each operation sets or removes the text at a content path of the tree (root.children.hero._title); the overlay keeps only content, never data links. The app is checked as a whole, then the language: every content path still untranslated comes back as a SUI-LOCALE-MISSING warning, so you can see what is left. Pass expectedRevision, the app\'s. Returns { app, screen, language, revision, warnings }.',
            inputSchema: LOCALE_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = LOCALE_WRITE.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { app, screen, language, expectedRevision } = parsed.value;
                const target = targetOf(screen);
                const operations: LocaleOperation[] = [];
                for (const [index, item] of parsed.value.operations.entries()) {
                    const path = relative(item.path, target, index, 'path');
                    if (typeof path !== 'string') return path;
                    if (item.op === 'remove') {
                        if (item.value !== undefined) return misplaced(index, 'value', 'is not allowed for remove');
                        operations.push({ op: 'remove', path });
                    } else {
                        if (item.value === undefined) return misplaced(index, 'value', 'is required for set');
                        operations.push({ op: 'set', path, value: item.value });
                    }
                }
                const result = await writeLocale.execute({ app, language, target, expectedRevision, operations });
                if (result.kind === 'written') return succeed({ app, screen, language, revision: result.revision, warnings: withGuides(result.warnings) });
                if (result.kind === 'invalid-language') return fail('invalid-argument', 'language must be a code such as "de" or "pt-BR"', { argument: 'language' });
                return sharedOutcome(result, app, screen);
            }
        },
        {
            name: 'ui_assets_write',
            description: `Build time: write the owner's assets (icons, shapes, props, images and clips), for content the orgs do not have: up to ${MAX_OPERATIONS_PER_WRITE} operations that set an asset by name (its whole body) or remove one. Any app of the owner names an icon as it names any icon (icon: "chat"), winning over the icons org's of the same name; places a shape or a prop as a node whose component is its name; and reads an image or a clip at $.runtime.assets.<name> ("<-raster": "$.runtime.assets.<name>.records.image"). ui_assets_search finds it, and a bundle of assets (ui_bundle_write, parts.assets) is a set to share. The operations apply in order; the first that fails stops the write. Returns { set, removed (asset names), warnings }.`,
            inputSchema: ASSETS_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = ASSETS_WRITE.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const operations: AssetOperation[] = [];
                for (const [index, item] of parsed.value.operations.entries()) {
                    const converted = toAssetOperation(item, index);
                    if (!('op' in converted)) return converted;
                    operations.push(converted);
                }
                const result = await writeAssets.execute({ operations });
                if (result.kind === 'written') return succeed({ set: result.set, removed: result.removed, warnings: withGuides(result.warnings) });
                if (result.kind === 'invalid-operation') return fail('invalid-operation', `Operation ${result.index} could not be applied: ${result.error.message}`, { index: result.index, errors: [result.error], set: result.set, removed: result.removed });
                return fail('invalid', 'The write is not valid', { errors: result.errors });
            }
        }
    ];
}
