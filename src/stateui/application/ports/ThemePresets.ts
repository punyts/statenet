import type { FacetedTheme, ThemePart } from '@punyts/stateui-app/core';

/**
 * A theme of the theme org (owner 5) as a preset to start from: its short name (the last segment of its part name,
 * `material`), its dotted address to link it by, its one-line summary, and its base tokens and overlays
 */
export interface ThemePresetEntry extends ThemePart {
    readonly name: string;
    /** The theme org's address, `themes.theme.<scope>.<subject>.<name>`, which `ui_version` take links or copies */
    readonly address: string;
    /** What the theme looks like, for the tool text; not copied into the theme */
    readonly summary: string;
    /** The address of the presentation facet the theme names, which a copy links and names as its own presentation */
    readonly presentation?: string;
}

/** A preset as the tool text names it */
export interface ThemePresetSummary {
    readonly name: string;
    readonly summary: string;
    readonly address: string;
}

/** A facet of the theme org (docs/design/theme-facets.md): its part name, its address to link it by, its kind and summary */
export interface ThemeFacetSummary {
    readonly name: string;
    readonly address: string;
    readonly kind: string;
    readonly summary: string;
    /** Its body: the tokens and mode overlays it sets */
    readonly theme: FacetedTheme;
}

/** The theme org's themes as presets (docs/design/shared-themes.md), in the org's order, and its facets */
export interface ThemePresets {
    preset(name: string): ThemePresetEntry | undefined;
    presets(): readonly ThemePresetSummary[];
    /** The org's facets by kind and then name */
    facets(): readonly ThemeFacetSummary[];
}
