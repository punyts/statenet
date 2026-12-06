import type { Language } from '../person/settings.js';

/** The error page's app in the system seed */
export const ERROR_PAGE = 'magnetic-error';

/** Which of its three cases the error page shows: the address leads nowhere, the person may not open it, or it failed */
export type ErrorKind = 'notFound' | 'refused' | 'failed';

/** The case of an error's status: 404 and 410 lead nowhere, 401 and 403 are refused, any other failed */
export function errorKindOf(status: number): ErrorKind {
    if (status === 404 || status === 410) return 'notFound';
    if (status === 401 || status === 403) return 'refused';
    return 'failed';
}

/** The error page's title in each language Magnetic speaks, by case */
export const ERROR_TITLES: Readonly<Record<ErrorKind, Readonly<Record<Language, string>>>> = {
    notFound: { en: 'This page is not here', de: 'Diese Seite gibt es nicht', fr: 'Cette page n’existe pas', es: 'Esta página no existe' },
    refused: { en: 'You cannot open this page', de: 'Diese Seite kannst du nicht öffnen', fr: 'Vous ne pouvez pas ouvrir cette page', es: 'No puedes abrir esta página' },
    failed: { en: 'Something went wrong', de: 'Etwas ist schiefgelaufen', fr: 'Une erreur s’est produite', es: 'Algo salió mal' }
};

/** The error page's data (`$.data.error`): the flags that hide the other two cases, and the address Try again opens */
export function errorPageData(kind: ErrorKind, again: string): Record<string, unknown> {
    return { '$.data.error': { notNotFound: kind !== 'notFound', notRefused: kind !== 'refused', notFailed: kind !== 'failed', again } };
}
