import { ANY_ARCHETYPE, ARCHETYPES } from '@punyts/stateui-app/core';
import type { ArchetypeScope } from '@punyts/stateui-app/core';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import { LIBRARY_KINDS } from '../../application/use-cases/LibraryParts.js';
import type { LibraryKind, WriteLibraryPartResult } from '../../application/use-cases/LibraryParts.js';
import type { TakeLibraryPartResult } from '../../application/use-cases/TakeLibraryPart.js';
import { PART_KINDS } from '../../domain/partName.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject } from '../../domain/JsonValue.js';
import { ARCHETYPE_SEARCH_TEXT, READ_ONLY, WRITES, defineInput, fail, succeed, withGuides } from './toolKit.js';
import type { ToolOutcome, UiToolDefinition } from './toolKit.js';

const REFERENCE_WRITE = defineInput({
    name: { type: 'string', required: true, description: 'The reference set name (ui_list kind "references"); a new name creates it' },
    expectedRevision: { type: 'integer', minimum: 1, description: 'The revision you last read. Leave it out to create the set' },
    reference: {
        type: 'object',
        required: true,
        description:
            'The whole set: { summary?, purposes?, dimension?, values }. values maps each code (a key name, never integer-like) to { label, description?, parent? (a code above it), symbol?, factor?, offset? }. A unit set has a dimension and a factor on every unit: the base unit is value * factor + offset'
    }
});

const LENS_WRITE = defineInput({
    name: { type: 'string', required: true, description: 'The lens name (ui_list kind "lenses"); a new name creates it' },
    expectedRevision: { type: 'integer', minimum: 1, description: 'The revision you last read. Leave it out to create the lens' },
    lens: {
        type: 'object',
        required: true,
        description:
            'The whole lens: { summary?, purposes?, from: model, to: model, operations }. operations maps each step name (a camelCase key such as renameCity) to a step, applied in the order written: { op: rename, field, to } | { op: move, from, to } | { op: add, field, default } | { op: remove, field } | { op: wrap, fields, into } | { op: unwrap, field } | { op: convert, field, units, to, from? } | { op: compute, field, expression }. Fields are dotted paths; expression is over $ the record'
    }
});

const BUNDLE_WRITE = defineInput({
    name: { type: 'string', required: true, description: 'The bundle name, <scope>.<subject>.bundle (ui_list kind "bundles"); a new name creates it' },
    expectedRevision: { type: 'integer', minimum: 1, description: 'The revision you last read. Leave it out to create the bundle' },
    bundle: {
        type: 'object',
        required: true,
        description:
            'The whole bundle: { title, summary, sources: [text], fits?: { form?, field?, jurisdiction? }, parts: { <kind>: [part name] }, terms?: { licence: free | sale | lease, credit?, price?: { amount, currency, period? } } }. parts names the parts of the subject by kind (models, references, lenses, data, logic, patterns, components, themes, apps), each one the owner has; never a bundle. terms makes it a pack: credit is the attribution its sources ask for; only a free pack can be taken until payments are built'
    }
});

const PROMPT_WRITE = defineInput({
    name: { type: 'string', required: true, description: 'The prompt name (ui_list kind "prompts"); a new name creates it' },
    expectedRevision: { type: 'integer', minimum: 1, description: 'The revision you last read. Leave it out to create the prompt' },
    prompt: {
        type: 'object',
        required: true,
        description:
            'The whole prompt: { summary?, purposes?, instructions, answer?, model? }. instructions says in plain words what to do with the input (classify, extract, summarize, draft). answer names the model whose record the answer is: its fields may be string, number, integer, boolean, date, dateTime, url, array (a list of strings), code or quantity, none sensitive. model is fast (default), balanced or strong'
    }
});

const LENS_APPLY = defineInput({
    lens: { type: 'string', required: true, description: 'The lens name' },
    dataset: { type: 'string', description: 'The dataset whose records to map; or records' },
    records: { type: 'object', description: 'Records by key to map, when there is no dataset' }
});

const VERSION = defineInput({
    kind: { type: 'string', enum: PART_KINDS, description: `The kind of the part: ${PART_KINDS.join(', ')}. Required but with take` },
    name: { type: 'string', description: 'The part name; with take, the name it gets here (the library name by default, such as common.party.person)' },
    take: { type: 'string', enum: ['link', 'copy'], description: 'Take a library part: link (read-only, follows the range) or copy (your own, a derived version); give from' },
    from: { type: 'string', description: 'With take: the library part, as ui_parts_search with library: true gives it, with a range: library.model.common.party.person@^1.0.0' },
    publish: { type: 'boolean', description: 'true writes the part with its new @version; leave it out to see the plan only' },
    base: { type: 'string', description: 'A derived part only: what it was taken from, <address>@<exact version>' },
    owner: { type: 'string', description: 'A derived part only: the owner its derived versions name (<base>+<owner>.<n>)' },
    expectedRevision: { type: 'integer', minimum: 1, description: 'The revision you last read; when the part has changed since, nothing is written' }
});

