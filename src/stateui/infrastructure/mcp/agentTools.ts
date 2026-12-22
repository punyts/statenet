import type { FunctionEntry } from '@punyts/stateui-app/core';
import type { CategoryIndexEntry } from '../../application/ports/ComponentCatalog.js';
import type { PreviewBrowser } from '../preview/previewBrowser.js';
import { createBrowserTools } from './browserTools.js';
import { createGuideTools } from './guideTools.js';
import { START_HERE } from './instructions.js';
import type { UiToolDefinition } from './toolKit.js';
import { createWorkspaceTools, reportedTool } from './workspaceTools.js';
import type { WorkspaceToolDependencies } from './workspaceTools.js';

/** What an agent's tools run on: the workspace's tools' dependencies, the catalog's index for the guide and the headless browser */
export interface AgentToolDependencies extends WorkspaceToolDependencies {
    /** The catalog's category index, which the guide and the instructions list */
    readonly categoryIndex: readonly CategoryIndexEntry[];
    /** The functions the operator installed, which the guide topic functions lists; none when absent */
    readonly functions?: readonly FunctionEntry[];
    /** The headless browser of the previews; absent, there are no preview, screenshot or interact tools */
    readonly browser?: PreviewBrowser;
    /** The address a person opens for an app */
    readonly viewUrl: (appId: string) => string;
}

/** The working loop goes on ui_list only: the server instructions hold it too, and four copies cost every prompt */
const START_HERE_TOOLS = new Set(['ui_list']);

/**
 * Every tool an agent building apps gets: the guide, the workspace's tools and, with a browser, the browser's tools
 * (preview, screenshot, interact). stateui-mcp serves them over MCP; the browser edge gives them to its own agent
 */
export function createAgentTools(dependencies: AgentToolDependencies): readonly UiToolDefinition[] {
    const { useCases, browser, viewUrl, instanceViews } = dependencies;
    const tools = [
        ...createGuideTools({ index: dependencies.categoryIndex, presets: (dependencies.presets ?? []).map((preset) => preset.name), ...(dependencies.functions !== undefined && { functions: dependencies.functions }) }).map(reportedTool),
        ...createWorkspaceTools(dependencies),
        ...(browser === undefined ? [] : createBrowserTools({ useCases, browser, instanceViews, viewUrl }).map(reportedTool))
    ];
    return tools.map((tool) => (START_HERE_TOOLS.has(tool.name) ? { ...tool, description: `${tool.description} ${START_HERE}` } : tool));
}
