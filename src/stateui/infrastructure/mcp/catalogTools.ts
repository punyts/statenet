import { ANY_ARCHETYPE, ARCHETYPES, ASSET_TYPES } from '@punyts/stateui-app/core';
import type { AssetType } from '@punyts/stateui-app/core';
import type { ArchetypeScope } from '@punyts/stateui-app/core';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import { DEFAULT_ASSET_LIMIT, MAX_ASSET_LIMIT } from '../../application/use-cases/SearchAssets.js';
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT } from '../StateUiComponentCatalog.js';
import { ARCHETYPE_SEARCH_TEXT, READ_ONLY, defineInput, fail, succeed } from './toolKit.js';
import type { UiToolDefinition } from './toolKit.js';
import type { MatchedArrangements } from './matchedArrangements.js';

const COMPONENTS_SEARCH = defineInput({
    need: { type: 'string', required: true, allowEmpty: true, description: 'What the component is for, in plain words, such as "pick a date range" or "show totals by month"' },
    category: { type: 'string', description: 'Only components of this category (the index in the server instructions lists them)' },
    tier: { type: 'string', description: 'Only components of this tier: root (draws itself), composed (a ready-made tree of other components) or shape (a mark a chart or diagram draws, such as a bar or a node)' },
    archetype: { type: 'string', enum: [...ARCHETYPES, ANY_ARCHETYPE], description: ARCHETYPE_SEARCH_TEXT },
    limit: { type: 'integer', minimum: 1, description: `How many results (default ${DEFAULT_SEARCH_LIMIT}, at most ${MAX_SEARCH_LIMIT})` }
});

const PATTERNS_SEARCH = defineInput({
    need: { type: 'string', required: true, description: 'What the screen is for, in plain words, such as "online store product page" or "sign in"' },
    archetype: { type: 'string', enum: [...ARCHETYPES, ANY_ARCHETYPE], description: ARCHETYPE_SEARCH_TEXT },
    limit: { type: 'integer', minimum: 1, description: `How many results (default ${DEFAULT_SEARCH_LIMIT}, at most ${MAX_SEARCH_LIMIT})` }
});

const COMPONENT_GET = defineInput({
    name: { type: 'string', required: true, description: 'The component name from ui_components_search, such as "button"' }
});

const ASSETS_SEARCH = defineInput({
    query: { type: 'string', description: 'What the asset is, in plain words ("arrow left", "a BPMN user task", "oak wood texture"); absent lists by name and counts the assets by taxonomy code' },
    type: { type: 'string', enum: [...ASSET_TYPES], description: 'Only assets of this type: icon, shape (2D), prop (3D figure or prop), image or clip (animation clips)' },
    taxonomy: { type: 'string', description: 'Only assets at this taxonomy code or below it, such as "diagrams.bpmn" or "ui.arrows"' },
    set: { type: 'string', description: 'Only the assets of this set (a bundle of assets, yours or an org\'s), such as "tabler.arrows" or "universal.bpmn.bundle"' },
    from: { type: 'string', enum: ['own', 'library'], description: 'own: only your assets (yours and the ones you linked); library: only the orgs\'; absent: both, yours first' },
    limit: { type: 'integer', minimum: 1, maximum: MAX_ASSET_LIMIT, description: `How many to return (default ${DEFAULT_ASSET_LIMIT})` }
});

const TOKENS_LIST = defineInput({
    group: { type: 'string', description: 'Only tokens of this top-level group, such as "color", "space", "radius" or "motion"; an unknown group answers with the groups that exist' },
    query: { type: 'string', description: 'Words that must each appear in the token path or description' },
    includeOverlays: { type: 'boolean', description: 'true: also list the shipped theme overlays by kind with the token groups each kind may touch' },
    includeThemed: { type: 'boolean', description: 'true: also list the properties a theme sets with ui_theme_write set-default (themed): each with the values a theme may give, the values only a node may choose (nodeOnly), and its components; one default without a component reaches every component that has the property' }
});

/**
 * The catalog tools: discover the components, assets and theme tokens an application can use. A pattern search notes
 * the arrangements it matched in `matched`, which the create tools follow
 */
