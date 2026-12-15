/**
 * A logic unit as a form (docs/design/magnetic-editor-logic-forms.md): `unitForm` turns a unit into a flat list of
 * lines, or names the first part of it the form does not hold; `unitValue` builds the unit back from the lines. A unit
 * fits when the round trip gives it back. The edits (`unitChosen`, `unitAdded`, `unitMoved` and `unitRemoved`)
 * answer the form drawn again.
 *
 * These functions are also the page script's own: `LOGIC_FORMS_JS` is their text. So each must stay self-contained,
 * using only its arguments, the language, the others of this file and `LOGIC_COMMAND_SHAPES` by name
 */
import { LOGIC_COMMAND_SHAPES } from '@punyts/stateui-app/core';

/** The groups of an app's logic a form edits */
export type LogicGroup = 'rules' | 'machines' | 'tables' | 'computes' | 'effects';

/** A scalar a line holds; null is left out */
export type LineValue = string | number | boolean | null;

/** A choice of a choice line: its value, a text key of `views.logic.*` (or none for a name), and a name it shows */
export interface LineOption {
    readonly value: string | number | boolean;
    readonly label?: string;
    readonly title?: string;
}

/**
 * One line of a form. `path` is where in the unit it writes (`do.0.target`); a step `@l3` is the value of line `l3`
 * (an input's name), and '' writes nothing. `key` stays the same across redraws while the unit's shape does
 */
export interface FormLine {
    readonly id: string;
    readonly key: string;
    readonly kind: 'heading' | 'choice' | 'text' | 'number' | 'toggle' | 'note';
    /** A text key of `views.logic.*` */
    readonly label: string;
    value: LineValue;
    readonly path: string;
    /** What a line is for: a choice that changes what follows redraws the form */
    readonly role?: string;
    readonly options?: readonly LineOption[];
    /** A number line shown in seconds and written in milliseconds */
    readonly seconds?: boolean;
    /** A text line whose '' is written: a literal text */
    readonly literal?: boolean;
    /** A toggle that writes `*` (Any other value) when on */
    readonly other?: boolean;
    /** A heading's container, written when nothing below it writes: a list, a map or '' */
    readonly container?: 'list' | 'map' | 'text';
    /** A heading's Add (what it adds), Move up and Remove, and a condition's Remove */
    readonly add?: string;
    readonly up?: boolean;
    readonly remove?: boolean;
    /** Values to read: a name, the state names of a machine */
    readonly words?: readonly string[];
}

/** A form: its lines, the keys of the unit it keeps without a line (`runs`), the choices no value holds, and the optional lines opened */
export interface UnitForm {
    readonly group: LogicGroup;
    readonly lines: FormLine[];
    readonly kept: Readonly<Record<string, unknown>>;
    readonly held: Readonly<Record<string, LineValue>>;
    readonly open: readonly string[];
}

/** What a unit holds that the form does not: shown in words, and the unit opens as JSON */
export type FitsNot = 'shape' | 'key' | 'query' | 'merge' | 'pull' | 'call' | 'navigateParams' | 'await' | 'listCondition' | 'objectValue' | 'delay' | 'tooMany' | 'bucket';

/** A place a form reads or writes: its path and the type of value it holds */
export interface LogicPlace {
    readonly path: string;
    readonly type: 'boolean' | 'number' | 'text' | 'records' | 'record' | 'any';
    readonly values?: readonly string[];
    readonly field?: string;
    readonly part?: string;
    readonly property?: string;
}

/** A group of the place chooser: a dataset, each record of a dataset, a record of the app's own data, the parts, the screen shown, a path typed */
export interface LogicPlaceGroup {
    readonly key: string;
    readonly kind: 'dataset' | 'each' | 'model' | 'parts' | 'screen' | 'typed';
    readonly title?: string;
    readonly places: readonly LogicPlace[];
}

/** What a place is for: read, write, a record of a dataset (Remove the record), a button pressed */
export type PlaceUse = 'read' | 'write' | 'record';

/** The app-wide scope a form reads (`GET /scope` without a path, and `functions` of `GET views/logic`) */
export interface LogicScope {
    readonly screens?: readonly { readonly name: string; readonly title?: string; readonly needs?: readonly string[] }[];
    readonly datasets?: readonly { readonly path: string; readonly name?: string; readonly kind: string; readonly fields: readonly { readonly name: string; readonly type: string; readonly required?: boolean }[] }[];
    readonly parts?: readonly {
        readonly name: string;
        readonly named?: boolean;
        readonly component?: string;
        readonly label?: string;
        readonly properties?: readonly { readonly name: string; readonly type: unknown; readonly values?: readonly string[] }[];
    }[];
    /** Every `as` of the app's rules and machines */
    readonly results?: readonly { readonly name: string; readonly unit?: string }[];
    readonly functions?: readonly { readonly path: string; readonly kind: string; readonly summary?: string; readonly inputs?: unknown; readonly outputs?: unknown }[];
}

/** The type of a scope property or field as a place holds it */
export function placeType(type: unknown): LogicPlace['type'] {
    const types = Array.isArray(type) ? type : [type];
    if (types.length === 1 && types[0] === 'boolean') return 'boolean';
    if (types.length > 0 && types.every((each) => each === 'number' || each === 'integer')) return 'number';
    if (types.length > 0 && types.every((each) => each === 'string' || each === 'url' || each === 'icon')) return 'text';
    return 'any';
}

/**
 * The groups of the place chooser for a use, in its order: each dataset (itself, read only) and each record of it
 * (`{id}`, its fields, or the record for `record`), each record of the app's own data, the named parts (their
 * properties, and `pressed` of a button for read), the screen shown (read), and a path typed
 */
export function logicPlaces(scope: LogicScope | null | undefined, use: PlaceUse): LogicPlaceGroup[] {
    const groups: LogicPlaceGroup[] = [];
    const datasets = (scope && scope.datasets) || [];
    for (const dataset of datasets) {
        const title = dataset.name || dataset.path.split('.').pop() || dataset.path;
        if (dataset.kind === 'dataset') {
            if (use === 'read') groups.push({ key: 'dataset:' + dataset.path, kind: 'dataset', title, places: [{ path: dataset.path, type: 'records' }] });
            const places: LogicPlace[] = use === 'record'
                ? [{ path: dataset.path + '.{id}', type: 'record' }]
                : dataset.fields.map((field) => ({ path: dataset.path + '.{id}.' + field.name, type: placeType(field.type), field: field.name }));
            if (places.length > 0) groups.push({ key: 'each:' + dataset.path, kind: 'each', title, places });
        } else if (use !== 'record') {
            const places = dataset.fields.map((field) => ({ path: dataset.path + '.' + field.name, type: placeType(field.type), field: field.name }));
            if (places.length > 0) groups.push({ key: 'model:' + dataset.path, kind: 'model', title, places });
        }
    }
    if (use !== 'record') {
        const places: LogicPlace[] = [];
        for (const part of (scope && scope.parts) || []) {
            if (part.named === false) continue;
            for (const property of part.properties || []) {
                const values = property.values;
                places.push(values ? { path: '#' + part.name + '.' + property.name, type: 'text', values, part: part.name, property: property.name } : { path: '#' + part.name + '.' + property.name, type: placeType(property.type), part: part.name, property: property.name });
            }
            if (use === 'read' && part.component === 'button') places.push({ path: '#' + part.name + '.pressed', type: 'boolean', part: part.name, property: 'pressed' });
        }
        if (places.length > 0) groups.push({ key: 'parts', kind: 'parts', places });
    }
    if (use === 'read') groups.push({ key: 'screen', kind: 'screen', places: [{ path: '$.route.screen', type: 'text' }] });
    groups.push({ key: 'typed', kind: 'typed', places: [] });
    return groups;
}

/** Whether a value is a JSON object */
function formRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a text is one whole `{{ … }}` expression */
function formExpression(value: unknown): boolean {
    return typeof value === 'string' && /^\{\{[\s\S]*\}\}$/.test(value.trim());
}

