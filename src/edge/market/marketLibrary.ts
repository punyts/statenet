import type { BundleTerms } from '@punyts/stateui-app/core';
import { PUBLIC_OWNER_IDS } from '../../stateui/index.js';
import type { LibraryReleases, PublicOwner, StateUiServices } from '../../stateui/index.js';
import type { OrgStore } from '../stores/index.js';
import type { MarketAsset, MarketLibrary, MarketPack, MarketPublisher } from './EdgeMarket.js';

export interface MarketLibraryContext {
    readonly workspaces: { get(workspaceId: string): Promise<StateUiServices> };
    readonly orgs: Pick<OrgStore, 'byWorkspace'>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** A public owner's title: its address name with a capital (`Icons`) */
const titleOf = (address: string): string => address.charAt(0).toUpperCase() + address.slice(1);

/** The asset URL a market card reads a model's or texture's file at: `/assets/<publisher>/<name>/file` */
export function marketAssetUrl(address: string): string {
    const segments = address.split('/');
    const publisher = segments[0] ?? '';
    const name = segments[segments.length - 1] ?? '';
    return `/assets/${encodeURIComponent(publisher)}/${encodeURIComponent(name)}/file`;
}

/**
 * The library the market reads (docs/design/magnetic-market.md, "The market"), as a workspace sees it: the public owners
 * and the publishers that grant it (`LibraryReleases`), each publisher's released bundles as packs, their assets' headers,
 * and Take as a link through `TakeLibraryPart`, which checks a pack's terms
 */
export function edgeMarketLibrary(context: MarketLibraryContext): MarketLibrary {
    async function releasesOf(workspaceId: string): Promise<LibraryReleases | undefined> {
        const releases = (await context.workspaces.get(workspaceId)).libraryReleases;
        await releases?.refresh();
        return releases;
    }

    const ownerNamed = (releases: LibraryReleases, address: string): PublicOwner | undefined => releases.owners.find((owner) => owner.address === address);

    return {
        async publishers(workspaceId) {
            const releases = await releasesOf(workspaceId);
            if (releases === undefined) return [];
            const publishers: MarketPublisher[] = [];
            for (const owner of releases.owners) {
                const reach = PUBLIC_OWNER_IDS.includes(owner.id) ? 'public' : 'granted';
                const title = reach === 'granted' ? ((await context.orgs.byWorkspace(owner.id))?.name ?? titleOf(owner.address)) : titleOf(owner.address);
                publishers.push({ address: owner.address, title, reach });
            }
            return publishers;
        },

        async packs(workspaceId, publisher) {
            const releases = await releasesOf(workspaceId);
            if (releases === undefined) return [];
            const packs: MarketPack[] = [];
            for (const bundle of await releases.latest(['bundles'])) {
                const owner = releases.owners.find((each) => each.id === releases.ownerIdOf(bundle));
                if (owner === undefined || (publisher !== undefined && owner.address !== publisher)) continue;
                const parts = isRecord(bundle.body['parts']) ? bundle.body['parts'] : {};
                const assets = Array.isArray(parts['assets']) ? parts['assets'].filter((name): name is string => typeof name === 'string') : [];
                const summary = text(bundle.body['summary']);
                const terms = isRecord(bundle.body['terms']) ? (bundle.body['terms'] as unknown as BundleTerms) : undefined;
                packs.push({
                    address: `${owner.address}/bundle/${bundle.name}`,
                    publisher: owner.address,
                    name: bundle.name,
                    title: text(bundle.body['title']) ?? bundle.name,
                    ...(summary !== undefined && { summary }),
                    ...(terms !== undefined && { terms }),
                    assets
                });
            }
            return packs;
        },

        async assets(workspaceId, publisher, names) {
            const releases = await releasesOf(workspaceId);
            const owner = releases === undefined ? undefined : ownerNamed(releases, publisher);
            if (releases === undefined || owner === undefined) return [];
            const wanted = new Set(names);
            const byName = new Map<string, MarketAsset>();
            for (const release of await releases.latest(['assets'])) {
                if (releases.ownerIdOf(release) !== owner.id || !wanted.has(release.name)) continue;
                const body = release.body;
                const summary = text(body['summary']);
                byName.set(release.name, {
                    address: `${owner.address}/asset/${release.name}`,
                    name: release.name,
                    type: text(body['type']) ?? 'asset',
                    title: text(body['title']) ?? release.name,
                    taxonomy: text(body['taxonomy']) ?? '',
                    tags: Array.isArray(body['tags']) ? body['tags'].filter((tag): tag is string => typeof tag === 'string') : [],
                    ...(summary !== undefined && { summary })
                });
            }
            return names.flatMap((name) => {
                const asset = byName.get(name);
                return asset === undefined ? [] : [asset];
            });
        },

        async take(workspaceId, address) {
            const services = await context.workspaces.get(workspaceId);
            const taken = await services.useCases.takeLibraryPart.execute({ take: 'link', from: address, kind: 'bundles' });
            switch (taken.kind) {
                case 'taken':
                    return { taken: taken.parts.map((part) => part.name) };
                case 'invalid':
                case 'not-found':
                    return { refused: taken.reason };
                case 'refused':
                case 'invalid-part':
                    return { refused: taken.errors.map((error) => error.message).join('; ') };
                case 'name-taken':
                    return { refused: `This workspace has a ${taken.part.kind} named ${taken.part.name} already` };
                case 'conflict':
                    return { refused: 'The workspace changed while the pack was taken; take it again' };
            }
        }
    };
}
