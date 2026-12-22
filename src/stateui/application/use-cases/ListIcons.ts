import type { ComponentCatalog, IconMatch } from '../ports/ComponentCatalog.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';

export const DEFAULT_ICON_LIST_LIMIT = 30;
export const MAX_ICON_LIST_LIMIT = 100;

export interface ListIconsInput {
    readonly query?: string;
    readonly category?: string;
    /** Only the icons of this pack of the icons org; the owner's own icons are then left out */
    readonly pack?: string;
    readonly filled?: boolean;
    /** Defaults to 30; at most 100; at least 1 */
    readonly limit?: number;
}

/** An icon of the list: one of the owner's icon parts (`owner`, their own or linked) or the icons org's (`org`) */
export interface ListedIcon extends IconMatch {
    readonly source: 'owner' | 'org';
}

export interface ListIconsResult {
    /** Best matches first, the owner's icons before the icons org's: name, then tag, category. No path data */
    readonly icons: readonly ListedIcon[];
    /** All icons that matched */
    readonly total: number;
    /** How many matched beyond the ones returned */
    readonly more: number;
    /** The icons org's packs, by name, with how many icons each holds; only when neither a pack nor words were asked for */
    readonly packs?: Readonly<Record<string, number>>;
}

export type ListIconsOutcome = { readonly kind: 'listed'; readonly result: ListIconsResult };

function clampLimit(limit: number | undefined): number {
    if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_ICON_LIST_LIMIT;
    return Math.min(Math.max(Math.trunc(limit), 1), MAX_ICON_LIST_LIMIT);
}

/** True when no words are asked for, or any word of `query` is in the name, a tag or the category (as the icons org's search matches) */
function matchesWords(icon: IconMatch, query: string | undefined): boolean {
    const words = (query ?? '').toLowerCase().split(/\s+/).filter((word) => word !== '');
    const text = [icon.name, icon.category, ...icon.tags].join(' ').toLowerCase();
    return words.length === 0 || words.some((word) => text.includes(word) || (word.length > 3 && word.endsWith('s') && text.includes(word.slice(0, -1))));
}

function strings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/**
 * Searches the icons an app may name: the owner's icon parts (`ui_icons_write`, or linked from a pack they took) first,
 * then the icons org's, where an org icon with the name of one of the owner's is left out, since the owner's wins
 */
export class ListIcons {
    constructor(
        private readonly catalog: ComponentCatalog,
        private readonly parts?: Pick<UiPartRepository, 'findByName' | 'list'>
    ) {}

    async execute(input: ListIconsInput = {}): Promise<ListIconsOutcome> {
        const limit = clampLimit(input.limit);
        const own: ListedIcon[] = [];
        if (this.parts !== undefined && input.pack === undefined) {
            for (const summary of await this.parts.list('icons')) {
                const part = await this.parts.findByName('icons', summary.name);
                if (part === undefined) continue;
                const body = part.body as unknown as Record<string, unknown>;
                const icon: ListedIcon = {
                    name: summary.name,
                    category: typeof body['category'] === 'string' ? body['category'] : '',
                    tags: strings(body['tags']),
                    hasFilled: Array.isArray(body['filled']),
                    source: 'owner'
                };
                if (!matchesWords(icon, input.query)) continue;
                if (input.category !== undefined && icon.category.toLowerCase() !== input.category.toLowerCase()) continue;
                if (input.filled !== undefined && icon.hasFilled !== input.filled) continue;
                own.push(icon);
            }
        }
        const ownNames = new Set(own.map((icon) => icon.name));
        const result = this.catalog.searchIcons({
            ...(input.query !== undefined && { query: input.query }),
            ...(input.category !== undefined && { category: input.category }),
            ...(input.pack !== undefined && { pack: input.pack }),
            ...(input.filled !== undefined && { filled: input.filled }),
            limit: limit + ownNames.size
        });
        const org = result.matches
            .filter((match) => !ownNames.has(match.name))
            .map(({ name, category, tags, hasFilled }) => ({ name, category, tags, hasFilled, source: 'org' as const }));
        const shadowed = result.matches.length - org.length;
        const icons = [...own, ...org].slice(0, limit);
        const total = own.length + result.total - shadowed;
        const packs = input.pack === undefined && input.query === undefined ? this.catalog.iconPacks() : undefined;
        return { kind: 'listed', result: { icons, total, more: Math.max(total - icons.length, 0), ...(packs !== undefined && { packs }) } };
    }
}
