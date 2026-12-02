/**
 * A node's own state that a field of a page decides (docs/design/state-definitions-and-instances.md): the system seed's
 * editor pages mark such nodes with an `@id` (stateui-mcp's `scripts/system/editor/own.mjs`), and a page script's writes
 * of the field reach the node by its id
 */

/** Each field of a page's data that is a node's own state, by its data path, with where it goes: `<id>.<property>` */
export type OwnMap = Readonly<Record<string, readonly string[]>>;

/** A state write of a page: a path and its value, with whatever else the page's panel takes (`optional`) */
export interface OwnWrite {
    readonly path: string;
    readonly value: unknown;
    readonly optional?: boolean;
}

/**
 * State writes with each field that is a node's own state taken to its node: a write at the field's path goes to each
 * place, and an object written above such fields loses them to their places. A place is `place(target)` when the
 * caller knows the node's state path, or else the node by its id (`#notice.hidden`), marked `optional` because a
 * person's copy may be without the node.
 *
 * This function is also the page scripts' `ownWrites`: `OWN_JS` is its own text. So it must stay self-contained,
 * using nothing of this module or of Node, only its arguments and the language
 */
export function ownWrites(own: OwnMap, writes: readonly OwnWrite[], place?: (target: string) => string): OwnWrite[] {
    const out: OwnWrite[] = [];
    const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
    const names = Object.keys(own);
    const split = (path: string, value: unknown): unknown => {
        const places = own[path];
        if (places !== undefined) {
            for (const target of places) out.push(place === undefined ? { path: '#' + target, value, optional: true } : { path: place(target), value });
            return undefined;
        }
        if (!isRecord(value) || !names.some((key) => key.startsWith(path + '.'))) return value;
        const rest: Record<string, unknown> = {};
        for (const [key, inner] of Object.entries(value)) {
            const kept = split(path + '.' + key, inner);
            if (kept !== undefined || own[path + '.' + key] === undefined) rest[key] = kept;
        }
        return rest;
    };
    for (const write of writes) {
        const at = out.length;
        const kept = split(write.path, write.value);
        if (own[write.path] === undefined) out.splice(at, 0, { ...write, value: kept });
    }
    return out;
}

/** `ownWrites(own, writes)` in a page script: the text of `ownWrites` itself, so the two cannot differ */
export const OWN_JS = `${ownWrites.toString()}\n`;
