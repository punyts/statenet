import { isReported, report as reportArea } from '@punyts/core';
import type { ThemePresetSummary } from '../../application/ports/ThemePresets.js';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import { msSince } from '../msSince.js';
import type { InstanceViews } from '../preview/InstanceViews.js';
import type { MediaEdge } from '../http/MediaEdge.js';
import type { LiveViews } from '../preview/LiveViews.js';
import type { PreviewHub } from '../preview/PreviewHub.js';
import type { PreviewBrowser } from '../preview/previewBrowser.js';
import type { AppAuthorities } from '../sync/AppAuthorities.js';
import type { AppCalls } from '../sync/AppCalls.js';
import type { AppEffects } from '../sync/AppEffects.js';
import { createAppTools } from './appTools.js';
import { createCatalogTools } from './catalogTools.js';
import { createComposedTools } from './composedTools.js';
import { createDataTools } from './dataTools.js';
import { createLibraryTools } from './libraryTools.js';
import { createLogicTools } from './logicTools.js';
import { createModelTools } from './modelTools.js';
import { createNodeTools } from './nodeTools.js';
import { createPartAppTools } from './partAppTools.js';
import { createPartTools } from './partTools.js';
import { createPatternTools } from './patternTools.js';
import { MatchedArrangements } from './matchedArrangements.js';
import { createRunTools } from './runTools.js';
import { createStateTools } from './stateTools.js';
import { createThemeTools } from './themeTools.js';
import { fail } from './toolKit.js';
import type { ToolOutcome, UiToolDefinition } from './toolKit.js';
import { childrenListsToMaps, childrenOfNode } from '../../domain/childrenList.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';

/** What the workspace's tools run on: the use cases, the live views and the running instances (`StateUiServices` has it all) */
export interface WorkspaceToolDependencies {
    readonly useCases: UiBuilderUseCases;
    /** The library's theme presets, which ui_theme_create lists; none until the catalog has presets */
    readonly presets?: readonly ThemePresetSummary[];
    readonly hub: PreviewHub;
    readonly liveViews: LiveViews;
    /** The calls of Full-mode logic that wait for the agent's answer */
    readonly calls: Pick<AppCalls, 'answer'>;
    /** The effects of Full-mode logic that wait for the agent's answer; absent: ui_effect_answer finds none waiting */
    readonly effects?: Pick<AppEffects, 'answer'>;
    /** The apps' server-side logic, for ui_logic_trace */
    readonly authorities?: Pick<AppAuthorities, 'traceOf' | 'clearTraceOf' | 'effectsOf'>;
    /** The views of app parts: the run-time tools run on their instances */
    readonly instanceViews: Pick<InstanceViews, 'view' | 'namespace'>;
    /** The headless page, for ui_tree with rendered: true; absent, that answers browser-unavailable */
    readonly browser?: Pick<PreviewBrowser, 'rendered' | 'open'>;
    /** The owner's media edge, which ui_state_get reads a picture from */
    readonly mediaEdge?: Pick<MediaEdge, 'found' | 'joined'>;
}

/**
 * The tools of one workspace that need no browser, each reported (`reportedTool`): the catalog, the generic part tools,
 * one create and write tool per kind, the owner's data tools and the run-time tools on the instances. stateui-mcp adds
 * the guide and the browser's tools (preview, screenshot, interact) for its agents
 */
export function createWorkspaceTools(dependencies: WorkspaceToolDependencies): readonly UiToolDefinition[] {
    const { useCases, hub, liveViews, calls, effects, authorities, instanceViews, browser } = dependencies;
    const matched = new MatchedArrangements();
    return [
        ...createCatalogTools(useCases, matched),
        ...createAppTools(useCases, browser, instanceViews, matched),
        ...createPartTools(useCases, liveViews),
        ...createPartAppTools(useCases, matched),
        ...createNodeTools(useCases),
        ...createThemeTools(useCases, dependencies.presets ?? []),
        ...createModelTools(useCases),
        ...createLibraryTools(useCases),
        ...createDataTools(useCases),
        ...createLogicTools(useCases),
        ...createComposedTools(useCases),
        ...createPatternTools(useCases),
        ...createStateTools({ useCases, instanceViews, ...(dependencies.mediaEdge !== undefined && { streams: dependencies.mediaEdge }) }),
        ...createRunTools({ useCases, hub, liveViews, calls, ...(effects !== undefined && { effects }), instanceViews, ...(authorities !== undefined && { logic: authorities }) })
    ].map((tool) => reportedTool(TREE_TOOLS.has(tool.name) ? withChildrenLists(tool) : tool));
}

