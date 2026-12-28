import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import type { ThemeOperation, ThemeReport } from '../../application/use-cases/WriteTheme.js';
import { MAX_OPERATIONS_PER_WRITE } from '../../domain/limits.js';
import { CREATES, WRITES, defineInput, fail, succeed, withGuides } from './toolKit.js';
import type { ParsedArguments, ToolOutcome, UiToolDefinition } from './toolKit.js';
import type { ThemePresetSummary } from '../../application/ports/ThemePresets.js';
import { FACET_KINDS, isFacetKind } from '@punyts/stateui-app/core';
import type { FacetKind } from '@punyts/stateui-app/core';

const FACET_WORDS = 'palette (palette, color; mode overlays), typography (font, text), spacing (scale, space, size, density), shape (radius, border, focus, icon and component radii), elevation (elevation; mode overlays), motion (motion; motion overlays), material (material: colour, roughness and metalness of 3D surfaces), diagram (diagram), presentation (no tokens: the defaults of the properties a theme sets, such as where field titles sit and how buttons are drawn; set-default writes them)';

/**
 * The presets, described once each: a summary that starts with the preset's own title drops it, and a closing phrase
 * three or more summaries share (the shadcn/ui family's "crisp borders and small radius") is said once for the group
 */
function describePresets(presets: readonly ThemePresetSummary[]): string {
    const summaries = presets.map((preset) => ({ name: preset.name, summary: preset.summary.replace(/^[^:]{1,40}: /, '') }));
    const tails = new Map<string, number>();
    for (const { summary } of summaries) {
        const tail = lastClause(summary);
        if (tail !== undefined) tails.set(tail, (tails.get(tail) ?? 0) + 1);
    }
    const shared = [...tails].filter(([, count]) => count >= 3).map(([tail]) => tail);
    const own = summaries.map(({ name, summary }) => {
        const tail = lastClause(summary);
        const body = tail !== undefined && shared.includes(tail) ? summary.slice(0, -(tail.length + 2)) : summary;
        return body === '' ? name : `${name} (${body})`;
    });
    const groups = shared.map((tail) => `${summaries.filter(({ summary }) => lastClause(summary) === tail).map(({ name }) => name).join(', ')}: ${tail}`);
    return [own.join('; '), ...groups].join('. ');
}

/** The text after a summary's last ", ", when it has one */
function lastClause(summary: string): string | undefined {
    const at = summary.lastIndexOf(', ');
    return at < 0 ? undefined : summary.slice(at + 2);
}

/** The input of ui_theme_create: `preset` is an enum of the theme org's themes, each described, when there are any */
function themeCreateInput(presets: readonly ThemePresetSummary[]) {
    const names = presets.map((preset) => preset.name);
    const described = describePresets(presets);
    return defineInput({
        name: { type: 'string', required: true, description: 'The new theme\'s name: a part name, such as "harbor" or "brand.harbor"' },
        from: { type: 'string', description: 'A theme of yours to copy (ui_list kind "themes"), with all its tokens and overlays' },
        preset: {
            type: 'string',
            ...(names.length > 0 && { enum: names }),
            description: names.length > 0 ? `A theme of the theme org to copy: ${described}. Choose by the character the plan gave the app (topic presentation), not the subject's usual colour: a plant shop need not be green, nor a bank blue. To follow a theme org theme's updates instead of copying it, link it with ui_version take from its address (themes.theme.universal.<subject>.<name>)` : 'A theme of the theme org to copy; this server has none'
        },
        facets: {
            type: 'json',
            description: `Facets by kind, to mix a theme from parts: { "palette": "...", "shape": "..." }, each a facet of yours or a theme org address (themes.theme.universal.<kind>.<name>, linked for you). Kinds and what each sets: ${FACET_WORDS}. ui_parts_search with library: true finds facets`
        }
    });
}

