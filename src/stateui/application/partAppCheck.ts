import { applyPattern, extendedModel, parsePartReference } from '@punyts/stateui-app/core';
import type { ModelPart, PartSource, PatternModel, PatternModels, ReferencePart } from '@punyts/stateui-app/core';
import { isBlockingError, isValid } from '../domain/UiBuildError.js';
import { loadPartSource } from './partSource.js';
import { nearestNames } from '../domain/nearestNames.js';
import { partReferences } from '../domain/partReferences.js';
import type { JsonObject } from '../domain/JsonValue.js';
import type { PartKind } from '../domain/partName.js';
import type { UiBuildError } from '../domain/UiBuildError.js';
import type { UiPartBodies } from '../domain/UiPart.js';
import type { UiPartRepository } from './ports/UiPartRepository.js';
import type { PatternCatalog } from './ports/PatternCatalog.js';
import type { UiAppValidator } from './ports/UiAppValidator.js';

/** A part an app names that the owner does not have, with the owner's names of that kind closest to it */
export interface MissingPart {
    readonly kind: PartKind;
    readonly name: string;
    readonly nearest: readonly string[];
}

export type PartAppCheck =
    /** `source`: the parts the app reaches, as loaded for the check */
    | { readonly kind: 'checked'; readonly warnings: readonly UiBuildError[]; readonly source: PartSource }
    /** Themes, datasets, models or logic modules the app names that do not exist; nothing else was checked */
    | { readonly kind: 'missing-parts'; readonly missing: readonly MissingPart[] }
    /** The blocking errors (and the warnings) of the app on its own or assembled with the parts it uses, each assembled error naming its part */
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

/** How `checkPartApp` judges: `tolerate` names blocking errors that come back as warnings and do not stop the check */
export interface PartAppCheckOptions {
    readonly tolerate?: (error: UiBuildError) => boolean;
}

/** The errors with each one `tolerate` names turned into a warning */
export function tolerating<E extends UiBuildError>(errors: readonly E[], tolerate: ((error: UiBuildError) => boolean) | undefined): readonly E[] {
    if (tolerate === undefined) return errors;
    return errors.map((error) => (isBlockingError(error) && tolerate(error) ? { ...error, severity: 'warning' as const } : error));
}

/**
 * Checks an app body before it is stored, as a whole: every theme, dataset, model and logic module it names exists
 * (components and the assets its nodes compose are left to the validator, since most are the library's), its blueprint reads, and the app assembled with
 * those parts has no blocking error, wherever the error is: an unbound module need is an error of the module. An error
 * `options.tolerate` names is a warning (`ui_locale_write` tolerates the stale overlay paths the app already had)
 */
export async function checkPartApp(parts: UiPartRepository, validator: UiAppValidator, name: string, body: UiPartBodies['apps'], options: PartAppCheckOptions = {}): Promise<PartAppCheck> {
    const references = partReferences('apps', body);
    const missing: MissingPart[] = [];
    for (const reference of references) {
        if (reference.kind === 'components' || reference.kind === 'assets' || (await parts.findByName(reference.kind, reference.name)) !== undefined) continue;
        const known = (await parts.list(reference.kind)).map((summary) => summary.name);
        missing.push({ kind: reference.kind, name: reference.name, nearest: nearestNames(reference.name, known) });
    }
    if (missing.length > 0) return { kind: 'missing-parts', missing };
    const source = await loadPartSource(parts, references, body, name);
    const own = tolerating(validator.validatePart('apps', name, body, source), options.tolerate);
    if (!isValid(own)) return { kind: 'invalid', errors: own };
    const all = tolerating(validator.validateAssembled(body, source, name, options.tolerate), options.tolerate);
    if (!isValid(all)) return { kind: 'invalid', errors: all };
    return { kind: 'checked', warnings: all.filter((error) => !isBlockingError(error)), source };
}

/** A screen root: a library or owner screen pattern with its params, or a node tree */
export type TreeChoice = { readonly pattern: string; readonly params?: JsonObject; readonly arrangement?: string } | { readonly node: JsonObject };

/** A slot of a copied pattern: where in the new screen the agent fills it, and what goes there */
export interface PatternSlot {
    readonly name: string;
    /** The node path in the app, such as `$.screens.cart.children` */
    readonly path: string;
    readonly description: string;
}

/** A param value a pattern refused: unknown, missing while required, or of the wrong type */
export interface PatternParamProblem {
    readonly param: string;
    readonly message: string;
}

export type TreeOutcome =
    /** `slots` is empty for a node tree */
    | { readonly kind: 'tree'; readonly tree: JsonObject; readonly slots: readonly PatternSlot[] }
    /** No pattern of that name in the library; `nearest` are pattern names */
    | { readonly kind: 'unknown-pattern'; readonly pattern: string; readonly nearest: readonly string[] }
    /** Param values the pattern refused, each naming its param */
    | { readonly kind: 'pattern-params'; readonly pattern: string; readonly problems: readonly PatternParamProblem[] };

