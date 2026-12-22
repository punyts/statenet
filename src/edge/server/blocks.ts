import type { ReleasedBody } from '../../stateui/domain/releasedBody.js';
import { FIELDS_PROPERTY } from '@punyts/stateui-app/document';

/**
 * The layers of blocks the editor's Blocks modal offers, in its order (docs/design/magnetic-editor-blocks.md): the
 * components come from the component catalog, the assets from the orgs' releases (docs/design/assets.md), the rest from
 * the library's releases (the theme org's presets for themes)
 */
export const BLOCK_LAYERS = ['components', 'assets', 'screens', 'themes', 'data', 'logic'] as const;
export type BlockLayer = (typeof BLOCK_LAYERS)[number];

/** The layers whose blocks the server lists from the library: the components are the catalog's */
export const LIBRARY_LAYERS = ['assets', 'screens', 'themes', 'data', 'logic'] as const;
export type LibraryLayer = (typeof LIBRARY_LAYERS)[number];

export const isLibraryLayer = (value: unknown): value is LibraryLayer => typeof value === 'string' && (LIBRARY_LAYERS as readonly string[]).includes(value);

/** The icon a library block shows: one per layer, since a part names no icon of its own */
export const LAYER_ICONS: Readonly<Record<LibraryLayer, string>> = { assets: 'photo', screens: 'layout-dashboard', themes: 'palette', data: 'database', logic: 'git-branch' };

/** The asset types the assets layer lists: an icon is named by its name and needs no block */
const BLOCK_ASSET_TYPES: ReadonlySet<unknown> = new Set(['shape', 'prop', 'image', 'clip']);

/** One block as the modal lists it */
export interface Block {
    /** What a press acts on: the part's library name (a theme preset's name) */
    readonly name: string;
    /** The words on its card */
    readonly title: string;
    readonly summary: string;
    /** More words the search reads */
    readonly purposes: readonly string[];
    readonly icon: string;
    /** The chip it is found under: the first segment of its name (`business`, `science`), a theme's facet-free `theme`, an asset's taxonomy root (`diagrams`) */
    readonly group: string;
    /** An asset's type: shape, prop, image or clip */
    readonly type?: string;
    /** The release, `<address>@<version>` (`<name>@<version>` for a dataset, which has no address); absent for a theme preset */
    readonly from?: string;
}

/** A camelCase or dotted word as words, first letter upper case: `sampleCashEntries` to "Sample cash entries" */
export function wordsOf(name: string): string {
    const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_.]+/g, ' ').trim().toLowerCase();
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/** The words a block's card shows for a library part of the layer */
function titleOf(layer: LibraryLayer, release: ReleasedBody): string {
    const segments = release.name.split('.');
    const last = segments[segments.length - 1] ?? release.name;
    if (layer === 'assets') return textOf(release.body['title']) || wordsOf(last);
    if (layer === 'screens') {
        const params = release.body['params'];
        const title = isRecord(params) && isRecord(params['title']) ? params['title']['default'] : undefined;
        return typeof title === 'string' && title !== '' ? title : wordsOf(last);
    }
    // A sample dataset is named sample<Records>; a logic module <scope>.<subject>.logic
    if (layer === 'data') return wordsOf(last.replace(/^sample(?=[A-Z])/, ''));
    if (layer === 'logic') return wordsOf(last === 'logic' && segments.length > 1 ? (segments[segments.length - 2] ?? last) : last);
    return wordsOf(last);
}

/** Whether a release belongs on the layer: a screen pattern, a dataset, a logic module */
function fitsLayer(layer: LibraryLayer, release: ReleasedBody): boolean {
    if (layer === 'screens') return release.kind === 'patterns' && release.body['kind'] === 'screen';
    if (layer === 'data') return release.kind === 'data';
    if (layer === 'assets') return release.kind === 'assets' && BLOCK_ASSET_TYPES.has(release.body['type']);
    return layer === 'logic' && release.kind === 'logic';
}

/**
 * The library's blocks of a layer from its newest releases, those `isLibrary` keeps: the library owner's for screens,
 * data and logic; every public owner's for assets, grouped by taxonomy root. Sorted by group, then by title
 */
