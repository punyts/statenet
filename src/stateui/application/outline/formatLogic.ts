import { isJsonObject } from '../../domain/JsonValue.js';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';

/** Longest expression or value text shown on a line, in characters */
const MAX_TEXT_CHARS = 60;

function shorten(text: string): string {
    const single = text.replace(/\s+/g, ' ').trim();
    return single.length > MAX_TEXT_CHARS ? `${single.slice(0, MAX_TEXT_CHARS - 1)}…` : single;
}

function show(value: JsonValue | undefined): string {
    return shorten(typeof value === 'string' ? value : JSON.stringify(value));
}

function trigger(when: JsonValue | undefined): string {
    if (!isJsonObject(when)) return 'when ?';
    const parts: string[] = [];
    if (typeof when['path'] === 'string') parts.push(`when ${when['path']}`);
    if (typeof when['result'] === 'string') parts.push(`when result ${when['result']}`);
    if (typeof when['after'] === 'number') parts.push(`after ${when['after']} ms`);
    if (Object.hasOwn(when, 'was')) parts.push(`was ${show(when['was'])}`);
    if (Object.hasOwn(when, 'is')) parts.push(`is ${show(when['is'])}`);
    if (typeof when['if'] === 'string') parts.push(`if ${show(when['if'])}`);
    if (typeof when['debounce'] === 'number') parts.push(`debounce ${when['debounce']} ms`);
    return parts.length === 0 ? 'when ?' : parts.join(' ');
}

/** The commands as `name`, with the notify or call target, the `as` name and a reject reason */
function commands(list: JsonValue | undefined): string {
    if (!Array.isArray(list) || list.length === 0) return '';
    const names = (list as readonly JsonValue[]).map((item) => {
        if (!isJsonObject(item) || typeof item['command'] !== 'string') return '?';
        const name = item['command'];
        const parts = [name];
        if ((name === 'notify' || name === 'call') && typeof item['target'] === 'string') parts.push(item['target']);
        if (typeof item['as'] === 'string') parts.push(`as ${item['as']}`);
        if (name === 'reject' && typeof item['reason'] === 'string') parts.push(`"${shorten(item['reason'])}"`);
        return parts.join(' ');
    });
    return `: ${names.join(', ')}`;
}

/** How an input's values show: ` (NL, BE, *)`, ` (breaks 50, 100)`, ` (keys of $.data.countries)`, or nothing for a plain input; a lookup input first names the table output it reads: ` from zones.zone (near, far)` */
function inputValues(raw: JsonValue | undefined): string {
    if (!isJsonObject(raw)) return '';
    const lookup = raw['lookup'];
    if (isJsonObject(lookup) && typeof lookup['table'] === 'string' && typeof lookup['output'] === 'string') return ` from ${lookup['table']}.${lookup['output']}${inputValues({ ...raw, lookup: null })}`;
    const values = raw['values'];
    if (Array.isArray(values)) return ` (${shorten(values.map((value) => (typeof value === 'string' ? value : JSON.stringify(value))).join(', '))})`;
    if (isJsonObject(values) && typeof values['keys'] === 'string') return ` (keys of ${values['keys']})`;
    if (Array.isArray(raw['breaks'])) return ` (breaks ${raw['breaks'].join(', ')})`;
    return '';
}

/** A rule whose only command is `reject` refuses changes instead of reacting to them */
function isGuard(rule: JsonObject): boolean {
    const list = rule['do'];
    return Array.isArray(list) && list.length === 1 && isJsonObject(list[0]) && list[0]['command'] === 'reject';
}

/**
 * The lines of a document's `logic`: each machine with its current state (from `stateAt`, else its initial state)
 * and one line per transition, each rule and guard with its trigger and commands, then each table with its inputs (and
 * their values), its outputs and one line per row (or where its rows come from), each compute unit with its function,
 * inputs and outputs, and each effect with its function, request, records and window and its status (from `stateAt`).
 * Empty when there is no logic
 */