/** A builder of lines: the lines so far, the scope, what the last form held and opened, and the first part that does not fit */
interface FormBuilder {
    lines: FormLine[];
    readonly scope: LogicScope | null | undefined;
    readonly held: Record<string, LineValue>;
    readonly open: readonly string[];
    problem: FitsNot | null;
}

/**
 * Adds a line, its id made from its key: a line keeps its id while the lines before it come and go, and another line
 * never takes it, so the side panel never shows one line in the row of another
 */
function formLine(b: FormBuilder, line: Omit<FormLine, 'id'>): FormLine {
    const stem = 'l_' + line.key.replace(/[^A-Za-z0-9_-]/g, '_');
    let id = stem;
    for (let n = 2; b.lines.some((each) => each.id === id); n++) id = stem + '_' + n;
    const made = { id, ...line } as FormLine;
    b.lines.push(made);
    return made;
}

/** Notes the first part of the unit the form does not hold */
function formMiss(b: FormBuilder, problem: FitsNot): void {
    if (b.problem === null) b.problem = problem;
}

/** Notes a key the form has no line for */
function formKeys(b: FormBuilder, value: unknown, keys: readonly string[]): void {
    if (formRecord(value) && Object.keys(value).some((key) => !keys.includes(key))) formMiss(b, 'key');
}

/** A choice no value holds: what the last form held at the key, else the default */
function formHeld(b: FormBuilder, key: string, fallback: LineValue): LineValue {
    return Object.prototype.hasOwnProperty.call(b.held, key) ? (b.held[key] as LineValue) : fallback;
}

/** The place lines: a group choice, then a place of it (a typed path in the typed group); answers the place chosen */
function formPlace(b: FormBuilder, label: string, path: string, current: unknown, use: PlaceUse, key: string): LogicPlace | undefined {
    if (current !== undefined && typeof current !== 'string') formMiss(b, 'shape');
    const groups = logicPlaces(b.scope, use);
    const text = typeof current === 'string' ? current : undefined;
    const holding = text === undefined ? undefined : groups.find((group) => group.places.some((place) => place.path === text));
    const chosen = text === undefined ? formHeld(b, key + '#group', null) : holding ? holding.key : 'typed';
    formLine(b, { key: key + '#group', kind: 'choice', label, value: chosen, path: '', role: 'group', options: groups.map((group) => ({ value: group.key, label: 'views.logic.group.' + group.kind, ...(group.title === undefined ? {} : { title: group.title }) })) });
    const group = groups.find((each) => each.key === chosen);
    if (group === undefined) return undefined;
    if (group.kind === 'typed') {
        formLine(b, { key, kind: 'text', label: 'views.logic.path', value: text === undefined ? null : text, path, role: 'place' });
        return undefined;
    }
    formLine(b, { key, kind: 'choice', label: 'views.logic.place', value: text === undefined ? null : text, path, role: 'place', options: group.places.map((place) => ({ value: place.path, ...(place.field ? { title: place.field } : place.part ? { title: place.part + ' · ' + place.property } : {}) })) });
    return group.places.find((place) => place.path === text);
}

/** A literal line of the type of its value, else of its place */
function formLiteral(b: FormBuilder, label: string, path: string, current: unknown, place: LogicPlace | undefined, key: string): void {
    if (Array.isArray(current)) return formMiss(b, 'listCondition');
    if (formRecord(current)) return formMiss(b, 'objectValue');
    const type = typeof current === 'boolean' ? 'boolean' : typeof current === 'number' ? 'number' : current === undefined && place ? place.type : 'text';
    const value = current === undefined || current === null ? null : (current as LineValue);
    if (current === null) formMiss(b, 'objectValue');
    if (type === 'boolean') formLine(b, { key, kind: 'toggle', label, value, path });
    else if (type === 'number') formLine(b, { key, kind: 'number', label, value, path });
    else if (place && place.values && (value === null || place.values.includes(String(value)))) formLine(b, { key, kind: 'choice', label, value, path, options: place.values.map((each) => ({ value: each })) });
    else formLine(b, { key, kind: 'text', label, value, path, literal: true });
}

/** A value: a choice of a literal or an expression, then its line */
function formValue(b: FormBuilder, label: string, path: string, current: unknown, place: LogicPlace | undefined, key: string): void {
    const mode = current === undefined ? formHeld(b, key + '#mode', 'literal') : formExpression(current) ? 'expression' : 'literal';
    formLine(b, { key: key + '#mode', kind: 'choice', label, value: mode, path: '', role: 'mode', options: [{ value: 'literal', label: 'views.logic.literal' }, { value: 'expression', label: 'views.logic.expression' }] });
    if (mode === 'expression') formLine(b, { key, kind: 'text', label: 'views.logic.expression', value: typeof current === 'string' ? current : null, path, role: 'expression' });
    else formLiteral(b, 'views.logic.value', path, current, place, key);
}

/** A delay: whole seconds, written in milliseconds */
function formSeconds(b: FormBuilder, label: string, path: string, current: unknown, key: string, remove: boolean): void {
    if (current !== undefined && (typeof current !== 'number' || current % 1000 !== 0)) formMiss(b, 'delay');
    formLine(b, { key, kind: 'number', label, value: typeof current === 'number' ? current / 1000 : null, path, seconds: true, ...(remove ? { remove: true } : {}) });
}

/** The When lines of a trigger at `path`: its choice, its lines, the conditions and Add a condition */
function formTrigger(b: FormBuilder, path: string, when: unknown, place: { machine: boolean; from: boolean; guard: boolean }): void {
    if (when !== undefined && !formRecord(when)) return formMiss(b, 'shape');
    const value: Record<string, unknown> = formRecord(when) ? when : {};
    formKeys(b, value, ['path', 'result', 'is', 'was', 'if', 'after', 'debounce']);
    const at = typeof value['path'] === 'string' ? (value['path'] as string) : undefined;
    const kind = at !== undefined ? (at.startsWith('#') && at.endsWith('.pressed') ? 'press' : 'change') : 'result' in value ? 'result' : 'after' in value ? 'after' : formHeld(b, path + '#trigger', null);
    const kinds = ['change', 'press', ...(place.guard ? [] : ['result']), ...(place.machine && place.from ? ['after'] : [])];
    formLine(b, { key: path + '#trigger', kind: 'choice', label: 'views.logic.trigger', value: kind, path: '', role: 'trigger', options: kinds.map((each) => ({ value: each, label: 'views.logic.trigger.' + each })) });
    let read: LogicPlace | undefined;
    if (kind === 'change') read = formPlace(b, 'views.logic.changes', path + '.path', value['path'], 'read', path + '.path');
    else if (kind === 'press') {
        const buttons = ((b.scope && b.scope.parts) || []).filter((part) => part.component === 'button' && part.named !== false).map((part) => '#' + part.name + '.pressed');
        if (at !== undefined && !buttons.includes(at)) buttons.push(at);
        formLine(b, { key: path + '.path', kind: 'choice', label: 'views.logic.pressed', value: at === undefined ? null : at, path: path + '.path', options: buttons.map((each) => ({ value: each, title: each.slice(1, -'.pressed'.length) })) });
    } else if (kind === 'result') {
        const names = ((b.scope && b.scope.results) || []).map((result) => result.name);
        const result = value['result'];
        if (result !== undefined && typeof result !== 'string') formMiss(b, 'shape');
        if (typeof result === 'string' && !names.includes(result)) names.push(result);
        formLine(b, { key: path + '.result', kind: 'choice', label: 'views.logic.result', value: typeof result === 'string' ? result : null, path: path + '.result', options: names.map((each) => ({ value: each, title: each })) });
        const is = value['is'];
        if (is !== undefined && is !== 'accepted' && is !== 'rejected') formMiss(b, 'shape');
        formLine(b, { key: path + '.is', kind: 'choice', label: 'views.logic.outcome', value: is === 'accepted' || is === 'rejected' ? is : null, path: path + '.is', options: [{ value: 'accepted', label: 'views.logic.accepted' }, { value: 'rejected', label: 'views.logic.rejected' }] });
    } else if (kind === 'after') formSeconds(b, 'views.logic.after', path + '.after', value['after'], path + '.after', false);
    const conditions = (kind === 'change' ? ['is', 'was', 'if', 'debounce'] : kind === 'press' ? ['is', 'if'] : ['if']).filter((each) => !(place.guard && each === 'debounce'));
    const shown = conditions.filter((each) => each in value || b.open.includes(path + '.' + each));
    for (const each of ['is', 'was', 'if', 'debounce']) if (each in value && !conditions.includes(each) && !(kind === 'result' && each === 'is')) formMiss(b, 'key');
    for (const each of shown) {
        const key = path + '.' + each;
        if (each === 'if') formLine(b, { key, kind: 'text', label: 'views.logic.onlyIf', value: typeof value['if'] === 'string' ? (value['if'] as string) : null, path: key, remove: true });
        else if (each === 'debounce') formSeconds(b, 'views.logic.debounce', key, value['debounce'], key, true);
        else {
            const before = b.lines.length;
            formLiteral(b, 'views.logic.' + each, key, value[each], read, key);
            const made = b.lines[before];
            if (made) b.lines[before] = { ...made, remove: true };
        }
    }
    const absent = conditions.filter((each) => !shown.includes(each));
    if (absent.length > 0) formLine(b, { key: path + '#addCondition', kind: 'choice', label: 'views.logic.addCondition', value: null, path: '', role: 'addCondition', options: absent.map((each) => ({ value: each, label: 'views.logic.condition.' + each })) });
}