const PARTS_SEARCH = defineInput({
    need: { type: 'string', required: true, description: 'What the records are for, in plain words ("the people a company deals with", "units of length")' },
    kinds: { type: 'json', schema: { type: 'array', items: { type: 'string', enum: LIBRARY_KINDS } }, description: 'The kinds to search; models, references, lenses and bundles by default, every kind in the library (no datasets unless data is asked for; images and the other assets under assets)' },
    library: { type: 'boolean', description: 'true searches the library\'s released parts (any owner may take them with ui_version take) instead of your own' },
    archetype: { type: 'string', enum: [...ARCHETYPES, ANY_ARCHETYPE], description: ARCHETYPE_SEARCH_TEXT },
    limit: { type: 'integer', minimum: 1, maximum: 50, description: 'At most this many hits (10 by default)' }
});

const MODEL_RECORDS = defineInput({
    model: { type: 'string', required: true, description: 'The name of a composed model (one with composes)' }
});

function notFound(result: { what: string; nearest: readonly string[] }, name: string, argument: string): ToolOutcome {
    return fail('not-found', `No ${result.what} named "${name}"${result.nearest.length > 0 ? `; nearest: ${result.nearest.join(', ')}` : ''}`, { argument, nearest: result.nearest });
}

function writeOutcome(result: WriteLibraryPartResult, name: string, created: boolean, what: string): ToolOutcome {
    switch (result.kind) {
        case 'written':
            return succeed({ name, revision: result.revision, created, warnings: withGuides(result.warnings), ...(result.moreApps > 0 && { moreApps: result.moreApps }), ...(result.partWarnings.length > 0 && { partWarnings: result.partWarnings }) });
        case 'invalid-name':
            return fail('invalid-name', result.reason, { argument: 'name' });
        case 'duplicate-name':
            return fail('duplicate-name', `A ${what} named "${name}" already exists; read it with ui_get and pass expectedRevision to change it`, { argument: 'name' });
        case 'not-found':
            return fail('not-found', `No ${what} named "${name}"; leave expectedRevision out to create it`, { argument: 'name' });
        case 'conflict':
            return fail('conflict', `The ${what} is at revision ${result.currentRevision}, not the revision expected. Read it again with ui_get; nothing was written`, { currentRevision: result.currentRevision });
        case 'invalid':
            return fail(`invalid-${what === 'lens' || what === 'bundle' || what === 'prompt' ? what : 'reference'}`, `The ${what} has blocking errors; nothing was written. Each error names its path`, { errors: result.errors });
    }
}

/** What `ui_version` with take answers */
function takeOutcome(result: TakeLibraryPartResult, from: string | undefined): ToolOutcome {
    switch (result.kind) {
        case 'taken':
            return succeed({ parts: result.parts, version: result.version, conflicts: result.conflicts, warnings: result.warnings, ...(result.credit !== undefined && { credit: result.credit }) });
        case 'refused':
            return fail('pack-terms', 'The pack is not free: only a free pack can be taken until payments are built. Nothing was written', { errors: result.errors });
        case 'invalid':
            return fail('invalid-argument', from === undefined && result.argument === 'from' ? 'from is required with take' : result.reason, { argument: result.argument });
        case 'not-found':
            return fail('not-found', result.reason, { argument: 'from' });
        case 'name-taken':
            return fail('duplicate-name', `The name "${result.part.name}" (${result.part.kind}) is used by another part here; take the part under another name, or rename yours. Nothing was written`, { part: result.part });
        case 'conflict':
            return fail('conflict', `The part is at revision ${result.currentRevision}, not the revision read; nothing more was written`, { currentRevision: result.currentRevision });
        case 'invalid-part':
            return fail('invalid-part', 'The merged copy has blocking errors; nothing was written', { errors: result.errors });
    }
}

