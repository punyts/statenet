import { compareVersions, formatAddress, isVersionRange, maxSatisfying, parseAddress as parseDottedAddress, parseVersion } from '@punyts/stateui-app/core';
import type { AddressKind, BundleTerms } from '@punyts/stateui-app/core';
import type { PartLink } from '../domain/partLink.js';
import { PART_KINDS } from '../domain/partName.js';
import type { PartKind } from '../domain/partName.js';
import type { ReleasedBody, ReleasedEntry, ReleasedRef } from '../domain/releasedBody.js';
import { PART_KEYS } from '../domain/StateAddress.js';
import type { LinkedReleases, ReleasedBodies } from './ports/ReleasedBodies.js';

/** The library's owner in a dotted address (`library.model.common.party.person`) */
export const LIBRARY_ADDRESS_OWNER = 'library';

/** The theme org's owner in a dotted address (`themes.theme.universal.platform.material`) */
export const THEMES_ADDRESS_OWNER = 'themes';

/**
 * The universal org's owner in a dotted address (`universal.asset.universal.bpmn.userTask`,
 * `universal.asset.universal.biped.person`; docs/design/shapes-org.md, scene-org.md)
 */
export const UNIVERSAL_ADDRESS_OWNER = 'universal';

/** The icons org's owner in a dotted address (`icons.icon.arrow-up`, docs/design/packs.md) */
export const ICONS_ADDRESS_OWNER = 'icons';

/** The images org's owner in a dotted address (`images.bundle.textures`, docs/design/packs.md, "Images") */
export const IMAGES_ADDRESS_OWNER = 'images';

/**
 * An owner whose releases every other owner reads (docs/design/statenet-library.md, "Library reading across owners"):
 * the library (4), the theme org (5), the universal org (6), the icons org (7) and the images org (8)
 */
export interface PublicOwner {
    /** The owner's id */
    readonly id: string;
    /** The owner in a dotted address (`library`, `themes`) */
    readonly address: string;
    /** Every name an address may give the owner: its address name, its seed number, its name here */
    readonly names: readonly string[];
}

/** How long the list of publishers that grant the reader their library is kept before it is read again */
const GRANTS_MS = 60_000;

/** How long the list of sold and leased packs is kept before it is read again */
const PRICED_PACKS_MS = 60_000;

/** The key a pack's licences are held under: its library owner and its bundle's id */
export function packKeyOf(owner: string, bundleId: string): string {
    return `${owner}/${bundleId}`;
}

/** The part kinds of each address kind; locales are no parts */
const ADDRESS_PART_KINDS: Readonly<Partial<Record<AddressKind, readonly PartKind[]>>> = {
    component: ['patterns', 'components', 'apps'],
    model: ['models'],
    logic: ['logic'],
    reference: ['references'],
    lens: ['lenses'],
    theme: ['themes'],
    asset: ['assets'],
    bundle: ['bundles']
};

/**
 * What a `from` names: the kinds the part may be of, its public name, the range (`*` when none is given) and the
 * public owner's id when the text names one
 */
export interface LibraryTarget {
    readonly kinds: readonly PartKind[];
    readonly name: string;
    readonly range: string;
    readonly owner?: string;
}

/**
 * The dotted address of a public owner's part, `<owner>.<kind>.<name>`: a public part's name is its address without the
 * owner and kind (`common.party.person`). Undefined when that is no address (a plain name, a kind without one)
 */
export function libraryAddressOf(kind: PartKind, name: string, owner: string = LIBRARY_ADDRESS_OWNER): string | undefined {
    const addressKind = (Object.keys(ADDRESS_PART_KINDS) as AddressKind[]).find((candidate) => ADDRESS_PART_KINDS[candidate]?.includes(kind));
    if (addressKind === undefined) return undefined;
    const address = parseDottedAddress(`${owner}.${addressKind}.${name}`);
    return address === undefined ? undefined : formatAddress(address);
}

/**
 * The public part a text names, or a reason: a dotted address (`library.model.common.party.person@^1.0.0`,
 * `themes.theme.universal.platform.material`), a statenet address (`4/model/common.party.person@^1.0.0`) or a public
 * part name, each with an optional range. `owners` are the public owners and the names they go by
 */
