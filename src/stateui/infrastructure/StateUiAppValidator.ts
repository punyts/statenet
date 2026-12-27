import {
    assembleApp,
    buildAppOverlay,
    entryShape,
    extractLinks,
    functionPaths,
    libraryFromCatalog,
    nodeThemedChoices,
    resolveNode,
    screenPath,
    startPresentation,
    suggestThemed,
    themeTokenLookup,
    validateAppLocale,
    validateNode
} from '@punyts/stateui-app/core';
import type {
    AppBlueprint,
    CatalogSource,
    ComponentLibrary,
    ComponentOverlays,
    DocumentComposed,
    FunctionLookup,
    JsonObject as LibraryJsonObject,
    Node,
    PartSource
} from '@punyts/stateui-app/core';
import type { AppFunction, ContrastPair, PropertyCheck, ThemedReader, UiAppValidator, UiPartError } from '../application/ports/UiAppValidator.js';
import { checkDocumentLimits } from '../domain/limits.js';
import { isBlockingError } from '../domain/UiBuildError.js';
import { isJsonObject } from '../domain/JsonValue.js';
import { resolveDocumentPath, toStatePath } from '../domain/DocumentPath.js';
import type { JsonObject, JsonValue } from '../domain/JsonValue.js';
import type { PartKind } from '../domain/partName.js';
import type { UiBuildError } from '../domain/UiBuildError.js';
import type { UiDocument } from '../domain/UiApp.js';
import type { UiPartBodies } from '../domain/UiPart.js';
import { themeContrast } from './contrast.js';
import { assembledErrors, partErrors } from './partChecks.js';
import type { PartCheckContext } from './partChecks.js';
import type { CatalogFile, StateUiLibrary } from './stateUiLibrary.js';

const UNKNOWN_COMPONENT = 'SUI-NODE-UNKNOWN';

/** The resolved application without linked properties, the paths of those properties and where composed names were expanded */
interface AssembledApp {
    readonly tree: JsonObject;
    readonly linkedPaths: readonly string[];
    readonly instances: Readonly<Record<string, readonly string[]>>;
    readonly composed: Record<string, Node>;
}

/** The document's own `composed` entries, which win over the library and can be named in `component` */
function composedOf(document: UiDocument): Record<string, Node> {
    const composed = document['composed'];
    if (!isJsonObject(composed)) return {};
    const entries: Record<string, Node> = {};
    for (const [name, tree] of Object.entries(composed)) {
        if (isJsonObject(tree) && typeof tree['component'] === 'string') entries[name] = tree as unknown as Node;
    }
    return entries;
}

/** Removes the properties at the linked paths: a linked property is data, not content. `root` is the tree's state path */
function withoutLinked(tree: JsonObject, linkedPaths: readonly string[], root = '$.app'): JsonObject {
    const copy = structuredClone(tree) as Record<string, JsonValue>;
    const depth = root.split('.').length;
    for (const path of linkedPaths) {
        const segments = path.split('.').slice(depth);
        const last = segments.pop();
        let holder: unknown = copy;
        for (const segment of segments) {
            holder = isJsonObject(holder) ? (holder as Record<string, unknown>)[segment] : undefined;
        }
        if (last !== undefined && isJsonObject(holder)) delete (holder as Record<string, unknown>)[last];
    }
    return copy;
}

/**
 * `UiAppValidator` over `validateDocument` of `@punyts/stateui-app/core`. The library's pure part needs no DOM and
 * no worker. A document over the size or node limit is rejected before validation. `icon`-typed properties are
 * checked against `isIconName`, and a `{token}` colour of a shape against the theme's token names (`themeTokenLookup`,
 * `SUI-STATE-TOKEN`). The library also checks `<-` targets: `$.data` paths that exist, `$row` only inside
 * a row template, and node references only to `exposed` properties. A document that is otherwise valid also gets
 * a `SUI-LOCALE-MISSING` warning for each content path that a language in its `locales` does not translate; the
 * component overlays come from the files the library ships
 */
export class StateUiAppValidator implements UiAppValidator {
    private readonly library: ComponentLibrary;
    /** The token names of the default theme and the library's component tokens, for `{token}` colours of shapes */
    private readonly hasToken: (name: string) => boolean;
    private readonly overlaysByCode = new Map<string, ComponentOverlays>();

    constructor(
        private readonly catalog: CatalogFile,
        private readonly isIconName: (name: string) => boolean,
        /** The shipped overlays of the components by language, as the library has them */
        private readonly overlay: StateUiLibrary['overlay'],
        private readonly functions?: FunctionLookup
    ) {
        // The catalog file is the library's own `catalog.json`: each entry fits `CatalogComponent`
        this.library = libraryFromCatalog(catalog as unknown as CatalogSource);
        this.hasToken = themeTokenLookup(this.library);
    }

