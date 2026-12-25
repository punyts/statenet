import { namedFacets, resolveTheme } from '@punyts/stateui-app/core';
import type { FacetedTheme } from '@punyts/stateui-app/core';
import { themeTokensOf } from '../inspector/viewInfo.js';
import type { ThemeBody } from '../inspector/viewInfo.js';
import { themeOrgPresets } from '../../stateui/infrastructure/ThemeOrgPresets.js';

/** The token groups a layer card of the Theme view draws, by path or path prefix */
const CARD_PATHS = [
    'color.accent',
    'color.secondary',
    'color.tertiary',
    'color.neutral',
    'color.success',
    'color.info',
    'color.warning',
    'color.danger',
    'color.surface',
    'color.text',
    'color.border',
    'color.focus',
    'color.backdrop',
    'color.data.categorical',
    'font.family.sans',
    'text.display.size',
    'text.heading.size',
    'text.body.size',
    'text.caption.size',
    'radius.sm',
    'radius.md',
    'radius.lg',
    'elevation.raised.shadow',
    'elevation.overlay.shadow',
    'elevation.modal.shadow',
    'density.factor',
    'scale.space',
    'motion.duration',
    'motion.easing.standard',
    'material',
    'diagram.step',
    'diagram.decision',
    'diagram.event'
];

const drawn = (path: string): boolean => CARD_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}.`));

/**
 * One theme or facet as the Theme view's layers draw it: its name and title, its kind (`theme`, or the kind of facet),
 * whether it is the workspace's or the theme org's, the facets it names (a theme) or the themes that name it (a facet),
 * the apps that use it (a theme), the material names it sets (a material facet), and its values in light at the paths
 * the cards draw (a presentation's look properties as `presentation.<component>.<property>`), with references followed, and its colours and shadows in dark (`dark`, the colour and elevation paths only)
 */
export interface ThemeLayerPart {
    readonly name: string;
    readonly title: string;
    readonly summary: string;
    readonly kind: string;
    readonly source: 'workspace' | 'library';
    readonly facets: Readonly<Record<string, string>>;
    readonly namedBy: readonly string[];
    readonly usedBy: readonly string[];
    readonly materials: readonly string[];
    readonly values: Readonly<Record<string, unknown>>;
    readonly dark: Readonly<Record<string, unknown>>;
    /** A workspace theme's revision, which a change to it is made at */
    readonly revision?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The look properties a resolved presentation sets, as `presentation.<component>.<property>` (`shared` for one that
 * reaches every component), in its order; the narrow defaults are left out
 */
function presentationValues(presentation: unknown): Record<string, unknown> {
    if (!isRecord(presentation)) return {};
    const out: Record<string, unknown> = {};
    const add = (component: string, values: unknown): void => {
        if (isRecord(values)) for (const [property, value] of Object.entries(values)) out[`presentation.${component}.${property}`] = value;
    };
    add('shared', presentation['shared']);
    if (isRecord(presentation['components'])) for (const [component, values] of Object.entries(presentation['components'])) add(component, values);
    return out;
}

/** A part's values in light at the drawn paths, and its colours in dark, with the facets it names applied */
function lightValues(name: string, body: FacetedTheme, all: Readonly<Record<string, FacetedTheme>>): { values: Record<string, unknown>; dark: Record<string, unknown> } {
    const resolved = resolveTheme(name, body, all, '$');
    const { tokens } = themeTokensOf(body as unknown as ThemeBody, {}, resolved.theme as unknown as ThemeBody);
    const shown = tokens.filter((token) => drawn(token.path));
    return {
        values: { ...Object.fromEntries(shown.map((token) => [token.path, token.values['light']])), ...presentationValues((resolved.theme as { presentation?: unknown }).presentation) },
        dark: Object.fromEntries(shown.filter((token) => token.path.startsWith('color.') || token.path.startsWith('elevation.')).map((token) => [token.path, token.values['dark'] ?? token.values['light']]))
    };
}

/** The theme org's facets' values, read once: the org's seed does not change while the server runs */
let orgValues: Map<string, { values: Record<string, unknown>; dark: Record<string, unknown> }> | undefined;

/** A part's one-line summary, or empty */
const summaryOf = (body: FacetedTheme): string => { const summary = (body as { summary?: unknown }).summary; return typeof summary === 'string' ? summary : ''; };

/** The title of a facet: its summary up to the colon, else the last segment of its name */
function titleOf(name: string, summary: string): string {
    return summary.includes(':') ? summary.slice(0, summary.indexOf(':')) : name.slice(name.lastIndexOf('.') + 1);
}

/** The material names a material facet sets, in its order */
function materialsOf(body: FacetedTheme): string[] {
    const tokens = isRecord(body.tokens) ? body.tokens : {};
    return isRecord(tokens['material']) ? Object.keys(tokens['material']) : [];
}

/**
 * The parts of the Theme view's layers: the workspace's themes, then its facets and the theme org's facets (one the
 * workspace holds is the workspace's), each with the values its cards draw. `readers` are the apps that use each theme,
 * `revisions` each workspace theme's revision
 */
export function themeLayerParts(bodies: ReadonlyMap<string, FacetedTheme>, readers: ReadonlyMap<string, readonly string[]>, revisions: ReadonlyMap<string, number> = new Map()): ThemeLayerPart[] {
    const org = themeOrgPresets().facets();
    const all: Record<string, FacetedTheme> = { ...Object.fromEntries(org.map((facet) => [facet.name, facet.theme])), ...Object.fromEntries(bodies) };
    orgValues ??= new Map(org.map((facet) => [facet.name, lightValues(facet.name, facet.theme, all)]));
    const themes = [...bodies].filter(([, body]) => body.facet === undefined);
    const named = new Map<string, Record<string, string>>(themes.map(([name, body]) => [name, namedFacets(body)]));
    const namedBy = (facet: string): string[] => themes.filter(([name]) => Object.values(named.get(name) ?? {}).includes(facet)).map(([name]) => name);
    const parts: ThemeLayerPart[] = themes.map(([name, body]) => ({
        name,
        title: name,
        summary: summaryOf(body),
        kind: 'theme',
        source: 'workspace',
        facets: named.get(name) ?? {},
        namedBy: [],
        usedBy: readers.get(name) ?? [],
        materials: [],
        ...lightValues(name, body, all),
        ...(revisions.has(name) && { revision: revisions.get(name) })
    }));
    const facet = (name: string, body: FacetedTheme, source: 'workspace' | 'library', drawnValues: { values: Record<string, unknown>; dark: Record<string, unknown> }): ThemeLayerPart => {
        const summary = summaryOf(body);
        return { name, title: titleOf(name, summary), summary, kind: String(body.facet), source, facets: {}, namedBy: namedBy(name), usedBy: [], materials: materialsOf(body), ...drawnValues };
    };
    for (const [name, body] of bodies) if (body.facet !== undefined) parts.push(facet(name, body, 'workspace', lightValues(name, body, all)));
    for (const each of org) if (!bodies.has(each.name)) parts.push(facet(each.name, each.theme, 'library', orgValues.get(each.name) ?? { values: {}, dark: {} }));
    return parts;
}
