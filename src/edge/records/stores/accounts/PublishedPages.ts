import { randomUUID } from 'node:crypto';
import type { PublishedPage, PublishedPageStore, PublishInput } from '../../../stores/pages.js';
import { SYSTEM_RECORDS, textKey } from '../../layout.js';
import { recordAt, remove, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { asJson } from './shared.js';

/** A page's published edit in the system owner's records (`pages.<textKey(name)>`) */
export interface PageRecord {
    readonly name: string;
    readonly stamp: string;
    readonly base: string;
    readonly document: Record<string, unknown>;
    readonly icons: Record<string, string>;
    readonly parts: readonly unknown[];
    /** The page's English texts when it was published, to drop the translations of texts that changed since */
    readonly english: Record<string, string>;
    readonly by: string;
    readonly at: string;
}

/** The edits of the server's own pages that admins published, one per page name, in the system owner's records */
export class PublishedPages implements PublishedPageStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    async stampOf(name: string): Promise<string | undefined> {
        return (await this.page(name))?.stamp;
    }

    async get(name: string): Promise<PublishedPage | undefined> {
        const page = await this.page(name);
        return page === undefined ? undefined : { stamp: page.stamp, base: page.base, document: page.document, icons: page.icons, parts: page.parts, by: page.by, at: new Date(page.at) };
    }

    async publish(name: string, input: PublishInput): Promise<void> {
        const page: PageRecord = { name, stamp: randomUUID(), base: input.base, document: input.document, icons: input.icons, parts: input.parts, english: input.english, by: input.by, at: this.now().toISOString() };
        await this.records.change(SYSTEM_RECORDS, () => ({ writes: [set(asJson(page), 'pages', textKey(name))], result: undefined }));
    }

    async remove(name: string): Promise<void> {
        await this.records.change(SYSTEM_RECORDS, (records) => ({ writes: recordAt(records, 'pages', textKey(name)) === undefined ? [] : [remove('pages', textKey(name))], result: undefined }));
    }

    private async page(name: string): Promise<PageRecord | undefined> {
        return recordAt(await this.records.read(SYSTEM_RECORDS), 'pages', textKey(name)) as unknown as PageRecord | undefined;
    }
}
