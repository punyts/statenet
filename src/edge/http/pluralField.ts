/**
 * A text that holds plural forms in the inspector.
 *
 * A content text may be one text per plural form (`{ one, other, ... }`, docs/design/stateui-page-gaps.md). The
 * inspector has no editor for forms: it shows them in a read-only field with a note to edit them in the Locale view,
 * so typing never replaces the forms with one string.
 *
 * These functions are also the page script's own: `PLURAL_FIELD_JS` is their text. So each must stay self-contained,
 * using only its arguments and the language
 */

/**
 * The forms of a plural text as one line, `one: {count} part · other: {count} parts`, in the order the text holds
 * them; undefined for any other value. A plural text is an object whose keys are plural forms (zero, one, two, few,
 * many, other) and whose values are texts
 */
export function pluralFormsShown(value: unknown): string | undefined {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const forms = Object.entries(value as Record<string, unknown>);
    const known = ['zero', 'one', 'two', 'few', 'many', 'other'];
    if (forms.length === 0 || !forms.every(([form, text]) => known.includes(form) && typeof text === 'string')) return undefined;
    return forms.map(([form, text]) => form + ': ' + String(text)).join(' · ');
}

/** The functions above as the page script's text */
export const PLURAL_FIELD_JS = `${[pluralFormsShown].map((each) => each.toString()).join('\n')}\n`;
