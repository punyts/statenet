import { APP_COMPONENT, buildError, clipRigErrors, facetProblems, assetPartProblems, checkPattern, checkRecord, composedSourceProblems, lensTargets, sensitiveFields, localPartName, modelTargets, nearestNames, readBlueprint, readLens, readModel, readModule, readBundle, readPattern, readPrompt, answerSchema, readReference, isSubstitute, resolveModel, validateApp, versionProblems } from '@punyts/stateui-app/core';
import type { AppBlueprint, ComponentLibrary, JsonObject as LibraryJsonObject, FunctionLookup, JsonValue as LibraryJsonValue, LibraryEntry, Node, PartSource, PatternKind } from '@punyts/stateui-app/core';
import type { UiPartError } from '../application/ports/UiAppValidator.js';
import { PART_KIND_WORDS } from '../domain/partReferences.js';
import { PART_SHAPE_CODE } from '../domain/UiPart.js';
import { isJsonObject } from '../domain/JsonValue.js';
import type { PartKind } from '../domain/partName.js';
import type { UiBuildError } from '../domain/UiBuildError.js';
import type { UiPartBodies } from '../domain/UiPart.js';


export interface PartCheckContext {
    readonly library: ComponentLibrary;
    /** The operator's functions, which logic and expressions name by path (`SUI-LOGIC-FUNCTION`, `SUI-LOGIC-FUNCTION-FIT`) */
    readonly functions?: FunctionLookup;
    readonly isIconName: (name: string) => boolean;
    /** True for a token name the theme has; the `paint` validator reports an unknown `{token}` colour (`SUI-STATE-TOKEN`) */
    readonly hasToken?: (name: string) => boolean;
}

function shapeError(kind: PartKind, name: string, path: string, reason: string): UiBuildError {
    return { code: PART_SHAPE_CODE, statePath: path, message: `The ${PART_KIND_WORDS[kind]} "${name}" at ${path} is not valid: ${reason}` };
}

function isNode(value: unknown): boolean {
    return isJsonObject(value) && typeof value['component'] === 'string';
}

/** `validateApp` of the library, each error with the part that holds it */
export function assembledErrors(blueprint: AppBlueprint, parts: PartSource, name: string, context: PartCheckContext): UiPartError[] {
    return validateApp(blueprint, parts, context.library, {
        name,
        isIconName: context.isIconName,
        ...(context.hasToken !== undefined && { hasToken: context.hasToken }),
        ...(context.functions !== undefined && { functions: context.functions })
    }).errors.map((error) => ({ ...error }));
}

/** The errors one part holds when a probe app uses it: a bare app node with one screen of `root` */
function probeErrors(kind: PartKind, name: string, uses: AppBlueprint['uses'], root: Node, parts: PartSource, context: PartCheckContext): UiBuildError[] {
    const app: Node = { component: APP_COMPONENT } as Node;
    const probe: AppBlueprint = { start: 'main', app, screens: { main: { root } }, ...(uses !== undefined && { uses }) };
    return assembledErrors(probe, parts, `probe-${name}`, context).filter((error) => error.part.kind === kind && error.part.name === name);
}

function appErrors(name: string, body: UiPartBodies['apps'], parts: PartSource, context: PartCheckContext): UiBuildError[] {
    const read = readBlueprint(body as unknown as LibraryJsonValue);
    if (read.blueprint === undefined) return read.errors;
    return assembledErrors(read.blueprint, parts, name, context).filter((error) => error.part.kind === 'apps' && error.part.name === name);
}

function themeErrors(name: string, body: UiPartBodies['themes'], parts: PartSource, context: PartCheckContext): UiBuildError[] {
    const version = versionProblems(body as unknown as LibraryJsonObject, 'themes');
    if (version.length > 0) return version;
    if (!isJsonObject(body.tokens)) return [shapeError('themes', name, '$.tokens', 'needs an object of tokens')];
    if (body.overlays !== undefined && !isJsonObject(body.overlays)) return [shapeError('themes', name, '$.overlays', 'must be an object of overlays by name')];
    const facets = facetProblems(name, body);
    if (facets.length > 0) return facets;
    const themes = { ...parts.themes, [name]: body };
    if (body.facet === undefined) return probeErrors('themes', name, { themes: [name] }, { component: 'panel' } as Node, { ...parts, themes }, context);
    // A facet is checked as the one facet of a probe theme; the probe's errors are the facet's
    const probe = `probe-facet-${name}`;
    const probed = { ...themes, [probe]: { facets: { [body.facet]: name }, tokens: {} } };
    const app: Node = { component: APP_COMPONENT } as Node;
    const blueprint: AppBlueprint = { start: 'main', app, screens: { main: { root: { component: 'panel' } as Node } }, uses: { themes: [probe] } };
    return assembledErrors(blueprint, { ...parts, themes: probed }, `probe-${name}`, context)
        .filter((error) => error.part.kind === 'themes' && (error.part.name === name || error.part.name === probe))
        .map(({ part: _part, ...error }) => error);
}