const THEME_ITEMS = {
    op: {
        type: 'string',
        required: true,
        enum: ['set', 'remove', 'add-overlay', 'remove-overlay', 'set-facet', 'remove-facet', 'set-default', 'remove-default'],
        description: 'set writes a token, remove takes one out (the default value applies again), add-overlay creates an empty overlay of a kind, remove-overlay deletes one with its tokens, set-facet names the facet of a kind the theme uses under its own tokens, remove-facet drops it, set-default sets the default of a themed property (ui_tokens_list themed lists them) for every component or one, remove-default drops it'
    },
    property: { type: 'string', description: 'set-default and remove-default: a themed property, such as "titlePosition" or "variant"' },
    component: { type: 'string', description: 'set-default and remove-default: the component the default is for; left out, every component that has the property' },
    narrow: { type: 'boolean', description: 'set-default and remove-default: the default while the app is narrower than a phone\'s width, over the others' },
    facet: { type: 'string', enum: [...FACET_KINDS], description: 'set-facet and remove-facet: the kind of facet' },
    name: { type: 'string', description: 'set-facet only: the facet, a theme of yours made with facet' },
    path: { type: 'string', description: 'set and remove: a token path from ui_tokens_list, such as "color.accent.base", or a component token from ui_component_get, such as "image.fill"' },
    value: { type: 'json', description: 'set and set-default: the value, such as "#204080" or "{palette.blue.600}" for a reference to another token' },
    overlay: { type: 'string', description: 'set and remove: the overlay to write in, else the base tokens. add-overlay and remove-overlay: the overlay name' },
    kind: { type: 'string', enum: ['mode', 'brand', 'motion'], description: 'add-overlay only: mode may set color and elevation, brand palette, font.family, radius and icon, motion motion' }
} as const;

const THEME_WRITE = defineInput({
    theme: { type: 'string', required: true, description: 'The theme name from ui_list (kind "themes")' },
    expectedRevision: { type: 'integer', minimum: 1, description: 'The theme revision you last read; when it has changed since, nothing is written. Leave it out to create the theme, starting with no tokens' },
    facet: { type: 'string', enum: [...FACET_KINDS], description: 'Creating only: make the theme a facet of this kind, a reusable part other themes name in their facets; it may set only its kind\'s groups (ui_theme_create facets lists them). A facet is never listed in an app\'s themes' },
    operations: {
        type: 'list',
        required: true,
        minItems: 1,
        maxItems: MAX_OPERATIONS_PER_WRITE,
        description: `The changes, applied in order as one checked write (at most ${MAX_OPERATIONS_PER_WRITE})`,
        items: THEME_ITEMS
    }
});

function invalidArgument(parsed: { argument: string; message: string }): ToolOutcome {
    return fail('invalid-argument', parsed.message, { argument: parsed.argument });
}

function misplaced(index: number, name: string, message: string): ToolOutcome {
    return fail('invalid-argument', `operations[${index}].${name} ${message}`, { argument: `operations[${index}].${name}` });
}

type ThemeItem = ParsedArguments<typeof THEME_ITEMS>;

/** One parsed item as a theme operation, or the argument error for a field the operation lacks or does not take */
function toOperation(item: ThemeItem, index: number): ThemeOperation | ToolOutcome {
    const forbid = (names: readonly (keyof ThemeItem)[]): ToolOutcome | undefined => {
        const extra = names.find((name) => item[name] !== undefined);
        return extra === undefined ? undefined : misplaced(index, extra, `is not allowed for ${item.op}`);
    };
    const need = (name: keyof ThemeItem): ToolOutcome | undefined => (item[name] === undefined ? misplaced(index, name, `is required for ${item.op}`) : undefined);
    const overlay = item.overlay === undefined ? {} : { overlay: item.overlay };
    switch (item.op) {
        case 'set':
            return need('path') ?? need('value') ?? forbid(['kind', 'facet', 'name', 'property', 'component', 'narrow']) ?? { op: 'set', path: item.path!, value: item.value!, ...overlay };
        case 'remove':
            return need('path') ?? forbid(['value', 'kind', 'facet', 'name']) ?? { op: 'remove', path: item.path!, ...overlay };
        case 'add-overlay':
            return need('overlay') ?? need('kind') ?? forbid(['path', 'value', 'facet', 'name']) ?? { op: 'add-overlay', overlay: item.overlay!, kind: item.kind! };
        case 'set-facet':
            return need('facet') ?? need('name') ?? forbid(['path', 'value', 'kind', 'overlay']) ?? { op: 'set-facet', facet: item.facet as FacetKind, name: item.name! };
        case 'remove-facet':
            return need('facet') ?? forbid(['path', 'value', 'kind', 'overlay', 'name']) ?? { op: 'remove-facet', facet: item.facet as FacetKind };
        case 'set-default':
        case 'remove-default': {
            const where = { ...(item.component !== undefined && { component: item.component }), ...(item.narrow === true && { narrow: true }) };
            if (item.op === 'set-default') return need('property') ?? need('value') ?? forbid(['path', 'kind', 'facet', 'name', 'overlay']) ?? { op: 'set-default', property: item.property!, value: item.value!, ...where };
            return need('property') ?? forbid(['path', 'value', 'kind', 'facet', 'name', 'overlay']) ?? { op: 'remove-default', property: item.property!, ...where };
        }
        default:
            return need('overlay') ?? forbid(['path', 'value', 'kind', 'facet', 'name']) ?? { op: 'remove-overlay', overlay: item.overlay! };
    }
}

