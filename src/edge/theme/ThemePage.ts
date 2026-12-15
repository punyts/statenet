import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import { FACET_KINDS } from '@punyts/stateui-app/core';
import type { FacetKind } from '@punyts/stateui-app/core';

/** The facet kinds the Theme page picks: every kind but material, which restyles 3D scenes and is set with ui_theme_write */
export const PAGE_FACET_KINDS: readonly FacetKind[] = FACET_KINDS.filter((kind) => kind !== 'material');
import { DEFAULT_PRESET, themeOrgPresets } from '../../stateui/infrastructure/ThemeOrgPresets.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the Theme view's page, in every workspace that has it */
export const THEME_APP = 'magnetic-theme';

/** The modes the page shows a column and a specimen for: the modes every theme has */
export const THEME_MODES = ['light', 'dark', 'contrast'] as const;

/** A theme org theme a new theme starts from: its preset name, as `ui_theme_create` takes it, and its title */
export interface ThemePresetChoice {
    readonly name: string;
    /** The theme's own name, a proper noun in every language: its summary up to the colon (`Rosé Pine`) */
    readonly title: string;
}

/** The preset a new theme starts from when none is chosen */
export const THEME_DEFAULT_PRESET = DEFAULT_PRESET;

/** The theme org's themes a new theme starts from, in the org's order */
export function themePresetChoices(): readonly ThemePresetChoice[] {
    return themeOrgPresets()
        .presets()
        .map(({ name, summary }) => ({ name, title: summary.includes(':') ? summary.slice(0, summary.indexOf(':')) : name }));
}

/** A theme org facet a theme may name (docs/design/theme-facets.md): its part name, its address and its kind */
export interface ThemeFacetChoice {
    readonly name: string;
    readonly address: string;
    readonly kind: string;
    /** Its title: the summary up to the colon, or the last segment of its name */
    readonly title: string;
}

/** The theme org's facets, by kind and then name. A facet taken from a preset (`universal.shape.nightOwl`) is titled as its preset is */
export function themeFacetChoices(): readonly ThemeFacetChoice[] {
    const presets = new Map(themePresetChoices().map((preset) => [preset.name, preset.title]));
    return themeOrgPresets()
        .facets()
        .map(({ name, address, kind, summary }) => {
            const last = name.slice(name.lastIndexOf('.') + 1);
            return { name, address, kind, title: summary.includes(':') ? summary.slice(0, summary.indexOf(':')) : presets.get(last) ?? last };
        });
}

/**
 * What the page script hears of the Theme view (src/http/raised.ts): a token's value cell sends its row with the new
 * value in the field of its column, and the preset and the new theme's name are kept as they change, for Create and Clone
 */
export const THEME_HEARING: Hearing = {
    'back.press': { name: 'back' },
    'choose.change': { name: 'choose' },
    'makeDefault.press': { name: 'default' },
    'clone.press': { name: 'clone' },
    'cloneShared.press': { name: 'clone' },
    'remove.press': { name: 'remove' },
    'add.change': { name: 'add' },
    'newName.change': { keep: '$.data.theme.newName' },
    'preset.change': { keep: '$.data.theme.preset' },
    'create.press': { name: 'create', from: '$.data.theme.preset' },
    'editAll.press': { name: 'editAll' },
    'refused.close': { name: 'dismiss' },
    ...Object.fromEntries(PAGE_FACET_KINDS.map((kind) => [`${kind}Facet.change`, { name: `${kind}Facet` }])),
    ...Object.fromEntries(['all', ...THEME_MODES].map((column) => [`${column}Value.change`, { name: 'token', from: 'row', merge: column }]))
};

/** The Theme view's contract with `views.ts` */
export const THEME: PageContract = contractOf(THEME_APP, 'Theme', hearingIds(THEME_HEARING));
