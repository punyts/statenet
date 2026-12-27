import { isReported, report } from '@punyts/core';
import { FindPartApp, GetPartState, RunPartCommand } from '../application/use-cases/RunPartApp.js';
import { RunCommand } from '../application/use-cases/RunCommand.js';
import type { CatalogMeanings } from '../application/ports/CatalogMeanings.js';
import type { UsageSource } from '../application/UsageIndex.js';
import type { UseCaseReport } from '../application/ports/UseCaseReport.js';
import type { AppFolderStore } from '../application/ports/AppFolderStore.js';
import type { ComponentCatalog } from '../application/ports/ComponentCatalog.js';
import type { InstanceStates } from '../application/ports/InstanceStates.js';
import type { UiInstanceRepository } from '../application/ports/UiInstanceRepository.js';
import type { UiPartRepository } from '../application/ports/UiPartRepository.js';
import type { UiPreviewLog } from '../application/ports/UiPreviewLog.js';
import type { ComponentLibrary } from '@punyts/stateui-app/core';
import type { UiAppValidator } from '../application/ports/index.js';
import { PartPatterns } from '../application/partPatterns.js';
import { StateUiPatternCatalog } from '../infrastructure/StateUiPatternCatalog.js';
import type { ThemePresets } from '../application/ports/ThemePresets.js';
import { themeOrgPresets } from '../infrastructure/ThemeOrgPresets.js';
import { OutlinePartApp } from '../application/use-cases/OutlinePartApp.js';
import { ConfigureApp } from '../application/use-cases/ConfigureApp.js';
import { CreatePartApp } from '../application/use-cases/CreateApp.js';
import { CreateScreen } from '../application/use-cases/CreateScreen.js';
import { DeletePart } from '../application/use-cases/DeletePart.js';
import { GetComponent } from '../application/use-cases/GetComponent.js';
import { GetPart } from '../application/use-cases/GetPart.js';
import { SearchComponents } from '../application/use-cases/SearchComponents.js';
import { SearchPatterns } from '../application/use-cases/SearchPatterns.js';
import { ListParts } from '../application/use-cases/ListParts.js';
import { SearchAssets } from '../application/use-cases/SearchAssets.js';
import { ListTokens } from '../application/use-cases/ListTokens.js';
import { RecordPreviewErrors } from '../application/use-cases/RecordPreviewErrors.js';
import { RecordPreviewLoad } from '../application/use-cases/RecordPreviewLoad.js';
import { SetPartState } from '../application/use-cases/SetState.js';
import { ResetInstance } from '../application/use-cases/ResetState.js';
import { WriteModel } from '../application/use-cases/WriteModel.js';
import { WriteLogic } from '../application/use-cases/WriteLogic.js';
import { WriteComposed } from '../application/use-cases/WriteComposed.js';
import { WritePattern } from '../application/use-cases/WritePattern.js';
import { ValidatePartApp } from '../application/use-cases/ValidateApp.js';
import { QueryData } from '../application/use-cases/QueryData.js';
import { RenamePart } from '../application/use-cases/RenamePart.js';
import { WriteData } from '../application/use-cases/WriteData.js';
import { CreateTheme, WriteTheme } from '../application/use-cases/WriteTheme.js';
import { WriteAssets } from '../application/use-cases/WriteAssets.js';
import { WriteLocale } from '../application/use-cases/WriteLocale.js';
import { WriteNodes } from '../application/use-cases/WriteNodes.js';
import { WritePart } from '../application/use-cases/WritePart.js';
import { ApplyLens, ReadComposed, ReleasePart, SearchParts, WriteLibraryPart } from '../application/use-cases/LibraryParts.js';
import { TakeLibraryPart } from '../application/use-cases/TakeLibraryPart.js';
import type { LibraryAccess } from '../application/use-cases/TakeLibraryPart.js';
import { WritePersonData } from '../application/use-cases/WritePersonData.js';
import { msSince } from '../infrastructure/msSince.js';