/** `ui_reference_write`, `ui_lens_write`, `ui_bundle_write`, `ui_prompt_write`, `ui_lens_apply`, `ui_version`, `ui_parts_search` and `ui_model_records`, when the server has parts */
export function createLibraryTools(useCases: Pick<UiBuilderUseCases, 'writeLibraryPart' | 'applyLens' | 'releasePart' | 'searchParts' | 'readComposed' | 'takeLibraryPart'>): readonly UiToolDefinition[] {
    const { writeLibraryPart, applyLens, releasePart, searchParts, readComposed, takeLibraryPart } = useCases;
    if (writeLibraryPart === undefined) return [];
    return [
        {
            name: 'ui_reference_write',
            description:
                'Build time: write a reference set whole: codes with labels that code fields take (statuses, currencies, taxa), or, with a dimension, the units a quantity field takes. A model field { type: code, reference } or { type: quantity, units } names it. A body without @version keeps the stored release. Returns { name, revision, created, warnings, partWarnings? }.',
            inputSchema: REFERENCE_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = REFERENCE_WRITE.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { name, expectedRevision, reference } = parsed.value;
                const result = await writeLibraryPart.execute({ kind: 'references', name, body: reference, ...(expectedRevision !== undefined && { expectedRevision }) });
                return writeOutcome(result, name, expectedRevision === undefined, 'reference set');
            }
        },
        {
            name: 'ui_lens_write',
            description:
                'Build time: write a lens whole: how records of one model map to another, by a closed list of steps (rename, move, add, remove, wrap, unwrap, convert, compute). An extension that overrides its base\'s fields ships a lens to the base. Try it with ui_lens_apply. Returns { name, revision, created, warnings, partWarnings? }.',
            inputSchema: LENS_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = LENS_WRITE.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { name, expectedRevision, lens } = parsed.value;
                const result = await writeLibraryPart.execute({ kind: 'lenses', name, body: lens, ...(expectedRevision !== undefined && { expectedRevision }) });
                return writeOutcome(result, name, expectedRevision === undefined, 'lens');
            }
        },
        {
            name: 'ui_bundle_write',
            description:
                'Build time: write a bundle whole: the parts of one subject named together by kind (its models, reference sets, datasets, logic, patterns, preview app), with a title, summary and sources. It holds no content; the owner must have every part it names. ui_version take of a bundle takes every part it names; with terms it is a pack (only a free one can be taken now). Returns { name, revision, created, warnings, partWarnings? }.',
            inputSchema: BUNDLE_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = BUNDLE_WRITE.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { name, expectedRevision, bundle } = parsed.value;
                const result = await writeLibraryPart.execute({ kind: 'bundles', name, body: bundle, ...(expectedRevision !== undefined && { expectedRevision }) });
                return writeOutcome(result, name, expectedRevision === undefined, 'bundle');
            }
        },
        {
            name: 'ui_prompt_write',
            description:
                'Build time: write a prompt whole: the instructions a model follows and the model of its answer, for the server-lane effect $.functions.host.ask, which sends a prompt with an input and writes the answer, a record checked against that model (ui_guide logic). Prompts and answers are never logged. Returns { name, revision, created, warnings, partWarnings? }.',
            inputSchema: PROMPT_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = PROMPT_WRITE.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { name, expectedRevision, prompt } = parsed.value;
                const result = await writeLibraryPart.execute({ kind: 'prompts', name, body: prompt, ...(expectedRevision !== undefined && { expectedRevision }) });
                return writeOutcome(result, name, expectedRevision === undefined, 'prompt');
            }
        },
        {
            name: 'ui_lens_apply',
            description: 'Build time: map the records of a dataset (or records you pass) through a lens, read only; nothing is written. Returns { records, errors }: a record a step fails on is left out, its error naming the step and the record key.',
            inputSchema: LENS_APPLY.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = LENS_APPLY.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { lens, dataset, records } = parsed.value;
                if ((dataset === undefined) === (records === undefined)) return fail('invalid-argument', 'Pass either dataset or records', { argument: 'dataset' });
                if (records !== undefined && !Object.values(records).every((record) => isJsonObject(record))) return fail('invalid-argument', 'records must map keys to record objects', { argument: 'records' });
                const result = await applyLens.execute({ lens, ...(dataset !== undefined && { dataset }), ...(records !== undefined && { records: records as Record<string, JsonObject> }) });
                switch (result.kind) {
                    case 'applied':
                        return succeed({ records: result.records, errors: result.errors });
                    case 'not-found':
                        return notFound(result, result.what === 'lens' ? lens : String(dataset), result.what === 'lens' ? 'lens' : 'dataset');
                    case 'invalid':
                        return fail('invalid-argument', result.reason, { argument: 'dataset' });
                }
            }
        },
        {
            name: 'ui_version',
            description:
                'Build time: plan or publish a release of a part of any kind, or take a library part (take, from). The bump follows what the change does to data written against the last release: a removed or retyped field, a removed code or a changed lens is major; an added optional field or code minor; words a patch. A first release is 1.0.0 with first: true and no bump; a part derived from a base (base, owner) gets <base version>+<owner>.<n>. Publishing is refused while the part names a model, reference set or dataset the owner lacks (a bundle: any part). Returns { version, hash, bump?, first?, unchanged, changes, previous?, revision, released }. take: link makes a read-only part reading the newest release in the range; copy your own part, released as <version>+<owner>.1, which taken again merges the newer release into your edits. What the part needs is linked too; a bundle takes every part it names (a pack only when free; credit is its attribution, shown where the parts are used). Returns { parts: [{ kind, name, take, from, version, kept? }], version, conflicts, warnings, credit? }.',
            inputSchema: VERSION.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = VERSION.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { kind, name, publish, base, owner, expectedRevision, take, from } = parsed.value;
                if (take !== undefined) return takeOutcome(await takeLibraryPart.execute({ take, from: from ?? '', ...(kind !== undefined && { kind }), ...(name !== undefined && { name }) }), from);
                if (from !== undefined) return fail('invalid-argument', 'from takes a library part: give take (link or copy) with it', { argument: 'take' });
                if (kind === undefined) return fail('invalid-argument', 'kind is required', { argument: 'kind' });
                if (name === undefined) return fail('invalid-argument', 'name is required', { argument: 'name' });
                const result = await releasePart.execute({
                    kind,
                    name,
                    publish: publish === true,
                    ...(base !== undefined && { base }),
                    ...(owner !== undefined && { owner }),
                    ...(expectedRevision !== undefined && { expectedRevision })
                });
                switch (result.kind) {
                    case 'planned':
                    case 'released': {
                        const { kind: outcome, ...plan } = result;
                        return succeed({ ...plan, released: outcome === 'released' });
                    }
                    case 'not-found':
                        return notFound(result, name, 'name');
                    case 'invalid':
                        return fail('invalid-argument', result.reason, { argument: result.argument });
                    case 'missing-targets':
                        return fail('missing-parts', `The part names parts the owner lacks (${result.missing.map((ref) => `${ref.kind} ${ref.name}`).join(', ')}); write them first; nothing was released`, { missing: result.missing });
                    case 'conflict':
                        return fail('conflict', `The part is at revision ${result.currentRevision}, not the revision expected; nothing was written`, { currentRevision: result.currentRevision });
                    case 'invalid-part':
                        return fail('invalid-part', 'The part has blocking errors; nothing was written', { errors: result.errors });
                }
            }
        },
        {
            name: 'ui_parts_search',
            description: 'Build time: search the owner\'s models, reference sets, lenses and bundles by need in plain words, before writing a new one; library: true searches the library\'s released models, reference sets, lenses, logic, patterns, components, themes, icons and bundles (kind bundles lists its subjects), to take with ui_version. Returns { hits: [{ kind, name, summary?, score, matched, from?, version?, terms? }] }, best first (terms: the licence and credit of a pack); a library hit\'s from is what ui_version takes.',
            inputSchema: PARTS_SEARCH.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = PARTS_SEARCH.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { need, kinds, limit, library, archetype } = parsed.value;
                const hits = await searchParts.execute({ need, ...(archetype !== undefined && { archetype: archetype as ArchetypeScope }), ...(kinds !== undefined && { kinds: kinds as readonly LibraryKind[] }), ...(limit !== undefined && { limit }), ...(library !== undefined && { library }) });
                if (hits === undefined) return fail('invalid-argument', 'This owner is the library: search its parts without library', { argument: 'library' });
                return succeed({ hits });
            }
        },
        {
            name: 'ui_model_records',
            description: 'Build and run time: the records of a composed model, computed now from the datasets of its sources; they are never stored. Returns { model, records, errors }, one record per root record.',
            inputSchema: MODEL_RECORDS.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = MODEL_RECORDS.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { model } = parsed.value;
                const result = await readComposed.execute({ model });
                switch (result.kind) {
                    case 'composed':
                        return succeed({ model, records: result.records, errors: result.errors });
                    case 'not-found':
                        return notFound(result, model, 'model');
                    case 'invalid':
                        return fail('invalid-argument', result.reason, { argument: 'model' });
                }
            }
        }
    ];
}
