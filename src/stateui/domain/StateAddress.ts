import { defaultsPersonOf, ownerOfDefaultsPerson, ownerOfTestPerson, testPersonOf } from './InstanceKey.js';

import type { PartKind } from './partName.js';

/** What the address of an owner's test run of an app ends with, after the app's id (`<owner>/instance/<appId>.test`) */
const TEST_SUFFIX = '.test';

/**
 * The first-layer keys of an owner's tree (docs/design/statenet-patterns.md, "First-layer keys"): what each namespace
 * under `<owner>/<key>/` holds. `component` holds apps, screens, composed components and patterns; `instance` what a
 * person did in an app; `system` what the owner's node derives, such as the part index
 */
export const STATE_KEYS = ['component', 'model', 'logic', 'reference', 'lens', 'theme', 'locale', 'asset', 'bundle', 'data', 'instance', 'defaults', 'peers', 'system', 'prompt'] as const;
export type StateBranch = (typeof STATE_KEYS)[number];

/** The key each kind of part is kept under: apps, composed components and patterns share `component`, so their names are unique across the three */
export const PART_KEYS: { readonly [K in PartKind]: StateBranch } = {
    apps: 'component',
    components: 'component',
    patterns: 'component',
    themes: 'theme',
    logic: 'logic',
    models: 'model',
    references: 'reference',
    lenses: 'lens',
    data: 'data',
    assets: 'asset',
    bundles: 'bundle',
    prompts: 'prompt'
};

/**
 * Where a namespace lives in the statenet (docs/design/statenet-network.md, "`$` is the owner"): an owner and a path
 * under its `$`, written `<owner>/<key>/<name>`. A part is at `<owner>/<key>/<name>` (`<owner>/model/task`); a
 * person's state of an app at `<person>/instance/<appId>`; the part index at `<owner>/system/parts`. The owner is its
 * number where owners have numbers (`OwnerNames`), and its id where they do not (a stateui-mcp by itself)
 */
export interface StateAddress {
    readonly owner: string;
    readonly branch: StateBranch;
    /** The part's name, the app's id under `instance`, the name under `system` */
    readonly key: string;
}

/**
 * The names owners go by in addresses: a number each, from one sequence, where a statenet issues them. `of` is the
 * name of an owner's id (a user's, or a workspace's, which goes by its user's or its org's); `idOf` the id a name
 * stands for, undefined when it is not known here. Both answer at once, so whoever gives one has the owners it is
 * asked about at hand
 */
export interface OwnerNames {
    of(id: string): string;
    idOf(owner: string): string | undefined;
}

/** Owners named by their ids: a statenet where no numbers are issued */
export const OWNER_IDS: OwnerNames = { of: (id) => id, idOf: (owner) => owner };

/** An owner or key in an address: no slash, no space, not empty */
const SEGMENT = /^[^/\s]{1,200}$/;

export function formatAddress(address: StateAddress): string {
    if (!SEGMENT.test(address.owner) || !SEGMENT.test(address.key)) throw new Error('An address names an owner and a key, each without a slash or a space');
    return `${address.owner}/${address.branch}/${address.branch === 'instance' || address.branch === 'defaults' || address.branch === 'peers' ? address.key.toLowerCase() : address.key}`;
}

/** The address a text names, or undefined when it is not one */
export function parseAddress(text: string): StateAddress | undefined {
    const [owner, branch, key, ...rest] = text.split('/');
    if (rest.length > 0 || owner === undefined || key === undefined || !SEGMENT.test(owner) || !SEGMENT.test(key)) return undefined;
    if (!(STATE_KEYS as readonly unknown[]).includes(branch)) return undefined;
    return { owner, branch: branch as StateBranch, key };
}

/**
 * The address of a person's own state of an app: `<person>/instance/<appId>`, in the person's tree. The person is an
 * owner id: the app's owner for their own state of it, anyone else for theirs, so a person's state of an app stays in
 * their tree when the app moves into an org. The owner's test runs (`testPersonOf`) are at
 * `<owner>/instance/<appId>.test`, beside the owner's own state; an org's team defaults (`defaultsPersonOf`) at
 * `<owner>/defaults/<appId>`
 */