/** The adapters the use cases run on */
export interface UiBuilderPorts {
    /** The owner's parts with their usage index (`IndexedUiPartRepository` over `StatenetPartRepository` in the server) */
    readonly parts: UiPartRepository & UsageSource;
    /**
     * The instances of the owner's test runs (docs/design/stateui-test-runs.md), which the tools reset and write person
     * records in
     */
    readonly instances: UiInstanceRepository;
    /** The owner's own instances, removed with an app as the test runs' are */
    readonly ownInstances: Pick<UiInstanceRepository, 'reset'>;
    /** The running instances of owner apps (`AuthorityInstanceStates`) */
    readonly instanceStates: InstanceStates;
    readonly validator: UiAppValidator;
    readonly previewLog: UiPreviewLog;
    readonly catalog: ComponentCatalog;
    /** The component library, which lists the components a pattern's tree uses */
    readonly components: ComponentLibrary;
    /** The theme org's themes, which `ui_theme_create` copies as presets; the org's seed by default */
    readonly themePresets?: ThemePresets;
    /** The side folders of app parts, removed with the app */
    readonly appFolders: AppFolderStore;
    /** Removes every person's stored instance of an app, with the app; none: only the owner's own is removed */
    readonly removeApp?: (appId: string) => Promise<void>;
    /** Ranks the library by meaning when a catalog search is weak; none: keywords only */
    readonly meanings?: CatalogMeanings;
    /** The library's released parts, which the owner links and copies; none for the library itself */
    readonly library?: LibraryAccess;
}

/** What the use cases need besides ports: the clock, ids and the reporter */
export interface UiBuilderOptions {
    readonly now: () => Date;
    readonly newId: () => string;
    readonly report: UseCaseReport;
}

export interface UiBuilderUseCases {
    readonly searchComponents: SearchComponents;
    readonly searchPatterns: SearchPatterns;
    readonly getComponent: GetComponent;
    readonly searchAssets: SearchAssets;
    readonly listTokens: ListTokens;
    readonly recordPreviewErrors: RecordPreviewErrors;
    readonly recordPreviewLoad: RecordPreviewLoad;
    readonly createPartApp: CreatePartApp;
    readonly configureApp: ConfigureApp;
    readonly createScreen: CreateScreen;
    readonly createTheme: CreateTheme;
    readonly writeTheme: WriteTheme;
    readonly writeModel: WriteModel;
    readonly writeLibraryPart: WriteLibraryPart;
    readonly applyLens: ApplyLens;
    readonly releasePart: ReleasePart;
    readonly searchParts: SearchParts;
    readonly takeLibraryPart: TakeLibraryPart;
    readonly readComposed: ReadComposed;
    readonly writeLogic: WriteLogic;
    readonly writeComposed: WriteComposed;
    readonly writePattern: WritePattern;
    readonly writeNodes: WriteNodes;
    readonly writeLocale: WriteLocale;
    readonly writeAssets: WriteAssets;
    readonly listParts: ListParts;
    readonly getPart: GetPart;
    /** Deleting an app removes its instance */
    readonly deletePart: DeletePart;
    readonly writePart: WritePart;
    readonly renamePart: RenamePart;
    readonly writeData: WriteData;
    readonly queryData: QueryData;
    readonly validatePartApp: ValidatePartApp;
    readonly resetInstance: ResetInstance;
    readonly writePersonData: WritePersonData;
    readonly setPartState: SetPartState;
    /** The app part a run-time tool names */
    readonly findPartApp: FindPartApp;
    readonly getPartState: GetPartState;
    readonly runPartCommand: RunPartCommand;
    readonly outlinePartApp: OutlinePartApp;
}

