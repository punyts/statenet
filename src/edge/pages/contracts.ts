/**
 * What a published copy of one of Magnetic's pages must keep (the editor and the views on its canvas): the ids and the
 * node keys the editor's logic and the server find. The apps are pages of the system seed (owner 1), built by
 * magnetic's `scripts/system/editor`; an admin's edit is published only while it keeps the contract
 */
export interface PageContract {
    /** The app's name, in every workspace that has it */
    readonly name: string;
    /** What the admin's Pages list calls it */
    readonly title: string;
    /** The ids a published copy must still carry, each on at least one node */
    readonly required: readonly string[];
    /** The node keys a published copy must still have, wherever they are */
    readonly keys?: readonly string[];
}

/** A page's contract */
export function contractOf(name: string, title: string, required: readonly string[], keys?: readonly string[]): PageContract {
    return { name, title, required, ...(keys !== undefined && { keys }) };
}

/** Each `@id` carried anywhere in a tree, and each node key in it */
function walk(tree: unknown, ids: Set<string>, keys: Set<string>): void {
    if (typeof tree !== 'object' || tree === null) return;
    if (Array.isArray(tree)) {
        for (const item of tree) walk(item, ids, keys);
        return;
    }
    const record = tree as Record<string, unknown>;
    if (typeof record['@id'] === 'string') ids.add(record['@id']);
    for (const [key, value] of Object.entries(record)) {
        if (key === 'children' && typeof value === 'object' && value !== null) for (const child of Object.keys(value)) keys.add(child);
        walk(value, ids, keys);
    }
}

/**
 * What a copy of a page lacks of its contract: each required id that no node carries, and each required key no node
 * has, in words for the admin. Empty when it may be published
 */
export function contractGaps(contract: PageContract, document: unknown): string[] {
    const ids = new Set<string>();
    const keys = new Set<string>();
    walk(document, ids, keys);
    return [
        ...contract.required.filter((id) => !ids.has(id)).map((id) => `No part has the id "${id}"`),
        ...(contract.keys ?? []).filter((key) => !keys.has(key)).map((key) => `No part is called "${key}"`)
    ];
}