export function parseLibraryTarget(text: string, owners: readonly PublicOwner[]): LibraryTarget | string {
    const at = text.indexOf('@');
    const target = at === -1 ? text : text.slice(0, at);
    const range = at === -1 ? '*' : text.slice(at + 1);
    if (!isVersionRange(range)) return `"${range}" is not a version range`;
    const ownerNamed = (name: string): PublicOwner | undefined => owners.find((owner) => owner.names.includes(name));
    const refused = `Only the parts of ${owners.map((owner) => owner.address).join(' and ')} are taken from another owner`;
    const dotted = parseDottedAddress(target);
    if (dotted !== undefined) {
        const owner = ownerNamed(dotted.owner);
        if (owner === undefined) return refused;
        const kinds = ADDRESS_PART_KINDS[dotted.kind];
        if (kinds === undefined) return `A ${dotted.kind} is not a part that can be taken`;
        return { kinds, name: `${dotted.scope}.${dotted.subject}.${dotted.name}`, range, owner: owner.id };
    }
    const segments = target.split('/');
    if (segments.length === 3) {
        const [ownerName, key, name] = segments as [string, string, string];
        const owner = ownerNamed(ownerName);
        if (owner === undefined) return refused;
        const kinds = PART_KINDS.filter((kind) => PART_KEYS[kind] === key && kind !== 'data');
        if (kinds.length === 0) return `"${key}" is not a key that holds parts that can be taken`;
        return { kinds, name, range, owner: owner.id };
    }
    if (segments.length === 1 && target.length > 0) return { kinds: PART_KINDS.filter((kind) => kind !== 'data'), name: target, range };
    return `"${target}" names no public part: give <owner>.<kind>.<scope>.<subject>.<name> or a public part name`;
}

const keyOf = (ref: ReleasedRef): string => `${ref.kind}/${ref.id}/${ref.version}`;

/**
 * The public owners' released parts as another owner reads them (docs/design/statenet-library.md, "Library reading
 * across owners"): only what they released, read from their kept bodies, never written. Bodies are kept in memory once
 * read, since a released version never changes. A part id belongs to one owner, so a release is found by its id. It
 * resolves links: a link to an owner that is not public reads nothing. Beside the public owners it reads the publishers
 * that grant the reader their library (docs/design/magnetic-market.md, "Library grants and the org's storage"), read
 * again at most once a minute; a link to a publisher that no longer grants it reads nothing
 */
export class LibraryReleases implements LinkedReleases {
    private readonly cache = new Map<string, ReleasedBody>();
    /** The sold and leased packs, read at most once a minute */
    private packs: { readonly at: number; readonly list: readonly { readonly bundle: ReleasedBody; readonly owner: string | undefined }[] } | undefined;
    /** The owner of each part id read so far */
    private readonly ownerOfId = new Map<string, string>();

    /** The publishers that grant the reader their library, as last read */
    private grantedOwners: readonly PublicOwner[] = [];
    private grantedAt: number | undefined;
    private readingGrants: Promise<void> | undefined;

    constructor(
        private readonly releases: ReleasedBodies,
        /** The public owners, in the order a plain name is looked for */
        private readonly publicOwners: readonly PublicOwner[],
        /** The publishers that grant the reader their library, each named by its address (its org's slug) and number */
        private readonly granted?: () => Promise<readonly PublicOwner[]>
    ) {}

    /** The owners read: the public owners, then the publishers that grant the reader, as last read (`refresh`) */
    get owners(): readonly PublicOwner[] {
        return this.grantedOwners.length === 0 ? this.publicOwners : [...this.publicOwners, ...this.grantedOwners];
    }

    /** Reads the publishers that grant the reader again when the list is older than a minute; every read calls it */
    async refresh(): Promise<void> {
        if (this.granted === undefined || (this.grantedAt !== undefined && this.grantedAt > Date.now() - GRANTS_MS)) return;
        this.readingGrants ??= this.granted().then(
            (owners) => {
                this.grantedOwners = owners.filter((owner) => !this.publicOwners.some((each) => each.id === owner.id));
                this.grantedAt = Date.now();
                this.readingGrants = undefined;
            },
            (error: unknown) => {
                this.readingGrants = undefined;
                throw error;
            }
        );
        await this.readingGrants;
    }

    /** Whether the reader reads an owner's library: a public owner, or a publisher that grants it */
    async reads(ownerId: string): Promise<boolean> {
        await this.refresh();
        return this.owners.some((owner) => owner.id === ownerId);
    }

    async resolve(kind: PartKind, link: PartLink): Promise<ReleasedBody | undefined> {
        await this.refresh();
        return this.owners.some((owner) => owner.id === link.owner) ? this.newestIn(link.owner, kind, link.id, link.range) : undefined;
    }

    /** The newest release of a public part in a range */
    async newest(kind: PartKind, id: string, range = '*'): Promise<ReleasedBody | undefined> {
        const owner = await this.ownerOf(kind, id);
        return owner === undefined ? undefined : this.newestIn(owner, kind, id, range);
    }

    /** One released version of a public part */
    async at(kind: PartKind, id: string, version: string): Promise<ReleasedBody | undefined> {
        const owner = await this.ownerOf(kind, id);
        return owner === undefined ? undefined : (await this.bodies(owner, [{ kind, id, version }]))[0];
    }

    /**
     * The newest entry of the public part a kind and name find, the first kind that has one winning; in `owner` only
     * when given, else in each public owner in order
     */
    async named(kinds: readonly PartKind[], name: string, owner?: string): Promise<ReleasedEntry | undefined> {
        await this.refresh();
        for (const each of this.owners) {
            if (owner !== undefined && each.id !== owner) continue;
            const entries = await this.releases.entries(each.id, { kinds, name });
            for (const kind of kinds) {
                const of = entries.filter((entry) => entry.kind === kind);
                if (of.length === 0) continue;
                for (const entry of of) this.ownerOfId.set(entry.id, each.id);
                return newestOf(of);
            }
        }
        return undefined;
    }

