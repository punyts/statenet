import type { StampStore } from '../../../stores/storage.js';
import { textKey } from '../../layout.js';
import { recordAt, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { asJson } from './shared.js';

/**
 * What Magnetic last made of each of its own apps in a workspace, in the workspace's owner's records
 * (`stamps.<textKey(name)>`: `{ name, value }`): Your apps, the editor and the pages are made again when their
 * definition changes. A stamp is a small JSON object, such as `{ stamp, revision }`
 */
export class Stamps implements StampStore {
    constructor(private readonly records: EdgeRecords) {}

    async get<T extends object>(workspaceId: string, name: string): Promise<T | undefined> {
        const record = recordAt(await this.records.read(workspaceId), 'stamps', textKey(name));
        return typeof record === 'object' && record !== null && !Array.isArray(record) ? (record['value'] as unknown as T | undefined) : undefined;
    }

    async set(workspaceId: string, name: string, value: object): Promise<void> {
        await this.records.change(workspaceId, () => ({ writes: [set(asJson({ name, value }), 'stamps', textKey(name))], result: undefined }));
    }
}
