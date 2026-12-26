import type { PatternSearchResult } from '../../application/ports/PatternCatalog.js';
import type { TreeChoice } from '../../application/partAppCheck.js';

/**
 * The arrangement the latest `ui_patterns_search` matched to its need for each pattern it found, kept for one tool set.
 * A create that names one of those patterns without an arrangement is laid out as the search matched it, so the layout
 * the need asked for is not lost to the pattern's first arrangement
 */
export class MatchedArrangements {
    private readonly byPattern = new Map<string, string>();

    /** Keeps what a search matched: each hit's arrangement, and forgets one for a hit that matched none */
    note(result: PatternSearchResult): void {
        for (const hit of result.results) {
            if (hit.arrangement !== undefined) this.byPattern.set(hit.name, hit.arrangement);
            else this.byPattern.delete(hit.name);
        }
    }

    /**
     * The choice with the matched arrangement of its pattern when it names a pattern and no arrangement, and that
     * arrangement (`matched`) to tell the agent; the choice as given otherwise
     */
    follow(choice: TreeChoice): { readonly choice: TreeChoice; readonly matched?: string } {
        if (!('pattern' in choice) || choice.arrangement !== undefined) return { choice };
        const matched = this.byPattern.get(choice.pattern);
        return matched === undefined ? { choice } : { choice: { ...choice, arrangement: matched }, matched };
    }
}