    /** The newest release of every public part of the kinds, with its body */
    async latest(kinds: readonly PartKind[]): Promise<readonly ReleasedBody[]> {
        await this.refresh();
        const found: ReleasedBody[] = [];
        for (const owner of this.owners) {
            const newest = new Map<string, ReleasedEntry>();
            for (const entry of await this.releases.entries(owner.id, { kinds })) {
                this.ownerOfId.set(entry.id, owner.id);
                const key = `${entry.kind}/${entry.id}`;
                const was = newest.get(key);
                if (was === undefined || newestOf([was, entry]) === entry) newest.set(key, entry);
            }
            found.push(...(await this.bodies(owner.id, [...newest.values()])));
        }
        return found;
    }

    /**
     * The sold or leased pack a release is, or that names it among the packs of its own public owner
     * (docs/design/packs.md, "Sold and leased packs"): its key, name and terms. The priced packs are read again at most
     * once a minute
     */
    async pricedPackOf(release: ReleasedBody): Promise<{ readonly key: string; readonly name: string; readonly terms: BundleTerms } | undefined> {
        const owner = this.ownerIdOf(release) ?? (await this.ownerOf(release.kind, release.id));
        if (owner === undefined) return undefined;
        const priced = (bundle: ReleasedBody): BundleTerms | undefined => {
            const terms = bundle.body['terms'] as BundleTerms | undefined;
            return terms === undefined || terms.licence === 'free' ? undefined : terms;
        };
        if (release.kind === 'bundles') {
            const terms = priced(release);
            return terms === undefined ? undefined : { key: packKeyOf(owner, release.id), name: release.name, terms };
        }
        if (this.packs === undefined || this.packs.at < Date.now() - PRICED_PACKS_MS) {
            const bundles = await this.latest(['bundles']);
            this.packs = { at: Date.now(), list: bundles.filter((bundle) => priced(bundle) !== undefined).map((bundle) => ({ bundle, owner: this.ownerIdOf(bundle) })) };
        }
        for (const { bundle, owner: of } of this.packs.list) {
            const parts = bundle.body['parts'] as Partial<Record<string, readonly string[]>> | undefined;
            if (of === owner && parts?.[release.kind]?.includes(release.name) === true) return { key: packKeyOf(owner, bundle.id), name: bundle.name, terms: priced(bundle) as BundleTerms };
        }
        return undefined;
    }

    /** The public owner a release was read from, as a link names it; undefined for a part no read found */
    ownerIdOf(release: ReleasedEntry): string | undefined {
        return this.ownerOfId.get(release.id);
    }

    /** The dotted address of a release read from a public owner; undefined when its name makes none */
    addressOf(release: ReleasedEntry): string | undefined {
        const owner = this.owners.find((each) => each.id === this.ownerOfId.get(release.id));
        return owner === undefined ? undefined : libraryAddressOf(release.kind, release.name, owner.address);
    }

    /** A release as a take names it: its dotted address, or its name, at its version */
    fromOf(release: ReleasedEntry): string {
        return `${this.addressOf(release) ?? release.name}@${release.version}`;
    }

    private async newestIn(owner: string, kind: PartKind, id: string, range: string): Promise<ReleasedBody | undefined> {
        const entries = await this.releases.entries(owner, { kinds: [kind], id });
        if (entries.length > 0) this.ownerOfId.set(id, owner);
        const version = maxSatisfying(entries.map((entry) => entry.version), range);
        return version === undefined ? undefined : (await this.bodies(owner, [{ kind, id, version }]))[0];
    }

    /** The public owner that holds a part id, from what was read or else by asking each */
    private async ownerOf(kind: PartKind, id: string): Promise<string | undefined> {
        await this.refresh();
        const known = this.ownerOfId.get(id);
        if (known !== undefined) return this.owners.some((owner) => owner.id === known) ? known : undefined;
        for (const owner of this.owners) {
            if ((await this.releases.entries(owner.id, { kinds: [kind], id })).length === 0) continue;
            this.ownerOfId.set(id, owner.id);
            return owner.id;
        }
        return undefined;
    }

    private async bodies(owner: string, refs: readonly ReleasedRef[]): Promise<readonly ReleasedBody[]> {
        const missing = refs.filter((ref) => !this.cache.has(keyOf(ref)));
        if (missing.length > 0) for (const body of await this.releases.bodies(owner, missing)) this.cache.set(keyOf(body), body);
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

/** The PART_KINDS that can be searched among the public owners' parts */
export const LIBRARY_SEARCH_KINDS: readonly PartKind[] = ['models', 'references', 'lenses', 'logic', 'patterns', 'components', 'themes', 'assets', 'bundles'];
