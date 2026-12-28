import { MAX_APP_ICONS, type PartRef, type PartSource } from '@punyts/stateui-app/core';
import type { PartKind } from '../domain/partName.js';
import { nearestNames } from '../domain/nearestNames.js';
import { partReferences } from '../domain/partReferences.js';
import { partLinkOf } from '../domain/partLink.js';
import type { UiPartRepository } from './ports/UiPartRepository.js';

/** The key of `PartSource` that holds parts of each kind; apps, patterns and bundles are never in a source */
const SOURCE_KEYS: Partial<Record<PartKind, keyof PartSource>> = {
    themes: 'themes',
    logic: 'modules',
    models: 'models',
    references: 'references',
    lenses: 'lenses',
    data: 'datasets',
    components: 'components',
    assets: 'assets'
};

/** The asset types whose bytes the page reads from `/assets/<owner>/<name>/…` */
const FILE_TYPES: readonly string[] = ['model', 'texture', 'source'];

/** A link into where the runtime holds the assembled document's image and clip assets, by dotted name, anywhere in a text (an expression reads one inside its braces) */
const ASSETS_PATH = /\$\.runtime\.assets\.([A-Za-z][\w.-]*)/g;

/**
 * The owner parts reachable from `start`, loaded into a `PartSource`: each part found brings in the parts it names
 * (a module's models, a dataset's model, a component's nested components). Names the owner has no part of (library
 * components, missing parts) are left out, so assembling reports them; the owner's parts of the kind with names near one
 * (`nearestNames`) are loaded too, so the error can name them. Only those: an app names library components, and loading
 * every component of an owner who has hundreds made each write of the app take a second. Given the body being assembled (an app, or the
 * component or pattern a probe app holds), the owner's icon, image and clip assets it or any loaded part names are loaded too (`assets`).
 * Given `scope`, the app being assembled (or `null` for none: an owner's component or pattern), a component scoped to
 * another app (`app` in its body, docs/design/components-view.md) is left out, so its use reads as an unknown component
 */
export async function loadPartSource(parts: UiPartRepository, start: readonly PartRef[], body?: unknown, scope?: string | null): Promise<PartSource> {
    const source: Record<string, Record<string, unknown>> = {};
    const seen = new Set<string>();
    // The names of each kind, listed once: a name the owner has no part of is known without reading it
    const names = new Map<PartKind, ReadonlySet<string>>();
    const queue = [...start];
    // the owner whose bytes each model, texture and source asset is: the library owner a link follows, else this owner
    const assetOwners: Record<string, string> = {};
    for (let ref = queue.shift(); ref !== undefined; ref = queue.shift()) {
        const key = SOURCE_KEYS[ref.kind];
        const id = `${ref.kind}/${ref.name}`;
        if (key === undefined || seen.has(id)) continue;
        seen.add(id);
        let owned = names.get(ref.kind);
        if (owned === undefined) {
            owned = new Set((await parts.list(ref.kind)).map(({ name }) => name));
            names.set(ref.kind, owned);
        }
        const found = owned.has(ref.name) ? await parts.findByName(ref.kind, ref.name) : undefined;
        const part = found !== undefined && ref.kind === 'components' && scope !== undefined && !inScope(found.body, scope) ? undefined : found;
        if (part === undefined) {
            // A library component is not missing, but a misspelt owner component is near the names the owner has; a
            // name that is not an asset is a component's
            if (ref.kind !== 'assets') for (const name of nearestNames(ref.name, owned)) queue.push({ kind: ref.kind, name });
            continue;
        }
        (source[key] ??= {})[ref.name] = part.body;
        if (ref.kind === 'assets' && FILE_TYPES.includes((part.body as { type?: unknown }).type as string)) {
            const owner = partLinkOf(part.storedLink)?.owner ?? parts.ownerId;
            if (owner !== undefined) assetOwners[ref.name] = owner;
        }
        queue.push(...partReferences(ref.kind, part.body));
    }
    if (body !== undefined) {
        const assets = await namedAssets(parts, [body, ...Object.values(source).flatMap((kind) => Object.values(kind))]);
        if (Object.keys(assets).length > 0) source['assets'] = { ...source['assets'], ...assets };
    }
    if (Object.keys(assetOwners).length > 0) source['assetOwners'] = assetOwners;
    return source as PartSource;
}

/** Whether a component may be used where `scope` is assembled: it has no app, or it is that app's */
export function inScope(body: unknown, scope: string | null): boolean {
    const app = typeof body === 'object' && body !== null ? (body as { app?: unknown }).app : undefined;
    return typeof app !== 'string' || app === scope;
}

/** Every string under `value`: the candidates for icon names, as a node may name an icon under any icon-typed property */
export function stringsOf(value: unknown, into: Set<string>): void {
    if (typeof value === 'string') into.add(value);
    else if (Array.isArray(value)) for (const item of value) stringsOf(item, into);
    else if (typeof value === 'object' && value !== null) for (const item of Object.values(value)) stringsOf(item, into);
}

/**
 * The owner's icon, image and clip assets (their own and the ones they link) that the bodies name: an icon by a string
 * anywhere in them that is its name, as a node may name an icon under any icon-typed property; an image or a clip by a
 * link into `$.runtime.assets.<name>`. Icons ride in the assembled document's `icons`, so they win over the icons org's
 * of the same name: the owner's own come before the ones they link (a taken pack), up to `MAX_APP_ICONS`, and a
 * linked org icon the cap leaves out still resolves through the org
 */
async function namedAssets(parts: UiPartRepository, bodies: readonly unknown[]): Promise<Record<string, unknown>> {
    const owned = (await parts.list('assets')).map(({ name }) => name);
    if (owned.length === 0) return {};
    const strings = new Set<string>();
    for (const body of bodies) stringsOf(body, strings);
    const read = new Set<string>();
    for (const text of strings) {
        for (const match of text.matchAll(ASSETS_PATH)) {
            const steps = (match[1] ?? '').split('.');
            for (let count = 1; count <= steps.length; count++) read.add(steps.slice(0, count).join('.'));
        }
    }
    const own: [string, unknown][] = [];
    const linked: [string, unknown][] = [];
    const recorded: [string, unknown][] = [];
    for (const name of owned.filter((asset) => strings.has(asset) || read.has(asset)).sort()) {
        const part = await parts.findByName('assets', name);
        if (part === undefined) continue;
        const type = (part.body as { type?: unknown }).type;
        if (type === 'icon' && strings.has(name)) (part.link === undefined ? own : linked).push([name, part.body]);
        else if ((type === 'image' || type === 'clip') && read.has(name)) recorded.push([name, part.body]);
    }
    return Object.fromEntries([...[...own, ...linked].slice(0, MAX_APP_ICONS), ...recorded]);
}