/**
 * The keys a sentence of Do holds: every key its command takes (stateui-app's `LOGIC_COMMAND_SHAPES`), but a navigate's
 * params, which Go to does not show; null for a command with no sentence
 */
function sentenceKeys(command: string): string[] | null {
    const sentences = ['set', 'toggle', 'increment', 'reset', 'copy', 'navigate', 'save-data', 'delete-data', 'notify', 'reject'];
    const shapes = LOGIC_COMMAND_SHAPES as Readonly<Record<string, { readonly takes: readonly string[] }>>;
    if (!sentences.includes(command) || !Object.prototype.hasOwnProperty.call(shapes, command)) return null;
    const takes = (shapes[command] as { readonly takes: readonly string[] }).takes;
    return ['command', ...takes.filter((key) => !(command === 'navigate' && key === 'value'))];
}

/** The Do lines of a list of commands at `path` */
function formCommands(b: FormBuilder, path: string, list: unknown, place: { machine: boolean; guard: boolean; only: boolean }): void {
    if (list !== undefined && !Array.isArray(list)) return formMiss(b, 'shape');
    const commands = Array.isArray(list) ? list : [];
    const sentences = place.guard ? ['reject'] : ['set', 'toggle', 'increment', 'reset', 'copy', 'navigate', 'save-data', 'delete-data', 'notify', ...(place.only ? ['reject'] : [])];
    const numbered = (index: number): string[] => [String(index + 1)];
    commands.forEach((command, index) => {
        const at = path + '.' + index;
        if (!formRecord(command) || typeof command['command'] !== 'string') return formMiss(b, 'shape');
        const name = command['command'] as string;
        const missing: Record<string, FitsNot> = { merge: 'merge', 'pull-data': 'pull', query: 'query', call: 'call' };
        if (Object.prototype.hasOwnProperty.call(missing, name)) return formMiss(b, missing[name] as FitsNot);
        const keys = sentenceKeys(name);
        if (keys === null) return formMiss(b, 'shape');
        if (name === 'navigate' && 'value' in command) formMiss(b, 'navigateParams');
        if ('await' in command && (command['await'] !== 'applied' || !('as' in command))) formMiss(b, 'await');
        formKeys(b, command, keys);
        formLine(b, { key: at, kind: 'heading', label: 'views.logic.sentence', value: null, path: '', words: numbered(index), ...(place.guard ? {} : { up: index > 0, remove: true }) });
        formLine(b, { key: at + '.command', kind: 'choice', label: 'views.logic.does', value: name, path: at + '.command', role: 'sentence', options: sentences.map((each) => ({ value: each, label: 'views.logic.sentence.' + each })) });
        if (name === 'set' || name === 'increment') {
            const target = formPlace(b, 'views.logic.target', at + '.target', command['target'], 'write', at + '.target');
            if (name === 'set' || 'value' in command || b.open.includes(at + '.value')) formValue(b, name === 'set' ? 'views.logic.to' : 'views.logic.by', at + '.value', command['value'], name === 'increment' ? { path: '', type: 'number' } : target, at + '.value');
            else formLine(b, { key: at + '#open.value', kind: 'choice', label: 'views.logic.addOption', value: null, path: '', role: 'addOption', options: [{ value: at + '.value', label: 'views.logic.option.by' }] });
        } else if (name === 'toggle' || name === 'reset') formPlace(b, 'views.logic.target', at + '.target', command['target'], 'write', at + '.target');
        else if (name === 'copy') {
            formPlace(b, 'views.logic.from', at + '.from', command['from'], 'read', at + '.from');
            formPlace(b, 'views.logic.into', at + '.target', command['target'], 'write', at + '.target');
        } else if (name === 'navigate') {
            const target = command['target'];
            const screens = ((b.scope && b.scope.screens) || []).filter((screen) => (screen.needs || []).length === 0).map((screen) => screen.name);
            if (typeof target === 'string' && !screens.includes(target)) screens.push(target);
            formLine(b, { key: at + '.target', kind: 'choice', label: 'views.logic.screen', value: typeof target === 'string' ? target : null, path: at + '.target', options: screens.map((each) => ({ value: each, title: each })) });
        } else if (name === 'save-data') formSave(b, at, command);
        else if (name === 'delete-data') {
            formPlace(b, 'views.logic.record', at + '.target', command['target'], 'record', at + '.target');
            formResult(b, at, command);
        } else if (name === 'notify') {
            formLine(b, { key: at + '.target', kind: 'text', label: 'views.logic.notice', value: typeof command['target'] === 'string' ? (command['target'] as string) : null, path: at + '.target' });
            if ('value' in command || b.open.includes(at + '.value')) formValue(b, 'views.logic.with', at + '.value', command['value'], undefined, at + '.value');
            else formLine(b, { key: at + '#open.value', kind: 'choice', label: 'views.logic.addOption', value: null, path: '', role: 'addOption', options: [{ value: at + '.value', label: 'views.logic.option.with' }] });
        } else if (name === 'reject') formLine(b, { key: at + '.reason', kind: 'text', label: 'views.logic.reason', value: typeof command['reason'] === 'string' ? (command['reason'] as string) : null, path: at + '.reason' });
    });
}

/** Name the result (`as`) of a save or a removal, and Wait until it is written (`await: applied`) once named */
function formResult(b: FormBuilder, at: string, command: Record<string, unknown>): void {
    const options: LineOption[] = [];
    if ('as' in command || b.open.includes(at + '.as')) {
        formLine(b, { key: at + '.as', kind: 'text', label: 'views.logic.as', value: typeof command['as'] === 'string' ? (command['as'] as string) : null, path: at + '.as', remove: true });
        if ('await' in command || b.open.includes(at + '.await')) formLine(b, { key: at + '.await', kind: 'toggle', label: 'views.logic.await', value: command['await'] === 'applied' ? true : null, path: at + '.await', remove: true });
        else options.push({ value: at + '.await', label: 'views.logic.option.await' });
    } else options.push({ value: at + '.as', label: 'views.logic.option.as' });
    if (options.length > 0) formLine(b, { key: at + '#open', kind: 'choice', label: 'views.logic.addOption', value: null, path: '', role: 'addOption', options });
}

