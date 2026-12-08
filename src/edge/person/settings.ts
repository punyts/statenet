import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkRecord, layValues, localFields, readModel } from '@punyts/stateui-app/core';
import type { JsonObject, JsonValue, ModelPart } from '@punyts/stateui-app/core';

/**
 * A person's settings as state (docs/design/person-settings.md): a closed list (`mode`, `motion`, `language`) at
 * `<person>/settings`, checked against the system seed's `personSettings` model, with personas as sparse named sets of
 * the same keys at `personas.<name>`. The persona in use is per device (`@local` in the model): it never reaches the
 * namespace
 */

/** The languages Magnetic speaks; the first is the fallback */
export const LANGUAGES = ['en', 'de', 'fr', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Each language by its own name, as the language menu offers it */
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', de: 'Deutsch', fr: 'Français', es: 'Español' };

/** Light, dark, or whatever the system is set to */
export const MODES = ['system', 'light', 'dark'] as const;
export type Mode = (typeof MODES)[number];

/** Reduced or full motion, or whatever the system is set to */
export const MOTIONS = ['system', 'reduced', 'full'] as const;
export type Motion = (typeof MOTIONS)[number];

/** The settings a person may have, the model's fields but the persona in use */
export const SETTING_KEYS = ['mode', 'motion', 'language'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** A set of settings: the base, or a persona's; sparse, a setting the person never set is absent */
export type SettingsSet = Partial<Record<SettingKey, string>>;

/** The system seed's model of a person's settings */
export const PERSON_SETTINGS_MODEL = 'personSettings';

/** The branch of the settings that holds the personas */
export const PERSONAS_KEY = 'personas';

/** What `<person>/settings` holds: the base set and the personas by name */
export interface PersonSettings {
    readonly base: SettingsSet;
    readonly personas: Readonly<Record<string, SettingsSet>>;
}

/** No settings: a person who never chose */
export const NO_SETTINGS: PersonSettings = Object.freeze({ base: {}, personas: {} });

/** How a page looks and speaks: the set in use, with the system's mode and motion and the browser's language where it sets none */
export interface Look {
    readonly mode: Mode;
    readonly motion: Motion;
    readonly language: Language;
}

/** A change to a person's settings: a setting's value, or null to remove it; a persona's whole set, or null to remove it */
export interface SettingsChange {
    readonly mode?: string | null;
    readonly motion?: string | null;
    readonly language?: string | null;
    readonly personas?: Readonly<Record<string, SettingsSet | null>>;
}

/** A persona's name: the person's own word, a key name that is never integer-like (an ordered map's key) */
const PERSONA_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** At most this many personas */
export const MAX_PERSONAS = 12;

/** The address of a person's settings: `<person>/settings`, the person by number */
export function settingsAddress(person: string): string {
    return `${person}/settings`;
}

/** True for the address of a person's settings */
export function isSettingsAddress(address: string): boolean {
    return /^[^/\s]{1,200}\/settings$/.test(address);
}

export function isLanguage(value: unknown): value is Language {
    return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

export function isMode(value: unknown): value is Mode {
    return typeof value === 'string' && (MODES as readonly string[]).includes(value);
}

export function isMotion(value: unknown): value is Motion {
    return typeof value === 'string' && (MOTIONS as readonly string[]).includes(value);
}

export function isPersonaName(value: unknown): value is string {
    return typeof value === 'string' && PERSONA_NAME.test(value);
}

/** The first language of an `Accept-Language` header that Magnetic speaks, by its primary tag; English otherwise */
export function languageOf(acceptLanguage: string | undefined): Language {
    const ranked = (acceptLanguage ?? '')
        .split(',')
        .map((part, index) => {
            const [tag = '', ...params] = part.trim().split(';');
            const q = params.map((param) => /^\s*q=([0-9.]+)\s*$/.exec(param)?.[1]).find((value) => value !== undefined);
            return { primary: tag.trim().toLowerCase().split('-')[0] ?? '', q: q === undefined ? 1 : Number(q), index };
        })
        .filter((entry) => entry.primary !== '' && entry.q > 0)
        .sort((a, b) => b.q - a.q || a.index - b.index);
    return ranked.map((entry) => entry.primary).find(isLanguage) ?? 'en';
}

const seeded = new Map<string, ModelPart>();

/** The `personSettings` model of a system seed (its folder, `systemSeed`), read once */
export function personSettingsModel(systemSeed: string): ModelPart {
    const known = seeded.get(systemSeed);
    if (known !== undefined) return known;
    const file = join(systemSeed, 'model', `${PERSON_SETTINGS_MODEL}.json`);
    const { ['@part']: _part, ...body } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const read = readModel(body as JsonValue);
    if (read.model === undefined) throw new Error(`The system seed's ${PERSON_SETTINGS_MODEL} model is not a model (${file})`);
    seeded.set(systemSeed, read.model);
    return read.model;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The settings of a set, read leniently: only the closed list's keys with string values */
function setOf(value: unknown): SettingsSet {
    if (!isObject(value)) return {};
    const set: SettingsSet = {};
    for (const key of SETTING_KEYS) if (typeof value[key] === 'string') set[key] = value[key];
    return set;
}

/** The settings a stored namespace holds */
export function personSettingsOf(state: Readonly<Record<string, unknown>>): PersonSettings {
    const personas: Record<string, SettingsSet> = {};
    const stored = state[PERSONAS_KEY];
    if (isObject(stored)) for (const [name, set] of Object.entries(stored)) if (isPersonaName(name)) personas[name] = setOf(set);
    return { base: setOf(state), personas };
}

/** The namespace's state for settings, the base's keys first and the personas last */
export function settingsState(settings: PersonSettings): JsonObject {
    const personas = Object.entries(settings.personas);
    return { ...settings.base, ...(personas.length > 0 && { [PERSONAS_KEY]: Object.fromEntries(personas.map(([name, set]) => [name, { ...set }])) }) };
}

/**
 * The set in use: the persona laid over the base, as an instance is laid over its definition (`layValues`). A persona
 * the person does not have is the base
 */
export function settingsInUse(settings: PersonSettings, persona?: string): SettingsSet {
    const over = persona === undefined ? undefined : settings.personas[persona];
    return over === undefined ? { ...settings.base } : (layValues(settings.base as JsonObject, over as JsonObject) as SettingsSet);
}

/** How a page looks for a set: what it sets that Magnetic has, else the system's mode and motion and the browser's language */
export function lookOf(set: SettingsSet, acceptLanguage: string | undefined): Look {
    return {
        mode: isMode(set.mode) ? set.mode : 'system',
        motion: isMotion(set.motion) ? set.motion : 'system',
        language: isLanguage(set.language) ? set.language : languageOf(acceptLanguage)
    };
}

/**
 * Why the state of a person's settings cannot be stored, or undefined when it can: the base and each persona are checked
 * against the model; a field the model keeps on the device (`@local`, the persona in use) and any key outside the
 * closed list are refused, and a persona's name must be a key name that is not integer-like. Names keys, never values
 */
export function settingsProblem(state: unknown, model: ModelPart): string | undefined {
    if (!isObject(state)) return 'The settings must be an object';
    const local = new Set(localFields(model));
    const check = (set: unknown, at: string): string | undefined => {
        if (!isObject(set)) return `${at} must be an object`;
        for (const key of Object.keys(set)) {
            if (local.has(key)) return `${at}.${key} stays on the device`;
            if (!(SETTING_KEYS as readonly string[]).includes(key)) return `${at}.${key} is not a setting`;
        }
        const errors = checkRecord(model, set as JsonObject, at);
        return errors.length === 0 ? undefined : `${at} has a setting the model refuses (${errors.map((error) => error.statePath ?? error.code).join(', ')})`;
    };
    const { [PERSONAS_KEY]: personas, ...base } = state;
    const problem = check(base, '$');
    if (problem !== undefined) return problem;
    if (personas === undefined) return undefined;
    if (!isObject(personas)) return `$.${PERSONAS_KEY} must be an object of sets by name`;
    const names = Object.keys(personas);
    if (names.length > MAX_PERSONAS) return `At most ${MAX_PERSONAS} personas`;
    for (const name of names) {
        if (!isPersonaName(name)) return `$.${PERSONAS_KEY} has a name that is not a persona name`;
        const at = check(personas[name], `$.${PERSONAS_KEY}.${name}`);
        if (at !== undefined) return at;
    }
    return undefined;
}

/** The settings after a change: a value sets, null removes; a persona's set replaces it whole, null removes it */
export function changedSettings(settings: PersonSettings, change: SettingsChange): PersonSettings {
    const base: SettingsSet = { ...settings.base };
    for (const key of SETTING_KEYS) {
        const value = change[key];
        if (value === null) delete base[key];
        else if (value !== undefined) base[key] = value;
    }
    const personas: Record<string, SettingsSet> = { ...settings.personas };
    for (const [name, set] of Object.entries(change.personas ?? {})) {
        if (set === null) delete personas[name];
        else personas[name] = { ...set };
    }
    return { base, personas };
}

/**
 * One persona as a page's form edits it, by value rather than by key: `was` is the persona edited ('' for a new one),
 * `name` its name after the edit ('' removes it), and each setting a value or '' (or null, or absent) to leave it to
 * the base
 */
export interface PersonaEdit {
    readonly was: string;
    readonly name: string;
    readonly set: SettingsSet;
}

/**
 * The edit of a persona a page posted (`edit`), checked against the person's settings: the names as the route checks
 * them (`isPersonaName`), the persona edited must exist and a new name must be free. A string says why it is refused
 * (names keys, never values); the model checks the values when the change is written
 */
export function personaEditOf(body: unknown, settings: PersonSettings): PersonaEdit | string {
    if (!isObject(body)) return 'An edit of a persona must be an object';
    const { was = '', name = '' } = body;
    if (typeof was !== 'string' || typeof name !== 'string') return 'A persona is named by a string';
    if (was === '' && name === '') return 'Name the persona';
    if (name !== '' && !isPersonaName(name)) return 'A persona\'s name starts with a letter, then letters, digits, - or _ (at most 40)';
    if (was !== '' && !Object.hasOwn(settings.personas, was)) return 'No persona of that name';
    if (name !== '' && name !== was && Object.hasOwn(settings.personas, name)) return 'A persona of that name exists';
    const set: SettingsSet = {};
    for (const key of SETTING_KEYS) {
        const value = body[key];
        if (value === undefined || value === null || value === '') continue;
        if (typeof value !== 'string') return `The persona's ${key} must be a string`;
        set[key] = value;
    }
    return { was, name, set };
}

/** The change of the personas an edit makes: the old name removed when it is renamed or removed, the new set by its name */
export function personaEditChange(edit: PersonaEdit): Record<string, SettingsSet | null> {
    return { ...(edit.was !== '' && edit.was !== edit.name && { [edit.was]: null }), ...(edit.name !== '' && { [edit.name]: edit.set }) };
}