export function formatLogic(logic: JsonValue | undefined, stateAt: (path: string) => JsonValue | undefined): string[] {
    if (!isJsonObject(logic)) return [];
    const lines: string[] = [];
    const machines = isJsonObject(logic['machines']) ? logic['machines'] : {};
    for (const [name, machine] of Object.entries(machines)) {
        if (!isJsonObject(machine)) continue;
        const path = typeof machine['state'] === 'string' ? machine['state'] : undefined;
        const current = path === undefined ? undefined : stateAt(path);
        const state = typeof current === 'string' ? current : machine['initial'];
        lines.push(`  machine ${name}: ${typeof state === 'string' ? state : '?'}${path === undefined ? '' : ` (at ${path})`}`);
        const transitions = Array.isArray(machine['transitions']) ? (machine['transitions'] as readonly JsonValue[]) : [];
        for (const transition of transitions) {
            if (!isJsonObject(transition)) continue;
            const from = typeof transition['from'] === 'string' ? transition['from'] : '*';
            const to = typeof transition['to'] === 'string' ? transition['to'] : from;
            lines.push(`    ${from} → ${to} ${trigger(transition['when'])}${commands(transition['do'])}`);
        }
    }
    const rules = isJsonObject(logic['rules']) ? logic['rules'] : {};
    for (const [name, rule] of Object.entries(rules)) {
        if (!isJsonObject(rule)) continue;
        lines.push(`  ${isGuard(rule) ? 'guard' : 'rule'} ${name} ${trigger(rule['when'])}${commands(rule['do'])}`);
    }
    const tables = isJsonObject(logic['tables']) ? logic['tables'] : {};
    for (const [name, table] of Object.entries(tables)) {
        if (!isJsonObject(table)) continue;
        const inputs = isJsonObject(table['inputs']) ? table['inputs'] : {};
        const outputs = isJsonObject(table['outputs']) ? Object.entries(table['outputs']) : [];
        const shownInputs = Object.entries(inputs).map(([input, raw]) => `${input}${inputValues(raw)}`);
        const rows = table['rows'];
        const match = table['match'];
        const policy = typeof match === 'string' && match !== 'first' ? ` match ${match}` : isJsonObject(match) && typeof match['collect'] === 'string' ? ` collect ${match['collect']}` : '';
        const source = (isJsonObject(rows) && typeof rows['from'] === 'string' ? ` rows from ${rows['from']}` : table['generate'] !== undefined ? ' generated' : '') + policy;
        lines.push(`  table ${name} inputs ${shownInputs.join(', ')}${source} → ${outputs.map(([output, path]) => `${output} ${show(path)}`).join(', ')}`);
        for (const row of Array.isArray(rows) ? (rows as readonly JsonValue[]) : []) {
            if (!isJsonObject(row)) continue;
            const conditions = Object.entries(row).filter(([key]) => Object.hasOwn(inputs, key) && row[key] !== '*');
            const values = outputs.filter(([output]) => Object.hasOwn(row, output)).map(([output]) => `${output} ${show(row[output])}`);
            lines.push(`    ${conditions.length === 0 ? 'otherwise' : conditions.map(([input, value]) => `${input} ${show(value)}`).join(', ')} → ${values.join(', ')}`);
        }
    }
    const computes = isJsonObject(logic['computes']) ? logic['computes'] : {};
    for (const [name, compute] of Object.entries(computes)) {
        if (!isJsonObject(compute)) continue;
        const inputs = isJsonObject(compute['inputs']) ? Object.keys(compute['inputs']) : [];
        const outputs = isJsonObject(compute['outputs']) ? Object.entries(compute['outputs']) : [];
        lines.push(`  compute ${name} runs ${show(compute['run'])} inputs ${inputs.join(', ')} → ${outputs.map(([output, path]) => `${output} ${show(path)}`).join(', ')}`);
    }
    const effects = isJsonObject(logic['effects']) ? logic['effects'] : {};
    for (const [name, effect] of Object.entries(effects)) {
        if (!isJsonObject(effect)) continue;
        const records = isJsonObject(effect['records']) ? ` records into ${show(effect['records']['into'])} by ${show(effect['records']['key'])}` : '';
        const window = typeof effect['window'] === 'string' ? ` window ${effect['window']}` : '';
        const cache = typeof effect['cache'] === 'number' && effect['cache'] > 0 ? ` cache ${effect['cache']}` : '';
        lines.push(`  effect ${name} runs ${show(effect['run'])} on ${show(effect['request'])}${records}${window}${cache}`);
        const status = typeof effect['status'] === 'string' ? stateAt(effect['status']) : undefined;
        const state = isJsonObject(status) && typeof status['state'] === 'string' ? status['state'] : 'idle';
        const detail = isJsonObject(status)
            ? [
                  typeof status['total'] === 'number' ? `total ${status['total']}` : '',
                  typeof status['reason'] === 'string' ? `"${shorten(status['reason'])}"` : '',
                  typeof status['token'] === 'string' ? `token ${status['token']}` : ''
              ].filter((part) => part !== '')
            : [];
        lines.push(`    status ${state}${detail.length === 0 ? '' : `, ${detail.join(', ')}`} (at ${show(effect['status'])})`);
    }
    return lines.length === 0 ? [] : ['logic', ...lines];
}