/** The use cases over their ports. Plain factories, no container */
export function createUiBuilderUseCases(ports: UiBuilderPorts, options: UiBuilderOptions): UiBuilderUseCases {
    const { parts, instances, instanceStates, validator, previewLog, catalog, appFolders } = ports;
    const { now, newId, report } = options;
    const runCommand = new RunCommand(catalog, previewLog, now, newId, report);
    const writePart = new WritePart(parts, parts, validator, report);
    const releasePart = new ReleasePart(parts, writePart, report);
    const takeLibraryPart = new TakeLibraryPart(parts, writePart, releasePart, ports.library, report);
    const patterns = new PartPatterns(parts, ports.components, (entries) => new StateUiPatternCatalog(entries), ports.library?.releases);
    return reportedUseCases({
        searchComponents: new SearchComponents(catalog, parts, ports.meanings),
        searchPatterns: new SearchPatterns(patterns, ports.meanings),
        getComponent: new GetComponent(catalog, parts),
        searchAssets: new SearchAssets(parts, catalog, ports.library?.releases, ports.meanings),
        listTokens: new ListTokens(catalog),
        recordPreviewErrors: new RecordPreviewErrors(previewLog, now, report),
        recordPreviewLoad: new RecordPreviewLoad(previewLog, report),
        createTheme: new CreateTheme(parts, writePart, validator, ports.themePresets ?? themeOrgPresets(), report, takeLibraryPart),
        writeTheme: new WriteTheme(parts, writePart, validator, catalog, report),
        writeModel: new WriteModel(parts, parts, writePart, report),
        writeLibraryPart: new WriteLibraryPart(parts, writePart, report),
        applyLens: new ApplyLens(parts, report),
        releasePart,
        searchParts: new SearchParts(parts, ports.library?.releases, ports.meanings),
        takeLibraryPart,
        readComposed: new ReadComposed(parts, report),
        writeLogic: new WriteLogic(parts, validator, writePart, report),
        writeComposed: new WriteComposed(parts, writePart, catalog, report),
        writePattern: new WritePattern(parts, writePart, report),
        createPartApp: new CreatePartApp(parts, validator, patterns, report),
        configureApp: new ConfigureApp(parts, validator, report),
        createScreen: new CreateScreen(parts, validator, patterns, report),
        writeNodes: new WriteNodes(parts, validator, report),
        writeLocale: new WriteLocale(parts, validator, report),
        writeAssets: new WriteAssets(parts, writePart, catalog, report),
        listParts: new ListParts(parts, report),
        getPart: new GetPart(parts, validator, report),
        deletePart: new DeletePart(parts, parts, validator, report, { instances: [ports.ownInstances, instances], states: instanceStates, folder: appFolders, ...(ports.removeApp !== undefined && { removeApp: ports.removeApp }) }),
        writePart,
        renamePart: new RenamePart(parts, parts, report),
        writeData: new WriteData(parts, validator, newId, report),
        queryData: new QueryData(parts, report),
        validatePartApp: new ValidatePartApp(parts, parts, validator, report),
        findPartApp: new FindPartApp(parts),
        resetInstance: new ResetInstance(parts, instances, report, instanceStates),
        writePersonData: new WritePersonData(parts, instances, validator, report, instanceStates),
        setPartState: new SetPartState(parts, instanceStates, validator, report),
        getPartState: new GetPartState(instanceStates, previewLog, now, report),
        runPartCommand: new RunPartCommand(instanceStates, runCommand),
        outlinePartApp: new OutlinePartApp(instanceStates, validator, report)
    });
}

const USE_CASE_CATEGORY = 'statenet.usecase';

interface Executable {
    execute(...args: unknown[]): unknown;
}

/** The outcome a use case's result names (its `kind`), or `done` for a result without one */
function outcomeOf(result: unknown): string {
    const kind = typeof result === 'object' && result !== null ? (result as { kind?: unknown }).kind : undefined;
    return typeof kind === 'string' ? kind : 'done';
}

/**
 * The use cases, each `execute` reported under `statenet.usecase`: the use case's name, the duration and the
 * outcome (the result's `kind`, or `failed` when it threw). Never its input or its result. A use case another one
 * calls (`writePart`) is reported there too. Off, it adds one check per run
 */
function reportedUseCases<T extends object>(useCases: T): T {
    for (const [name, useCase] of Object.entries(useCases) as [string, Executable][]) {
        const execute = useCase.execute.bind(useCase);
        useCase.execute = (...args: unknown[]): unknown => {
            if (!isReported(USE_CASE_CATEGORY)) return execute(...args);
            const start = performance.now();
            const done = (outcome: string): void => report(USE_CASE_CATEGORY, 'Use case run', { useCase: name, ms: msSince(start), outcome });
            let result: unknown;
            try {
                result = execute(...args);
            } catch (error) {
                done('failed');
                throw error;
            }
            if (!(result instanceof Promise)) {
                done(outcomeOf(result));
                return result;
            }
            return result.then(
                (value: unknown) => {
                    done(outcomeOf(value));
                    return value;
                },
                (error: unknown) => {
                    done('failed');
                    throw error;
                }
            );
        };
    }
    return useCases;
}
