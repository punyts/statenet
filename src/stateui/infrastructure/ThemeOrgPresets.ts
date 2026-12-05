import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JsonObject, ThemePart } from '@punyts/stateui-app/core';
import { SEED_OWNERS, seedDirOf } from '../../seed.js';
import { THEMES_ADDRESS_OWNER } from '../application/LibraryReleases.js';
import type { ThemePresetEntry, ThemePresets, ThemePresetSummary } from '../application/ports/ThemePresets.js';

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
 * of the theme's name, which is unique in the org
 */
export class ThemeOrgPresets implements ThemePresets {
    private readonly byName: ReadonlyMap<string, ThemePresetEntry>;

    constructor(entries: readonly ThemePresetEntry[]) {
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
        const entries: ThemePresetEntry[] = [];
        for (const file of files) {
            const partName = file.slice(0, -'.json'.length);
            const state: unknown = JSON.parse(readFileSync(join(folder, file), 'utf8'));
            if (!isObject(state) || !isObject(state['tokens'])) continue;
            const summary = typeof state['summary'] === 'string' ? state['summary'] : '';
            const overlays = isObject(state['overlays']) ? (state['overlays'] as unknown as ThemePart['overlays']) : undefined;
            const name = partName.split('.').at(-1) as string;
            entries.push({ name, address: `${THEMES_ADDRESS_OWNER}.theme.${partName}`, summary, tokens: state['tokens'], ...(overlays !== undefined && { overlays }) });
        }
        const rank = (entry: ThemePresetEntry): number => {
            if (entry.name === DEFAULT_PRESET) return -1;
            const subject = entry.address.split('.')[3] ?? '';
            const at = SUBJECT_ORDER.indexOf(subject);
            return at === -1 ? SUBJECT_ORDER.length : at;
        };
        entries.sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        return new ThemeOrgPresets(entries);
    }

    preset(name: string): ThemePresetEntry | undefined {
        return this.byName.get(name);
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