/** Save a record into a dataset: the dataset, a source per field of its model, the key and the result */
function formSave(b: FormBuilder, at: string, command: Record<string, unknown>): void {
    const datasets = ((b.scope && b.scope.datasets) || []).filter((dataset) => dataset.kind === 'dataset');
    const into = command['into'];
    const options: LineOption[] = datasets.map((dataset) => ({ value: dataset.path, title: dataset.name || dataset.path }));
    if (typeof into === 'string' && !datasets.some((dataset) => dataset.path === into)) options.push({ value: into, title: into });
    formLine(b, { key: at + '.into', kind: 'choice', label: 'views.logic.dataset', value: typeof into === 'string' ? into : null, path: at + '.into', role: 'dataset', options });
    const record = command['value'];
    if (record !== undefined && !formRecord(record)) formMiss(b, 'objectValue');
    const value: Record<string, unknown> = formRecord(record) ? record : {};
    const dataset = datasets.find((each) => each.path === into);
    const fields = dataset ? dataset.fields.map((field) => field.name) : [];
    const names = [...Object.keys(value), ...fields.filter((field) => !(field in value))];
    if (dataset && Object.keys(value).some((name) => !fields.includes(name))) formMiss(b, 'key');
    if (dataset && Object.keys(value).join(',') !== fields.filter((field) => field in value).join(',')) formMiss(b, 'shape');
    formLine(b, { key: at + '.value', kind: 'heading', label: 'views.logic.fields', value: null, path: at + '.value', container: 'map' });
    for (const name of names) {
        const key = at + '.value.' + name;
        const source = value[name];
        const field = dataset ? dataset.fields.find((each) => each.name === name) : undefined;
        const fits = ((b.scope && b.scope.parts) || []).filter((part) => part.named !== false && (part.properties || []).some((property) => property.name === 'value' && (!field || field.type === 'any' || placeType(property.type) === 'any' || placeType(property.type) === placeType(field.type))));
        const isPath = typeof source === 'string' && (source.startsWith('#') || source.startsWith('$.'));
        const mode = source === undefined ? formHeld(b, key + '#mode', 'out') : isPath ? 'part' : formExpression(source) ? 'expression' : 'literal';
        formLine(b, { key: key + '#mode', kind: 'choice', label: 'views.logic.field', value: mode, path: '', role: 'mode', words: [name], options: ['part', 'literal', 'expression', 'out'].map((each) => ({ value: each, label: 'views.logic.source.' + each })) });
        if (mode === 'part') {
            const parts = fits.map((part) => '#' + part.name + '.value');
            if (typeof source === 'string' && !parts.includes(source)) parts.push(source);
            formLine(b, { key, kind: 'choice', label: 'views.logic.part', value: typeof source === 'string' ? source : null, path: key, options: parts.map((each) => ({ value: each, title: each })) });
        } else if (mode === 'expression') formLine(b, { key, kind: 'text', label: 'views.logic.expression', value: typeof source === 'string' ? source : null, path: key, role: 'expression' });
        else if (mode === 'literal') formLiteral(b, 'views.logic.value', key, source, field ? { path: '', type: placeType(field.type) } : undefined, key);
    }
    if ('key' in command || b.open.includes(at + '.key')) formLine(b, { key: at + '.key', kind: 'text', label: 'views.logic.key', value: typeof command['key'] === 'string' ? (command['key'] as string) : null, path: at + '.key', remove: true });
    else formLine(b, { key: at + '#open.key', kind: 'choice', label: 'views.logic.addOption', value: null, path: '', role: 'addOption', options: [{ value: at + '.key', label: 'views.logic.option.key' }] });
    formResult(b, at, command);
}

/** The names a machine's states go by: the first state, every From and every To */
function machineStates(machine: Record<string, unknown>): string[] {
    const states: string[] = [];
    const add = (name: unknown): void => {
        if (typeof name === 'string' && name !== '' && !states.includes(name)) states.push(name);
    };
    add(machine['initial']);
    for (const transition of Array.isArray(machine['transitions']) ? machine['transitions'] : []) {
        if (formRecord(transition)) {
            add(transition['from']);
            add(transition['to']);
        }
    }
    return states;
}

/** The input names of a table or compute in order, and whether each is a key input */
function tableNames(map: unknown): string[] {
    return formRecord(map) ? Object.keys(map) : [];
}

/** The words of a breaks bucket's condition: `<50`, `>=50 <100`, `>=100` */
function bucketConditions(breaks: readonly number[]): string[] {
    const found: string[] = [];
    breaks.forEach((each, index) => found.push(index === 0 ? '<' + each : '>=' + breaks[index - 1] + ' <' + each));
    if (breaks.length > 0) found.push('>=' + breaks[breaks.length - 1]);
    return found;
}

