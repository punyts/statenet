import type { PatternEntry, ThemePresetEntry } from '../application/ports/PatternCatalog.js';
import type { JsonObject } from '../domain/JsonValue.js';
import type { InstanceCatalog } from './sync/AppAuthorities.js';

/** A catalog entry as `catalog.json` holds it. A root or shape entry has `shape`, a composed one has `tree` and `exposes` */
export interface CatalogFileComponent {
    readonly name: string;
    readonly tier: 'root' | 'composed' | 'shape';
    /** Absent for a shape component, which has no element */
    readonly tag?: string;
    readonly size: string;
    /** One line; a composed entry has it since `@punyts/stateui-components` keys its composed files */
    readonly summary: string;
    /** One of `COMPONENT_CATEGORIES` */
    readonly category: string;
    /** Three to eight phrases of what the component is for */
    readonly purposes: readonly string[];
    readonly example: JsonObject;
    readonly locales: readonly string[];
    readonly shape?: JsonObject;
    readonly placement?: JsonObject;
    /** True for a component that lays out children of its own through `layout` (a panel, a card, a form...) */
    readonly layout?: boolean;
    readonly slots?: readonly JsonObject[];
    readonly events?: readonly string[];
    readonly commands?: readonly string[];
    readonly tree?: JsonObject;
    readonly exposes?: readonly JsonObject[];
    /** The component tokens the shape declares, such as `image.fill` */
    readonly tokens?: readonly { readonly path: string; readonly group: string; readonly type: string; readonly default: string }[];
}

/** The `theme` section of `catalog.json`: the semantic tokens and the shipped overlays by kind */
export interface CatalogFileTheme {
    readonly tokens: readonly {
        readonly path: string;
        readonly type: string;
        readonly default: string;
        readonly group: string;
        readonly description: string;
    }[];
    readonly overlays: Readonly<Record<string, readonly { readonly name: string; readonly groups: readonly string[] }[]>>;
}

/** The part of `catalog.json` the adapters read */
export interface CatalogFile {
    readonly components: readonly CatalogFileComponent[];
    readonly theme: CatalogFileTheme;
    /** The library's screen patterns, sorted by kind then name (search epic 2 S2.1b builds them) */
    readonly patterns: readonly PatternEntry[];
    /** The library's theme presets, by name; absent until search epic 2 S2.7 */
    readonly themePresets?: readonly ThemePresetEntry[];
}

/** True when every component carries the search keys `category` and `purposes` */
export function hasSearchKeys(components: readonly unknown[]): boolean {
    return components.every((component) => {
        const entry = component as { category?: unknown; purposes?: unknown } | null;
        return typeof entry?.category === 'string' && Array.isArray(entry.purposes) && entry.purposes.every((phrase) => typeof phrase === 'string');
    });
}

export function isCatalogFile(value: unknown): value is CatalogFile {
    if (typeof value !== 'object' || value === null) return false;
    const file = value as { components?: unknown; theme?: unknown; patterns?: unknown };
    if (!Array.isArray(file.components) || !Array.isArray(file.patterns)) return false;
    const theme = file.theme as { tokens?: unknown; overlays?: unknown } | null | undefined;
    return typeof theme === 'object' && theme !== null && Array.isArray(theme.tokens) && typeof theme.overlays === 'object' && theme.overlays !== null;
}

export function isIconsFile(value: unknown): value is IconsFile {
    if (typeof value !== 'object' || value === null) return false;
    const file = value as { icons?: unknown; aliases?: unknown };
    return typeof file.icons === 'object' && file.icons !== null && typeof file.aliases === 'object' && file.aliases !== null;
}

/**
 * One path of an icon (the shape of `icons.json` of `@punyts/stateui-components`). A plain string is the path data;
 * the object form styles one outline path on its own
 */
export type IconPath = string | { readonly d: string; readonly fill?: true; readonly stroke?: false; readonly opacity?: number };

export interface IconEntry {
    readonly category: string;
    readonly tags: readonly string[];
    readonly outline: readonly IconPath[];
    /** Present only when the icon set ships a filled variant */
    readonly filled?: readonly IconPath[];
}

/** The shape of `icons.json`. The icon name is the key of `icons` */
export interface IconsFile {
    readonly tablerVersion: string;
    readonly aliases: Readonly<Record<string, string>>;
    readonly icons: Readonly<Record<string, IconEntry>>;
}

/** The name lookups over one `icons.json` (`createIconNames` of `@punyts/stateui-components`) */
export interface IconNames {
    /** True for an icon name or an alias */
    isIconName(name: string): boolean;
    /** The icon name a name draws: the name itself, or the target of an alias; undefined for an unknown name */
    resolve(name: string): string | undefined;
    /** True when the name (or its alias target) has a filled variant */
    hasFilled(name: string): boolean;
}

/**
 * The component library a server builds apps with, loaded by the composer (stateui-mcp's `loadStateUiLibrary` reads
 * `@punyts/stateui-components`). statenet does not depend on the library, so every piece of it is passed in
 */
export interface StateUiLibrary {
    /** `catalog.json`: the components, the theme tokens and overlays, the patterns and the theme presets */
    readonly catalog: CatalogFile;
    /** `icons.json` */
    readonly icons: IconsFile;
    /** The name lookups over `icons` */
    readonly iconNames: IconNames;
    /** The icons the runtime page ships, so an app response leaves their path data out */
    readonly coreIconNames: readonly string[];
    /** The components' own function catalog, installed before the operator's */
    readonly functions: InstanceCatalog;
    /**
     * The shipped overlay of one component for one language (`<name>.locale.<code>.json`), or `undefined` when the
     * component has none. Called only with names and codes the catalog lists
     */
    overlay(name: string, code: string): JsonObject | undefined;
}

/** What `@punyts/stateui-components` exports that a library is read with */
export interface ComponentPackage {
    readonly COMPONENT_FUNCTIONS: InstanceCatalog;
    readonly CORE_ICON_NAMES: readonly string[];
    createIconNames(icons: IconsFile): IconNames;
}

/**
 * Reads the component library from its package: `json(file)` reads one of the package's JSON files (`catalog.json`,
 * `icons.json`, `components/<name>.locale.<code>.json`) and throws when it is missing. Each file is read once
 */
export function readStateUiLibrary(components: ComponentPackage, json: (file: string) => unknown): StateUiLibrary {
    const catalog = json('catalog.json');
    if (!isCatalogFile(catalog)) throw new Error('@punyts/stateui-components/catalog.json has no components list, patterns list and theme section; rebuild @punyts/stateui-components');
    if (!hasSearchKeys(catalog.components)) throw new Error('@punyts/stateui-components/catalog.json has components without "category" or "purposes"; rebuild @punyts/stateui-components');
    const icons = json('icons.json');
    if (!isIconsFile(icons)) throw new Error('@punyts/stateui-components/icons.json has no icons list');
    const overlays = new Map<string, JsonObject | undefined>();
    return {
        catalog,
        icons,
        iconNames: components.createIconNames(icons),
        coreIconNames: components.CORE_ICON_NAMES,
        functions: components.COMPONENT_FUNCTIONS,
        overlay: (name, code) => {
            const key = `${name}.${code}`;
            if (!overlays.has(key)) {
                let overlay: JsonObject | undefined;
                try {
                    const parsed = json(`components/${name}.locale.${code}.json`);
                    overlay = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as JsonObject) : undefined;
                } catch {
                    overlay = undefined;
                }
                overlays.set(key, overlay);
            }
            return overlays.get(key);
        }
    };
}
