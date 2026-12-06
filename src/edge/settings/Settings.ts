import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SEED_OWNERS, seedDirOf } from '../../seed.js';

/** Who runs a hosted Magnetic, for its privacy page (the system seed's `magnetic-privacy`) */
export interface PrivacyContact {
    /** The person or company that runs the server */
    readonly operator: string;
    /** Where privacy requests go */
    readonly email: string;
}

/**
 * Magnetic's settings as data (docs/design/statenet-seed.md, "Settings as data"): the system owner's dataset `settings`,
 * one record `site`. The seed fills it only while it is empty, so what an admin saves stays across new versions. Never
 * a secret: keys and passwords stay in the server's environment
 */
export const SETTINGS_DATASET = 'settings';
export const SETTINGS_MODEL = 'magnetic-settings';
export const SETTINGS_RECORD = 'site';

/** The record as it is stored and as the admin page edits it */
export interface SettingsRecord {
    /** The service's name: the brand texts, and who an invite from the server comes from */
    readonly name: string;
    /** Only the first this many people get the free agent use; 0 for everyone */
    readonly places: number;
    /** The dollar amounts of agent use people may buy, comma-separated */
    readonly topUps: string;
    /** The name the beta org is made with */
    readonly betaOrgName: string;
    /** The name the company's own org is made with; empty for its slug */
    readonly companyOrgName: string;
    /** Who runs the server, for the privacy page */
    readonly operator: string;
    /** Where privacy requests and feedback go */
    readonly contactEmail: string;
}

/** The settings as the edge uses them */
export interface SiteSettings {
    readonly name: string;
    /** Undefined for everyone */
    readonly places: number | undefined;
    readonly topUps: readonly number[];
    readonly betaOrgName: string;
    /** Undefined: the org's slug */
    readonly companyOrgName: string | undefined;
    /** Both an operator and a contact: the privacy page shows and feedback is mailed there */
    readonly privacy: PrivacyContact | undefined;
}

/** Where the record is read and written: the system owner's workspace, by its data tools */
export interface SettingsReach {
    /** The stored record, or undefined when the dataset has none */
    read(): Promise<unknown>;
    write(record: SettingsRecord): Promise<void>;
}

const MAX_TEXT = 200;
const MAX_TOP_UPS = 6;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** How long a node uses the settings it read before it reads them again; another node may have saved */
const FRESH_MS = 30_000;

/** Why a record cannot be saved, by field; empty when it can */
export function settingsProblems(record: SettingsRecord): Record<string, string> {
    const problems: Record<string, string> = {};
    if (record.name.trim() === '') problems['name'] = 'Give the service a name.';
    for (const key of ['name', 'betaOrgName', 'companyOrgName', 'operator', 'contactEmail'] as const) if (record[key].length > MAX_TEXT) problems[key] = `At most ${MAX_TEXT} characters.`;
    if (!Number.isInteger(record.places) || record.places < 0) problems['places'] = 'A whole number, 0 for everyone.';
    const amounts = topUpsOf(record.topUps);
    if (amounts === undefined) problems['topUps'] = `Up to ${MAX_TOP_UPS} whole dollar amounts from 1 to 1000, comma-separated.`;
    if (record.betaOrgName.trim() === '') problems['betaOrgName'] = 'Give the beta org a name.';
    if (record.contactEmail !== '' && !EMAIL.test(record.contactEmail)) problems['contactEmail'] = 'An email address, or nothing.';
    if ((record.operator.trim() === '') !== (record.contactEmail === '')) problems[record.operator.trim() === '' ? 'operator' : 'contactEmail'] = 'The privacy page needs both the operator and the contact, or neither.';
    return problems;
}

/** The amounts in a comma-separated list, each once and in order, or undefined when it is not one */
function topUpsOf(text: string): number[] | undefined {
    const parts = text.split(',').map((part) => part.trim()).filter((part) => part !== '');
    if (parts.length === 0 || parts.length > MAX_TOP_UPS) return undefined;
    const amounts = parts.map(Number);
    return amounts.every((amount) => Number.isInteger(amount) && amount >= 1 && amount <= 1000) ? [...new Set(amounts)].sort((a, b) => a - b) : undefined;
}

/** A stored record read leniently: a missing or wrong field takes the default's */
export function settingsRecordOf(stored: unknown, defaults: SettingsRecord): SettingsRecord {
    const value = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
    const text = (key: keyof SettingsRecord): string => (typeof value[key] === 'string' ? (value[key] as string) : (defaults[key] as string));
    const places = typeof value['places'] === 'number' && Number.isInteger(value['places']) && (value['places'] as number) >= 0 ? (value['places'] as number) : defaults.places;
    return { name: text('name'), places, topUps: text('topUps'), betaOrgName: text('betaOrgName'), companyOrgName: text('companyOrgName'), operator: text('operator'), contactEmail: text('contactEmail') };
}

