import { MODEL_FIELD_TYPES, VALIDATORS } from '@punyts/stateui-app/core';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import { MODEL_HEADER_KEYS } from '../../application/use-cases/WriteModel.js';
import type { ModelHeaderKey, ModelOperation } from '../../application/use-cases/WriteModel.js';
import { MAX_OPERATIONS_PER_WRITE } from '../../domain/limits.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import { WRITES, defineInput, fail, succeed, withGuides } from './toolKit.js';
import type { ParsedArguments, ToolOutcome, UiToolDefinition } from './toolKit.js';

const VALIDATOR_NAMES = Object.keys(VALIDATORS).sort();

/** The keys of a field declaration an operation item carries, beyond `type` */
const DECLARATION_KEYS = ['default', 'required', 'validators', 'embed', 'label', 'description', 'model', 'reference', 'units', 'sensitive', 'stamp', 'from', 'expression'] as const;

const MODEL_ITEMS = {
    op: {
        type: 'string',
        required: true,
        enum: ['set', 'remove', 'subtype', 'removeSubtype'],
        description: 'set adds a field or replaces its whole declaration; remove takes the field out; subtype adds a subtype (or sets its summary); removeSubtype takes a subtype out with its fields'
    },
    field: { type: 'string', description: 'set and remove, required: the field name, a key name' },
    subtype: { type: 'string', description: 'set and remove: the subtype whose field it is (leave out for the model\'s own); subtype and removeSubtype, required: the subtype name' },
    summary: { type: 'string', description: 'subtype only: what records of the subtype are' },
    type: { type: 'string', enum: MODEL_FIELD_TYPES, description: 'set only, required: the type of the field\'s values' },
    label: { type: 'string', description: 'set only: the field\'s label for people' },
    description: { type: 'string', description: 'set only: what the field holds' },
    model: { type: 'string', description: 'set, a reference field only (required): the model whose record keys it holds, a model name, an address with an @range or a {param}' },
    reference: { type: 'string', description: 'set, a code field only (required): the reference set its codes come from' },
    units: { type: 'string', description: 'set, a quantity field only (required): the unit set (a reference set with a dimension) of its { value, unit, uncertainty? }' },
    sensitive: { type: 'boolean', description: 'set only: true keeps the value on the server, never synced, logged or embedded' },
    stamp: { type: 'string', enum: ['actor', 'now'], description: 'set only: the server sets the value when a record is added and refuses any other; actor is the party of the person who adds it (reference or string), now the time (dateTime); a change never alters it' },
    from: { type: 'string', description: 'set, a composed model\'s field only: <source>.<field> it is picked from' },
    expression: { type: 'string', description: 'set, a composed model\'s field only: an expression over the sources ($.order.price * $.order.quantity)' },
    default: { type: 'json', description: 'set only: the value a record without one takes; it must fit the type and the validators' },
    required: { type: 'boolean', description: 'set only: true when every record must hold a value (unless there is a default)' },
    validators: { type: 'object', description: `set only: validator name to its options, from the closed set: ${VALIDATOR_NAMES.join(', ')}; for example { "oneOf": ["open", "closed"], "length": { "max": 80 }, "pattern": "^[A-Z]{3}$" } (oneOf takes the list itself)` },
    embed: { type: 'boolean', description: 'set only, a string field only: true makes the field of each record searchable by meaning on a server with embeddings (the similar call); other servers ignore it' }
} as const;

