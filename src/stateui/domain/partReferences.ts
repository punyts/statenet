import { lensTargets, modelTargets } from '@punyts/stateui-app/core';
import type { LensPart, ModelPart, PartRef } from '@punyts/stateui-app/core';
import type { PartKind } from './partName.js';
import { isPartKind } from './UiPart.js';
import type { UiPartBodies } from './UiPart.js';

/** How a part of each kind is named in a sentence */
export const PART_KIND_WORDS: Readonly<Record<PartKind, string>> = {
    apps: 'app',
    themes: 'theme',
    logic: 'logic module',
    models: 'model',
    references: 'reference set',
    lenses: 'lens',
    data: 'dataset',
    components: 'component',
    patterns: 'pattern',
    assets: 'asset',
    bundles: 'bundle',
    prompts: 'prompt'
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `component` name of every node under `value`, in the order found; library names included */
export function componentNames(value: unknown, into: string[] = []): string[] {
    if (Array.isArray(value)) {
        for (const item of value) componentNames(item, into);
        return into;
    }
    if (!isRecord(value)) return into;
    const name = value['component'];
    if (typeof name === 'string' && !into.includes(name)) into.push(name);
    for (const [key, child] of Object.entries(value)) {
        if (key !== 'component') componentNames(child, into);
    }
    return into;
}

class Refs {
    readonly list: PartRef[] = [];
    private readonly seen = new Set<string>();

    add(kind: PartKind, name: unknown): void {
        if (typeof name !== 'string') return;
        const key = `${kind}/${name}`;
        if (this.seen.has(key)) return;
        this.seen.add(key);
        this.list.push({ kind, name });
    }
}

function appReferences(app: UiPartBodies['apps'], refs: Refs): void {
    const uses = isRecord(app.uses) ? app.uses : {};
    for (const theme of Array.isArray(uses.themes) ? uses.themes : []) refs.add('themes', theme);
    for (const binding of Object.values(isRecord(uses.data) ? uses.data : {})) {
        if (!isRecord(binding)) continue;
        if ('dataset' in binding) refs.add('data', binding['dataset']);
        else refs.add('models', binding['model']);
    }
    for (const module of Object.keys(isRecord(uses.logic) ? uses.logic : {})) refs.add('logic', module);
    const names = componentNames(app.app);
    for (const screen of Object.values(isRecord(app.screens) ? app.screens : {})) {
        if (isRecord(screen)) componentNames(screen['root'], names);
    }
    for (const name of names) {
        refs.add('components', name);
        refs.add('assets', name);
    }
}

/** The targets of a model or a lens read loosely: a body that does not read as its kind gives what can be found */
function readLoosely(kind: 'models' | 'lenses', body: unknown): { models: string[]; references: string[] } {
    if (!isRecord(body)) return { models: [], references: [] };
    try {
        if (kind === 'lenses') return lensTargets(body as unknown as LensPart);
        const fields = isRecord(body['fields']) ? body['fields'] : {};
        const subtypes = Object.fromEntries(
            Object.entries(isRecord(body['subtypes']) ? body['subtypes'] : {}).map(([name, subtype]) => [name, { fields: isRecord(subtype) && isRecord(subtype['fields']) ? subtype['fields'] : {} }])
        );
        const relates = isRecord(body['relates']) ? body['relates'] : undefined;
        const classifies = isRecord(body['classifies']) ? body['classifies'] : undefined;
        return modelTargets({ ...body, fields, subtypes, relates, classifies } as unknown as ModelPart);
    } catch {
        return { models: [], references: [] };
    }
}

/**
 * The parts a part names directly, once each, in the order found. A theme: the facets it names; an app: its themes, its datasets (a person
 * binding names a model), its logic modules and the components and assets in its app node and screens; a logic module: the models of
 * its `needs`; a dataset: its model; a model: the models and reference sets its form, base and fields name, and the datasets it composes; a lens: its two
 * models and the unit sets it converts with; a prompt: the model of its answer; a component or a pattern: the components and assets in its tree; an asset: the components and assets of a shape's or a prop's tree, or an image's or a clip's model; a bundle: every part it
 * names (never a bundle). Component names include
 * library components, which are no parts: the caller keeps only the names the owner has. Bodies are read loosely, so a
 * part that does not read as its kind gives what can be found
 */
export function partReferences<K extends PartKind>(kind: K, body: UiPartBodies[K]): PartRef[] {
    const refs = new Refs();
    if (kind === 'apps') appReferences(body as UiPartBodies['apps'], refs);
    else if (kind === 'themes') {
        const facets = isRecord(body) ? body['facets'] : undefined;
        for (const facet of Object.values(isRecord(facets) ? facets : {})) refs.add('themes', facet);
    }
    else if (kind === 'logic') {
        const needs = (body as UiPartBodies['logic']).needs;
        for (const need of Object.values(isRecord(needs) ? needs : {})) {
            if (isRecord(need)) refs.add('models', need['model']);
        }
    } else if (kind === 'data') refs.add('models', (body as UiPartBodies['data']).model);
    else if (kind === 'models' || kind === 'lenses') {
        const targets = readLoosely(kind, body);
        for (const name of targets.models) refs.add('models', name);
        for (const name of targets.references) refs.add('references', name);
        // a composed model reads the datasets of its sources
        const composes = kind === 'models' && isRecord(body) ? body['composes'] : undefined;
        for (const source of Object.values(isRecord(composes) ? composes : {})) if (isRecord(source)) refs.add('data', source['dataset']);
    }
    else if (kind === 'components' || kind === 'patterns') {
        for (const name of componentNames((body as UiPartBodies['components' | 'patterns']).tree)) {
            refs.add('components', name);
            refs.add('assets', name);
        }
        // a component scoped to an app (docs/design/components-view.md) names it, so renaming the app renames the scope
        if (kind === 'components' && isRecord(body)) refs.add('apps', body['app']);
    } else if (kind === 'assets' && isRecord(body)) {
        // a shape or prop names the components and assets of its tree; an image or a clip its model
        for (const name of componentNames(body['tree'])) {
            refs.add('components', name);
            refs.add('assets', name);
        }
        refs.add('models', body['model']);
        // a model asset names the texture assets its GLB's images read (docs/design/magnetic-market.md)
        const textures = body['textures'];
        if (body['type'] === 'model' && isRecord(textures)) for (const name of Object.values(textures)) refs.add('assets', name);
    } else if (kind === 'prompts' && isRecord(body)) refs.add('models', body['answer']);
    else if (kind === 'bundles') {
        const parts = isRecord(body) ? body['parts'] : undefined;
        for (const [named, names] of Object.entries(isRecord(parts) ? parts : {})) {
            if (!isPartKind(named) || named === 'bundles' || !Array.isArray(names)) continue;
            for (const name of names) refs.add(named, name);
        }
    }
    return refs.list;
}