export function libraryBlocks(layer: Exclude<LibraryLayer, 'themes'>, releases: readonly ReleasedBody[], isLibrary: (release: ReleasedBody) => boolean, fromOf: (release: ReleasedBody) => string): Block[] {
    const blocks: Block[] = [];
    for (const release of releases) {
        if (!fitsLayer(layer, release) || !isLibrary(release)) continue;
        const subject = release.name.split('.').slice(1, -1).map(wordsOf).join(' · ');
        const summary = textOf(release.body['summary']) || subject;
        const asset = layer === 'assets';
        const taxonomy = asset ? textOf(release.body['taxonomy']) : '';
        const group = asset ? (taxonomy.split('.')[0] ?? '') : (release.name.split('.')[0] ?? '');
        const purposes = [...stringsOf(release.body['purposes']), ...(asset ? [...stringsOf(release.body['tags']), taxonomy] : []), subject];
        blocks.push({ name: release.name, title: titleOf(layer, release), summary, purposes, icon: LAYER_ICONS[layer], group, ...(asset && { type: textOf(release.body['type']) }), from: fromOf(release) });
    }
    return blocks.sort((a, b) => a.group.localeCompare(b.group) || a.title.localeCompare(b.title));
}

/** The theme org's presets as blocks: a press makes the app a theme of its own from one */
export function themeBlocks(presets: readonly { readonly name: string; readonly summary: string }[]): Block[] {
    return presets.map((preset) => {
        const colon = preset.summary.indexOf(':');
        return {
            name: preset.name,
            title: colon < 0 ? wordsOf(preset.name) : preset.summary.slice(0, colon),
            summary: colon < 0 ? preset.summary : preset.summary.slice(colon + 1).trim(),
            purposes: [],
            icon: LAYER_ICONS.themes,
            group: 'theme'
        };
    });
}

/**
 * The node a placed asset is (docs/design/assets.md, "Resolution"): a shape or a prop by its name as a component; an
 * image as an image over its record's raster; a clip has no node of its own (a figure's rig plays it)
 */
export function assetNode(name: string, type: string): Record<string, unknown> | undefined {
    if (type === 'shape' || type === 'prop') return { component: name };
    if (type === 'image') return { component: 'image', '<-raster': `$.runtime.assets.${name}.records.image` };
    return undefined;
}

/** The name a library dataset is bound under, the one the library's screens read: `…sampleCashEntries` as `cashEntries` */
export function bindingOfSample(name: string): string {
    const last = name.slice(name.lastIndexOf('.') + 1).replace(/^sample(?=[A-Z])/, '');
    return last.charAt(0).toLowerCase() + last.slice(1);
}

/** A name the owner does not use yet: the wanted one, or it with -2, -3, … */
export function freeName(wanted: string, taken: (name: string) => boolean): string {
    let name = wanted;
    for (let index = 2; taken(name); index++) name = `${wanted}-${index}`;
    return name;
}

/** The most columns a table takes from a dataset's fields, and series a chart takes */
const MOST_COLUMNS = 6;
const MOST_SERIES = 3;
/** The field types a table column shows as they are, a chart plots and a chart's x axis takes */
const SHOWN_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'url', 'date', 'dateTime', 'code', 'quantity']);
const PLOTTED_TYPES = new Set(['number', 'integer', 'quantity']);
const AXIS_TYPES = new Set(['string', 'date', 'dateTime', 'code']);

/**
 * What a part that shows records and names no fields takes from the fields of the dataset dropped on it, by property:
 * a table a column for each field it can show, in the model's order; a chart its first text or date field as x and its
 * number fields as series. Empty for a component that names no fields, or a model with none that fit
 */
export function fieldsFill(component: string, fields: unknown): Record<string, unknown> {
    if (FIELDS_PROPERTY[component] === undefined || !isRecord(fields)) return {};
    const typed = Object.entries(fields).flatMap(([name, field]) => (isRecord(field) && typeof field['type'] === 'string' ? [{ name, type: field['type'], label: textOf(field['label']) || wordsOf(name) }] : []));
    if (component === 'table') {
        const shown = typed.filter((field) => SHOWN_TYPES.has(field.type)).slice(0, MOST_COLUMNS);
        return shown.length === 0 ? {} : { columns: Object.fromEntries(shown.map((field) => [field.name, { _title: field.label, field: field.name }])) };
    }
    const plotted = typed.filter((field) => PLOTTED_TYPES.has(field.type)).slice(0, MOST_SERIES);
    if (plotted.length === 0) return {};
    const axis = typed.find((field) => AXIS_TYPES.has(field.type));
    return { ...(axis === undefined ? {} : { x: axis.name }), series: Object.fromEntries(plotted.map((field) => [field.name, { field: field.name, _label: field.label }])) };
}
