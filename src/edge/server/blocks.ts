import type { ReleasedBody } from '../../stateui/domain/releasedBody.js';

/**
 * The layers of blocks the editor's Blocks modal offers, in its order (docs/design/magnetic-editor-blocks.md): the
 * components come from the component catalog, the rest from the library's releases (the theme org's presets for themes)
 */
export const BLOCK_LAYERS = ['components', 'screens', 'themes', 'data', 'logic'] as const;
export type BlockLayer = (typeof BLOCK_LAYERS)[number];

/** The layers whose blocks the server lists from the library: the components are the catalog's */
export const LIBRARY_LAYERS = ['screens', 'themes', 'data', 'logic'] as const;
export type LibraryLayer = (typeof LIBRARY_LAYERS)[number];

export const isLibraryLayer = (value: unknown): value is LibraryLayer => typeof value === 'string' && (LIBRARY_LAYERS as readonly string[]).includes(value);

/** The icon a library block shows: one per layer, since a part names no icon of its own */
export const LAYER_ICONS: Readonly<Record<LibraryLayer, string>> = { screens: 'layout-dashboard', themes: 'palette', data: 'database', logic: 'git-branch' };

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
    /** The chip it is found under: the first segment of its name (`business`, `science`), or a theme's facet-free `theme` */
    readonly group: string;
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
    return layer === 'logic' && release.kind === 'logic';
}

/**
 * The library's blocks of a layer from its newest releases: those of the library owner only, so an images org dataset
 * or a shape is left out. Sorted by group, then by title
 */
export function libraryBlocks(layer: Exclude<LibraryLayer, 'themes'>, releases: readonly ReleasedBody[], isLibrary: (release: ReleasedBody) => boolean, fromOf: (release: ReleasedBody) => string): Block[] {
    const blocks: Block[] = [];
    for (const release of releases) {
        if (!fitsLayer(layer, release) || !isLibrary(release)) continue;
        const subject = release.name.split('.').slice(1, -1).map(wordsOf).join(' · ');
        const summary = textOf(release.body['summary']) || subject;
        blocks.push({ name: release.name, title: titleOf(layer, release), summary, purposes: [...stringsOf(release.body['purposes']), subject], icon: LAYER_ICONS[layer], group: release.name.split('.')[0] ?? '', from: fromOf(release) });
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
