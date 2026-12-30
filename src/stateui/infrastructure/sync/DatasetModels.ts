import type { ServerWrite } from '@punyts/state-sync/authority';
import { checkRecord, localPartName, modelFields, readModel, resolveModel, SUBTYPE_KEY } from '@punyts/stateui-app/core';
import type { JsonValue as LibraryJsonValue, ModelField, ModelPart } from '@punyts/stateui-app/core';
import type { PartChangeListener } from '../../application/IndexedUiPartRepository.js';
import type { UiPartRepository } from '../../application/ports/UiPartRepository.js';
import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import { isAtOrBelow } from './dataWrites.js';
import { stampAdded } from './stamps.js';

/** The value at `segments` below `target` after `op` writes `value` there; objects on the way are copied */
export function applyAt(target: JsonValue | undefined, segments: readonly string[], op: ServerWrite['op'], value: JsonValue | undefined): JsonValue | undefined {
    const [head, ...rest] = segments;
    if (head === undefined) {
        if (op === 'delete') return undefined;
        if (op === 'merge' && isJsonObject(target) && isJsonObject(value)) return { ...target, ...value };
        return value;
    }
    const copy: Record<string, JsonValue> = { ...(isJsonObject(target) ? target : {}) };
    const next = applyAt(copy[head], rest, op, value);
    if (next === undefined) delete copy[head];
    else copy[head] = next;
    return copy;
}

export function segmentsBetween(above: string, below: string): string[] {
    return below === above ? [] : below.slice(above.length + 1).split('.');
}

export function descend(value: JsonValue | undefined, segments: readonly string[]): JsonValue | undefined {
    let current = value;
    for (const segment of segments) current = isJsonObject(current) ? current[segment] : undefined;
    return current;
}

/**
 * Why writes leave records of a dataset invalid, or undefined: the writes that reach `base` (the records' map, at,
 * below or above it) are applied to what `get` reads, and each record they touch is checked against the model.
 * Without a model nothing is checked but that the records are an object.
 *
 * `get` copies what it reads, and a record can be large (a mesh's geometry), so writes below the map read no more
 * than they need: writes of a whole record read that record; writes that set or reach below fields of a record that
 * exists read only those fields (and the record's subtype and dates when the check needs them), and those fields are
 * checked, with the same messages a check of the whole record gives for them. A problem in a field no write touches
 * does not refuse the write
 */
export function recordsReason(model: ModelPart | undefined, dataset: string, base: string, get: (path: string) => JsonValue | undefined, writes: readonly ServerWrite[]): string | undefined {
    const reaching = writes.filter((write) => isAtOrBelow(write.path, base) || isAtOrBelow(base, write.path));
    if (reaching.length === 0) return undefined;
    if (reaching.some((write) => isAtOrBelow(base, write.path))) return mapReason(model, dataset, base, get, reaching);
    // every write is below a record, so the records stay an object
    if (model === undefined) return undefined;
    const byKey = new Map<string, ServerWrite[]>();
    for (const write of reaching) {
        const [key] = segmentsBetween(base, write.path) as [string];
        byKey.set(key, [...(byKey.get(key) ?? []), write]);
    }
    const errors: string[] = [];
    for (const [key, keyed] of byKey) {
        const record = `${base}.${key}`;
        const whole = keyed.some((write) => {
            const [field] = segmentsBetween(record, write.path);
            return field === undefined || field === SUBTYPE_KEY;
        });
        errors.push(...((whole ? undefined : fieldErrors(model, key, record, get, keyed)) ?? recordErrors(model, key, record, get, keyed)));
    }
    return errors.length === 0 ? undefined : errors.join('; ');
}

/** The problems of one record after writes to it, read and checked whole */
function recordErrors(model: ModelPart, key: string, record: string, get: (path: string) => JsonValue | undefined, writes: readonly ServerWrite[]): string[] {
    let value = get(record);
    for (const write of writes) value = applyAt(value, segmentsBetween(record, write.path), write.op, write.value as JsonValue | undefined);
    return value === undefined ? [] : checkRecord(model, value as LibraryJsonValue, key).map((error) => error.message);
}

