import { PATTERN_KINDS, createSearchIndex } from '@punyts/stateui-app/core';
import type { SearchEntry, SearchIndex } from '@punyts/stateui-app/core';
import { InvalidSearchArgumentError } from '../application/ports/ComponentCatalog.js';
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

/**
 * The four search fields of a pattern, for the engine of `ui_components_search`: purposes (weight 3), the words of
 * its name (2), summary (1), and the names of its slots and params (0.5)
 */
function searchEntry(pattern: PatternEntry): SearchEntry {
    return {
        id: pattern.name,
        fields: {
            purposes: pattern.purposes,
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
        description: param.description
    };
}

function toHit(pattern: PatternEntry, matched: readonly string[]): PatternSearchHit {
    return {
        name: pattern.name,
        kind: pattern.kind,
        summary: pattern.summary,
        matched,
        slots: Object.fromEntries(Object.entries(pattern.slots).map(([name, slot]) => [name, slot.description])),
        params: Object.fromEntries(Object.entries(pattern.params).map(([name, param]) => [name, paramView(param)])),
        components: [...(pattern.components ?? [])],
        ...(pattern.from !== undefined && { from: pattern.from })
    };
}

/**
 * `PatternCatalog` over pattern parts (`PartPatterns` reads them). Search uses the engine of the component search. A
 * result is weak when nothing matched or when the best match holds none of its purpose phrases. An entry given twice
 * keeps the first
 */
export class StateUiPatternCatalog implements PatternCatalog {
    private readonly patterns: ReadonlyMap<string, PatternEntry>;
    /** One search index per kind (`''` for both), built on first use */
    private readonly indexes = new Map<string, SearchIndex>();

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
            return pattern !== undefined && pattern.from !== undefined && (query.kind === undefined || pattern.kind === query.kind);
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
        const { kind } = query;
        if (kind !== undefined && !(PATTERN_KINDS as readonly string[]).includes(kind)) throw new InvalidSearchArgumentError('kind', PATTERN_KINDS);
        const limit = Math.min(Math.max(Math.trunc(query.limit ?? DEFAULT_SEARCH_LIMIT), 1), MAX_SEARCH_LIMIT);

        const hits = this.indexFor(kind).search(query.need, limit);
        if (hits.length === 0) {
            // Never empty: a kind with no patterns at all falls back to the patterns of both kinds
            const ofKind = this.candidates(kind);
            const fallback = ofKind.length > 0 ? ofKind : this.candidates(undefined);
            return { results: fallback.slice(0, limit).map((pattern) => toHit(pattern, [])), weak: true };
        }
        const results = hits.map((hit) => toHit(this.patterns.get(hit.id) as PatternEntry, hit.matched));
        const best = results[0] as PatternSearchHit;
        const purposes = (this.patterns.get(best.name) as PatternEntry).purposes;
        return { results, weak: !best.matched.some((phrase) => purposes.includes(phrase)) };
    }

    /** The patterns of a kind, or of every kind, in the order given */
    private candidates(kind: string | undefined): readonly PatternEntry[] {
        return [...this.patterns.values()].filter((pattern) => kind === undefined || pattern.kind === kind);
    }

    private indexFor(kind: string | undefined): SearchIndex {
        const key = kind ?? '';
        let index = this.indexes.get(key);
        if (index === undefined) {
            index = createSearchIndex(this.candidates(kind).map(searchEntry));
            this.indexes.set(key, index);
        }
        return index;
    }
}