/** A component in a probe app; one that belongs to an app is probed with that app's bindings, so it may link its data */
function componentErrors(name: string, body: UiPartBodies['components'], parts: PartSource, context: PartCheckContext, uses: AppBlueprint['uses'] | undefined): UiBuildError[] {
    const version = versionProblems(body as unknown as LibraryJsonObject, 'components');
    if (version.length > 0) return version;
    if (!isNode(body.tree)) return [shapeError('components', name, '$.tree', 'must be a node with a "component" name')];
    if (!Array.isArray(body.exposes)) return [shapeError('components', name, '$.exposes', 'must be a list of { path, description }')];
    const components = { ...parts.components, [name]: body };
    return probeErrors('components', name, uses, { component: name } as Node, { ...parts, components }, context);
}

/**
 * An asset (docs/design/assets.md): its shape first (`assetPartProblems`), then a shape or a prop as a composed
 * component of a probe app is, and an image's or a clip's records as a dataset's of its model are
 */
function assetErrors(name: string, body: UiPartBodies['assets'], parts: PartSource, context: PartCheckContext): UiBuildError[] {
    const version = isJsonObject(body as never) ? versionProblems(body as unknown as LibraryJsonObject, 'assets') : [];
    if (version.length > 0) return version;
    const shape = assetPartProblems(name, body as unknown as LibraryJsonValue).map((problem) => shapeError('assets', name, problem.path, problem.reason));
    if (shape.length > 0) return shape;
    if (body.type === 'shape' || body.type === 'prop') {
        const assets = { ...parts.assets, [name]: body };
        return probeErrors('assets', name, undefined, { component: name } as Node, { ...parts, assets }, context);
    }
    if (body.type === 'image' || body.type === 'clip') return datasetErrors(name, { model: body.model, records: body.records }, parts, 'assets');
    return [];
}

function datasetErrors(name: string, body: UiPartBodies['data'], parts: PartSource, kind: 'data' | 'assets' = 'data'): UiBuildError[] {
    if (kind === 'data') {
        const version = versionProblems(body as unknown as LibraryJsonObject, 'data');
        if (version.length > 0) return version;
    }
    if (!isJsonObject(body.records)) return [shapeError(kind, name, '$.records', 'must be an object of records by key')];
    if (kind === 'data' && body.audit !== undefined && typeof body.audit !== 'boolean') return [shapeError(kind, name, '$.audit', 'must be true or false')];
    if (body.model === undefined) {
        const notRecords = Object.keys(body.records).filter((key) => !isJsonObject(body.records[key]));
        return notRecords.map((key) => shapeError(kind, name, `$.records.${key}`, 'a record must be an object'));
    }
    if (typeof body.model !== 'string') return [shapeError(kind, name, '$.model', 'must be the name of a model')];
    const model = parts.models?.[body.model];
    if (model === undefined) {
        const near = nearestNames(body.model, Object.keys(parts.models ?? {}));
        return [shapeError(kind, name, '$.model', `the owner has no model "${body.model}"; nearest names: ${near.length > 0 ? near.join(', ') : '(none)'}`)];
    }
    if (model.composes !== undefined) return [shapeError(kind, name, '$.model', `"${body.model}" is a composed model, whose records are computed on read and never stored`)];
    // A clip (docs/design/scene-org.md) keys only its rig family's bones
    const clips = clipRigErrors(body.records as unknown as LibraryJsonValue, '$.records');
    if (clips.length > 0) return clips;
    const resolved = resolveModel(model, (target) => (localPartName(target) === undefined ? undefined : parts.models?.[localPartName(target) as string]));
    if (resolved.model === undefined) return resolved.errors.map((error) => ({ ...error, statePath: '$.model' }));
    const fit = resolved.model;
    const sensitive = sensitiveFields(fit);
    return Object.entries(body.records).flatMap(([key, record]) => [
        ...checkRecord(fit, record as LibraryJsonValue, key, { references: parts.references ?? {} }).map((error) => ({ ...error, statePath: `$.records.${key}` })),
        // a dataset's records are synced to every reader, so a sensitive value never sits in them
        ...sensitive
            .filter((field) => isJsonObject(record) && Object.hasOwn(record, field) && record[field] !== null)
            .map((field) => ({ ...buildError('SUI-MODEL-SENSITIVE', { path: `$.records.${key}.${field}`, key, name: field }), statePath: `$.records.${key}.${field}` }))
    ]);
}