/** The lines of a lookup table */
function formTable(b: FormBuilder, value: Record<string, unknown>): void {
    formKeys(b, value, ['inputs', 'outputs', 'rows', 'runs']);
    const inputs = formRecord(value['inputs']) ? (value['inputs'] as Record<string, unknown>) : {};
    const outputs = formRecord(value['outputs']) ? (value['outputs'] as Record<string, unknown>) : {};
    if ('inputs' in value && !formRecord(value['inputs'])) formMiss(b, 'shape');
    if ('outputs' in value && !formRecord(value['outputs'])) formMiss(b, 'shape');
    const rows = value['rows'];
    if (Object.keys(inputs).length + Object.keys(outputs).length > 12 || (Array.isArray(rows) && rows.length > 60)) formMiss(b, 'tooMany');
    formLine(b, { key: 'inputs', kind: 'heading', label: 'views.logic.inputs', value: null, path: 'inputs', container: 'map', add: 'input' });
    const nameLines: Record<string, string> = {};
    const columns: { name: string; kind: string; values: unknown[]; breaks: number[] }[] = [];
    tableNames(inputs).forEach((name, index) => {
        const key = 'inputs.' + index;
        const raw = inputs[name];
        const input: Record<string, unknown> = typeof raw === 'string' ? { path: raw } : formRecord(raw) ? raw : {};
        if (raw !== undefined && typeof raw !== 'string' && !formRecord(raw)) formMiss(b, 'shape');
        formKeys(b, input, ['path', 'value', 'values', 'breaks']);
        formLine(b, { key, kind: 'heading', label: 'views.logic.input', value: null, path: '', up: index > 0, remove: true, words: [String(index + 1)] });
        const nameLine = formLine(b, { key: key + '.name', kind: 'text', label: 'views.logic.name', value: name, path: '' });
        nameLines[name] = nameLine.id;
        const at = 'inputs.@' + nameLine.id;
        const values = input['values'];
        const kind = formRecord(values) ? 'keys' : Array.isArray(values) ? 'each' : Array.isArray(input['breaks']) ? 'ranges' : 'values' in input || 'breaks' in input ? 'shape' : formHeld(b, key + '#kind', 'plain');
        if (kind === 'shape') formMiss(b, 'shape');
        formLine(b, { key: key + '#container', kind: 'heading', label: 'views.logic.source', value: null, path: at, container: typeof raw === 'string' ? 'text' : 'map' });
        const mode = 'value' in input ? 'expression' : 'path' in input ? 'place' : formHeld(b, key + '.source#mode', 'place');
        formLine(b, { key: key + '.source#mode', kind: 'choice', label: 'views.logic.source', value: mode, path: '', role: 'mode', options: [{ value: 'place', label: 'views.logic.source.place' }, { value: 'expression', label: 'views.logic.source.expression' }] });
        const plain = kind === 'plain' && typeof raw !== 'object';
        if (mode === 'expression') formLine(b, { key: key + '.source', kind: 'text', label: 'views.logic.expression', value: typeof input['value'] === 'string' ? (input['value'] as string) : null, path: at + '.value', role: 'expression' });
        else formPlace(b, 'views.logic.reads', plain ? at : at + '.path', input['path'] === '' ? undefined : input['path'], 'read', key + '.source');
        formLine(b, { key: key + '#kind', kind: 'choice', label: 'views.logic.inputKind', value: kind === 'shape' ? null : kind, path: '', role: 'inputKind', options: ['each', 'ranges', 'keys', 'plain'].map((each) => ({ value: each, label: 'views.logic.inputKind.' + each })) });
        const column = { name, kind: String(kind), values: [] as unknown[], breaks: [] as number[] };
        if (kind === 'each') {
            const list = values as unknown[];
            const other = list.indexOf('*');
            if (other >= 0 && other !== list.length - 1) formMiss(b, 'shape');
            const plainValues = list.filter((each) => each !== '*');
            column.values = plainValues;
            formLine(b, { key: key + '.values', kind: 'heading', label: 'views.logic.values', value: null, path: at + '.values', container: 'list', add: 'value' });
            plainValues.forEach((each, at2) => {
                const before = b.lines.length;
                formLiteral(b, 'views.logic.value', at + '.values.' + at2, each, undefined, key + '.values.' + at2);
                const made = b.lines[before];
                if (made) b.lines[before] = { ...made, remove: true };
            });
            formLine(b, { key: key + '.other', kind: 'toggle', label: 'views.logic.anyOther', value: other >= 0 ? true : null, path: at + '.values.' + plainValues.length, other: true });
        } else if (kind === 'ranges') {
            const breaks = input['breaks'] as unknown[];
            if (!breaks.every((each) => typeof each === 'number')) formMiss(b, 'shape');
            column.breaks = breaks.filter((each): each is number => typeof each === 'number');
            formLine(b, { key: key + '.breaks', kind: 'heading', label: 'views.logic.breaks', value: null, path: at + '.breaks', container: 'list', add: 'break' });
            breaks.forEach((each, at2) => formLine(b, { key: key + '.breaks.' + at2, kind: 'number', label: 'views.logic.break', value: typeof each === 'number' ? each : null, path: at + '.breaks.' + at2, remove: true }));
        } else if (kind === 'keys') {
            const keys = (values as Record<string, unknown>)['keys'];
            formKeys(b, values, ['keys']);
            const datasets = ((b.scope && b.scope.datasets) || []).filter((dataset) => dataset.kind === 'dataset').map((dataset) => dataset.path);
            if (typeof keys === 'string' && !datasets.includes(keys)) datasets.push(keys);
            formLine(b, { key: key + '.keys', kind: 'choice', label: 'views.logic.dataset', value: typeof keys === 'string' ? keys : null, path: at + '.values.keys', options: datasets.map((each) => ({ value: each, title: each })) });
        }
        columns.push(column);
    });
    formLine(b, { key: 'outputs', kind: 'heading', label: 'views.logic.outputs', value: null, path: 'outputs', container: 'map', add: 'output' });
    tableNames(outputs).forEach((name, index) => {
        const key = 'outputs.' + index;
        formLine(b, { key, kind: 'heading', label: 'views.logic.output', value: null, path: '', up: index > 0, remove: true, words: [String(index + 1)] });
        const nameLine = formLine(b, { key: key + '.name', kind: 'text', label: 'views.logic.name', value: name, path: '' });
        nameLines[name] = nameLine.id;
        formLine(b, { key: key + '#container', kind: 'heading', label: 'views.logic.writes', value: null, path: 'outputs.@' + nameLine.id, container: 'text' });
        formPlace(b, 'views.logic.writes', 'outputs.@' + nameLine.id, outputs[name] === '' ? undefined : outputs[name], 'write', key + '.source');
    });
    const fromData = formRecord(rows);
    const rowsKind = fromData ? 'from' : Array.isArray(rows) ? 'typed' : formHeld(b, 'rows#kind', 'typed');
    formLine(b, { key: 'rows#kind', kind: 'choice', label: 'views.logic.rows', value: rowsKind, path: '', role: 'rowsKind', options: [{ value: 'typed', label: 'views.logic.rows.typed' }, { value: 'from', label: 'views.logic.rows.from' }] });
    if (rowsKind === 'from') {
        const from = fromData ? (rows as Record<string, unknown>)['from'] : undefined;
        if (fromData) formKeys(b, rows, ['from']);
        const datasets = ((b.scope && b.scope.datasets) || []).filter((dataset) => dataset.kind === 'dataset').map((dataset) => dataset.path);
        if (typeof from === 'string' && !datasets.includes(from)) datasets.push(from);
        formLine(b, { key: 'rows.from', kind: 'choice', label: 'views.logic.dataset', value: typeof from === 'string' ? from : null, path: 'rows.from', options: datasets.map((each) => ({ value: each, title: each })) });
        return;
    }
    formLine(b, { key: 'rows', kind: 'heading', label: 'views.logic.rows', value: null, path: 'rows', container: 'list', add: 'row' });
    (Array.isArray(rows) ? rows : []).forEach((row, index) => {
        const at = 'rows.' + index;
        if (!formRecord(row)) return formMiss(b, 'shape');
        formKeys(b, row, [...columns.filter((column) => column.kind !== 'plain').map((column) => column.name), ...Object.keys(outputs)]);
        formLine(b, { key: at, kind: 'heading', label: 'views.logic.row', value: null, path: at, container: 'map', up: index > 0, remove: true, words: [String(index + 1)] });
        for (const column of columns) {
            if (column.kind === 'plain' || column.kind === 'shape') continue;
            const condition = row[column.name];
            const path = at + '.@' + nameLines[column.name];
            const key = at + '.' + column.name;
            if (Array.isArray(condition)) formMiss(b, 'listCondition');
            if (column.kind === 'keys') {
                formLine(b, { key, kind: 'text', label: 'views.logic.when', words: [column.name], value: typeof condition === 'string' || typeof condition === 'number' ? condition : null, path, literal: true });
                continue;
            }
            const choices: LineOption[] = column.kind === 'ranges' ? bucketConditions(column.breaks).map((each) => ({ value: each })) : column.values.filter((each): each is string | number | boolean => typeof each !== 'object').map((each) => ({ value: each }));
            // `*` matches any value, as leaving the condition out does
            choices.push({ value: '*', label: 'views.logic.anyValue' });
            if (condition !== undefined && !choices.some((choice) => choice.value === condition)) formMiss(b, column.kind === 'ranges' ? 'bucket' : 'shape');
            formLine(b, { key, kind: 'choice', label: 'views.logic.when', words: [column.name], value: condition === undefined || typeof condition === 'object' ? null : (condition as LineValue), path, options: choices });
        }
        for (const name of Object.keys(outputs)) formValue(b, 'views.logic.gives', at + '.@' + nameLines[name], row[name], undefined, at + '.' + name);
    });
}

/** The inputs or outputs of a compute: one line per property of the function's schema, after those the unit names */
function formComputeMap(b: FormBuilder, part: 'inputs' | 'outputs', map: unknown, schema: unknown): void {
    if (map !== undefined && !formRecord(map)) return formMiss(b, 'shape');
    const value: Record<string, unknown> = formRecord(map) ? map : {};
    const properties = formRecord(schema) && formRecord(schema['properties']) ? Object.keys(schema['properties']) : [];
    const names = [...Object.keys(value), ...properties.filter((name) => !(name in value))];
    formLine(b, { key: part, kind: 'heading', label: 'views.logic.' + part, value: null, path: part, container: 'map', ...(properties.length === 0 ? { add: part === 'inputs' ? 'input' : 'output' } : {}) });
    names.forEach((name, index) => {
        const key = part + '.' + index;
        const fixed = properties.includes(name);
        const nameLine = formLine(b, { key: key + '.name', kind: fixed ? 'note' : 'text', label: 'views.logic.name', value: name, path: '', ...(fixed ? {} : { remove: true }) });
        const at = part + '.@' + nameLine.id;
        const raw = value[name];
        formLine(b, { key: key + '#container', kind: 'heading', label: 'views.logic.source', value: null, path: at, container: formRecord(raw) ? 'map' : 'text' });
        if (part === 'outputs') {
            formPlace(b, 'views.logic.writes', at, raw === '' ? undefined : raw, 'write', key + '.source');
            return;
        }
        if (raw !== undefined && typeof raw !== 'string' && !formRecord(raw)) formMiss(b, 'shape');
        if (formRecord(raw)) formKeys(b, raw, ['value']);
        const mode = formRecord(raw) && 'value' in raw ? 'expression' : typeof raw === 'string' && raw !== '' ? 'place' : formHeld(b, key + '.source#mode', 'place');
        formLine(b, { key: key + '.source#mode', kind: 'choice', label: 'views.logic.source', value: mode, path: '', role: 'mode', options: [{ value: 'place', label: 'views.logic.source.place' }, { value: 'expression', label: 'views.logic.source.expression' }] });
        if (mode === 'expression') formLine(b, { key: key + '.source', kind: 'text', label: 'views.logic.expression', value: formRecord(raw) && typeof raw['value'] === 'string' ? (raw['value'] as string) : null, path: at + '.value', role: 'expression' });
        else formPlace(b, 'views.logic.reads', at, typeof raw === 'string' && raw !== '' ? raw : undefined, 'read', key + '.source');
    });
}

