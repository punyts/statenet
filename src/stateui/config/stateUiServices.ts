import { randomUUID } from 'node:crypto';
import type { FunctionEntry } from '@punyts/stateui-app/core';
import type { CatalogMeanings } from '../application/ports/CatalogMeanings.js';
import type { CategoryIndexEntry } from '../application/ports/ComponentCatalog.js';
import type { ThemePresetSummary } from '../application/ports/ThemePresets.js';
import { themeOrgPresets } from '../infrastructure/ThemeOrgPresets.js';
import type { ToolCallLog } from '../application/ports/ToolCallLog.js';
import { OWNER_IDS } from '../domain/StateAddress.js';
import { testPersonOf } from '../domain/InstanceKey.js';
import type { PreviewHub } from '../infrastructure/preview/PreviewHub.js';
import type { PreviewBrowser } from '../infrastructure/preview/previewBrowser.js';
import { LivePreviewLog } from '../infrastructure/preview/LivePreviewLog.js';
import { LiveViews } from '../infrastructure/preview/LiveViews.js';
import type { StateUiLibrary } from '../infrastructure/stateUiLibrary.js';
import type { InstanceCatalog } from '../infrastructure/sync/AppAuthorities.js';
import { createStateUiAdapters } from './createStateUiAdapters.js';
import { createUiBuilderUseCases } from './createUiBuilder.js';
import type { UiBuilderUseCases } from './createUiBuilder.js';
import { createWorkspaceServices } from './workspaceServices.js';
import type { WorkspaceServices, WorkspaceServicesOptions } from './workspaceServices.js';

export interface StateUiServicesOptions extends Omit<WorkspaceServicesOptions, 'library' | 'icons' | 'coreIconNames' | 'functions'> {
    /** The component library, loaded by the composer (stateui-mcp's `loadStateUiLibrary`) */
    readonly components: StateUiLibrary;
    /**
     * The catalogs of the functions logic and expressions run by path. The operator chooses them: the host's own under
     * `$.functions.host`. The components' own catalog (`components.functions`) is always installed before them. The
     * validator checks apps against their entries and the guide lists them
     */
    readonly functions?: readonly InstanceCatalog[];
    /**
     * The headless browser of the previews, made over the workspace's hub (stateui-mcp's `BrowserPreview`). Absent, the
     * workspace has none: a deleted app's page has nothing to close, and the tools that need it are not built
     */
    readonly browser?: (hub: PreviewHub) => PreviewBrowser;
    /** A file that gets one JSON line per tool call; absent: no log */
    readonly toolLog?: string;
    /** Ranks the library by meaning for the catalog searches the keyword index marks weak; none: keywords only */
    readonly catalogMeanings?: CatalogMeanings;
}

/**
 * An owner's StateUI services on the statenet (`createWorkspaceServices`) and over them the use cases of the tools, the
 * live views and the catalog: everything an edge needs to run the StateUI tools in process
 */
export interface StateUiServices extends WorkspaceServices {
    readonly useCases: UiBuilderUseCases;
    readonly liveViews: LiveViews;
    /** The catalog's category index, for the server instructions */
    readonly categoryIndex: readonly CategoryIndexEntry[];
    /** The theme org's themes as presets, for the server instructions and ui_theme_create */
    readonly presets: readonly ThemePresetSummary[];
    /** The operator's functions, which the guide lists */
    readonly functions: readonly FunctionEntry[];
    /** The headless browser, when `browser` was given */
    readonly browser?: PreviewBrowser;
    readonly report: StateUiServicesOptions['report'];
    /** Records every tool call, when `toolLog` is set */
    readonly toolCallLog?: ToolCallLog;
}

/** One owner's StateUI services with the component library passed in: plain factories, no container */
export function createStateUiServices(options: StateUiServicesOptions): StateUiServices {
    const now = (): Date => new Date();
    const { components } = options;
    // A component's functions go with the component: they are installed whenever the components are
    const catalogs: readonly InstanceCatalog[] = [components.functions, ...(options.functions ?? [])];
    const { validator, catalog, library, functions, toolCallLog } = createStateUiAdapters(components, {
        report: options.report,
        ...(options.toolLog !== undefined && { toolLog: options.toolLog }),
        functions: catalogs
    });
    const workspace = createWorkspaceServices({ ...options, library, icons: catalog, coreIconNames: components.coreIconNames, functions: catalogs });
    const { parts, hub, instanceStates, instanceViews, storage, ownerId, libraryReleases } = workspace;
    const owners = options.owners ?? OWNER_IDS;
    const previewLog = new LivePreviewLog(hub, storage.errorLog, async (appId) => (await parts.findById('apps', appId)) !== undefined);
    const useCases = createUiBuilderUseCases(
        {
            parts,
            instances: workspace.instancesOf(testPersonOf(ownerId)),
            ownInstances: workspace.ownInstances,
            instanceStates,
            validator,
            previewLog,
            catalog,
            components: library,
            appFolders: storage.appFolders,
            ...(storage.removeApp !== undefined && { removeApp: (appId: string) => (storage.removeApp as (id: string) => Promise<void>).call(storage, appId) }),
            ...(options.catalogMeanings !== undefined && { meanings: options.catalogMeanings }),
            ...(libraryReleases !== undefined && { library: { releases: libraryReleases, ownerName: owners.of(ownerId), ...(options.packLicences !== undefined && { licences: options.packLicences }) } })
        },
        { now, newId: randomUUID, report: options.report }
    );
    const browser = options.browser?.(hub);
    const liveViews = new LiveViews(hub, browser ?? { closePage: async () => undefined }, instanceViews);
    // Every part change reaches the open views of the apps that show it
    parts.onChange((kind, name) => {
        liveViews.partChanged(kind, name).catch((error: unknown) => {
            options.report.info('Views not refreshed after a part change', { kind, name, reason: error instanceof Error ? error.message : String(error) });
        });
    });
    return {
        ...workspace,
        useCases,
        liveViews,
        categoryIndex: catalog.categoryIndex(),
        presets: themeOrgPresets().presets(),
        functions: functions.entries(),
        ...(browser !== undefined && { browser }),
        report: options.report,
        ...(toolCallLog !== undefined && { toolCallLog })
    };
}
