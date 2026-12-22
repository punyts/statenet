import { functionPaths } from '@punyts/stateui-app/core';
import type { FunctionEntry, PartRef } from '@punyts/stateui-app/core';
import { partReferences } from '../domain/partReferences.js';
import { stringsOf } from './partSource.js';
import type { CreateUiPartInput, UiPartRepository } from './ports/UiPartRepository.js';
import type { PartKind } from '../domain/partName.js';
import type { UiPart, UiPartBodies } from '../domain/UiPart.js';
import { bodyWithRenamedPart } from '../domain/renameReferences.js';

/** A part the copy made in the target, and the name it had in the source when it got another one */
export interface CopiedPart {
    readonly kind: PartKind;
    readonly name: string;
    readonly from?: string;
}

export type CopyAppResult =
    | {
          readonly kind: 'copied';
          readonly app: UiPart<'apps'>;
          /** The parts made in the target besides the app; a part the target already had with the same body is reused */
          readonly parts: readonly CopiedPart[];
          /**
           * The function paths the app and its parts name that the target server does not run, so they can be shown before
           * the app is used; present when `functions` was given
           */
          readonly missingFunctions?: readonly string[];
      }
    | { readonly kind: 'not-found' }
    | { readonly kind: 'failed'; readonly reason: string };

export interface CopyAppOptions {
    /** The copy's name; default the app's name. Either gets `-2`, `-3`… when the target has an app of that name */
    readonly name?: string;
    /** Keeps the app's id in the target, for a move rather than a copy; the target must not have an app with that id */
    readonly keepId?: boolean;
    /** The functions the target server runs (`Services.functions`); the result then lists those the app names that it lacks */
    readonly functions?: readonly FunctionEntry[];
}

const MAX_NAME = 63;

/** `name`, or `name-2`, `name-3`… : the first that `taken` does not hold, cut to fit a part name */
function freeName(name: string, taken: (candidate: string) => boolean): string {
    if (!taken(name)) return name;
    for (let n = 2; ; n++) {
        const suffix = `-${n}`;
        const candidate = `${name.slice(0, MAX_NAME - suffix.length).replace(/-+$/, '')}${suffix}`;
        if (!taken(candidate)) return candidate;
    }
}

/** The name of a numbered copy of the part in the target (`name-N`) whose body is the part's, if there is one */
async function earlierCopy(to: Pick<UiPartRepository, 'findByName' | 'list'>, part: UiPart): Promise<string | undefined> {
    const stem = part.name.replace(/-+$/, '');
    for (const { name } of await to.list(part.kind)) {
        if (!name.startsWith(`${stem}-`) || !/^\d+$/.test(name.slice(stem.length + 1))) continue;
        const there = await to.findByName(part.kind, name);
        if (there !== undefined && JSON.stringify(there.body) === JSON.stringify(part.body)) return name;
    }
    return undefined;
}

/**
 * Copies an app and every part it reaches (its themes, datasets and models, logic modules and composed components,
 * and what those reach in turn, and the icon parts any of them names) from one owner's parts to another's, as a remix does. The copy is the definition only:
 * no person's state and none of the app's uploaded files come along.
 *
 * A reached part the target already has under its name with the same body is reused. One whose name the target uses for
 * something else is copied under a free name (`theme-2`), and every copied body that names it is rewritten to match; an
 * earlier copy under such a name with the same body is reused rather than copied again;
 * an icon part is the exception, as a node names an icon by a plain string: the target's own icon of that name stays and
 * wins.
 * The parts and the app are made together (`createAll`): all of them, or none
 */
