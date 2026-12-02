import { FunctionTable, libraryFromCatalog } from '@punyts/stateui-app/core';
import type { CatalogSource, ComponentLibrary, FunctionCatalog } from '@punyts/stateui-app/core';
import type { ComponentCatalog } from '../application/ports/ComponentCatalog.js';
import type { UseCaseReport } from '../application/ports/UseCaseReport.js';
import type { PatternCatalog, ToolCallLog, UiAppValidator } from '../application/ports/index.js';
import { FileToolCallLog } from '../infrastructure/storage/FileToolCallLog.js';
import { StateUiAppValidator } from '../infrastructure/StateUiAppValidator.js';
import { StateUiComponentCatalog } from '../infrastructure/StateUiComponentCatalog.js';
import { StateUiPatternCatalog } from '../infrastructure/StateUiPatternCatalog.js';
import type { StateUiLibrary } from '../infrastructure/stateUiLibrary.js';

/** The validator and the catalog, both over the files of the component library */
export interface StateUiAdapters {
    readonly validator: UiAppValidator;
    readonly catalog: ComponentCatalog;
    /** The library's patterns and theme presets */
    readonly patterns: PatternCatalog;
    /** The icons the runtime page ships, so an app response leaves their path data out */
    readonly coreIconNames: readonly string[];
    /** The component library, for running app logic on the server */
    readonly library: ComponentLibrary;
    /** The tool-call log, when a file is configured */
    readonly toolCallLog?: ToolCallLog;
    /** The operator's functions on both sides, which the validator checks apps against and the guide lists */
    readonly functions: FunctionTable;
}

export interface StateUiAdapterOptions {
    /** The file of the tool-call log; absent: no log */
    readonly toolLog?: string;
    /** Where a failed log write is reported */
    readonly report?: UseCaseReport;
    /** The operator's function catalogs; a catalog that clashes with another throws here */
    readonly functions?: readonly FunctionCatalog[];
}

/** The adapters over one loaded component library (`StateUiLibrary`) */
export function createStateUiAdapters(components: StateUiLibrary, options: StateUiAdapterOptions = {}): StateUiAdapters {
    const catalogFile = components.catalog;
    const catalog = new StateUiComponentCatalog(catalogFile, components.icons, components.iconNames);
    const functions = new FunctionTable(options.functions ?? []);
    const validator = new StateUiAppValidator(catalogFile, (name) => catalog.isIconName(name), (name, code) => components.overlay(name, code), functions);
    // The catalog file is the library's own `catalog.json`: each entry fits `CatalogComponent`
    const report = options.report ?? { info: (): void => undefined };
    const toolCallLog = options.toolLog === undefined ? undefined : new FileToolCallLog(options.toolLog, report);
    const library = libraryFromCatalog(catalogFile as unknown as CatalogSource);
    return {
        validator,
        catalog,
        patterns: new StateUiPatternCatalog(catalogFile, library),
        coreIconNames: components.coreIconNames,
        library,
        functions,
        ...(toolCallLog !== undefined && { toolCallLog })
    };
}
