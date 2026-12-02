/** A page's edit as an admin published it */
export interface PublishedPage {
    readonly stamp: string;
    readonly base: string;
    readonly document: Record<string, unknown>;
    readonly icons: Record<string, string>;
    readonly parts: readonly unknown[];
    readonly by: string;
    readonly at: Date;
}

/** What publishing a page writes */
export interface PublishInput {
    readonly base: string;
    readonly document: Record<string, unknown>;
    readonly icons: Record<string, string>;
    readonly parts: readonly unknown[];
    readonly english: Record<string, string>;
    readonly by: string;
}

/** The edits of the server's own pages that admins published, one per page name */
export interface PublishedPageStore {
    /** The stamp of the page's published edit, which changes on every publish */
    stampOf(name: string): Promise<string | undefined>;
    get(name: string): Promise<PublishedPage | undefined>;
    /** Publishes an edit over the one before, with a new stamp */
    publish(name: string, input: PublishInput): Promise<void>;
    remove(name: string): Promise<void>;
}

/** Where each person left each view of the editor, per app */
export interface EditorViewStore {
    of(userId: string, appId: string, view: string): Promise<unknown>;
    keep(userId: string, appId: string, view: string, value: unknown, at: Date): Promise<void>;
}