function reportBody(name: string, report: ThemeReport): Record<string, unknown> {
    return {
        theme: name,
        revision: report.revision,
        warnings: withGuides(report.warnings),
        ...(report.moreApps > 0 && { moreApps: report.moreApps }),
        contrast: contrastSummary(report.contrast),
        reaches: report.reaches,
        ...(report.shadowed.length > 0 && { shadowed: report.shadowed })
    };
}

/**
 * The contrast of a theme as a result carries it: the count of pairs checked, the modes, and only the pairs that do
 * not pass AA. The whole table ran to thousands of characters a call, nearly all of them passing pairs
 */
function contrastSummary(pairs: ThemeReport['contrast']): Record<string, unknown> {
    const failing = pairs.filter((pair) => !('passesAA' in pair) || pair.passesAA !== true);
    return { checked: pairs.length, modes: [...new Set(pairs.map((pair) => pair.mode))], failing };
}

const REPORT_TEXT =
    'contrast { checked, modes, failing }: the count of text tokens checked on their surfaces per mode, and those under WCAG AA 4.5 ({ mode, text, surface, ratio, passesAA }; ratio "unresolved" when a side is not an opaque colour); reaches: per written token, the components whose own tokens (ui_component_get) refer to it, directly or through a semantic token (none for a token styles read directly, such as color.text.base); warnings: the apps using the theme that now have errors; shadowed (only when some): base tokens just written that the theme\'s own overlay, such as light, also sets, so they do not show: write them with that overlay';

