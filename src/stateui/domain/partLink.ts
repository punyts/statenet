import { isVersionRange } from '@punyts/stateui-app/core';
import { isJsonObject } from './JsonValue.js';
import type { JsonObject } from './JsonValue.js';

/** The key of a linked part's body: what it follows instead of a body of its own */
export const LINK_KEY = '@link';

/**
 * What a linked part stores (docs/design/statenet-library.md, "Library reading across owners"): the owner and id of the
 * library part it follows, the name it has there, and the version range it reads the newest release of
 */
export interface PartLink {
    readonly owner: string;
    readonly id: string;
    readonly name: string;
    readonly range: string;
}

/** The link a stored body is, or undefined for a body of its own */
export function partLinkOf(body: unknown): PartLink | undefined {
    if (!isJsonObject(body)) return undefined;
    const link = body[LINK_KEY];
    if (!isJsonObject(link) || Object.keys(body).length !== 1) return undefined;
    const { owner, id, name, range } = link;
    if (typeof owner !== 'string' || typeof id !== 'string' || typeof name !== 'string' || !isVersionRange(range)) return undefined;
    return { owner, id, name, range };
}

/** The stored body of a link */
export function linkBody(link: PartLink): JsonObject {
    return { [LINK_KEY]: { owner: link.owner, id: link.id, name: link.name, range: link.range } };
}

/** The error code of a write to a linked part (`SUI-VERSION-LINKED` in stateui-app's catalog) */
export const LINKED_PART_CODE = 'SUI-VERSION-LINKED';

/** The reason a write to a linked part is refused */
export const LINKED_PART_PROBLEM = 'The part links a library release and is read-only; take it again with ui_version (take: copy) to edit it';

/** The error of a refused part write: `SUI-VERSION-LINKED` for a linked part, else the shape code `SUI-PART-SHAPE` */
export function partWriteError(reason: string): { code: string; message: string } {
    return { code: reason === LINKED_PART_PROBLEM ? LINKED_PART_CODE : 'SUI-PART-SHAPE', message: reason };
}
