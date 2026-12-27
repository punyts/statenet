import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveTheme } from '@punyts/stateui-app/core';
import type { FacetedTheme, JsonObject, ThemePart } from '@punyts/stateui-app/core';
import { SEED_OWNERS, seedDirOf } from '../../seed.js';
import { THEMES_ADDRESS_OWNER } from '../application/LibraryReleases.js';
import type { ThemeFacetSummary, ThemePresetEntry, ThemePresets, ThemePresetSummary } from '../application/ports/ThemePresets.js';

/** The preset listed first, which a new theme starts from when none is chosen: the neutral one */
export const DEFAULT_PRESET = 'zinc';

/** The theme org's subjects in the order presets are listed after the default */
const SUBJECT_ORDER = ['platform', 'shadcn', 'editor'];

function isObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The theme org's themes as presets, read once from its seed (`seed/5/theme/<name>.json`): a seed owner always holds its
 * seed, so the seed is what the org has, whether or not this server installed it. A preset's name is the last segment
 * of the theme's name, which is unique in the org. A preset is its theme with its facets applied, so a copy has every
 * token, and the address of its presentation facet, which a copy links; the org's facets are no presets
 */
export class ThemeOrgPresets implements ThemePresets {
    private readonly byName: ReadonlyMap<string, ThemePresetEntry>;

    constructor(
        entries: readonly ThemePresetEntry[],
        private readonly facetList: readonly ThemeFacetSummary[] = []
    ) {
        this.byName = new Map(entries.map((entry) => [entry.name, entry]));
    }

    /** The presets of the theme org's seed folder (`seedDirOf("5")` by default) */
    static fromSeed(dir: string = seedDirOf(SEED_OWNERS.themes)): ThemeOrgPresets {
        const folder = join(dir, 'theme');
        let files: string[];
        try {
            files = readdirSync(folder).filter((file) => file.endsWith('.json'));
        } catch {
            return new ThemeOrgPresets([]);
        }
        const states = new Map<string, JsonObject>();
        for (const file of files) {
            const state: unknown = JSON.parse(readFileSync(join(folder, file), 'utf8'));
            if (isObject(state) && isObject(state['tokens'])) states.set(file.slice(0, -'.json'.length), state);
        }
        const byPart = Object.fromEntries(states) as Record<string, FacetedTheme>;
        const entries: ThemePresetEntry[] = [];
        const facets: ThemeFacetSummary[] = [];
        for (const [partName, state] of states) {
            if (typeof state['facet'] === 'string') {
                const summary = typeof state['summary'] === 'string' ? state['summary'] : '';
                facets.push({ name: partName, address: `${THEMES_ADDRESS_OWNER}.theme.${partName}`, kind: state['facet'], summary, theme: state as FacetedTheme });
                continue;
            }
            const summary = typeof state['summary'] === 'string' ? state['summary'] : '';
            const theme = resolveTheme(partName, state as FacetedTheme, byPart, '$').theme;
            const overlays = theme.overlays as ThemePart['overlays'] | undefined;
            const name = partName.split('.').at(-1) as string;
            const named = isObject(state['facets']) ? state['facets']['presentation'] : undefined;
            const presentation = typeof named === 'string' ? `${THEMES_ADDRESS_OWNER}.theme.${named}` : undefined;
            entries.push({ name, address: `${THEMES_ADDRESS_OWNER}.theme.${partName}`, summary, tokens: theme.tokens, ...(overlays !== undefined && { overlays }), ...(presentation !== undefined && { presentation }) });
        }
        const rank = (entry: ThemePresetEntry): number => {
            if (entry.name === DEFAULT_PRESET) return -1;
            const subject = entry.address.split('.')[3] ?? '';
            const at = SUBJECT_ORDER.indexOf(subject);
            return at === -1 ? SUBJECT_ORDER.length : at;
        };
        entries.sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        facets.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        return new ThemeOrgPresets(entries, facets);
    }

    preset(name: string): ThemePresetEntry | undefined {
        return this.byName.get(name);
    }

    facets(): readonly ThemeFacetSummary[] {
        return this.facetList;
    }

    presets(): readonly ThemePresetSummary[] {
        return [...this.byName.values()].map(({ name, summary, address }) => ({ name, summary, address }));
    }
}

let shared: ThemeOrgPresets | undefined;

/** The theme org's presets from this package's seed, read on first use */
export function themeOrgPresets(): ThemeOrgPresets {
    shared ??= ThemeOrgPresets.fromSeed();
    return shared;
}
