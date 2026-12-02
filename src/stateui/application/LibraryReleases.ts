import { compareVersions, formatAddress, isVersionRange, maxSatisfying, parseAddress as parseDottedAddress, parseVersion } from '@punyts/stateui-app/core';
import type { AddressKind } from '@punyts/stateui-app/core';
import type { PartLink } from '../domain/partLink.js';
import { PART_KINDS } from '../domain/partName.js';
import type { PartKind } from '../domain/partName.js';
import type { ReleasedBody, ReleasedEntry, ReleasedRef } from '../domain/releasedBody.js';
import { PART_KEYS } from '../domain/StateAddress.js';
import type { LinkedReleases, ReleasedBodies } from './ports/ReleasedBodies.js';

/** The library's owner in a dotted address (`library.model.common.party.person`) */
export const LIBRARY_ADDRESS_OWNER = 'library';

/** The part kinds of each address kind; locales and icons are no parts */
const ADDRESS_PART_KINDS: Readonly<Partial<Record<AddressKind, readonly PartKind[]>>> = {
    component: ['patterns', 'components', 'apps'],
    model: ['models'],
    logic: ['logic'],
    reference: ['references'],
    lens: ['lenses'],
    theme: ['themes']
};

/** What a `from` names: the kinds the part may be of, its library name and the range (`*` when none is given) */
export interface LibraryTarget {
    readonly kinds: readonly PartKind[];
    readonly name: string;
    readonly range: string;
}

const kebab = (segment: string): string => segment.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const camel = (segment: string): string => segment.replace(/-([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());

/**
 * The library address of a library part, `library.<kind>.<scope>.<subject>.<name>`, from its name
 * (`<scope>--<subject>--<name>`, kebab-case); undefined when the name does not have that shape
 */
export function libraryAddressOf(kind: PartKind, name: string): string | undefined {
    const segments = name.split('--');
    const addressKind = (Object.keys(ADDRESS_PART_KINDS) as AddressKind[]).find((candidate) => ADDRESS_PART_KINDS[candidate]?.includes(kind));
    if (segments.length !== 3 || addressKind === undefined) return undefined;
    const [scope, subject, part] = segments.map(camel) as [string, string, string];
    const address = { owner: LIBRARY_ADDRESS_OWNER, kind: addressKind, scope, subject, name: part };
    return parseDottedAddress(formatAddress(address)) === undefined ? undefined : formatAddress(address);
}

/**
 * The library part a text names, or a reason: a dotted address (`library.model.common.party.person@^1.0.0`), a
 * statenet address (`4/model/common--party--person@^1.0.0`) or a library part name, each with an optional range.
 * `owners` are the names the library's owner goes by
 */
export function parseLibraryTarget(text: string, owners: readonly string[]): LibraryTarget | string {
    const at = text.indexOf('@');
    const target = at === -1 ? text : text.slice(0, at);
    const range = at === -1 ? '*' : text.slice(at + 1);
    if (!isVersionRange(range)) return `"${range}" is not a version range`;
    const dotted = parseDottedAddress(target);
    if (dotted !== undefined) {
        if (!owners.includes(dotted.owner)) return 'Only the library\'s parts are taken from another owner';
        const kinds = ADDRESS_PART_KINDS[dotted.kind];
        if (kinds === undefined) return `A ${dotted.kind} is not a part that can be taken`;
        return { kinds, name: [...dotted.scope.split('.'), dotted.subject, dotted.name].map(kebab).join('--'), range };
    }
    const segments = target.split('/');
    if (segments.length === 3) {
        const [owner, key, name] = segments as [string, string, string];
        if (!owners.includes(owner)) return 'Only the library\'s parts are taken from another owner';
        const kinds = PART_KINDS.filter((kind) => PART_KEYS[kind] === key && kind !== 'data');
        if (kinds.length === 0) return `"${key}" is not a key that holds parts that can be taken`;
        return { kinds, name, range };
    }
    if (segments.length === 1 && target.length > 0) return { kinds: PART_KINDS.filter((kind) => kind !== 'data'), name: target, range };
    return `"${target}" names no library part: give library.<kind>.<scope>.<subject>.<name> or a library part name`;
}

const keyOf = (ref: ReleasedRef): string => `${ref.kind}/${ref.id}/${ref.version}`;

/**
 * The library's released parts as another owner reads them (docs/design/statenet-library.md, "Library reading across
 * owners"): only what the library released, read from its kept bodies, never written. Bodies are kept in memory once
 * read, since a released version never changes. It resolves links: a link of another owner reads nothing
 */
export class LibraryReleases implements LinkedReleases {
    private readonly cache = new Map<string, ReleasedBody>();

    constructor(
        private readonly releases: ReleasedBodies,
        /** The library's owner id */
        readonly ownerId: string
    ) {}

    resolve(kind: PartKind, link: PartLink): Promise<ReleasedBody | undefined> {
        return link.owner === this.ownerId ? this.newest(kind, link.id, link.range) : Promise.resolve(undefined);
    }

    /** The newest release of a library part in a range */
    async newest(kind: PartKind, id: string, range = '*'): Promise<ReleasedBody | undefined> {
        const entries = await this.releases.entries(this.ownerId, { kinds: [kind], id });
        const version = maxSatisfying(entries.map((entry) => entry.version), range);
        return version === undefined ? undefined : (await this.bodies([{ kind, id, version }]))[0];
    }

    /** One released version of a library part */
    async at(kind: PartKind, id: string, version: string): Promise<ReleasedBody | undefined> {
        return (await this.bodies([{ kind, id, version }]))[0];
    }

    /** The newest entry of the library part a kind and name find, the first kind that has one winning */
    async named(kinds: readonly PartKind[], name: string): Promise<ReleasedEntry | undefined> {
        const entries = await this.releases.entries(this.ownerId, { kinds, name });
        for (const kind of kinds) {
            const of = entries.filter((entry) => entry.kind === kind);
            if (of.length > 0) return newestOf(of);
        }
        return undefined;
    }

    /** The newest release of every library part of the kinds, with its body */
    async latest(kinds: readonly PartKind[]): Promise<readonly ReleasedBody[]> {
        const newest = new Map<string, ReleasedEntry>();
        for (const entry of await this.releases.entries(this.ownerId, { kinds })) {
            const key = `${entry.kind}/${entry.id}`;
            const was = newest.get(key);
            if (was === undefined || newestOf([was, entry]) === entry) newest.set(key, entry);
        }
        return this.bodies([...newest.values()]);
    }

    private async bodies(refs: readonly ReleasedRef[]): Promise<readonly ReleasedBody[]> {
        const missing = refs.filter((ref) => !this.cache.has(keyOf(ref)));
        if (missing.length > 0) for (const body of await this.releases.bodies(this.ownerId, missing)) this.cache.set(keyOf(body), body);
        return refs.flatMap((ref) => {
            const body = this.cache.get(keyOf(ref));
            return body === undefined ? [] : [body];
        });
    }
}

/** The entry of the highest version */
function newestOf(entries: readonly ReleasedEntry[]): ReleasedEntry {
    return entries.reduce((best, entry) => {
        const [a, b] = [parseVersion(entry.version), parseVersion(best.version)];
        return a !== undefined && b !== undefined && compareVersions(a, b) > 0 ? entry : best;
    });
}

/** The PART_KINDS that can be searched in the library */
export const LIBRARY_SEARCH_KINDS: readonly PartKind[] = ['models', 'references', 'lenses', 'logic', 'patterns', 'components'];
