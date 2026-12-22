import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SEED_OWNERS, seedDirOf } from '../../seed.js';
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
    /** The icon set's name of the icon that stands for the component */
    readonly icon?: string;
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
    const file = value as { components?: unknown; theme?: unknown };
    if (!Array.isArray(file.components)) return false;
    const theme = file.theme as { tokens?: unknown; overlays?: unknown } | null | undefined;
    return typeof theme === 'object' && theme !== null && Array.isArray(theme.tokens) && typeof theme.overlays === 'object' && theme.overlays !== null;
}

/**
 * One path of an icon (an icon part's `outline` or `filled`). A plain string is the path data; the object form styles
 * one outline path on its own
 */
export type IconPath = string | { readonly d: string; readonly fill?: true; readonly stroke?: false; readonly opacity?: number };

export interface IconEntry {
    /** Its taxonomy code under `ui` (`ui.arrows`) */
    readonly taxonomy: string;
    readonly tags: readonly string[];
    readonly outline: readonly IconPath[];
    /** Present only when the icon set ships a filled variant */
    readonly filled?: readonly IconPath[];
}

/**
 * The icons org's icons (`SEED_OWNERS.icons`), read from its seed: every icon part by name, and the packs (its bundles)
 * by name with the icon names each holds. An app takes every pack of the icons org: a name an app sets is the owner's
 * icon part, or one of these
 */
export interface IconsFile {
    readonly icons: Readonly<Record<string, IconEntry>>;
    readonly packs: Readonly<Record<string, readonly string[]>>;
}

/**
 * The component library a server builds apps with, loaded by the composer (stateui-mcp's `loadStateUiLibrary` reads
 * `@punyts/stateui-components`). statenet does not depend on the library, so every piece of it is passed in
 */
export interface StateUiLibrary {
    /** `catalog.json`: the components, the theme tokens and overlays and the patterns */
    readonly catalog: CatalogFile;
    /** The icons org's icons and packs, read from its seed (`readIconSeed`) */
    readonly icons: IconsFile;
    /** The icons the runtime page ships (the core pack), so an app response leaves their path data out */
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
}

/**
 * Reads the component library from its package: `json(file)` reads one of the package's JSON files (`catalog.json`,
 * `components/<name>.locale.<code>.json`) and throws when it is missing. Each file is read once. The icons are the icons
 * org's, from its seed (`icons`, `readIconSeed` by default)
 */
export function readStateUiLibrary(components: ComponentPackage, json: (file: string) => unknown, icons: IconsFile = readIconSeed()): StateUiLibrary {
    const catalog = json('catalog.json');
    if (!isCatalogFile(catalog)) throw new Error('@punyts/stateui-components/catalog.json has no components list, patterns list and theme section; rebuild @punyts/stateui-components');
    if (!hasSearchKeys(catalog.components)) throw new Error('@punyts/stateui-components/catalog.json has components without "category" or "purposes"; rebuild @punyts/stateui-components');
    const overlays = new Map<string, JsonObject | undefined>();
    return {
        catalog,
        icons,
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

function isPathList(value: unknown): value is readonly IconPath[] {
    return Array.isArray(value) && value.length > 0;
}

/**
 * Reads the icons org's seed (its icon assets, `<dir>/asset/<name>.json` of type icon, and its packs,
 * `<dir>/bundle/<name>.json`) into an `IconsFile`. The seed is statenet's own (`seed/7`), committed; an icon's category is
 * its taxonomy below `ui` (`ui.arrows` is `arrows`), an icon without outline paths is left out, and a folder that is not
 * there gives no icons
 */
export function readIconSeed(dir: string = seedDirOf(SEED_OWNERS.icons)): IconsFile {
    const read = (key: string): [string, Record<string, unknown>][] => {
        const folder = join(dir, key);
        if (!existsSync(folder)) return [];
        return readdirSync(folder)
            .filter((file) => file.endsWith('.json'))
            .sort()
            .map((file) => [file.slice(0, -'.json'.length), JSON.parse(readFileSync(join(folder, file), 'utf8')) as Record<string, unknown>]);
    };
    const icons: Record<string, IconEntry> = {};
    for (const [name, body] of read('asset')) {
        if (body['type'] !== 'icon' || !isPathList(body['outline'])) continue;
        const taxonomy = typeof body['taxonomy'] === 'string' ? body['taxonomy'] : '';
        icons[name] = {
            taxonomy,
            tags: Array.isArray(body['tags']) ? body['tags'].filter((tag): tag is string => typeof tag === 'string') : [],
            outline: body['outline'],
            ...(isPathList(body['filled']) && { filled: body['filled'] })
        };
    }
    const packs: Record<string, readonly string[]> = {};
    for (const [name, body] of read('bundle')) {
        const parts = body['parts'] as { assets?: unknown } | undefined;
        if (Array.isArray(parts?.assets)) packs[name] = parts.assets.filter((icon): icon is string => typeof icon === 'string');
    }
    return { icons, packs };
}