function isAbsent(value: JsonValue | undefined): boolean {
    return value === undefined || value === null;
}

/**
 * The problems of the fields writes set or reach below, each read only when a write reaches below it, checked with a
 * model of only those fields; undefined when the record may not exist (the model requires fields and the record holds
 * none of them), so it is checked whole
 */
function fieldErrors(model: ModelPart, key: string, record: string, get: (path: string) => JsonValue | undefined, writes: readonly ServerWrite[]): string[] | undefined {
    const values = new Map<string, JsonValue | undefined>();
    for (const write of writes) {
        const [field, ...rest] = segmentsBetween(record, write.path) as [string, ...string[]];
        const reads = rest.length > 0 || write.op === 'merge';
        const current = values.has(field) ? values.get(field) : reads ? get(`${record}.${field}`) : undefined;
        values.set(field, applyAt(current, rest, write.op, write.value as JsonValue | undefined));
    }
    const subtype = Object.keys(model.subtypes ?? {}).length > 0 ? get(`${record}.${SUBTYPE_KEY}`) : undefined;
    const fields = modelFields(model, typeof subtype === 'string' ? subtype : undefined);
    const required = Object.entries(fields).filter(([name, field]) => field.required === true && field.default === undefined && !values.has(name));
    if (required.length > 0 && required.every(([name]) => isAbsent(get(`${record}.${name}`)))) return undefined;
    const checked = new Set(values.keys());
    // thruDate is checked against fromDate: either written brings the other
    if (Object.hasOwn(fields, 'thruDate') && (checked.has('fromDate') || checked.has('thruDate'))) {
        for (const date of ['fromDate', 'thruDate']) {
            if (!checked.has(date)) values.set(date, get(`${record}.${date}`));
            checked.add(date);
        }
    }
    const picked: Record<string, ModelField> = {};
    for (const [name, field] of Object.entries(fields)) if (checked.has(name)) picked[name] = field;
    const partial: Record<string, JsonValue> = {};
    for (const [name, value] of values) if (value !== undefined) partial[name] = value;
    return checkRecord({ fields: picked }, partial as LibraryJsonValue, key).map((error) => error.message);
}

/** Why writes at or above the records' map leave it, or a record in it, invalid: the whole map is read */
function mapReason(model: ModelPart | undefined, dataset: string, base: string, get: (path: string) => JsonValue | undefined, writes: readonly ServerWrite[]): string | undefined {
    let records = get(base);
    const touched = new Set<string>();
    let whole = false;
    for (const write of writes) {
        const value = write.value as JsonValue | undefined;
        if (isAtOrBelow(write.path, base)) {
            const [key] = segmentsBetween(base, write.path);
            records = applyAt(records, segmentsBetween(base, write.path), write.op, value);
            if (key === undefined) whole = true;
            else touched.add(key);
        } else if (isAtOrBelow(base, write.path)) {
            records = descend(applyAt(get(write.path), [], write.op, value), segmentsBetween(write.path, base));
            whole = true;
        }
    }
    if (!whole && touched.size === 0) return undefined;
    if (records !== undefined && !isJsonObject(records)) return `${base} holds the records of the dataset "${dataset}", so it must be an object`;
    if (model === undefined || records === undefined) return undefined;
    const errors = [];
    for (const key of whole ? Object.keys(records) : touched) {
        const record = (records as JsonObject)[key];
        if (record !== undefined) errors.push(...checkRecord(model, record as LibraryJsonValue, key));
    }
    return errors.length === 0 ? undefined : errors.map((error) => error.message).join('; ');
}

interface Entry {
    model: string | undefined;
    fields: ModelPart | undefined;
    /** Whether the dataset's model was read: a write is checked only once it is */
    ready: boolean;
    loading: Promise<void>;
}