    resolveNode(document: UiDocument, path: readonly string[]): JsonObject | undefined {
        const found = resolveDocumentPath(document, path);
        if (!found.found || !isJsonObject(found.value) || typeof found.value['component'] !== 'string') return undefined;

        const statePath = toStatePath(path);
        const result = resolveNode(found.value as unknown as Node, this.library, composedOf(document) as DocumentComposed, {
            path: statePath
        });
        const unknown = result.errors.some((error) => error.code === UNKNOWN_COMPONENT && error.statePath === statePath);
        return unknown ? undefined : (this.withoutRuntime(result.node as unknown as JsonValue) as JsonObject);
    }

    themedReader(document: UiDocument, theme?: string): ThemedReader {
        const presentation = startPresentation(document as unknown as Parameters<typeof startPresentation>[0], theme);
        return (node, ancestors) => nodeThemedChoices(this.library, node, ancestors, presentation);
    }

    private checkContext(): PartCheckContext {
        return { library: this.library, isIconName: this.isIconName, hasToken: this.hasToken, ...(this.functions !== undefined && { functions: this.functions }) };
    }

    appFunctions(blueprint: AppBlueprint, parts: PartSource): readonly AppFunction[] {
        return functionPaths(this.assembleApp(blueprint, parts)).map((path) => {
            const entry = this.functions?.entry?.(path);
            return entry === undefined ? { path, missing: true as const } : { path, kind: entry.kind, runs: entry.runs, summary: entry.summary };
        });
    }

    validateAssembled(blueprint: AppBlueprint, parts: PartSource, name: string, tolerate?: (error: UiBuildError) => boolean): readonly UiPartError[] {
        const errors = assembledErrors(blueprint, parts, name, this.checkContext());
        if (errors.some((error) => isBlockingError(error) && tolerate?.(error) !== true)) return errors;

        const document = this.assembleApp(blueprint, parts);
        const own = { kind: 'apps', name } as UiPartError['part'];
        const limits = checkDocumentLimits(document).map((error) => ({ ...error, part: own }));
        if (limits.length > 0) return [...errors, ...limits];
        return [...errors, ...this.untranslated(document, own)];
    }

    assembleApp(blueprint: AppBlueprint, parts: PartSource): UiDocument {
        // With the library, the marks of library components (a button's @transient pressed) reach the path lists
        return JSON.parse(JSON.stringify(assembleApp(blueprint, parts, { library: this.library }).document)) as UiDocument;
    }

    validatePart<K extends PartKind>(kind: K, name: string, body: UiPartBodies[K], parts: PartSource, uses?: AppBlueprint['uses']): readonly UiBuildError[] {
        return partErrors(kind, name, body, parts, this.checkContext(), uses);
    }

    /** `SUI-LOCALE-MISSING` warnings (and the errors of an overlay) for each language the app or a screen of the assembled app declares in `locales` */
    private untranslated(document: UiDocument, part: UiPartError['part']): UiPartError[] {
        const declared = (owner: unknown): string[] => (isJsonObject(owner) && isJsonObject(owner['locales']) ? Object.keys(owner['locales']) : []);
        const screens = isJsonObject(document['screens']) ? document['screens'] : {};
        const found = [
            ...declared(document).flatMap((code) => this.validateLocale(document, code)),
            ...Object.keys(screens).flatMap((screen) => declared(screens[screen]).flatMap((code) => this.validateLocale(document, code, screen)))
        ];
        return found.map((error) => ({ ...error, part }));
    }

    /** Controllers own runtime properties (`current`, `status`, `slots`); a read of the resolved node leaves them out */
    private withoutRuntime(value: JsonValue): JsonValue {
        if (Array.isArray(value)) return (value as readonly JsonValue[]).map((item) => this.withoutRuntime(item));
        if (!isJsonObject(value)) return value;
        const component = value['component'];
        const entry =
            typeof component === 'string' && Object.hasOwn(this.library, component) ? this.library[component] : undefined;
        const properties = entryShape(entry)?.properties;
        const kept = Object.entries(value).filter(([key]) => {
            const declared = properties !== undefined && Object.hasOwn(properties, key) ? properties[key] : undefined;
            return declared?.runtime !== true;
        });
        return Object.fromEntries(kept.map(([key, item]): [string, JsonValue] => [key, this.withoutRuntime(item)]));
    }