/** `ui_theme_create` and `ui_theme_write`, when the server has parts */
export function createThemeTools(useCases: Pick<UiBuilderUseCases, 'createTheme' | 'writeTheme'>, presets: readonly ThemePresetSummary[] = []): readonly UiToolDefinition[] {
    const { createTheme, writeTheme } = useCases;
    if (createTheme === undefined || writeTheme === undefined) return [];
    const THEME_CREATE = themeCreateInput(presets);
    const presetNames = presets.map((preset) => preset.name);
    return [
        {
            name: 'ui_theme_create',
            description: `Build time: create a theme as a copy of one of yours (from) or of a theme org theme (preset), or mix one from facets by kind (facets); give exactly one. The copy has its own id and starts at revision 1; change it with ui_theme_write, and an app uses it by naming it in its themes. Returns { theme, revision, warnings, contrast, reaches, overlays }: contrast, reaches and warnings as ui_theme_write gives them; overlays names the overlays the copy already has, with their kind (a preset's dark mode), which ui_theme_write changes rather than adds.`,
            inputSchema: THEME_CREATE.schema,
            annotations: CREATES,
            run: async (args) => {
                const parsed = THEME_CREATE.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { name, from, preset, facets } = parsed.value;
                const given = [from, preset, facets].filter((value) => value !== undefined).length;
                if (given !== 1) return fail('invalid-argument', 'Give exactly one of from, preset and facets', { argument: from === undefined ? 'from' : 'preset' });
                let mixed: Partial<Record<FacetKind, string>> | undefined;
                if (facets !== undefined) {
                    const entries = typeof facets === 'object' && facets !== null && !Array.isArray(facets) ? Object.entries(facets) : [];
                    if (entries.length === 0 || entries.some(([kind, value]) => !isFacetKind(kind) || typeof value !== 'string')) {
                        return fail('invalid-argument', `facets must map facet kinds (${FACET_KINDS.join(', ')}) to facet names or theme org addresses`, { argument: 'facets' });
                    }
                    mixed = Object.fromEntries(entries) as Partial<Record<FacetKind, string>>;
                }
                const result = await createTheme.execute(mixed !== undefined ? { name, facets: mixed } : from !== undefined ? { name, from } : { name, preset: preset! });
                switch (result.kind) {
                    case 'created':
                        return succeed({ ...reportBody(name, result), overlays: result.overlays });
                    case 'invalid-name':
                        return fail('invalid-name', result.reason, { argument: 'name' });
                    case 'duplicate-name':
                        return fail('duplicate-name', `A theme named "${name}" already exists; pick another name or change it with ui_theme_write`, { argument: 'name' });
                    case 'not-found':
                        if (from !== undefined && presetNames.includes(from)) {
                            return fail('not-found', `No theme of yours is named "${from}"; "${from}" is a preset: give it as preset, not from`, { argument: 'from', preset: from });
                        }
                        return fail('not-found', `No theme named "${from}"${result.nearest.length > 0 ? `; nearest: ${result.nearest.join(', ')}` : '; ui_list lists the themes'}`, {
                            argument: 'from',
                            nearest: result.nearest
                        });
                    case 'unknown-preset':
                        return fail('invalid-argument', `No such preset: "${result.preset}"; ${presetNames.length > 0 ? `use one of: ${presetNames.join(', ')}` : 'this server has none'}`, {
                            argument: 'preset',
                            allowed: presetNames
                        });
                    case 'facet-not-taken':
                        return fail('not-found', `The ${result.facet} facet could not be linked: ${result.reason}`, { argument: `facets.${result.facet}` });
                    case 'invalid':
                        return fail('invalid-theme', 'The theme has blocking errors; nothing was written', { errors: result.errors });
                }
            }
        },
        {
            name: 'ui_theme_write',
            description: `Build time: change a theme token by token, with up to ${MAX_OPERATIONS_PER_WRITE} operations applied in order: set or remove a token at the base or in one overlay (overlay), add an overlay with its kind or remove one, name a facet of a kind or drop it. Token names come from ui_tokens_list and component token names from ui_component_get; never guess one. Each overlay kind may touch only its groups (mode: color, elevation; brand: palette, font.family, radius, icon; motion: motion). The theme is checked on its own and written as one change, or not at all; then every app that uses it is checked. Pass expectedRevision; leave it out to create a theme from no tokens (ui_theme_create copies one instead). Returns { theme, revision, created, warnings, contrast, reaches }. ${REPORT_TEXT}.`,
            inputSchema: THEME_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = THEME_WRITE.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { theme, expectedRevision, facet } = parsed.value;
                const operations: ThemeOperation[] = [];
                for (const [index, item] of parsed.value.operations.entries()) {
                    const converted = toOperation(item, index);
                    if (!('op' in converted)) return converted;
                    operations.push(converted);
                }
                const result = await writeTheme.execute({ theme, ...(expectedRevision !== undefined && { expectedRevision }), ...(facet !== undefined && { facet: facet as FacetKind }), operations });
                switch (result.kind) {
                    case 'written':
                        return succeed({ ...reportBody(theme, result), created: result.created });
                    case 'invalid-name':
                        return fail('invalid-name', result.reason, { argument: 'theme' });
                    case 'not-found':
                        return fail('not-found', `No theme named "${theme}"${result.nearest.length > 0 ? `; nearest: ${result.nearest.join(', ')}` : '; leave expectedRevision out to create it'}`, {
                            argument: 'theme',
                            nearest: result.nearest
                        });
                    case 'conflict':
                        return fail('conflict', `The theme is at revision ${result.currentRevision}, not the revision expected. Read it again with ui_get; nothing was written`, {
                            currentRevision: result.currentRevision
                        });
                    case 'invalid-operation':
                        return fail('invalid-operation', `Operation ${result.index} could not be applied: ${result.error.message}`, { index: result.index, errors: [result.error] });
                    case 'invalid':
                        return fail('invalid-theme', 'The theme would have blocking errors; nothing was written. Each error names its path', { errors: result.errors });
                }
            }
        }
    ];
}
