import { ANY_ARCHETYPE, nameFits } from '@punyts/stateui-app/core';
import { ARCHETYPE_WIDE_LIMIT, limitOf, rankForArchetype } from '../archetypeRanking.js';
import { InvalidSearchArgumentError } from '../ports/ComponentCatalog.js';
import type { CatalogMeanings, CatalogText } from '../ports/CatalogMeanings.js';
import type { PartPatterns } from '../partPatterns.js';
import type { PatternSearchQuery, PatternSearchResult } from '../ports/PatternCatalog.js';
import { patternTexts } from '../catalogTexts.js';

/** How many library entries the meaning ranks, the most a search returns */
const MEANING_LIMIT = 20;

/** The ranking, or the kind outside the allowed values with the kinds there are */
export type SearchPatternsResult =
    | { readonly kind: 'found'; readonly result: PatternSearchResult }
    | { readonly kind: 'invalid-argument'; readonly argument: InvalidSearchArgumentError['argument']; readonly allowed: readonly string[] };

/**
 * Pattern parts, the owner's and the library's released ones, ranked for a need in plain words, a library one with its from;
 * never empty (a need with no match lists the patterns). With `archetype`, the patterns of another archetype rank lower
 * and are marked outside. With `meanings`, a weak keyword result is merged
 * with the library ranked by the need's meaning
 */
export class SearchPatterns {
    constructor(
        private readonly patterns: Pick<PartPatterns, 'catalog'>,
        private readonly meanings?: CatalogMeanings
    ) {}

    async execute(query: PatternSearchQuery): Promise<SearchPatternsResult> {
        const { archetype } = query;
        if (archetype === undefined || archetype === ANY_ARCHETYPE) return this.search(query);
        const found = await this.search({ ...query, limit: ARCHETYPE_WIDE_LIMIT });
        if (found.kind !== 'found') return found;
        return { kind: 'found', result: rankForArchetype(found.result, (name) => nameFits(archetype, name), limitOf(query.limit)) };
    }

    private async search(query: PatternSearchQuery): Promise<SearchPatternsResult> {
        const catalog = await this.patterns.catalog();
        try {
            const words = catalog.search(query);
            if (!words.weak || this.meanings === undefined) return { kind: 'found', result: words };
            const texts: CatalogText[] = patternTexts(catalog.entries());
            const meaning = await this.meanings.rank('pattern', query.need, texts, MEANING_LIMIT).catch(() => undefined);
            return { kind: 'found', result: catalog.search(query, meaning) };
        } catch (error) {
            if (error instanceof InvalidSearchArgumentError) return { kind: 'invalid-argument', argument: error.argument, allowed: error.allowed };
            throw error;
        }
    }
}