    validateLocale(document: UiDocument, code: string, screen?: string): readonly UiBuildError[] {
        const screens = document['screens'];
        const entry = screen === undefined || !isJsonObject(screens) || !Object.hasOwn(screens, screen) ? undefined : screens[screen];
        if (screen !== undefined && !isJsonObject(entry)) return [];
        const owner = screen === undefined ? document : (entry as JsonObject);
        const node = screen === undefined ? document['app'] : owner['root'];
        if (!isJsonObject(node) || typeof node['component'] !== 'string') return [];
        const path = screen === undefined ? '$.app' : screenPath(screen);
        const composed = composedOf(document) as DocumentComposed;
        const resolved = resolveNode(node as unknown as Node, this.library, composed, { path });
        if (resolved.errors.length > 0) return [];
        const extracted = extractLinks(resolved.node, { library: this.library, instances: resolved.instances, path });
        const tree = withoutLinked(extracted.tree as unknown as JsonObject, extracted.linkedPaths, path);
        const locales = owner['locales'];
        const own = isJsonObject(locales) && Object.hasOwn(locales, code) && isJsonObject(locales[code]) ? locales[code] : {};
        return validateAppLocale(code, tree as unknown as LibraryJsonObject, this.componentOverlays(code), own as unknown as LibraryJsonObject, {
            library: this.library,
            composed,
            instances: resolved.instances,
            linkedPaths: extracted.linkedPaths,
            path
        });
    }

    themeContrast(theme: UiPartBodies['themes']): readonly ContrastPair[] {
        return themeContrast(theme);
    }

    suggestThemed(tree: JsonObject, fixed: readonly string[]): JsonObject {
        return suggestThemed(tree as unknown as Parameters<typeof suggestThemed>[0], this.library, fixed) as unknown as JsonObject;
    }

    localeOverlay(document: UiDocument, code: string): JsonObject | undefined {
        const assembled = this.assemble(document);
        if (assembled === undefined) return undefined;
        const overlay = this.overlayOf(document, code, assembled);
        return Object.keys(overlay).length === 0 ? undefined : overlay;
    }

    checkProperty(component: string, property: string, value: JsonValue, nodeStatePath: string, ownIcons: ReadonlySet<string> = new Set()): PropertyCheck {
        const entry = Object.hasOwn(this.library, component) ? this.library[component] : undefined;
        // A root or a shape component (graphics) holds its own properties; a composed one has none until expanded
        const shape = entryShape(entry);
        if (shape === undefined) return { kind: 'unknown-component' };
        const declared = Object.hasOwn(shape.properties, property) ? shape.properties[property] : undefined;
        if (declared === undefined) return { kind: 'unknown-property' };
        if (declared.exposed) return { kind: 'exposed' };
        if (declared.runtime) return { kind: 'runtime' };

        const node = { component, [property]: value } as unknown as Node;
        const prefix = `${nodeStatePath}.${property}`;
        const errors = validateNode(shape, node, nodeStatePath, { isIconName: (name) => ownIcons.has(name) || this.isIconName(name) }).filter(
            (error) => error.statePath === prefix || error.statePath?.startsWith(`${prefix}.`) === true
        );
        if (errors.length > 0) return { kind: 'invalid', errors };
        return { kind: 'ok', content: declared.kind === 'content' || property.startsWith('_') };
    }

    /** The resolved application, or `undefined` when `app` is missing or does not resolve */
    private assemble(document: UiDocument): AssembledApp | undefined {
        const app = document['app'];
        if (!isJsonObject(app) || typeof app['component'] !== 'string') return undefined;
        const composed = composedOf(document);
        const resolved = resolveNode(app as unknown as Node, this.library, composed as DocumentComposed);
        if (resolved.errors.length > 0) return undefined;
        const extracted = extractLinks(resolved.node, { library: this.library, instances: resolved.instances });
        return {
            tree: withoutLinked(extracted.tree as unknown as JsonObject, extracted.linkedPaths),
            linkedPaths: extracted.linkedPaths,
            instances: resolved.instances,
            composed
        };
    }

    /** The shipped overlays of the components for one language; only codes the catalog lists are read from disk */
    private componentOverlays(code: string): ComponentOverlays {
        const cached = this.overlaysByCode.get(code);
        if (cached !== undefined) return cached;
        const overlays: Record<string, Record<string, LibraryJsonObject>> = {};
        for (const component of this.catalog.components) {
            if (!component.locales.includes(code)) continue;
            const overlay = this.overlay(component.name, code);
            if (overlay !== undefined) overlays[component.name] = { [code]: overlay as unknown as LibraryJsonObject };
        }
        this.overlaysByCode.set(code, overlays);
        return overlays;
    }

    private overlayOf(document: UiDocument, code: string, assembled: AssembledApp): JsonObject {
        const locales = document['locales'];
        const own = isJsonObject(locales) && Object.hasOwn(locales, code) ? locales[code] : undefined;
        return buildAppOverlay(
            code,
            assembled.tree as unknown as LibraryJsonObject,
            this.componentOverlays(code),
            (isJsonObject(own) ? own : {}) as unknown as LibraryJsonObject,
            {
                library: this.library,
                composed: assembled.composed as DocumentComposed,
                instances: assembled.instances,
                linkedPaths: assembled.linkedPaths
            }
        ) as unknown as JsonObject;
    }
}
