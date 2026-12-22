import { createSearchIndex, isTaxonomyCode } from '@punyts/stateui-app/core';
import type { AssetType, SearchEntry } from '@punyts/stateui-app/core';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import type { LibraryReleases } from '../LibraryReleases.js';
import type { CatalogMeanings } from '../ports/CatalogMeanings.js';
import type { ComponentCatalog } from '../ports/ComponentCatalog.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import { imageMeaningText } from './LibraryParts.js';

export const DEFAULT_ASSET_LIMIT = 30;
export const MAX_ASSET_LIMIT = 100;

/** What `ui_assets_search` asks (docs/design/assets.md, "Search and add") */
export interface SearchAssetsInput {
    /** Words of the need; absent lists by name */
    readonly query?: string;
    readonly type?: AssetType;
    /** A taxonomy code: only assets at it or below it */
    readonly taxonomy?: string;
    /** A set (a bundle of assets), the owner's or a public owner's: only the assets it names */
    readonly set?: string;
    /** `own`: the owner's assets only; `library`: the public owners' only; absent: both, the owner's first */
    readonly from?: 'own' | 'library';
    /** Defaults to 30; at least 1, at most 100 */
    readonly limit?: number;
}

/** One asset found: the owner's (`own`, or `linked` from a set they took) or a public owner's (`library`, with its `from` to take) */
export interface AssetHit {
    readonly name: string;
    readonly type: string;
    readonly taxonomy: string;
    readonly title?: string;
    readonly summary?: string;
    readonly source: 'own' | 'linked' | 'library';
    /** A library asset's address and version, which `ui_version take` takes */
    readonly from?: string;
    /** Found by what the need means rather than by its words (an image) */
    readonly byMeaning?: true;
}

export interface SearchAssetsResult {
    readonly hits: readonly AssetHit[];
    /** Every asset that matched */
    readonly total: number;
    readonly more: number;
    /** With no words: how many of the matched assets sit at each taxonomy code, the rail of the Assets view */
    readonly taxonomy?: Readonly<Record<string, number>>;
}

export type SearchAssetsOutcome =
    | { readonly kind: 'found'; readonly result: SearchAssetsResult }
    | { readonly kind: 'invalid'; readonly reason: string };

interface Candidate {
    readonly hit: AssetHit;
    readonly body: JsonObject;
}

function clampLimit(limit: number | undefined): number {
    if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_ASSET_LIMIT;
    return Math.min(Math.max(Math.trunc(limit), 1), MAX_ASSET_LIMIT);
}