const HEADER_FIELDS = {
    summary: { type: 'json', description: 'What a record is, for search; null removes it' },
    purposes: { type: 'json', description: 'A list of what the model is for, for search; null removes it' },
    fits: {
        type: 'json',
        description: 'Where the model is meant to be used: { form?, field?, jurisdiction? }, each a list of codes ("enterprise", "us"; "any" for every one), as a variant of a library model for one organisation form; null removes it'
    },
    roleOf: { type: 'json', description: 'A role model: the model whose record plays the role (records get player, fromDate, thruDate); null removes it' },
    relates: { type: 'json', description: 'A relationship model: { from, to }, two models (records get from, to, fromDate, thruDate); null removes it' },
    classifies: { type: 'json', description: 'A dated classification: { of: model, by: reference set } (records get subject, code, fromDate, thruDate); null removes it' },
    extends: {
        type: 'json',
        description: 'The base model (a name, or an address with an @range): the model is the base\'s with its fields and subtypes added; a field of a base field\'s name overrides it. Only additions: a substitute, whose records count as the base\'s. Any override: not a substitute; ship a lens to the base. null removes it'
    },
    composes: {
        type: 'json',
        description: 'A read-only composed model: sources by name, in order, { model, dataset, join? }; the first is the root, each other joins an earlier one (join "order.customer"). Every field then has from or expression. Records are computed on read, never stored. null removes it'
    }
} as const;

const MODEL_WRITE = defineInput({
    ...HEADER_FIELDS,
    model: { type: 'string', required: true, description: 'The model name (ui_list kind "models"); a new name creates the model' },
    expectedRevision: { type: 'integer', minimum: 1, description: 'The revision you last read. Leave it out to create the model; when the model has changed since, nothing is written' },
    operations: {
        type: 'list',
        minItems: 1,
        maxItems: MAX_OPERATIONS_PER_WRITE,
        description: `The field changes, applied in order as one checked write (at most ${MAX_OPERATIONS_PER_WRITE})`,
        items: MODEL_ITEMS
    }
});

type ModelItem = ParsedArguments<typeof MODEL_ITEMS>;

function misplaced(index: number, name: string, message: string, details: Record<string, unknown> = {}): ToolOutcome {
    return fail('invalid-argument', `operations[${index}].${name} ${message}`, { argument: `operations[${index}].${name}`, ...details });
}

/** One parsed item as a model operation, or the argument error for a missing, misplaced or unknown field */
function toOperation(item: ModelItem, index: number): ModelOperation | ToolOutcome {
    if (item.op === 'subtype' || item.op === 'removeSubtype') {
        if (item.subtype === undefined) return misplaced(index, 'subtype', `is required for ${item.op}`);
        const allowed = item.op === 'subtype' ? ['op', 'subtype', 'summary'] : ['op', 'subtype'];
        const extra = Object.keys(item).find((name) => !allowed.includes(name) && item[name as keyof ModelItem] !== undefined);
        if (extra !== undefined) return misplaced(index, extra, `is not allowed for ${item.op}`);
        return item.op === 'subtype'
            ? { op: 'subtype', subtype: item.subtype, ...(item.summary !== undefined && { summary: item.summary }) }
            : { op: 'removeSubtype', subtype: item.subtype };
    }
    if (item.field === undefined) return misplaced(index, 'field', `is required for ${item.op}`);
    if (item.summary !== undefined) return misplaced(index, 'summary', 'is only for subtype');
    const where = item.subtype === undefined ? {} : { subtype: item.subtype };
    if (item.op === 'remove') {
        const extra = (['type', ...DECLARATION_KEYS] as const).find((name) => item[name] !== undefined);
        return extra === undefined ? { op: 'remove', field: item.field, ...where } : misplaced(index, extra, 'is not allowed for remove');
    }
    if (item.type === undefined) return misplaced(index, 'type', `is required for set; one of: ${MODEL_FIELD_TYPES.join(', ')}`, { allowed: MODEL_FIELD_TYPES });
    const unknown = Object.keys(item.validators ?? {}).find((name) => !Object.hasOwn(VALIDATORS, name));
    if (unknown !== undefined) return misplaced(index, 'validators', `has no validator "${unknown}"; the validators are: ${VALIDATOR_NAMES.join(', ')}`, { allowed: VALIDATOR_NAMES });
    const declaration: Record<string, JsonValue> = { type: item.type };
    for (const key of DECLARATION_KEYS) if (item[key] !== undefined) declaration[key] = item[key] as JsonValue;
    return { op: 'set', field: item.field, declaration, ...where };
}