/**
 * The models of the owner's datasets, read from the stored parts and kept for synchronous checks: the dataset
 * authority's change handler and the instance's data gate check records with them (docs/design/statenet-requests.md,
 * R3b). A dataset is read the first time it is loaded (or primed from its namespace's state when its authority starts),
 * and again when its part or its model changes. A write that names another model is checked against it once it is read:
 * the part store reads it first (`prepare`), from the parts written in the same step when it is one of them
 */
export class DatasetModels {
    private readonly entries = new Map<string, Entry>();
    /** The fields of each model read so far, by model name: what records are checked with when a write names another model */
    private readonly models = new Map<string, ModelPart | undefined>();

    constructor(private readonly parts: Pick<UiPartRepository, 'findByName'>) {}

    /** Follows part changes; called once the part repository that tells of them exists */
    watch(onChange: (listener: PartChangeListener) => () => void): () => void {
        return onChange((kind, name) => {
            if (kind === 'data' && this.entries.has(name)) this.reload(name);
            if (kind === 'models') {
                // a rename tells only the new name, and a base's change changes the models extending it: no model read
                // before is kept, and every dataset with a model is read again
                this.models.clear();
                for (const [dataset, entry] of this.entries) if (entry.model !== undefined) this.reload(dataset);
            }
        });
    }

    /** Reads a dataset's model, once; later calls wait for the read under way */
    load(dataset: string): Promise<void> {
        const entry = this.entries.get(dataset);
        if (entry !== undefined) return entry.loading;
        return this.reload(dataset);
    }

    /**
     * Reads the model a dataset names, known from its namespace's state as its authority starts: the dataset's own part
     * is not read, since that read would wait for the authority being started. A read of it under way (a `load`, or a
     * reload after a model changed) waits for that authority too, so it is not waited for: the entry is replaced, and
     * the read under way lands on the old one. A failed read leaves the dataset unread, so a later `load` reads it again
     */
    prime(dataset: string, model: string | undefined): Promise<void> {
        const current = this.entries.get(dataset);
        if (current?.ready === true && current.model === model) return Promise.resolve();
        const entry: Entry = { model, fields: undefined, ready: false, loading: Promise.resolve() };
        this.entries.set(dataset, entry);
        entry.loading = (async () => {
            try {
                entry.fields = model === undefined ? undefined : await this.readModel(model);
                entry.ready = true;
            } catch {
                if (this.entries.get(dataset) === entry) this.entries.delete(dataset);
            }
        })();
        return entry.loading;
    }

    /** True once the dataset's model was read */
    loaded(dataset: string): boolean {
        return this.entries.get(dataset)?.ready === true;
    }

    /** The model a dataset's records are checked with now; undefined before `load`, or when there is none */
    fields(dataset: string): ModelPart | undefined {
        return this.entries.get(dataset)?.fields;
    }

    /** The model a dataset currently names; undefined before `load`, or when it names none */
    modelOf(dataset: string): string | undefined {
        return this.entries.get(dataset)?.model;
    }

    /**
     * The fields of the model named `model`, for a write that changes a dataset's model with its records: 'unread' when it
     * was not read yet (the write is refused, and the model is read, so a write tried again finds it)
     */
    fieldsOfModel(model: string): ModelPart | undefined | 'unread' {
        if (this.models.has(model)) return this.models.get(model);
        void this.readModel(model).catch(() => undefined);
        return 'unread';
    }

    /**
     * Reads a model before a write that names it is ordered, so the dataset's authority checks the records against it.
     * `body` is the model as the same step writes it (a model made or renamed together with the dataset), which is not
     * stored yet
     */
    async prepare(model: string, body?: unknown): Promise<void> {
        if (body !== undefined) {
            this.models.set(model, await this.resolve(model, readModel(body as LibraryJsonValue).model));
            return;
        }
        if (!this.models.has(model)) await this.readModel(model);
    }