/** The tools that take node trees, whose children may be given as a list (`childrenListsToMaps`) */
const TREE_TOOLS = new Set(['ui_nodes_write', 'ui_app_create', 'ui_screen_create', 'ui_composed_write', 'ui_pattern_write']);

/**
 * The tool with every `children` list of a node in its arguments made a keyed map, in order, before it runs; a
 * `ui_nodes_write` value set on a `children` path may be a list too. A list that cannot be taken is the call's error
 */
function withChildrenLists(tool: UiToolDefinition): UiToolDefinition {
    const run = async (args: Readonly<Record<string, unknown>>): Promise<ToolOutcome> => {
        const operations = args['operations'];
        let given: Record<string, unknown> = { ...args };
        if (Array.isArray(operations)) {
            const taken: unknown[] = [];
            for (const [index, operation] of operations.entries()) {
                const value = childrenValue(operation, `operations[${index}].value`);
                if (!value.ok) return fail('invalid-argument', value.message, { argument: value.path });
                taken.push(value.operation);
            }
            given = { ...given, operations: taken };
        }
        if (given['app'] !== undefined) {
            const app = childrenOfNode(given['app'] as JsonValue, 'app');
            if (!app.ok) return fail('invalid-argument', app.message, { argument: app.path });
            given = { ...given, app: app.value };
        }
        const converted = childrenListsToMaps(given as JsonValue, '');
        if (!converted.ok) return fail('invalid-argument', converted.message.replace(/^\./, ''), { argument: converted.path.replace(/^\./, '') });
        return tool.run(converted.value as Readonly<Record<string, unknown>>);
    };
    return { ...tool, run };
}

type TakenOperation = { readonly ok: true; readonly operation: unknown } | { readonly ok: false; readonly message: string; readonly path: string };

/**
 * A node operation with its value's children lists taken: a list set on a `children` path is the children of a node,
 * and a value with a children list and no component (a merge into a node) is that node
 */
function childrenValue(operation: unknown, at: string): TakenOperation {
    if (typeof operation !== 'object' || operation === null) return { ok: true, operation };
    const { path, value } = operation as Record<string, unknown>;
    if (value === undefined) return { ok: true, operation };
    const onChildren = typeof path === 'string' && /(^|\.)children$/.test(path) && Array.isArray(value);
    const taken = onChildren ? childrenListsToMaps({ component: 'node', children: value as JsonValue[] }, at) : childrenOfNode(value as JsonValue, at);
    if (!taken.ok) return taken;
    return { ok: true, operation: { ...operation, value: onChildren ? (taken.value as JsonObject)['children'] : taken.value } };
}

/** The category of the tool calls' reports */
export const TOOL_CATEGORY = 'statenet.tool';

/** The outcome of a tool call as a report names it: ok, or refused with the error code of the body; never the body */
export function outcomeOf(outcome: ToolOutcome): { readonly outcome: 'ok' | 'refused'; readonly code?: string } {
    if (!outcome.isError) return { outcome: 'ok' };
    const code = (outcome.body as Record<string, unknown>)['error'];
    return { outcome: 'refused', ...(typeof code === 'string' && { code }) };
}

/**
 * The tool, its run reported under `statenet.tool`: the tool's name, the duration and the outcome (ok, refused with
 * the error code, or failed when it threw). Never its arguments or its answer. Off, it adds one check per call
 */
export function reportedTool(tool: UiToolDefinition): UiToolDefinition {
    const run = async (args: Readonly<Record<string, unknown>>): Promise<ToolOutcome> => {
        if (!isReported(TOOL_CATEGORY)) return tool.run(args);
        const start = performance.now();
        try {
            const outcome = await tool.run(args);
            reportArea(TOOL_CATEGORY, 'Tool call', { tool: tool.name, ms: msSince(start), ...outcomeOf(outcome) });
            return outcome;
        } catch (error) {
            reportArea(TOOL_CATEGORY, 'Tool call', { tool: tool.name, ms: msSince(start), outcome: 'failed' });
            throw error;
        }
    };
    return { ...tool, run };
}
