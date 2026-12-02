/**
 * What the side panel calls a record of a dataset: the value of its first text field, so a person reads "Dune" where
 * the store holds a generated key. The first text field is the model's first field of type `string` (or, with no model
 * fields, the record's first field holding text) that has a value; a record without one is called by its key.
 *
 * It runs in the page script too (`RECORD_LABEL_JS`), so it uses nothing from outside itself
 */
export function recordLabel(key: string, record: unknown, fields: Readonly<Record<string, { readonly type?: unknown } | undefined>> | undefined): string {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) return key;
    const values = record as Record<string, unknown>;
    const names = fields && Object.keys(fields).length > 0 ? Object.keys(fields).filter((name) => (fields[name] || {}).type === 'string') : Object.keys(values);
    for (const name of names) {
        const value = values[name];
        if (typeof value === 'string' && value.trim() !== '') return value.trim();
    }
    return key;
}

/** The page script's copy of `recordLabel` */
export const RECORD_LABEL_JS = `${recordLabel.toString()}\n`;