/**
 * The tree a choice gives: the node as given, or a copy of the pattern's tree with each param value (or its default)
 * written at its paths, arranged by the named arrangement or the pattern's first. The copy is ordinary nodes: nothing refers to the pattern afterwards. `base` is the node path
 * of the screen in the app (`$.screens.<name>`), which the slot paths start from. The pattern's look values become
 * suggestions below the theme (`suggest`), except its `fixed` paths; a param value written over them is the app's
 */
export function treeOf(choice: TreeChoice, patterns: PatternCatalog, base: string, suggest: Pick<UiAppValidator, 'suggestThemed'>, models?: PatternModels): TreeOutcome {
    if ('node' in choice) return { kind: 'tree', tree: choice.node, slots: [] };
    const found = patterns.get(choice.pattern);
    if (found === undefined) return { kind: 'unknown-pattern', pattern: choice.pattern, nearest: nearestNames(choice.pattern, patterns.names()) };
    const pattern = { ...found, tree: suggest.suggestThemed(found.tree as unknown as JsonObject, found.fixed ?? []) as unknown as typeof found.tree };
    const applied = applyPattern(pattern, (choice.params ?? {}) as Parameters<typeof applyPattern>[1], models, choice.arrangement);
    if (applied.tree === undefined || applied.errors.length > 0) {
        return {
            kind: 'pattern-params',
            pattern: choice.pattern,
            problems: applied.errors.map((error) => ({ param: paramOf(error.message), message: error.message }))
        };
    }
    const slots = applied.slots.map((slot) => ({ name: slot.name, path: slot.path === '' ? base : `${base}.${slot.path}`, description: slot.description }));
    return { kind: 'tree', tree: applied.tree as unknown as JsonObject, slots };
}

/** The part name a reference names, without its version range */
function nameOf(reference: unknown): string | undefined {
    return parsePartReference(reference)?.target;
}

/** A model with its base's fields merged in, when its base is the owner's */
async function fullModel(parts: Pick<UiPartRepository, 'findByName'>, name: string, depth = 0): Promise<ModelPart | undefined> {
    const model = (await parts.findByName('models', name))?.body as ModelPart | undefined;
    if (model === undefined || model.extends === undefined || depth > 4) return model;
    const baseName = nameOf(model.extends);
    const base = baseName === undefined ? undefined : await fullModel(parts, baseName, depth + 1);
    return base === undefined ? model : extendedModel(base, model);
}

/**
 * The models of an app's `uses.data` as a screen pattern reads them (`applyPattern`): `$.data.<binding>`, or a record
 * below it, to its model's fields in order, each with its label and, for a code field, its reference's codes and labels.
 * A binding whose dataset, model or reference the owner does not have reads as no model, and the pattern's defaults hold
 */
export async function patternModels(parts: Pick<UiPartRepository, 'findByName'>, data: JsonObject | undefined): Promise<PatternModels> {
    const bound = new Map<string, PatternModel>();
    for (const [binding, use] of Object.entries(data ?? {})) {
        if (typeof use !== 'object' || use === null || Array.isArray(use)) continue;
        const bind = use as JsonObject;
        const datasetName = nameOf(bind.dataset);
        const dataset = datasetName === undefined ? undefined : (await parts.findByName('data', datasetName))?.body as { model?: string } | undefined;
        const modelName = nameOf(bind.model ?? dataset?.model);
        const model = modelName === undefined ? undefined : await fullModel(parts, modelName);
        if (model === undefined) continue;
        const fields: PatternModel['fields'] = {};
        for (const [field, declared] of Object.entries(model.fields)) {
            const referenceName = declared.type === 'code' ? nameOf(declared.reference) : undefined;
            const reference = referenceName === undefined ? undefined : (await parts.findByName('references', referenceName))?.body as ReferencePart | undefined;
            fields[field] = {
                type: declared.type,
                ...(declared.label !== undefined && { label: declared.label }),
                ...(declared.required === true && { required: true }),
                ...(reference !== undefined && { codes: Object.fromEntries(Object.entries(reference.values).map(([code, value]) => [code, value.label])) })
            };
        }
        bound.set(binding, { fields });
    }
    return (path) => {
        const binding = /^\$\.data\.([^.]+)/.exec(path)?.[1];
        return binding === undefined ? undefined : bound.get(binding);
    };
}

/** The param a `SUI-PATTERN-PARAM` message names: its first quoted name */
function paramOf(message: string): string {
    return /"([^"]+)"/.exec(message)?.[1] ?? '';
}
