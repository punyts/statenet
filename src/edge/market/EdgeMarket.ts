import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BundleTerms } from '@punyts/stateui-app/core';
import type { User } from '../accounts/identity.js';
import type { PageLook } from '../http/pages.js';
import type { SendSeedPage } from '../settings/SettingsPages.js';

/**
 * The Magnetic market as the edge calls it (docs/design/magnetic-market.md): magnetic-market implements it, as
 * magnetic-agent implements `EdgeAgent`, and statenet-server gives it to the edge. statenet holds only this port and the
 * library it reads; it never imports the market
 */

/** A publisher whose library a workspace may read: a public owner, or an org that grants the workspace */
export interface MarketPublisher {
    /** The owner's address name (`synty`, `icons`) */
    readonly address: string;
    readonly title: string;
    /** Whether every workspace reads it (a public owner) or only those it grants */
    readonly reach: 'public' | 'granted';
}

/** A pack of a publisher's library: a released bundle */
export interface MarketPack {
    /** The bundle's address, `<publisher>/bundle/<name>` */
    readonly address: string;
    readonly publisher: string;
    readonly name: string;
    readonly title: string;
    readonly summary?: string;
    readonly terms?: BundleTerms;
    /** The asset names the bundle holds, in its order */
    readonly assets: readonly string[];
}

/** An asset of a publisher, as a card shows it (its header, never its bytes) */
export interface MarketAsset {
    readonly address: string;
    readonly name: string;
    readonly type: string;
    readonly title: string;
    readonly taxonomy: string;
    readonly tags: readonly string[];
    readonly summary?: string;
}

/** What the market reads of the library a workspace sees */
export interface MarketLibrary {
    publishers(workspaceId: string): Promise<readonly MarketPublisher[]>;
    packs(workspaceId: string, publisher?: string): Promise<readonly MarketPack[]>;
    /** Assets of one publisher the workspace may read, by name (those of a pack, or a search) */
    assets(workspaceId: string, publisher: string, names: readonly string[]): Promise<readonly MarketAsset[]>;
    /** Takes a pack into a workspace (`TakeLibraryPart`, linked); refused as a sentence */
    take(workspaceId: string, address: string): Promise<{ readonly taken: readonly string[] } | { readonly refused: string }>;
}

/** What the edge gives the market */
export interface MarketHost {
    readonly library: MarketLibrary;
    /** The workspaces a person manages, which they may take packs into: their own first, then their orgs' */
    readonly managed: (user: User) => Promise<readonly { readonly id: string; readonly name: string }[]>;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    readonly lookOf: (request: IncomingMessage, userId: string) => Promise<PageLook>;
    readonly sendSeedPage: SendSeedPage;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly redirect: (response: ServerResponse, location: string) => void;
    readonly readForm: (request: IncomingMessage) => Promise<URLSearchParams>;
    /** The URL a model asset's bytes are read at, for the page's 3D preview */
    readonly assetUrl: (address: string) => string;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

/** The market the edge routes to */
export interface EdgeMarket {
    /** The system pages it serves, by app name; statenet-server installs them beside the product's seed */
    readonly pages: readonly string[];
    /** Handles a request under `/market`; answers true when it did */
    handle(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean>;
}

/** Makes the market once the edge has its stores */
export type EdgeMarketFactory = (host: MarketHost) => EdgeMarket;