export function createCatalogTools(
    useCases: Pick<UiBuilderUseCases, 'searchComponents' | 'searchPatterns' | 'getComponent' | 'searchAssets' | 'listTokens'>,
    matched: MatchedArrangements
): readonly UiToolDefinition[] {
    return [
        {
            name: 'ui_components_search',
            description:
                'Find the components for a need, described in plain words ("pick a date range", "step through checkout"), library and owner (ui_composed_write) components, best first: name, category, tier, source (library or owner), summary, the purpose phrases that matched and an example node. Search once per part of your plan; ui_component_get gives the full shape of the one you choose. The result is never empty: weak: true means nothing fitted well, and a need that matches nothing returns the category index and the components of the nearest category. On a server with embeddings, byMeaning: true marks a component found by what the need means rather than by its words.',
            inputSchema: COMPONENTS_SEARCH.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = COMPONENTS_SEARCH.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { need, category, tier, limit, archetype } = parsed.value;
                const outcome = await useCases.searchComponents.execute({
                    need,
                    ...(archetype !== undefined && { archetype: archetype as ArchetypeScope }),
                    ...(category !== undefined && { category }),
                    ...(tier !== undefined && { tier }),
                    ...(limit !== undefined && { limit })
                });
                if (outcome.kind === 'invalid-argument') {
                    return fail('invalid-argument', `Unknown ${outcome.argument}; use one of: ${outcome.allowed.join(', ')}`, { argument: outcome.argument, allowed: outcome.allowed });
                }
                return succeed(outcome.result);
            }
        },
        {
            name: 'ui_patterns_search',
            description:
                'Find a ready screen for a need, described in plain words ("online store product page", "sign in"), your own patterns (ui_pattern_write) and the library ones, best first: name, kind, from (the address and version of a library pattern; absent for your own), summary, the purpose phrases that matched, its slots (where your content goes), its params (a title and the dataset paths, with defaults), the components it uses and its arrangements (name to summary: the layouts it offers, the first by default; arrangement names the one the need matched, which a create of the pattern without an arrangement then takes). Start a screen from the one that fits (ui_app_create home or ui_screen_create pattern, and arrangement to choose another layout than the one matched), then fill its slots. Shell screens (universal.screen.bottomTabs, feed, homeTiles, threePane, canvasWorkspace, chatFirst, lanes, magazine, controlRoom, splitHero, stepByStep, topNavigation, sideNavigation, marketing) bring the frame of a screen, its header and menu: search by what the app is for and where it is used. A hit with frame (bottomTabs, feed, topNavigation, sideNavigation, marketing) goes in ui_app_create frame, around every screen, and each screen\'s own pattern goes in its content. The result is never empty: weak: true means nothing fitted well, and a need that matches nothing lists the patterns. On a server with embeddings, byMeaning: true marks a pattern found by what the need means rather than by its words.',
            inputSchema: PATTERNS_SEARCH.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = PATTERNS_SEARCH.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { need, archetype, limit } = parsed.value;
                if (need.trim() === '') return fail('invalid-argument', 'need must say what the screen is for', { argument: 'need' });
                const outcome = await useCases.searchPatterns.execute({ need, ...(archetype !== undefined && { archetype: archetype as ArchetypeScope }), ...(limit !== undefined && { limit }) });
                if (outcome.kind === 'invalid-argument') {
                    return fail('invalid-argument', `Unknown ${outcome.argument}; use one of: ${outcome.allowed.join(', ')}`, { argument: outcome.argument, allowed: outcome.allowed });
                }
                matched.note(outcome.result);
                return succeed(outcome.result);
            }
        },
        {
            name: 'ui_component_get',
            description:
                'Get what you need to use one component. Its properties, which set behaviour (wrapping, overflow, truncate, named widths): type, description, and default, allowed values, validators and required where they apply; runtime: true is a value the component sets as the app runs, kind: "content" a translatable text, appliesWhen the values of other properties under which it is read (set it only then), writtenOn the events that write it (a drawer\'s open on open and close), written: true a value to link, never set. Then shared and layout settings, slots, events, commands, tokens (what its look reads: sizes, colours, spacing, with type and default, such as image.fill; set them in a node "theme" for that node and its subtree), an example node and its languages. A composed component, the library\'s or one of yours, gives its tree and the paths it exposes instead of properties. An unknown name returns the nearest names.',
            inputSchema: COMPONENT_GET.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = COMPONENT_GET.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const result = await useCases.getComponent.execute(parsed.value.name);
                if (result.kind === 'found') return succeed(result.component);
                return fail('unknown-component', `No component named "${result.name}"`, { name: result.name, nearest: result.nearest });
            }
        },
        {
            name: 'ui_assets_search',
            description:
                "Search the assets an app may use: icons, 2D shapes, 3D props and figures, images and animation clips, yours (ui_assets_write, or linked from a set you took) first, then the orgs' (the icons, universal and images orgs). Narrow by type, taxonomy code and set. Returns { hits: [{ name, type, taxonomy, title?, summary?, source (own, linked or library), from? }], total, more, taxonomy? } best first; with no query, by name with the count at each taxonomy code. An icon is named by its name (icon: \"chat\"), wherever it comes from; a library shape, prop, image or clip is taken first with ui_version take from its from (link it to follow its updates), then a shape or prop is a node's component and an image or clip is read at $.runtime.assets.<name>. Icon names in an application must come from this search.",
            inputSchema: ASSETS_SEARCH.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = ASSETS_SEARCH.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { query, type, taxonomy, set, from, limit } = parsed.value;
                const outcome = await useCases.searchAssets.execute({
                    ...(query !== undefined && { query }),
                    ...(type !== undefined && { type: type as AssetType }),
                    ...(taxonomy !== undefined && { taxonomy }),
                    ...(set !== undefined && { set }),
                    ...(from !== undefined && { from: from as 'own' | 'library' }),
                    ...(limit !== undefined && { limit })
                });
                if (outcome.kind === 'invalid') return fail('invalid-argument', outcome.reason, {});
                return succeed(outcome.result);
            }
        },
        {
            name: 'ui_tokens_list',
            description:
                'List the theme tokens a "theme" override may set, with type, default value, a one-line description and the kind of facet that sets it (facet), filtered by group or words, and optionally the shipped theme overlays by kind (mode, brand, motion). With neither group nor words it lists only the token names, by group ({ count, names }): ask for a group or words for the detail Token names for theme overrides and overlay names for theme switches come from this tool; component token names come from ui_component_get. Values are checked when the document is written.',
            inputSchema: TOKENS_LIST.schema,
            annotations: READ_ONLY,
            run: (args) => {
                const parsed = TOKENS_LIST.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const result = useCases.listTokens.execute({
                    ...(parsed.value.group !== undefined && { group: parsed.value.group }),
                    ...(parsed.value.query !== undefined && { query: parsed.value.query }),
                    ...(parsed.value.includeOverlays !== undefined && { includeOverlays: parsed.value.includeOverlays }),
                    ...(parsed.value.includeThemed !== undefined && { includeThemed: parsed.value.includeThemed })
                });
                if (result.kind === 'unknown-group') {
                    return fail('unknown-group', `No token group named "${result.group}"; the groups are ${result.groups.join(', ')}`, {
                        group: result.group,
                        groups: result.groups
                    });
                }
                // With no group or words: every token name, by group, without the detail, so one call shows them all
                if (parsed.value.group === undefined && parsed.value.query === undefined) {
                    const names: Record<string, string[]> = {};
                    for (const token of result.tokens) (names[token.group] ??= []).push(token.path);
                    return succeed({ count: result.tokens.length, names, ...(result.overlays !== undefined && { overlays: result.overlays }), ...(result.themed !== undefined && { themed: result.themed }) });
                }
                return succeed({
                    count: result.tokens.length,
                    tokens: result.tokens,
                    ...(result.overlays !== undefined && { overlays: result.overlays }),
                    ...(result.themed !== undefined && { themed: result.themed })
                });
            }
        }
    ];
}