/** The settings a record gives */
export function siteSettingsOf(record: SettingsRecord, defaults: SettingsRecord): SiteSettings {
    const operator = record.operator.trim();
    const email = record.contactEmail.trim();
    return {
        name: record.name.trim() === '' ? defaults.name : record.name.trim(),
        places: record.places > 0 ? record.places : undefined,
        topUps: topUpsOf(record.topUps) ?? topUpsOf(defaults.topUps) ?? [],
        betaOrgName: record.betaOrgName.trim() === '' ? defaults.betaOrgName : record.betaOrgName.trim(),
        companyOrgName: record.companyOrgName.trim() === '' ? undefined : record.companyOrgName.trim(),
        privacy: operator !== '' && EMAIL.test(email) ? { operator, email } : undefined
    };
}

/** The record the system seed fills the dataset with: the defaults before the database holds any */
export function seedSettings(): SettingsRecord {
    const file = join(seedDirOf(SEED_OWNERS.system), 'data', `${SETTINGS_DATASET}.json`);
    const part = JSON.parse(readFileSync(file, 'utf8')) as { data?: { records?: Record<string, unknown> } };
    const record = part.data?.records?.[SETTINGS_RECORD];
    if (typeof record !== 'object' || record === null) throw new Error(`The system seed has no settings record (${file})`);
    const stored = record as Record<string, unknown>;
    const text = (key: string): string => (typeof stored[key] === 'string' ? (stored[key] as string) : '');
    return { name: text('name'), places: typeof stored['places'] === 'number' ? stored['places'] : 0, topUps: text('topUps'), betaOrgName: text('betaOrgName'), companyOrgName: text('companyOrgName'), operator: text('operator'), contactEmail: text('contactEmail') };
}

/**
 * The settings a server goes by: the seed's until it reaches the dataset, then the dataset's, read again in the
 * background once they are older than half a minute, since another node may have saved
 */
export class Settings {
    private stored: SettingsRecord;
    private site: SiteSettings;
    private reach: SettingsReach | undefined;
    private readAt = 0;
    private reading: Promise<void> | undefined;
    /** Counts the saves, so a read that began before one does not put back what it replaced */
    private saves = 0;

    constructor(
        private readonly defaults: SettingsRecord = seedSettings(),
        private readonly now: () => number = Date.now,
        private readonly onError: (error: unknown) => void = () => {}
    ) {
        this.stored = defaults;
        this.site = siteSettingsOf(defaults, defaults);
    }

    /** The settings now; starts a read in the background when they are stale */
    get current(): SiteSettings {
        if (this.reach !== undefined && this.now() - this.readAt > FRESH_MS && this.reading === undefined) void this.load().catch(this.onError);
        return this.site;
    }

    /** The record as stored, for the admin page */
    get record(): SettingsRecord {
        return this.stored;
    }

    /** Reads them from the dataset from now on, and once now; a failed read keeps what it had and is tried again later */
    async attach(reach: SettingsReach): Promise<void> {
        this.reach = reach;
        await this.load().catch(this.onError);
    }

    /** Reads them again from the dataset */
    async load(): Promise<void> {
        const reach = this.reach;
        if (reach === undefined) return;
        this.reading ??= (async () => {
            const saves = this.saves;
            try {
                const stored = settingsRecordOf(await reach.read(), this.defaults);
                if (saves === this.saves) this.use(stored);
            } finally {
                this.readAt = this.now();
                this.reading = undefined;
            }
        })();
        await this.reading;
    }

    /** Saves a record an admin gave; throws with the problems when it has any */
    async save(record: SettingsRecord): Promise<void> {
        const problems = settingsProblems(record);
        if (Object.keys(problems).length > 0) throw new SettingsError(problems);
        if (this.reach === undefined) throw new Error('The settings are not reachable yet');
        this.saves++;
        await this.reach.write(record);
        this.saves++;
        this.use(record);
        this.readAt = this.now();
    }

    private use(record: SettingsRecord): void {
        this.stored = record;
        this.site = siteSettingsOf(record, this.defaults);
    }
}

/** A record that cannot be saved, with the problem of each field */
export class SettingsError extends Error {
    constructor(readonly problems: Record<string, string>) {
        super(`Settings not saved: ${Object.keys(problems).join(', ')}`);
    }
}
