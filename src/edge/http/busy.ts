import type { Language } from '../person/settings.js';

/** The title of the busy page (the system seed's `magnetic-busy`), in each language Magnetic speaks */
export const BUSY_TITLES: Readonly<Record<Language, string>> = { en: 'One moment', de: 'Einen Moment', fr: 'Un instant', es: 'Un momento' };

/**
 * Whether an error is an app's instance being on another server for now, as just after the servers restart: the
 * request will work again in a few seconds
 */
export function isInstanceBusy(error: unknown): boolean {
    return error instanceof Error && /^The app's instance (is busy on|runs on) another server/.test(error.message);
}