/** `ui_model_write`, when the server has parts */
export function createModelTools(useCases: Pick<UiBuilderUseCases, 'writeModel'>): readonly UiToolDefinition[] {
    const { writeModel } = useCases;
    if (writeModel === undefined) return [];
    return [
        {
            name: 'ui_model_write',
            description: `Build time: write a model, the typed fields of the records of its datasets and person bindings. Operations set a field's whole declaration (of the model or of a subtype) or remove it, and add or remove subtypes (a record names its subtype). The model keys (summary, purposes, fits, roleOf, relates, classifies, extends, composes) are set whole; null removes one. Leave expectedRevision out to create the model; pass it to change one. The model is checked and written as one change, or not at all. Returns { model, revision, created, warnings, datasetWarnings, readers }: datasetWarnings lists the datasets whose records no longer fit ({ dataset, keys, invalidCount }; fix them with ui_data_write), readers the apps and logic modules whose paths read a removed field ({ kind, name, paths }), warnings the apps that now have errors, and partWarnings (when there are any) what the model names that the owner lacks, or an extension that overrides without a lens.`,
            inputSchema: MODEL_WRITE.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = MODEL_WRITE.parse(args);
                if (!parsed.ok) return fail('invalid-argument', parsed.message, { argument: parsed.argument });
                const { model, expectedRevision } = parsed.value;
                const header: Partial<Record<ModelHeaderKey, JsonValue>> = {};
                for (const key of MODEL_HEADER_KEYS) if (parsed.value[key] !== undefined) header[key] = parsed.value[key] as JsonValue;
                if (parsed.value.operations === undefined && Object.keys(header).length === 0) {
                    return fail('invalid-argument', 'Pass operations, a model key to set, or both', { argument: 'operations' });
                }
                const operations: ModelOperation[] = [];
                for (const [index, item] of (parsed.value.operations ?? []).entries()) {
                    const converted = toOperation(item, index);
                    if (!('op' in converted)) return converted;
                    operations.push(converted);
                }
                const result = await writeModel.execute({ model, operations, header, ...(expectedRevision !== undefined && { expectedRevision }) });
                switch (result.kind) {
                    case 'written':
                        return succeed({
                            model,
                            revision: result.revision,
                            created: result.created,
                            warnings: withGuides(result.warnings),
                            ...(result.moreApps > 0 && { moreApps: result.moreApps }),
                            datasetWarnings: result.datasetWarnings,
                            ...(result.partWarnings.length > 0 && { partWarnings: result.partWarnings }),
                            readers: result.readers
                        });
                    case 'invalid-name':
                        return fail('invalid-name', result.reason, { argument: 'model' });
                    case 'duplicate-name':
                        return fail('duplicate-name', `A model named "${model}" already exists; read it with ui_get and pass expectedRevision to change it`, { argument: 'model' });
                    case 'not-found':
                        return fail('not-found', `No model named "${model}"${result.nearest.length > 0 ? `; nearest: ${result.nearest.join(', ')}` : '; leave expectedRevision out to create it'}`, {
                            argument: 'model',
                            nearest: result.nearest
                        });
                    case 'conflict':
                        return fail('conflict', `The model is at revision ${result.currentRevision}, not the revision expected. Read it again with ui_get; nothing was written`, {
                            currentRevision: result.currentRevision
                        });
                    case 'invalid-operation':
                        return fail('invalid-operation', `Operation ${result.index} could not be applied: ${result.error.message}`, { index: result.index, errors: [result.error] });
                    case 'invalid':
                        return fail('invalid-model', 'The model has blocking errors; nothing was written. Each error names its path', { errors: result.errors });
                }
            }
        }
    ];
}
