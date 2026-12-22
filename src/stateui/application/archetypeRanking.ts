import { rankByArchetype } from '@punyts/stateui-app/core';

/** How many results a catalog search ranks before an archetype reorders them: the most a search returns */
export const ARCHETYPE_WIDE_LIMIT = 20;

/** A search's limit: 5 by default, between 1 and 20 */
export function limitOf(limit: number | undefined): number {
    return Math.min(Math.max(Math.trunc(limit ?? 5), 1), ARCHETYPE_WIDE_LIMIT);
}

/**
 * The results ranked for an archetype: what fits it first, the others after, each marked outside, cut to the limit.
 * Nothing that fits less is left out for it; the result is weak when the best one is outside
 */
export function rankForArchetype<T extends { readonly name: string }, R extends { readonly results: readonly T[]; readonly weak: boolean }>(
    result: R,
    fits: (name: string) => boolean,
    limit: number
): R {
    const ranked = rankByArchetype(result.results, (hit) => fits(hit.name))
        .slice(0, limit)
        .map((hit) => (fits(hit.name) ? hit : { ...hit, outside: true as const }));
    return { ...result, results: ranked, weak: result.weak || (ranked[0] !== undefined && !fits(ranked[0].name)) };
}