export function userStateAddress(person: string, appId: string, owners: OwnerNames = OWNER_IDS): string {
    const defaulted = ownerOfDefaultsPerson(person);
    if (defaulted !== undefined) return formatAddress({ owner: owners.of(defaulted), branch: 'defaults', key: appId });
    const tested = ownerOfTestPerson(person);
    if (tested !== undefined) return formatAddress({ owner: owners.of(tested), branch: 'instance', key: `${appId}${TEST_SUFFIX}` });
    return formatAddress({ owner: owners.of(person), branch: 'instance', key: appId });
}

/** The person (an owner id) and app of an address, or undefined when it is not an app's state of an owner known here */
export function instanceOfAddress(address: string, owners: OwnerNames = OWNER_IDS): { readonly appId: string; readonly person: string } | undefined {
    const parsed = parseAddress(address);
    const id = parsed === undefined || (parsed.branch !== 'instance' && parsed.branch !== 'defaults') ? undefined : owners.idOf(parsed.owner);
    if (parsed === undefined || id === undefined) return undefined;
    const key = parsed.key.toLowerCase();
    if (parsed.branch === 'defaults') return { appId: key, person: defaultsPersonOf(id) };
    if (key.endsWith(TEST_SUFFIX)) return { appId: key.slice(0, -TEST_SUFFIX.length), person: testPersonOf(id) };
    return { appId: key, person: id };
}

/**
 * The address where the servers running an owner's app meet to see each other's peers
 * (docs/design/instance-layers-and-history.md, "Peers across servers"): `<owner>/peers/<appId>`, never stored
 */
export function peersStateAddress(ownerId: string, appId: string, owners: OwnerNames = OWNER_IDS): string {
    return formatAddress({ owner: owners.of(ownerId), branch: 'peers', key: appId });
}

/** True for an address of a peers meeting of the owner */
export function isPeersAddress(address: string, ownerId: string, owners: OwnerNames = OWNER_IDS): boolean {
    const parsed = parseAddress(address);
    return parsed !== undefined && parsed.branch === 'peers' && owners.idOf(parsed.owner) === ownerId;
}

/** The address of an owner's part: `<owner>/<key>/<name>` */
export function partStateAddress(ownerId: string, kind: PartKind, name: string, owners: OwnerNames = OWNER_IDS): string {
    return formatAddress({ owner: owners.of(ownerId), branch: PART_KEYS[kind], key: name });
}

/** The address of the index of an owner's parts, which the owner's node derives: `<owner>/system/parts` */
export function partIndexAddress(ownerId: string, owners: OwnerNames = OWNER_IDS): string {
    return formatAddress({ owner: owners.of(ownerId), branch: 'system', key: 'parts' });
}

/** True for an address of a part of the owner (any key that holds parts), the index left out */
export function isPartAddress(address: string, ownerId: string, owners: OwnerNames = OWNER_IDS): boolean {
    const parsed = parseAddress(address);
    return parsed !== undefined && owners.idOf(parsed.owner) === ownerId && (Object.values(PART_KEYS) as string[]).includes(parsed.branch);
}

/** The address of a dataset of a workspace: `<owner>/data/<dataset>`, the namespace that is the part and holds its records */
export function datasetStateAddress(workspaceId: string, dataset: string, owners: OwnerNames = OWNER_IDS): string {
    return formatAddress({ owner: owners.of(workspaceId), branch: 'data', key: dataset });
}

/** The dataset of an address in a workspace: undefined when the address is not one of the workspace's datasets */
export function datasetOfAddress(address: string, workspaceId: string, owners: OwnerNames = OWNER_IDS): string | undefined {
    const parsed = parseAddress(address);
    if (parsed === undefined || parsed.branch !== 'data' || owners.idOf(parsed.owner) !== workspaceId) return undefined;
    return parsed.key;
}