/** The choice of a function of a kind: those of the scope, and the unit's own */
function formRun(b: FormBuilder, kind: 'compute' | 'effect', run: unknown): void {
    const functions = ((b.scope && b.scope.functions) || []).filter((each) => each.kind === kind);
    const options: LineOption[] = functions.map((each) => ({ value: each.path, title: each.summary || each.path }));
    if (typeof run === 'string' && !functions.some((each) => each.path === run)) options.push({ value: run, title: run });
    if (run !== undefined && typeof run !== 'string') formMiss(b, 'shape');
    formLine(b, { key: 'run', kind: 'choice', label: 'views.logic.runs', value: typeof run === 'string' ? run : null, path: 'run', role: 'run', options });
}

/** The lines of an effect */
function formEffect(b: FormBuilder, value: Record<string, unknown>): void {
    formKeys(b, value, ['request', 'run', 'status', 'records', 'window', 'value', 'cache', 'runs']);
    formRun(b, 'effect', value['run']);
    formPlace(b, 'views.logic.request', 'request', value['request'], 'write', 'request');
    formPlace(b, 'views.logic.status', 'status', value['status'], 'write', 'status');
    const options: LineOption[] = [];
    const shown = (key: string): boolean => key in value || b.open.includes(key);
    if (shown('records')) {
        const records = value['records'];
        if (records !== undefined && !formRecord(records)) formMiss(b, 'shape');
        const held: Record<string, unknown> = formRecord(records) ? records : {};
        formKeys(b, held, ['into', 'key']);
        const datasets = ((b.scope && b.scope.datasets) || []).filter((dataset) => dataset.kind === 'dataset');
        const into = held['into'];
        const paths = datasets.map((dataset) => dataset.path);
        if (typeof into === 'string' && !paths.includes(into)) paths.push(into);
        formLine(b, { key: 'records', kind: 'heading', label: 'views.logic.records', value: null, path: 'records', container: 'map', remove: true });
        formLine(b, { key: 'records.into', kind: 'choice', label: 'views.logic.dataset', value: typeof into === 'string' ? into : null, path: 'records.into', role: 'dataset', options: paths.map((each) => ({ value: each, title: each })) });
        const dataset = datasets.find((each) => each.path === into);
        const fields = dataset ? dataset.fields.map((field) => field.name) : [];
        const key = held['key'];
        if (typeof key === 'string' && !fields.includes(key)) fields.push(key);
        formLine(b, { key: 'records.key', kind: 'choice', label: 'views.logic.matchedBy', value: typeof key === 'string' ? key : null, path: 'records.key', options: fields.map((each) => ({ value: each, title: each })) });
    } else options.push({ value: 'records', label: 'views.logic.option.records' });
    if (shown('window')) {
        const window = value['window'];
        const lists = ((b.scope && b.scope.parts) || []).filter((part) => part.named !== false && (part.component === 'list' || part.component === 'table')).map((part) => '#' + part.name);
        if (typeof window === 'string' && !lists.includes(window)) lists.push(window);
        if (window !== undefined && typeof window !== 'string') formMiss(b, 'shape');
        formLine(b, { key: 'window', kind: 'choice', label: 'views.logic.window', value: typeof window === 'string' ? window : null, path: 'window', remove: true, options: lists.map((each) => ({ value: each, title: each.startsWith('#') ? each.slice(1) : each })) });
    } else options.push({ value: 'window', label: 'views.logic.option.window' });
    if (shown('value')) {
        const before = b.lines.length;
        formPlace(b, 'views.logic.answer', 'value', value['value'], 'write', 'value');
        const made = b.lines[before];
        if (made) b.lines[before] = { ...made, remove: true };
    } else options.push({ value: 'value', label: 'views.logic.option.answer' });
    if (shown('cache')) {
        const cache = value['cache'];
        if (cache !== undefined && typeof cache !== 'number') formMiss(b, 'shape');
        formLine(b, { key: 'cache', kind: 'number', label: 'views.logic.cache', value: typeof cache === 'number' ? cache : null, path: 'cache', remove: true });
    } else options.push({ value: 'cache', label: 'views.logic.option.cache' });
    if (options.length > 0) formLine(b, { key: '#open', kind: 'choice', label: 'views.logic.addOption', value: null, path: '', role: 'addOption', options });
}

/**
 * The lines of a unit of a group, which may be partly filled (a form being made): the first part the form does not
 * hold is `fitsNot`. `held` and `open` carry what the last form chose and opened that no value holds
 */
export function unitLines(group: LogicGroup, unit: unknown, scope: LogicScope | null | undefined, held: Readonly<Record<string, LineValue>> = {}, open: readonly string[] = []): { form: UnitForm; fitsNot: FitsNot | null } {
    const b: FormBuilder = { lines: [], scope, held: { ...held }, open, problem: null };
    if (unit !== undefined && !formRecord(unit)) b.problem = 'shape';
    const value: Record<string, unknown> = formRecord(unit) ? unit : {};
    const kept: Record<string, unknown> = 'runs' in value ? { runs: value['runs'] } : {};
    if (group === 'rules') {
        formKeys(b, value, ['when', 'do', 'runs']);
        const list = Array.isArray(value['do']) ? (value['do'] as unknown[]) : [];
        const guard = list.length === 1 && formRecord(list[0]) && list[0]['command'] === 'reject';
        formLine(b, { key: 'when', kind: 'heading', label: 'views.logic.when', value: null, path: '' });
        formTrigger(b, 'when', value['when'], { machine: false, from: false, guard });
        formLine(b, { key: 'do', kind: 'heading', label: 'views.logic.do', value: null, path: 'do', container: 'list', ...(guard ? {} : { add: 'command' }) });
        formCommands(b, 'do', value['do'], { machine: false, guard, only: list.length <= 1 });
    } else if (group === 'machines') {
        formKeys(b, value, ['state', 'initial', 'transitions', 'runs']);
        const states = machineStates(value);
        formPlace(b, 'views.logic.state', 'state', value['state'], 'write', 'state');
        const initial = value['initial'];
        if (initial !== undefined && typeof initial !== 'string') formMiss(b, 'shape');
        formLine(b, { key: 'initial', kind: 'text', label: 'views.logic.initial', value: typeof initial === 'string' ? initial : null, path: 'initial' });
        formLine(b, { key: 'states', kind: 'note', label: 'views.logic.states', value: null, path: '', words: states });
        formLine(b, { key: 'transitions', kind: 'heading', label: 'views.logic.transitions', value: null, path: 'transitions', container: 'list', add: 'transition' });
        const transitions = value['transitions'];
        if (transitions !== undefined && !Array.isArray(transitions)) formMiss(b, 'shape');
        (Array.isArray(transitions) ? transitions : []).forEach((transition, index) => {
            const at = 'transitions.' + index;
            if (!formRecord(transition)) return formMiss(b, 'shape');
            formKeys(b, transition, ['from', 'when', 'do', 'to']);
            formLine(b, { key: at, kind: 'heading', label: 'views.logic.transition', value: null, path: at, container: 'map', up: index > 0, remove: true, words: [String(index + 1)] });
            const from = transition['from'];
            if (from !== undefined && typeof from !== 'string') formMiss(b, 'shape');
            formLine(b, { key: at + '.from', kind: 'choice', label: 'views.logic.fromState', value: typeof from === 'string' ? from : null, path: at + '.from', role: 'from', options: states.map((each) => ({ value: each, title: each })) });
            formTrigger(b, at + '.when', transition['when'], { machine: true, from: typeof from === 'string', guard: false });
            const list = transition['do'];
            formLine(b, { key: at + '.do', kind: 'heading', label: 'views.logic.do', value: null, path: at + '.do', add: 'command', ...('do' in transition ? { container: 'list' as const } : {}) });
            formCommands(b, at + '.do', list, { machine: true, guard: false, only: false });
            const to = transition['to'];
            if (to !== undefined && typeof to !== 'string') formMiss(b, 'shape');
            formLine(b, { key: at + '.to', kind: 'text', label: 'views.logic.toState', value: typeof to === 'string' ? to : null, path: at + '.to', words: states });
        });
    } else if (group === 'tables') formTable(b, value);
    else if (group === 'computes') {
        formKeys(b, value, ['inputs', 'run', 'outputs', 'runs']);
        formRun(b, 'compute', value['run']);
        const fn = ((scope && scope.functions) || []).find((each) => each.path === value['run']);
        formComputeMap(b, 'inputs', value['inputs'], fn ? fn.inputs : undefined);
        formComputeMap(b, 'outputs', value['outputs'], fn ? fn.outputs : undefined);
    } else formEffect(b, value);
    return { form: { group, lines: b.lines, kept, held: { ...held }, open: [...open] }, fitsNot: b.problem };
}