    /**
     * Why a dataset's body leaves its records invalid against the model it names, as `prepare` read it, or undefined: a
     * step over several parts is checked before it is ordered, so a refusal is the part store's answer, not a token the
     * node fenced
     */
    recordsProblem(dataset: string, body: unknown): string | undefined {
        const { model, records } = (typeof body === 'object' && body !== null ? body : {}) as { model?: unknown; records?: unknown };
        if (typeof model !== 'string' || records === undefined) return undefined;
        const fields = this.models.get(model);
        return recordsReason(fields, dataset, '$', () => records as JsonValue, [{ path: '$', op: 'set', value: records as ServerWrite['value'] }]);
    }

    /** A dataset's body with the time stamps its new records lack, by the model `prepare` read (`stampAdded`) */
    stampAdded(body: unknown, before: unknown): unknown {
        const { model, records } = (isJsonObject(body as JsonValue) ? body : {}) as { model?: unknown; records?: unknown };
        if (typeof model !== 'string' || !isJsonObject(records as JsonValue)) return body;
        const old = isJsonObject(before as JsonValue) ? (before as { records?: unknown }).records : undefined;
        const stamped = stampAdded(this.models.get(model), isJsonObject((old ?? null) as JsonValue) ? (old as JsonObject) : {}, records as JsonObject, new Date().toISOString());
        return stamped === records ? body : { ...(body as JsonObject), records: stamped };
    }

    /**
     * Reads a model from the stored parts again, for a write its fields as read before refuse: another server may have
     * changed it, and that server's notice of the change may not have come yet. The datasets of that model are checked
     * with what is read
     */
    async refresh(model: string): Promise<void> {
        this.models.delete(model);
        const fields = await this.readModel(model);
        for (const entry of this.entries.values()) if (entry.ready && entry.model === model) entry.fields = fields;
    }

    /** Drops a model read for a step that did not land */
    forget(model: string): void {
        this.models.delete(model);
    }

    private async readModel(name: string): Promise<ModelPart | undefined> {
        const model = await this.parts.findByName('models', name);
        const fields = model === undefined ? undefined : await this.resolve(name, readModel(model.body as unknown as LibraryJsonValue).model);
        // a body `prepare` set meanwhile is the one a step is about to write, newer than the stored one read here
        if (!this.models.has(name)) this.models.set(name, fields);
        return this.models.get(name);
    }

    /**
     * A model with its bases applied (`extends`), each base read from the stored parts; undefined when the chain does
     * not resolve (a missing base, a cycle), so its records are left to the part checks
     */
    private async resolve(name: string, own: ModelPart | undefined): Promise<ModelPart | undefined> {
        if (own?.extends === undefined) return own;
        const found: Record<string, ModelPart> = { [name]: own };
        const load = async (reference: string | undefined): Promise<void> => {
            const local = localPartName(reference);
            if (local === undefined || Object.hasOwn(found, local)) return;
            const part = await this.parts.findByName('models', local);
            if (part === undefined) return;
            const base = readModel(part.body as unknown as LibraryJsonValue).model;
            if (base === undefined) return;
            found[local] = base;
            await load(base.extends);
        };
        await load(own.extends);
        return resolveModel(own, (reference) => found[localPartName(reference) ?? '']).model;
    }

    private reload(dataset: string): Promise<void> {
        const entry: Entry = this.entries.get(dataset) ?? { model: undefined, fields: undefined, ready: false, loading: Promise.resolve() };
        this.entries.set(dataset, entry);
        entry.loading = entry.loading
            .then(async () => {
                const part = await this.parts.findByName('data', dataset);
                entry.model = part?.body.model;
                entry.fields = entry.model === undefined ? undefined : await this.readModel(entry.model);
                entry.ready = true;
            })
            .catch(() => {
                // read again by the next `load`
                entry.fields = undefined;
                entry.ready = false;
                if (this.entries.get(dataset) === entry) this.entries.delete(dataset);
            });
        return entry.loading;
    }
}
