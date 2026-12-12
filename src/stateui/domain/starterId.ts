import { createHash } from 'node:crypto';

/**
 * The id of a seeded part or file (docs/design/statenet-seed.md, "Starter ids are stable"): a UUID in the version 5
 * layout made from `<kind>/<name>` (`apps/tide-store`) or `file/<name>`, so a starter has the same id in every owner it
 * is installed in, and never the version 4 id of an app made in a workspace
 */
export function starterId(name: string): string {
    const hash = createHash('sha1').update(`stateui-mcp-showcase:${name}`).digest();
    hash[6] = ((hash[6] as number) & 0x0f) | 0x50;
    hash[8] = ((hash[8] as number) & 0x3f) | 0x80;
    const hex = hash.subarray(0, 16).toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Thrown when a seed cannot be installed as it is: a namespace that is not a valid part, a wrong id, records its models refuse */
export class SeedPartError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'SeedPartError';
    }
}

/** How a seed is installed */
export interface SeedInstallOptions {
    /**
     * The owner is the seed's own (a seed owner such as the library, never a person's or an org's): it is installed even
     * when it holds parts, and the namespaces that differ from the seed are replaced, so a changed seed reaches it
     */
    readonly update?: boolean;
    /**
     * The seed is added to an owner that may hold parts already (the shapes showcase starters): it lands unless one of its
     * namespaces was ever written, so a starter deleted since stays deleted
     */
    readonly alongside?: boolean;
}