/** The steps of a line's path, with `@l3` steps read from the lines; null when a name step is empty */
function formSteps(lines: readonly FormLine[], path: string): string[] | null {
    const steps: string[] = [];
    for (const step of path.split('.')) {
        if (!step.startsWith('@')) {
            steps.push(step);
            continue;
        }
        const named = lines.find((line) => line.id === step.slice(1));
        if (!named || typeof named.value !== 'string' || named.value === '') return null;
        steps.push(named.value);
    }
    return steps;
}

/** Writes a value at steps, making a list where the next step is an index */
function formSet(root: Record<string, unknown>, steps: readonly string[], value: unknown, keep: boolean): void {
    let holder: Record<string, unknown> | unknown[] = root;
    steps.forEach((step, index) => {
        const last = index === steps.length - 1;
        const slot = holder as Record<string, unknown>;
        if (last) {
            if (!(keep && step in slot)) slot[step] = value;
            return;
        }
        if (typeof slot[step] !== 'object' || slot[step] === null) slot[step] = /^\d+$/.test(steps[index + 1] as string) ? [] : {};
        holder = slot[step] as Record<string, unknown>;
    });
}

/** Removes the holes a list may have where an item wrote nothing */
function formCompact(value: unknown): unknown {
    if (Array.isArray(value)) return value.filter((each) => each !== undefined).map(formCompact);
    if (formRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, formCompact(each)]));
    return value;
}

/** The unit a form writes: each line's value at its path, in order, with the keys it keeps */
export function unitValue(form: UnitForm): Record<string, unknown> {
    const unit: Record<string, unknown> = {};
    for (const line of form.lines) {
        if (line.path === '') continue;
        const steps = formSteps(form.lines, line.path);
        if (steps === null) continue;
        if (line.kind === 'heading') {
            if (line.container) formSet(unit, steps, line.container === 'list' ? [] : line.container === 'map' ? {} : '', true);
            continue;
        }
        let value: unknown = line.value;
        if (line.other) value = line.value === true ? '*' : null;
        else if (line.kind === 'number') {
            if (value === null || value === '') continue;
            value = typeof value === 'number' ? value : Number(value);
            if (Number.isNaN(value)) continue;
            if (line.seconds) value = (value as number) * 1000;
        } else if (line.key.endsWith('.await')) value = line.value === true ? 'applied' : null;
        else if (line.kind === 'text' && value === '' && !line.literal) continue;
        if (value === null || value === undefined) continue;
        formSet(unit, steps, value, false);
    }
    return { ...(formCompact(unit) as Record<string, unknown>), ...form.kept };
}

/** Whether two values are the same: keys of `inputs`, `outputs` and a saved record compare in order, other objects without */
function formSame(a: unknown, b: unknown, ordered: boolean): boolean {
    if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((each, index) => formSame(each, b[index], false));
    if (formRecord(a) && formRecord(b)) {
        const keys = Object.keys(a);
        const others = Object.keys(b);
        if (keys.length !== others.length) return false;
        if (ordered && keys.join('\u0000') !== others.join('\u0000')) return false;
        return keys.every((key) => key in b && formSame(a[key], b[key], key === 'inputs' || key === 'outputs' || (key === 'value' && formRecord(a[key]) && 'command' in a)));
    }
    return a === b;
}

/** The form of a unit, or the first part of it the form does not hold: a unit fits when the form writes it back */
export function unitForm(group: LogicGroup, unit: unknown, scope: LogicScope | null | undefined): { form: UnitForm; fitsNot: FitsNot | null } {
    const made = unitLines(group, unit, scope);
    if (made.fitsNot !== null) return made;
    return formSame(unitValue(made.form), unit, false) ? made : { form: made.form, fitsNot: 'shape' };
}

/** The form drawn again from a value, keeping what the last form held and opened */
function formAgain(form: UnitForm, value: unknown, scope: LogicScope | null | undefined, held: Record<string, LineValue>, open: readonly string[]): UnitForm {
    return unitLines(form.group, value, scope, held, open).form;
}

/** The value at steps of a unit, or undefined */
function formAt(value: unknown, steps: readonly string[]): unknown {
    let found = value;
    for (const step of steps) found = formRecord(found) || Array.isArray(found) ? (found as Record<string, unknown>)[step] : undefined;
    return found;
}

/** Removes the value at steps: an item of a list, or a key of an object */
function formDrop(value: unknown, steps: readonly string[]): void {
    const holder = formAt(value, steps.slice(0, -1));
    const last = steps[steps.length - 1] as string;
    if (Array.isArray(holder)) holder.splice(Number(last), 1);
    else if (formRecord(holder)) delete holder[last];
}

/** The steps of a line's place: its path, else (a choice that writes nothing) the path of its key */
function formWhere(form: UnitForm, line: FormLine): string[] | null {
    if (line.path !== '') return formSteps(form.lines, line.path);
    const head = line.key.split('#')[0] as string;
    const at = form.lines.find((each) => each.key === head && each.path !== '');
    return at ? formSteps(form.lines, at.path) : head.split('.');
}

/**
 * The form after a choice: the line takes the value, and a choice that changes what follows (a trigger, a sentence, a
 * group of places, a literal or an expression, what an input is, where the rows come from) clears what it replaced
 */
