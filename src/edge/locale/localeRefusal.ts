/** One error of a refused change as the page script reads it */
export interface LocaleRefusalError {
    readonly code?: string;
    readonly severity?: string;
    readonly statePath?: string;
}

/**
 * A translation refused, in the person's words: the key of the text for the first error that is not a warning, and the
 * path it names. A translation that names a text that is gone (`SUI-LOCALE-PATH`), a linked text (`SUI-LOCALE-LINKED`),
 * and a default language that holds translations (`SUI-LOCALE-BASE`); undefined for any other error, which the
 * catalog's message says. The inspector's Translations use it; the Locale view's page has its own (stateui-components'
 * `localeRefusal`).
 *
 * It runs in the page script too (`INSPECT_JS`), so it uses nothing from outside itself
 */
export function localeRefusal(errors: readonly (LocaleRefusalError | null)[] | null | undefined): { readonly key: string; readonly path: string } | undefined {
    const words: Record<string, string> = { 'SUI-LOCALE-PATH': 'views.locale.refused.path', 'SUI-LOCALE-LINKED': 'views.locale.refused.linked', 'SUI-LOCALE-BASE': 'views.locale.refused.default' };
    const first = Array.isArray(errors) ? errors.find((error) => error && error.severity !== 'warning') : undefined;
    if (!first || typeof first.code !== 'string' || !Object.hasOwn(words, first.code)) return undefined;
    return { key: words[first.code] as string, path: typeof first.statePath === 'string' ? first.statePath : '' };
}
