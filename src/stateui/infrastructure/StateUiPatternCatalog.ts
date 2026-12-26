import { createSearchIndex } from '@punyts/stateui-app/core';
import type { SearchEntry, SearchIndex } from '@punyts/stateui-app/core';
import type { CatalogMeaning } from '../application/ports/CatalogMeanings.js';
import type {
    PatternCatalog,
    PatternEntry,
    PatternParamView,
    PatternSearchHit,
    PatternSearchQuery,
    PatternSearchResult
} from '../application/ports/PatternCatalog.js';
import { fuseRanks } from './fuseRanks.js';
import { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT } from './StateUiComponentCatalog.js';

/** The words of a part name: its dotted segments, each camelCase word apart (`universal.screen.bottomTabs` → universal screen bottom tabs) */
function nameWords(name: string): string[] {
    return name.split(/[.-]/).flatMap((segment) => segment.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(' '));
}

/** A pattern's purposes and those of its arrangements */
function allPurposes(pattern: PatternEntry): string[] {
    return [...pattern.purposes, ...Object.values(pattern.arrangements ?? {}).flatMap((arrangement) => arrangement.purposes)];
}

/** The words of a phrase of three letters or more, lowercased */
function wordsOf(text: string): Set<string> {
    return new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2));
}

/**
 * The arrangement whose matched purpose phrase shares the most words with the need, of a tie the phrase with the fewest
 * words the need lacks, and then the first; none when no arrangement's phrase matched
 */
function matchedArrangement(pattern: PatternEntry, matched: readonly string[], need: string): string | undefined {
    const needWords = wordsOf(need);
    let best: { name: string; shared: number; extra: number } | undefined;
    for (const [name, arrangement] of Object.entries(pattern.arrangements ?? {})) {
        for (const phrase of arrangement.purposes.filter((purpose) => matched.includes(purpose))) {
            const words = [...wordsOf(phrase)];
            const shared = words.filter((word) => needWords.has(word)).length;
            const extra = words.length - shared;
            if (best === undefined || shared > best.shared || shared === best.shared && extra < best.extra) best = { name, shared, extra };
        }
    }
    return best?.name;
}

/**
 * The four search fields of a pattern, for the engine of `ui_components_search`: purposes with its arrangements' (weight 3), the words of
 * its name (2), summary (1), and the names of its slots and params (0.5)
 */
function searchEntry(pattern: PatternEntry): SearchEntry {
    return {
        id: pattern.name,
        fields: {
            purposes: allPurposes(pattern),
            name: nameWords(pattern.name),
            summary: pattern.summary === '' ? [] : [pattern.summary],
            properties: [...Object.keys(pattern.slots), ...Object.keys(pattern.params)]
        }
    };
}

function paramView(param: PatternEntry['params'][string]): PatternParamView {
    return {
        type: param.type,
        ...(param.default === undefined ? {} : { default: param.default }),
        ...(param.required === true ? { required: true } : {}),
        description: param.description,
        ...(param.options !== undefined ? { options: Object.keys(param.options) } : {})
    };
}

function toHit(pattern: PatternEntry, matched: readonly string[], need = ''): PatternSearchHit {
    const arrangement = matchedArrangement(pattern, matched, need);
    return {
        name: pattern.name,
        kind: pattern.kind,
        summary: pattern.summary,
        matched,
        slots: Object.fromEntries(Object.entries(pattern.slots).map(([name, slot]) => [name, slot.description])),
        params: Object.fromEntries(Object.entries(pattern.params).map(([name, param]) => [name, paramView(param)])),
        components: [...(pattern.components ?? [])],
        ...(pattern.from !== undefined && { from: pattern.from }),
        ...(pattern.frame !== undefined && { frame: pattern.frame }),
        ...(pattern.arrangements !== undefined && { arrangements: Object.fromEntries(Object.entries(pattern.arrangements).map(([name, arranged]) => [name, arranged.summary])) }),
        ...(arrangement !== undefined && { arrangement })
    };
}

/**
 * `PatternCatalog` over pattern parts (`PartPatterns` reads them). Search uses the engine of the component search. A
 * result is weak when nothing matched or when the best match holds none of its purpose phrases. An entry given twice
 * keeps the first
 */
export class StateUiPatternCatalog implements PatternCatalog {
    private readonly patterns: ReadonlyMap<string, PatternEntry>;
    /** The search index, built on first use */
    private searchIndex: SearchIndex | undefined;

    constructor(entries: readonly PatternEntry[]) {
        const patterns = new Map<string, PatternEntry>();
        for (const entry of entries) if (!patterns.has(entry.name)) patterns.set(entry.name, entry);
        this.patterns = patterns;
    }

    get(name: string): PatternEntry | undefined {
        return this.patterns.get(name);
    }

    names(): readonly string[] {
        return [...this.patterns.keys()];
    }

    entries(): readonly PatternEntry[] {
        return [...this.patterns.values()];
    }

    search(query: PatternSearchQuery, meaning?: CatalogMeaning): PatternSearchResult {
        const keyword = this.searchByWords(query);
        if (!keyword.weak || meaning === undefined) return keyword;
        const limit = Math.min(Math.max(Math.trunc(query.limit ?? DEFAULT_SEARCH_LIMIT), 1), MAX_SEARCH_LIMIT);
        const fits = (name: string): boolean => {
            const pattern = this.patterns.get(name);
            return pattern !== undefined && pattern.from !== undefined;
        };
        const byMeaning = meaning.ranked.filter(fits);
        if (byMeaning.length === 0) return keyword;
        const byWords = keyword.results.filter((found) => found.matched.length > 0);
        const kept = new Map(byWords.map((found) => [found.name, found]));
        const results = fuseRanks([byWords.map((found) => found.name), byMeaning])
            .slice(0, limit)
            .map((name) => kept.get(name) ?? { ...toHit(this.patterns.get(name) as PatternEntry, []), byMeaning: true as const });
        return { results, weak: !meaning.close };
    }

    /** The keyword ranking alone */
    private searchByWords(query: PatternSearchQuery): PatternSearchResult {
        const limit = Math.min(Math.max(Math.trunc(query.limit ?? DEFAULT_SEARCH_LIMIT), 1), MAX_SEARCH_LIMIT);

        const hits = this.index().search(query.need, limit);
        // Never empty: a need with no match lists the patterns
        if (hits.length === 0) return { results: [...this.patterns.values()].slice(0, limit).map((pattern) => toHit(pattern, [])), weak: true };
        const results = hits.map((hit) => toHit(this.patterns.get(hit.id) as PatternEntry, hit.matched, query.need));
        const best = results[0] as PatternSearchHit;
        const purposes = allPurposes(this.patterns.get(best.name) as PatternEntry);
        return { results, weak: !best.matched.some((phrase) => purposes.includes(phrase)) };
    }

    private index(): SearchIndex {
        this.searchIndex ??= createSearchIndex([...this.patterns.values()].map(searchEntry));
        return this.searchIndex;
    }
}