/**
 * Warnings for the parts a model or a lens names that the owner has none of (`SUI-MODEL-REFERENCE`,
 * `SUI-LENS-REFERENCE`), with the nearest names. They never block a write: a bundle's parts are written one at a time,
 * in any order
 */
function targetWarnings(kind: 'models' | 'lenses', targets: { models: string[]; references: string[] }, parts: PartSource): UiBuildError[] {
    const code = kind === 'models' ? 'SUI-MODEL-REFERENCE' : 'SUI-LENS-REFERENCE';
    const warnings: UiBuildError[] = [];
    for (const [other, names, available] of [
        ['model', targets.models, parts.models ?? {}],
        ['reference set', targets.references, parts.references ?? {}]
    ] as const) {
        for (const name of names) {
            if (Object.hasOwn(available, name)) continue;
            const near = nearestNames(name, Object.keys(available));
            warnings.push(buildError(code, { path: '$', target: `"${name}"${near.length > 0 ? ` (nearest: ${near.join(', ')})` : ''}`, other }));
        }
    }
    return warnings;
}

/** A quantity field or a conversion that names a set without a dimension: a warning, since its units do not convert */
function unitSetWarnings(names: readonly string[], parts: PartSource, kind: 'models' | 'lenses'): UiBuildError[] {
    const code = kind === 'models' ? 'SUI-MODEL-REFERENCE' : 'SUI-LENS-REFERENCE';
    return names
        .filter((name) => parts.references?.[name] !== undefined && parts.references[name]?.dimension === undefined)
        .map((name) => buildError(code, { path: '$', target: `"${name}" as a unit set`, other: 'unit set with a dimension' }));
}

function modelErrors(name: string, body: UiPartBodies['models'], parts: PartSource): UiBuildError[] {
    const read = readModel(body as unknown as LibraryJsonValue);
    if (read.model === undefined) return read.errors;
    const units = [read.model.fields, ...Object.values(read.model.subtypes ?? {}).map((subtype) => subtype.fields)]
        .flatMap((fields) => Object.values(fields))
        .flatMap((field) => (field.type === 'quantity' ? [localPartName(field.units)] : []))
        .filter((name): name is string => name !== undefined);
    const warnings = [...targetWarnings('models', modelTargets(read.model), parts), ...unitSetWarnings(units, parts, 'models')];
    for (const source of Object.values(read.model.composes ?? {})) {
        if (parts.datasets?.[source.dataset] === undefined) warnings.push(buildError('SUI-MODEL-REFERENCE', { path: '$.composes', target: `"${source.dataset}"`, other: 'dataset' }));
    }
    if (read.model.composes !== undefined) {
        const own = (local: string | undefined) => (local !== undefined && Object.hasOwn(parts.models ?? {}, local) ? parts.models?.[local] : undefined);
        const sourceErrors = composedSourceProblems(read.model, {
            model: (target) => {
                const found = own(localPartName(target));
                return found === undefined ? undefined : resolveModel(found, (next) => own(localPartName(next))).model;
            },
            datasetModel: (dataset) => (Object.hasOwn(parts.datasets ?? {}, dataset) ? (parts.datasets?.[dataset]?.model ?? null) : undefined)
        });
        if (sourceErrors.length > 0) return [...sourceErrors, ...warnings];
    }
    if (read.model.extends === undefined || localPartName(read.model.extends) === undefined) return warnings;
    // a base the owner has: the chain must end; one it has not is a warning above
    const own = read.model;
    const resolved = resolveModel(own, (target) => {
        const local = localPartName(target);
        if (local === undefined) return undefined;
        return local === name ? own : parts.models?.[local];
    });
    // a missing base is a warning above; any other failure blocks the write
    if (resolved.failure !== undefined && resolved.failure !== 'missing') return [...resolved.errors, ...warnings];
    const baseName = localPartName(own.extends) as string;
    const base = parts.models?.[baseName];
    const baseModel = base === undefined ? undefined : resolveModel(base, (target) => parts.models?.[localPartName(target) ?? '']).model;
    if (baseModel !== undefined && !isSubstitute(baseModel, own)) {
        const lensed = Object.values(parts.lenses ?? {}).some((lens) => localPartName(lens.from) === name && localPartName(lens.to) === baseName);
        if (!lensed) warnings.push(buildError('SUI-MODEL-SUBSTITUTE', { path: '$.extends', target: `"${baseName}"` }));
    }
    return warnings;
}

