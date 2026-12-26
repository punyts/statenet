import type { ArchetypeScope } from '@punyts/stateui-app/core';
import type { JsonValue, PatternKind, PatternPart } from '@punyts/stateui-app/core';
import type { CatalogMeaning } from './CatalogMeanings.js';

/** A pattern part by name: a screen tree with its slots and params, the owner's own or a public owner's release */
export interface PatternEntry extends PatternPart {
    readonly name: string;
    /** The names of the components the tree uses, sorted */
    readonly components?: readonly string[];
    /** A public owner's release (the library's): its address at its version, as `ui_version` takes it; absent for the owner's own */
    readonly from?: string;
}

/** What a person needs a screen for, in plain words, with the archetype being built */
export interface PatternSearchQuery {
    readonly need: string;
    /** What is built: the patterns of another archetype rank lower; `any` ranks them all alike */
    readonly archetype?: ArchetypeScope;
    /** How many results; 5 by default, at most 20 */
    readonly limit?: number;
}

/** A param of a pattern as a search shows it: the value it takes, without the tree paths it is written to */
export interface PatternParamView {
    readonly type: string;
    readonly default?: JsonValue;
    readonly required?: boolean;
    readonly description: string;
    /** A `choice` param: the names of its options */
    readonly options?: readonly string[];
}

/** One pattern a search returned */
export interface PatternSearchHit {
    readonly name: string;
    readonly kind: PatternKind;
    readonly summary: string;
    /** True when the pattern belongs to another archetype than the one searched for */
    readonly outside?: true;
    /** The purpose phrases that hold a need word, then need words matched only elsewhere; empty for a fallback entry */
    readonly matched: readonly string[];
    /** True when the need's meaning found it, not its words */
    readonly byMeaning?: true;
    /** Slot name to what goes there */
    readonly slots: Readonly<Record<string, string>>;
    readonly params: Readonly<Record<string, PatternParamView>>;
    readonly components: readonly string[];
    /** A library pattern: its address at its version; absent for the owner's own (`ui_pattern_write`, or taken) */
    readonly from?: string;
    /** The pattern's arrangements in order, name to summary; the first is laid out when none is named */
    readonly arrangements?: Readonly<Record<string, string>>;
    /** A shell's content and menu slots: `ui_app_create` frame takes it, to frame every screen (docs/design/framed-screens.md) */
    readonly frame?: { readonly content: string; readonly menu?: string };
    /** The arrangement whose purposes the need matched, when one did */
    readonly arrangement?: string;
}

/**
 * Never empty: a need with no match lists the patterns
 */
export interface PatternSearchResult {
    readonly results: readonly PatternSearchHit[];
    /** True when nothing matched, or the best match matched no purpose phrase */
    readonly weak: boolean;
}

/**
 * The pattern parts an owner can start a screen from, read only: its own and the library's released ones, an own
 * pattern winning over a library pattern of its name. `search` ranks patterns for a need
 */
export interface PatternCatalog {
    get(name: string): PatternEntry | undefined;
    /** Every pattern name */
    names(): readonly string[];
    /** Every pattern */
    entries(): readonly PatternEntry[];
    /**
     * Given the library ranked by the need's meaning, a weak keyword result is merged with it by reciprocal rank, and is
     * weak only when the meaning is not close
     */
    search(query: PatternSearchQuery, meaning?: CatalogMeaning): PatternSearchResult;
}