export function unitChosen(form: UnitForm, id: string, value: LineValue, scope: LogicScope | null | undefined): UnitForm {
    const line = form.lines.find((each) => each.id === id);
    if (!line) return form;
    const held: Record<string, LineValue> = { ...form.held };
    let open = [...form.open];
    const lines = form.lines.map((each) => (each.id === id ? { ...each, value } : each));
    const next: UnitForm = { ...form, lines };
    const unit = unitValue(next);
    const role = line.role;
    if (role === 'addCondition' || role === 'addOption') {
        if (typeof value === 'string') open.push(role === 'addCondition' ? line.key.split('#')[0] + '.' + value : value);
        return formAgain(form, unitValue(form), scope, held, open);
    }
    if (role !== undefined && line.path === '') held[line.key] = value;
    const head = line.key.split('#')[0] as string;
    if (role === 'trigger') {
        const steps = head.split('.');
        const when = formAt(unit, steps);
        const kept = formRecord(when) && typeof when['if'] === 'string' ? { if: when['if'] } : {};
        formSet(unit, steps, kept, false);
        open = open.filter((each) => !each.startsWith(head + '.') || each === head + '.if');
    } else if (role === 'sentence') {
        const steps = head.split('.').slice(0, -1);
        const command = formAt(unit, steps);
        const target = formRecord(command) ? command['target'] : undefined;
        const uses = sentenceKeys(String(value)) || [];
        const fresh: Record<string, unknown> = { command: value };
        if (target !== undefined && uses.includes('target') && value !== 'navigate' && value !== 'notify' && line.value !== 'navigate' && line.value !== 'notify') fresh['target'] = target;
        formSet(unit, steps, fresh, false);
        open = open.filter((each) => !each.startsWith(steps.join('.') + '.'));
    } else if (role === 'group' || role === 'mode') {
        const steps = formWhere(next, line);
        // The entry of an input or output keeps its name: emptied, not removed
        if (steps && steps.length === 2 && (steps[0] === 'inputs' || steps[0] === 'outputs')) formSet(unit, steps, role === 'mode' && value === 'expression' ? {} : '', false);
        else if (steps) formDrop(unit, steps);
    } else if (role === 'inputKind') {
        const index = head.split('.')[1];
        const name = form.lines.find((each) => each.key === 'inputs.' + index + '.name');
        if (name && typeof name.value === 'string') {
            const inputs = unit['inputs'] as Record<string, unknown>;
            const raw = inputs[name.value];
            const input: Record<string, unknown> = typeof raw === 'string' ? { path: raw } : formRecord(raw) ? { ...raw } : {};
            delete input['values'];
            delete input['breaks'];
            if (value === 'each') input['values'] = [];
            else if (value === 'ranges') input['breaks'] = [];
            else if (value === 'keys') input['values'] = {};
            inputs[name.value] = value === 'plain' && typeof input['path'] === 'string' && Object.keys(input).length === 1 ? input['path'] : input;
            if (Array.isArray(unit['rows'])) for (const row of unit['rows'] as unknown[]) if (formRecord(row)) delete row[name.value];
        }
    } else if (role === 'rowsKind') unit['rows'] = value === 'from' ? {} : [];
    else if (role === 'run' && form.group === 'computes') {
        // Another function keeps the sources of the inputs of the same names
        const fn = ((scope && scope.functions) || []).find((each) => each.path === value);
        const names = fn && formRecord(fn.inputs) && formRecord(fn.inputs['properties']) ? Object.keys(fn.inputs['properties']) : null;
        if (names && formRecord(unit['inputs'])) unit['inputs'] = Object.fromEntries(Object.entries(unit['inputs']).filter(([name]) => names.includes(name)));
        const outs = fn && formRecord(fn.outputs) && formRecord(fn.outputs['properties']) ? Object.keys(fn.outputs['properties']) : null;
        if (outs && formRecord(unit['outputs'])) unit['outputs'] = Object.fromEntries(Object.entries(unit['outputs']).filter(([name]) => outs.includes(name)));
    } else if (role !== 'dataset' && role !== 'from') return next;
    return formAgain(form, unit, scope, held, open);
}

/** A name not yet taken: the stem and the first free number */
function formFree(taken: readonly string[], stem: string): string {
    for (let index = 1; ; index += 1) if (!taken.includes(stem + index)) return stem + index;
}

/** The form with one more item under a heading: a sentence, a transition, an input, an output, a row, a value, a break */
export function unitAdded(form: UnitForm, id: string, scope: LogicScope | null | undefined): UnitForm {
    const line = form.lines.find((each) => each.id === id);
    if (!line || !line.add || line.path === '') return form;
    const unit = unitValue(form);
    const steps = formSteps(form.lines, line.path);
    if (steps === null) return form;
    const current = formAt(unit, steps);
    const item: Record<string, unknown> = { command: { command: 'set' }, transition: {}, row: {}, value: '', break: 0 };
    if (line.add === 'input' || line.add === 'output') {
        const map = formRecord(current) ? current : {};
        const taken = [...Object.keys(formRecord(unit['inputs']) ? unit['inputs'] : {}), ...Object.keys(formRecord(unit['outputs']) ? unit['outputs'] : {})];
        map[formFree(taken, line.add)] = line.add === 'input' && form.group === 'tables' ? {} : '';
        formSet(unit, steps, map, false);
    } else {
        const list = Array.isArray(current) ? current : [];
        let added = item[line.add];
        // A number range's next break lies above the last
        if (line.add === 'break' && list.length > 0) added = (list[list.length - 1] as number) + 1;
        list.push(added);
        formSet(unit, steps, list, false);
    }
    return formAgain(form, unit, scope, { ...form.held }, form.open);
}

/** The steps of the item a heading or a line removes or moves: its own path, or its key's */
function formItem(form: UnitForm, line: FormLine): string[] | null {
    if (line.key.endsWith('.name') && typeof line.value === 'string') return [line.key.split('.')[0] as string, line.value];
    const name = form.lines.find((each) => each.key === line.key + '.name');
    if (name && typeof name.value === 'string') return [line.key.split('.')[0] as string, name.value];
    if (line.path !== '') return formSteps(form.lines, line.path);
    return (line.key.split('#')[0] as string).split('.');
}

/** The form without the item a heading or a line removes: a sentence, a transition, an input, a row, a condition, an option */
export function unitRemoved(form: UnitForm, id: string, scope: LogicScope | null | undefined): UnitForm {
    const line = form.lines.find((each) => each.id === id);
    if (!line || !line.remove) return form;
    const unit = unitValue(form);
    const steps = formItem(form, line);
    if (steps === null) return form;
    formDrop(unit, steps);
    const at = steps.join('.');
    return formAgain(form, unit, scope, { ...form.held }, form.open.filter((each) => each !== line.key && !each.startsWith(at + '.') && each !== at));
}

/** The form with the item a heading heads moved up one place */
export function unitMoved(form: UnitForm, id: string, scope: LogicScope | null | undefined): UnitForm {
    const line = form.lines.find((each) => each.id === id);
    if (!line || !line.up) return form;
    const unit = unitValue(form);
    const steps = formItem(form, line);
    if (steps === null) return form;
    const holder = formAt(unit, steps.slice(0, -1));
    const last = steps[steps.length - 1] as string;
    if (Array.isArray(holder)) {
        const index = Number(last);
        if (index > 0) holder.splice(index - 1, 0, ...holder.splice(index, 1));
    } else if (formRecord(holder)) {
        const keys = Object.keys(holder);
        const index = keys.indexOf(last);
        if (index > 0) {
            keys.splice(index - 1, 0, ...keys.splice(index, 1));
            const moved = Object.fromEntries(keys.map((key) => [key, holder[key]]));
            formSet(unit, steps.slice(0, -1), moved, false);
        }
    }
    return formAgain(form, unit, scope, { ...form.held }, form.open);
}

/** The page script's text of these functions */
export const LOGIC_FORMS_JS = `const LOGIC_COMMAND_SHAPES = ${JSON.stringify(LOGIC_COMMAND_SHAPES)};
${[
    placeType,
    logicPlaces,
    formRecord,
    formExpression,
    formLine,
    formMiss,
    formKeys,
    formHeld,
    formPlace,
    formLiteral,
    formValue,
    formSeconds,
    formTrigger,
    sentenceKeys,
    formCommands,
    formResult,
    formSave,
    machineStates,
    tableNames,
    bucketConditions,
    formTable,
    formComputeMap,
    formRun,
    formEffect,
    unitLines,
    formSteps,
    formSet,
    formCompact,
    unitValue,
    formSame,
    unitForm,
    formAgain,
    formAt,
    formDrop,
    formWhere,
    unitChosen,
    formFree,
    unitAdded,
    formItem,
    unitRemoved,
    unitMoved
]
    .map((each) => each.toString())
    .join('\n')}\n`;