function lensErrors(body: UiPartBodies['lenses'], parts: PartSource): UiBuildError[] {
    const read = readLens(body as unknown as LibraryJsonValue);
    if (read.lens === undefined) return read.errors;
    const targets = lensTargets(read.lens);
    return [...targetWarnings('lenses', targets, parts), ...unitSetWarnings(targets.references, parts, 'lenses')];
}

/**
 * A prompt by its reader; the model of its answer, when the owner has it, must be answerable (`answerSchema`), and one the
 * owner lacks is a warning, as a model's missing targets are
 */
function promptErrors(body: UiPartBodies['prompts'], parts: PartSource): UiBuildError[] {
    const read = readPrompt(body as unknown as LibraryJsonValue);
    if (read.prompt?.answer === undefined) return read.errors;
    const name = read.prompt.answer;
    const models = parts.models ?? {};
    const model = Object.hasOwn(models, name) ? models[name] : undefined;
    if (model === undefined) {
        const near = nearestNames(name, Object.keys(models));
        return [buildError('SUI-PROMPT-REFERENCE', { path: '$.answer', target: `"${name}"${near.length > 0 ? ` (nearest: ${near.join(', ')})` : ''}` })];
    }
    const resolved = resolveModel(model, (target) => (localPartName(target) === undefined ? undefined : models[localPartName(target) as string]));
    if (resolved.model === undefined) return [];
    return answerSchema(resolved.model, parts.references ?? {}).errors;
}

/** The file-like path a pattern part's errors name, as a library pattern's name its file */
export function patternFile(name: string): string {
    return `patterns/${name}.pattern.json`;
}

/**
 * A pattern is checked as the library build checks its patterns (`readPattern` and `checkPattern` of the library):
 * shape and purposes, components, nodes, slot and param paths.  The owner's components
 * count as composed components of the library, so a pattern may use them
 */
function patternErrors(name: string, body: UiPartBodies['patterns'], parts: PartSource, context: PartCheckContext): UiBuildError[] {
    const file = patternFile(name);
    const read = readPattern(body as unknown as LibraryJsonValue, file, (isJsonObject(body) ? body.kind : undefined) as PatternKind);
    if (read.pattern === undefined) return read.errors;
    const owned = Object.fromEntries(
        Object.entries(parts.components ?? {})
            .filter(([component]) => !Object.hasOwn(context.library, component))
            .map(([component, part]) => [component, { tier: 'composed', tree: part.tree } satisfies LibraryEntry])
    );
    return checkPattern(read.pattern, { ...context.library, ...owned }, file);
}

/**
 * The errors of one part on its own. Apps, logic modules, models, reference sets and lenses have readers in the library
 * (a model or a lens also warns of the parts it names that the owner lacks); a theme (its facets' shape first; a facet
 * as the one facet of a probe theme) and a component are checked as a probe app that uses them would be, keeping only the errors the part holds; a dataset's
 * records are checked against its model, each error at `$.records.{key}`; a pattern as the library build checks one; a
 * bundle by its reader (the parts it names are the write's check)
 */
/** `uses`: the bindings of the app a component belongs to, bound in its probe */
export function partErrors<K extends PartKind>(kind: K, name: string, body: UiPartBodies[K], parts: PartSource, context: PartCheckContext, uses?: AppBlueprint['uses']): UiBuildError[] {
    switch (kind) {
        case 'apps':
            return appErrors(name, body as UiPartBodies['apps'], parts, context);
        case 'themes':
            return themeErrors(name, body as UiPartBodies['themes'], parts, context);
        case 'logic':
            return readModule(body as unknown as LibraryJsonValue).errors;
        case 'models':
            return modelErrors(name, body as UiPartBodies['models'], parts);
        case 'references':
            return readReference(body as unknown as LibraryJsonValue).errors;
        case 'lenses':
            return lensErrors(body as UiPartBodies['lenses'], parts);
        case 'data':
            return datasetErrors(name, body as UiPartBodies['data'], parts);
        case 'components':
            return componentErrors(name, body as UiPartBodies['components'], parts, context, uses);
        case 'bundles':
            // whether the owner has the parts it names is checked by the write, which lists every kind
            return readBundle(body as unknown as LibraryJsonValue).errors;
        case 'patterns':
            return patternErrors(name, body as UiPartBodies['patterns'], parts, context);
        case 'assets':
            return assetErrors(name, body as UiPartBodies['assets'], parts, context);
        case 'prompts':
            return promptErrors(body as UiPartBodies['prompts'], parts);
        default:
            return [shapeError(kind, name, '$', 'its kind has no check')];
    }
}
