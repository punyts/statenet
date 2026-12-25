import { facetOfPath } from '@punyts/stateui-app/core';
import type { FacetKind } from '@punyts/stateui-app/core';
import type { ComponentCatalog, ThemeOverlayEntry, ThemeToken } from '../ports/ComponentCatalog.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonValue } from '../../domain/JsonValue.js';

/** A listed token with the kind of facet that sets it, when a facet may */
export type ListedToken = ThemeToken & { readonly facet?: FacetKind };

export interface ListTokensInput {
    /** A top-level token group such as `color` or `space`; case ignored */
    readonly group?: string;
    /** Words that must each appear in the token path or description, case ignored */
    readonly query?: string;
    /** True: the shipped overlays (kind, name and the groups the kind may touch) are returned too */
    readonly includeOverlays?: boolean;
    /** True: the properties a theme's presentation may set are returned too (`ThemedProperty`) */
    readonly includeThemed?: boolean;
}

/**
 * A property a theme's presentation may set (docs/design/theme-presentation.md): the values it may give, the values only
 * a node may choose, the components that have it, and whether `shared` reaches it (a shared articulation property)
 */
export interface ThemedProperty {
    readonly property: string;
    readonly values: readonly JsonValue[];
    readonly nodeOnly?: readonly JsonValue[];
    readonly components: readonly string[];
    readonly shared: boolean;
}

export type ListTokensResult =
    /** The tokens that matched, in the order of the default tree, and the overlays when they were asked for */
    | { readonly kind: 'listed'; readonly tokens: readonly ListedToken[]; readonly overlays?: readonly ThemeOverlayEntry[]; readonly themed?: readonly ThemedProperty[] }
    /** `group` is not a token group; `groups` lists the ones that exist */
    | { readonly kind: 'unknown-group'; readonly group: string; readonly groups: readonly string[] };

/**
 * The theme tokens a node's `theme` override may set, each with the kind of facet that sets it, and the overlays a
 * theme switch may name. Only the names and
 * defaults are listed; the values a minion writes are checked when the document is written
 */
export class ListTokens {
    constructor(private readonly catalog: ComponentCatalog) {}

    execute(input: ListTokensInput = {}): ListTokensResult {
        const all = this.catalog.listTokens();
        const group = (input.group ?? '').trim().toLowerCase();
        if (group !== '') {
            const groups = [...new Set(all.map((token) => token.group))];
            if (!groups.includes(group)) return { kind: 'unknown-group', group: (input.group ?? '').trim(), groups };
        }
        const words = (input.query ?? '').toLowerCase().split(/\s+/).filter((word) => word !== '');
        const tokens = all
            .filter((token) => group === '' || token.group === group)
            .filter((token) => {
                const text = `${token.path} ${token.description}`.toLowerCase();
                return words.every((word) => text.includes(word));
            })
            .map((token): ListedToken => {
                const facet = facetOfPath(token.path.split('.'));
                return facet === undefined ? token : { ...token, facet };
            });
        return {
            kind: 'listed',
            tokens,
            ...(input.includeOverlays === true && { overlays: this.catalog.listOverlays() }),
            ...(input.includeThemed === true && { themed: this.themed() })
        };
    }

    /** The themed properties of the catalog's components, by name in the order first met */
    private themed(): ThemedProperty[] {
        const found = new Map<string, { values: JsonValue[]; nodeOnly: JsonValue[]; components: string[]; shared: boolean }>();
        for (const summary of this.catalog.list()) {
            const entry = this.catalog.get(summary.name);
            if (entry === undefined || entry.tier === 'composed') continue;
            const properties = isJsonObject(entry.shape['properties']) ? entry.shape['properties'] : {};
            const shared = Array.isArray(entry.shape['shared']) ? (entry.shape['shared'] as JsonValue[]) : [];
            for (const [name, property] of Object.entries(properties)) {
                if (!isJsonObject(property) || property['themed'] !== true) continue;
                const held = found.get(name) ?? { values: [], nodeOnly: [], components: [], shared: false };
                const values = Array.isArray(property['values']) ? property['values'] : [true, false];
                const nodeOnly = Array.isArray(property['nodeOnly']) ? property['nodeOnly'] : [];
                for (const value of values) if (!nodeOnly.includes(value) && !held.values.includes(value)) held.values.push(value);
                for (const value of nodeOnly) if (!held.nodeOnly.includes(value)) held.nodeOnly.push(value);
                held.components.push(summary.name);
                if (shared.includes(name)) held.shared = true;
                found.set(name, held);
            }
        }
        return [...found].map(([property, held]) => ({ property, values: held.values, ...(held.nodeOnly.length > 0 && { nodeOnly: held.nodeOnly }), components: held.components, shared: held.shared }));
    }
}