function strings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function text(value: unknown): string | undefined {
    return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The hit an asset body gives, or undefined for a body that is not an asset */
function hitOf(name: string, body: JsonObject, source: AssetHit['source'], from?: string): AssetHit | undefined {
    const type = text(body['type']);
    const taxonomy = text(body['taxonomy']);
    if (type === undefined || taxonomy === undefined) return undefined;
    const title = text(body['title']);
    const summary = text(body['summary']);
    return { name, type, taxonomy, ...(title !== undefined && { title }), ...(summary !== undefined && { summary }), source, ...(from !== undefined && { from }) };
}

/** The search texts of an asset: its purposes, name and title, summary, tags and taxonomy steps; an image's record words too */
function entryOf(id: string, name: string, body: JsonObject): SearchEntry {
    const purposes = strings(body['purposes']);
    const names = [name, ...(text(body['title']) !== undefined ? [body['title'] as string] : [])];
    const summaries = text(body['summary']) !== undefined ? [body['summary'] as string] : [];
    const properties = [...strings(body['tags']), ...(text(body['taxonomy'])?.split('.') ?? []), ...(text(body['type']) !== undefined ? [body['type'] as string] : [])];
    const records = isJsonObject(body['records']) ? Object.values(body['records']).filter(isJsonObject) : [];
    if (body['type'] === 'image') {
        for (const record of records) {
            if (text(record['title']) !== undefined) names.push(record['title'] as string);
            if (text(record['alt']) !== undefined) summaries.push(record['alt'] as string);
            purposes.push(...strings(record['purposes']));
            properties.push(...strings(record['tags']));
        }
    }
    return { id, fields: { purposes, name: names, summary: summaries, properties } };
}

/**
 * Searches assets (docs/design/assets.md): the owner's own and the ones they link, then the public owners' newest
 * releases (the icons, universal and images orgs), narrowed by type, a taxonomy code and a set, ranked by the words of
 * the need (BM25 over purposes, names, summaries, tags and taxonomy). When the words fill fewer places than the limit,
 * the images closest in meaning to the need fill the rest, marked `byMeaning`. With no words, the assets are listed by
 * name and the result counts them by taxonomy code. An owner's asset hides a public one of the same name, since it wins.
 * The icons org's icons come from the component catalog when the library has none of them (a server with no seed
 * owners installed): an app may name them all the same
 */
export class SearchAssets {
    constructor(
        private readonly parts: Pick<UiPartRepository, 'findByName' | 'list'>,
        private readonly catalog: Pick<ComponentCatalog, 'orgIcons' | 'orgIconPack'>,
        private readonly library?: LibraryReleases,
        private readonly meanings?: CatalogMeanings
    ) {}

    async execute(input: SearchAssetsInput = {}): Promise<SearchAssetsOutcome> {
        if (input.taxonomy !== undefined && !isTaxonomyCode(input.taxonomy)) return { kind: 'invalid', reason: `"${input.taxonomy}" is not a taxonomy code: a root (ui, diagrams, illustration, nature, people, objects, places, textures, scenes) and up to three steps, such as "diagrams.bpmn"` };
        const limit = clampLimit(input.limit);
        const named = input.set === undefined ? undefined : await this.setNames(input.set);
        if (named === null) return { kind: 'invalid', reason: `There is no set "${input.set ?? ''}": a set is a bundle of assets, the owner's or a public owner's (ui_parts_search kinds bundles)` };
        const fits = (hit: AssetHit): boolean =>
            (input.type === undefined || hit.type === input.type) &&
            (input.taxonomy === undefined || hit.taxonomy === input.taxonomy || hit.taxonomy.startsWith(`${input.taxonomy}.`)) &&
            (named === undefined || named.has(hit.name));

        const candidates: Candidate[] = [];
        const ownNames = new Set<string>();
        if (input.from !== 'library') {
            for (const summary of await this.parts.list('assets')) {
                const part = await this.parts.findByName('assets', summary.name);
                if (part === undefined) continue;
                const body = part.body as unknown as JsonObject;
                ownNames.add(summary.name);
                const hit = hitOf(summary.name, body, part.link === undefined ? 'own' : 'linked');
                if (hit !== undefined && fits(hit)) candidates.push({ hit, body });
            }
        }
        if (input.from !== 'own') {
            const released = new Set<string>();
            for (const release of this.library === undefined ? [] : await this.library.latest(['assets'])) {
                released.add(release.name);
                if (ownNames.has(release.name)) continue;
                const hit = hitOf(release.name, release.body, 'library', this.library?.fromOf(release));
                if (hit !== undefined && fits(hit)) candidates.push({ hit, body: release.body });
            }
            for (const icon of this.catalog.orgIcons()) {
                if (ownNames.has(icon.name) || released.has(icon.name)) continue;
                const body: JsonObject = { type: 'icon', taxonomy: icon.taxonomy, tags: [...icon.tags] };
                const hit = hitOf(icon.name, body, 'library');
                if (hit !== undefined && fits(hit)) candidates.push({ hit, body });
            }
        }

        const query = input.query?.trim() ?? '';
        if (query === '') {
            const sorted = [...candidates].sort((a, b) => Number(a.hit.source === 'library') - Number(b.hit.source === 'library') || a.hit.name.localeCompare(b.hit.name));
            const taxonomy: Record<string, number> = {};
            for (const { hit } of sorted) taxonomy[hit.taxonomy] = (taxonomy[hit.taxonomy] ?? 0) + 1;
            const hits = sorted.slice(0, limit).map(({ hit }) => hit);
            return { kind: 'found', result: { hits, total: sorted.length, more: sorted.length - hits.length, taxonomy } };
        }
        const byId = new Map(candidates.map((candidate, index) => [String(index), candidate]));
        const ranked = createSearchIndex(candidates.map((candidate, index) => entryOf(String(index), candidate.hit.name, candidate.body))).search(query, candidates.length);
        const found = ranked.flatMap((entry) => {
            const candidate = byId.get(entry.id);
            return candidate === undefined ? [] : [candidate.hit];
        });
        const hits = found.slice(0, limit);
        const meant = hits.length < limit ? await this.byMeaning(query, candidates, new Set(hits.map((hit) => hit.name)), limit - hits.length) : [];
        const all = [...hits, ...meant];
        const total = found.length + meant.length;
        return { kind: 'found', result: { hits: all, total, more: Math.max(total - all.length, 0) } };
    }

    /** The names a set holds (a bundle's `parts.assets`): the owner's bundle first, then a public owner's; null when there is none */
    private async setNames(set: string): Promise<ReadonlySet<string> | null> {
        const own = await this.parts.findByName('bundles', set);
        const body = own !== undefined ? (own.body as unknown as JsonObject) : (await this.library?.latest(['bundles']))?.find((release) => release.name === set)?.body;
        if (body === undefined) {
            const pack = this.catalog.orgIconPack(set);
            return pack === undefined ? null : new Set(pack);
        }
        const parts = isJsonObject(body['parts']) ? body['parts'] : {};
        return new Set(strings(parts['assets']));
    }

    /** The images closest in meaning to the need that the words left out, at most `count` */
    private async byMeaning(query: string, candidates: readonly Candidate[], found: ReadonlySet<string>, count: number): Promise<AssetHit[]> {
        if (this.meanings === undefined) return [];
        const images = candidates.flatMap(({ hit, body }) => {
            const meaning = hit.type === 'image' && !found.has(hit.name) ? imageMeaningText(body) : undefined;
            return meaning === undefined ? [] : [{ name: `assets/${hit.name}`, text: meaning }];
        });
        if (images.length === 0) return [];
        const ranked = await this.meanings.rank('image', query, images, count).catch(() => undefined);
        if (ranked === undefined) return [];
        const byName = new Map(candidates.map(({ hit }) => [`assets/${hit.name}`, hit]));
        return ranked.ranked.slice(0, count).flatMap((name) => {
            const hit = byName.get(name);
            return hit === undefined ? [] : [{ ...hit, byMeaning: true as const }];
        });
    }
}