export async function copyAppParts(
    from: Pick<UiPartRepository, 'findById' | 'findByName' | 'list'>,
    to: Pick<UiPartRepository, 'findByName' | 'createAll' | 'list'>,
    appId: string,
    options: CopyAppOptions = {}
): Promise<CopyAppResult> {
    const app = await from.findById('apps', appId);
    if (app === undefined) return { kind: 'not-found' };

    // Every part the app reaches, once each, in the order found; names that are no parts (library components) drop out
    const reached: UiPart[] = [];
    const seen = new Set<string>();
    const queue: PartRef[] = partReferences('apps', app.body);
    while (queue.length > 0) {
        const ref = queue.shift() as PartRef;
        const key = `${ref.kind}/${ref.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const part = await from.findByName(ref.kind, ref.name);
        if (part === undefined) continue;
        reached.push(part);
        queue.push(...partReferences(part.kind, part.body as never));
    }

    // The source's assets that the app or a reached part names and no reference reached: a string anywhere in them that
    // is an asset's name (an icon) or starts a `$.runtime.assets` link to it (an image or a clip)
    const assetNames = (await from.list('assets')).map(({ name }) => name).filter((name) => !seen.has(`assets/${name}`));
    if (assetNames.length > 0) {
        const strings = new Set<string>();
        for (const body of [app.body, ...reached.map((part) => part.body)]) stringsOf(body, strings);
        const links = [...strings].filter((text) => text.startsWith('$.runtime.assets.'));
        const named = (asset: string): boolean => strings.has(asset) || links.some((link) => link === `$.runtime.assets.${asset}` || link.startsWith(`$.runtime.assets.${asset}.`));
        for (const name of assetNames.filter(named).sort()) {
            const asset = await from.findByName('assets', name);
            if (asset !== undefined) reached.push(asset);
        }
    }

    // What each reached part is called in the target
    const planned = new Set<string>();
    const sourceNames = new Set(reached.map((part) => `${part.kind}/${part.name}`));
    const renames: { kind: PartKind; from: string; to: string }[] = [];
    const toMake: UiPart[] = [];
    for (const part of reached) {
        const existing = await to.findByName(part.kind, part.name);
        if (existing !== undefined && (part.kind === 'assets' || JSON.stringify(existing.body) === JSON.stringify(part.body))) continue;
        let name = part.name;
        if (existing !== undefined) {
            // An earlier copy of the part with the same body (`theme-7`) is used as it is, whatever number it took
            const earlier = await earlierCopy(to, part);
            if (earlier !== undefined) {
                renames.push({ kind: part.kind, from: part.name, to: earlier });
                continue;
            }
            const names: string[] = [];
            // Free in the target, not planned, and not the name of another reached part of the kind
            for (let tries = 0; tries < 50; tries++) {
                name = freeName(part.name, (candidate) => planned.has(`${part.kind}/${candidate}`) || sourceNames.has(`${part.kind}/${candidate}`) || names.includes(candidate));
                if ((await to.findByName(part.kind, name)) === undefined) break;
                names.push(name);
            }
            renames.push({ kind: part.kind, from: part.name, to: name });
        }
        planned.add(`${part.kind}/${name}`);
        toMake.push(part);
    }
    const renamed = <K extends PartKind>(kind: K, body: UiPartBodies[K]): UiPartBodies[K] => {
        let next = body;
        for (const rename of renames) next = bodyWithRenamedPart(kind, next, rename.kind, rename.from, rename.to) ?? next;
        return next;
    };
    const nameIn = (part: UiPart): string => renames.find((rename) => rename.kind === part.kind && rename.from === part.name)?.to ?? part.name;

    // What a part needs is found after it, so the last found is made first
    const made: CopiedPart[] = [];
    const inputs: CreateUiPartInput<PartKind>[] = [];
    for (const part of [...toMake].reverse()) {
        const name = nameIn(part);
        // a linked part is copied as its link, so a pack's terms hold for the target as they did for the source
        inputs.push({ kind: part.kind, name, body: part.storedLink !== undefined ? (part.storedLink as unknown as UiPartBodies[PartKind]) : renamed(part.kind, part.body) });
        made.push({ kind: part.kind, name, ...(name !== part.name && { from: part.name }) });
    }

    const appNames: string[] = [];
    let name = options.name ?? app.name;
    for (let tries = 0; tries < 50; tries++) {
        name = freeName(options.name ?? app.name, (candidate) => appNames.includes(candidate));
        if ((await to.findByName('apps', name)) === undefined) break;
        appNames.push(name);
    }
    inputs.push({ kind: 'apps', name, body: renamed('apps', app.body), ...(options.keepId === true && { id: app.id }) });
    const created = await to.createAll(inputs);
    if (created.kind !== 'created') return { kind: 'failed', reason: created.kind === 'invalid' ? created.reason : `The ${created.part.kind} part "${created.part.name}" could not be made` };
    const copy = created.parts[created.parts.length - 1] as UiPart<'apps'>;
    const { functions } = options;
    const runs = functions === undefined ? undefined : new Set(functions.map((entry) => entry.path));
    const missingFunctions = runs === undefined ? undefined : functionPaths([app.body, ...reached.map((part) => part.body)]).filter((path) => !runs.has(path));
    return { kind: 'copied', app: copy, parts: made.reverse(), ...(missingFunctions !== undefined && { missingFunctions }) };
}
