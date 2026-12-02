/**
 * Text typed into the inspector's fields survives a redraw.
 *
 * The inspector draws its fields again when it reads a later revision (another window, the agent) or a write answers.
 * A field the person is typing in keeps what they typed, and so its caret: the redraw draws that field's value as
 * typed, by the field's `@id`, and the other fields as the part now is. Once the field is left, the page script draws
 * the fields from the part again, so the field then shows the server's value.
 *
 * These functions are also the page script's own: `TYPED_FIELDS_JS` is their text. So each must stay self-contained,
 * using only its arguments and the language
 */

/** A node the inspector draws: a field carries an `@id` and a `value`; a panel holds children */
export interface DrawnNode {
    readonly [key: string]: unknown;
}

/**
 * The node with each field whose `@id` is in typed drawn with the value typed (typed holds values by `@id`), and
 * whether that changed a value the node drew (kept). A field absent from the node is passed over; the node given is not
 * changed
 */
export function keepTyped(node: DrawnNode, typed: Readonly<Record<string, unknown>>): { node: DrawnNode; kept: boolean } {
    let kept = false;
    const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
    const visit = (each: unknown): unknown => {
        if (!plain(each)) return each;
        const out: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(each)) out[key] = key === 'children' && plain(value) ? Object.fromEntries(Object.entries(value).map(([name, child]) => [name, visit(child)])) : value;
        const id = each['@id'];
        if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(typed, id) && 'value' in each) {
            if (JSON.stringify(each['value']) !== JSON.stringify(typed[id])) kept = true;
            out['value'] = typed[id];
        }
        return out;
    };
    const drawn = Object.keys(typed).length === 0 ? node : (visit(node) as DrawnNode);
    return { node: drawn, kept };
}

/**
 * Whether a report of a field (its value) came from the text control that has the focus (control: its tag, type and
 * value): a choice reports its value when it is drawn, also while the person types elsewhere, and that is not typed
 */
export function typedBy(control: { tag: string; type: string; value: string } | null, value: unknown): boolean {
    if (control === null) return false;
    const text = control.tag === 'TEXTAREA' || (control.tag === 'INPUT' && !/^(checkbox|radio|range|color|file|button|submit|reset|image|hidden)$/.test(control.type));
    return text && (typeof value === 'string' || typeof value === 'number') && String(value) === control.value;
}

/** The functions' text, for the page script */
export const TYPED_FIELDS_JS = `${[keepTyped, typedBy].map((each) => each.toString()).join('\n')}\n`;
