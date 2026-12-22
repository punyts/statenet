import type { EditorViewStore } from '../../../stores/pages.js';
import { textKey } from '../../layout.js';
import { recordAt, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { asJson } from './shared.js';

/** Where a person left a view of an app, in their records (`editorViews.<textKey(appId\nview)>`) */
export interface EditorViewRecord {
    readonly appId: string;
    readonly view: string;
    readonly value: unknown;
    readonly keptAt: string;
}

/** The key of an app's view */
const viewKey = (appId: string, view: string): string => textKey(`${appId}\n${view}`);

/** Where each person left each view of the editor, per app, in their own records */
export class StateEditorViews implements EditorViewStore {
    constructor(private readonly records: EdgeRecords) {}

    async of(userId: string, appId: string, view: string): Promise<unknown> {
        const record = recordAt(await this.records.read(userId), 'editorViews', viewKey(appId, view)) as unknown as EditorViewRecord | undefined;
        return record?.value;
    }

    async keep(userId: string, appId: string, view: string, value: unknown, at: Date): Promise<void> {
        const record: EditorViewRecord = { appId, view, value, keptAt: at.toISOString() };
        await this.records.change(userId, () => ({ writes: [set(asJson(record), 'editorViews', viewKey(appId, view))], result: undefined }));
    }
}
