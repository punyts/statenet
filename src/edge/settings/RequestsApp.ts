import { isDeepStrictEqual } from 'node:util';
import type { PageLook } from '../http/pages.js';
import { requestsTextsOf } from '../http/requestsText.js';
import type { RequestsTextKey, RequestsTexts } from '../http/requestsText.js';
import { fill } from '../http/text.js';
import { recordKey } from './SettingsPages.js';
import type { ManagedWorkspace } from './SettingsPages.js';

/** The system seed's Requests app (stateui-mcp's `scripts/system/requests.mjs`), served at `/requests` */
export const REQUESTS_PAGE = 'magnetic-requests';

/** What the page says after a decision: a text of its own with values */
export type RequestsSaid = { readonly key: RequestsTextKey; readonly values?: Readonly<Record<string, string>> };

/** One waiting request as the list shows it: no values */
export interface ListedRequest {
    readonly workspace: ManagedWorkspace;
    readonly dataset: string;
    readonly id: string;
    readonly by: string;
    readonly at: Date;
    readonly until: Date;
}

/** What `GET /requests` shows */
export interface RequestsView {
    readonly look: PageLook;
    readonly requests: readonly ListedRequest[];
    readonly notice?: RequestsSaid;
    readonly error?: RequestsSaid;
}

/** One request opened: the change asked for and the records as they are */
export interface RequestDetail {
    readonly look: PageLook;
    readonly workspace: ManagedWorkspace;
    readonly dataset: string;
    readonly id: string;
    readonly by: string;
    readonly at: Date;
    readonly until: Date;
    readonly path: string;
    /** `set`, `replace`, `merge` or `delete` */
    readonly op: string;
    readonly value?: unknown;
    /** The dataset's records now */
    readonly records: Readonly<Record<string, unknown>>;
}

/** One row of what a request changes: a field (or a record's key) as it is and as asked */
export interface ChangeRow {
    readonly name: string;
    readonly now: unknown;
    readonly asked: unknown;
}

const RECORDS = '$.data.records';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The page's title in the person's language */
export const requestsTitle = (look: PageLook): string => requestsTextsOf(look.language)['requests.pageTitle'];

/** The address of one request's page */
export const requestHref = (workspaceId: string, dataset: string, id: string): string => `/requests/${encodeURIComponent(workspaceId)}/${encodeURIComponent(dataset)}/${encodeURIComponent(id)}`;

/**
 * What a request changes, as a heading and the rows that differ: a record's fields, the keys of the records for a
 * write of them all, or one value at a deeper path
 */
export function changeOf(t: RequestsTexts, detail: Pick<RequestDetail, 'dataset' | 'path' | 'op' | 'value' | 'records'>): { heading: string; rows: ChangeRow[] } {
    const asked = detail.op === 'delete' ? undefined : detail.value;
    if (detail.path === RECORDS) {
        const next = isObject(asked) ? (detail.op === 'merge' ? { ...detail.records, ...asked } : asked) : {};
        const keys = [...new Set([...Object.keys(detail.records), ...Object.keys(next)])];
        return { heading: fill(t['requests.whole'], { dataset: detail.dataset }), rows: keys.filter((key) => !isDeepStrictEqual(detail.records[key], next[key])).map((key) => ({ name: key, now: detail.records[key], asked: next[key] })) };
    }
    const [key = '', ...rest] = detail.path.startsWith(`${RECORDS}.`) ? detail.path.slice(RECORDS.length + 1).split('.') : [];
    const record = detail.records[key];
    if (rest.length === 0 && key !== '') {
        if (detail.op === 'delete') return { heading: fill(t['requests.removeRecord'], { key }), rows: isObject(record) ? Object.entries(record).map(([name, now]) => ({ name, now, asked: undefined })) : [] };
        const before = isObject(record) ? record : {};
        const after = isObject(asked) ? (detail.op === 'merge' ? { ...before, ...asked } : asked) : {};
        const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
        return {
            heading: fill(t[record === undefined ? 'requests.newRecord' : 'requests.record'], { key }),
            rows: fields.filter((name) => !isDeepStrictEqual(before[name], after[name])).map((name) => ({ name, now: before[name], asked: after[name] }))
        };
    }
    let now: unknown = record;
    for (const segment of rest) now = isObject(now) ? now[segment] : undefined;
    return { heading: fill(t['requests.at'], { path: detail.path }), rows: [{ name: rest.join('.') || key, now, asked }] };
}

const when = (look: PageLook, at: Date): string => new Intl.DateTimeFormat(look.language, { dateStyle: 'medium', timeStyle: 'short' }).format(at);

/** A value as the page shows it: JSON, or "(none)" in the person's language */
const shown = (t: RequestsTexts, value: unknown): string => (value === undefined ? t['requests.nothing'] : JSON.stringify(value));

const said = (t: RequestsTexts, what: RequestsSaid | undefined): string => (what === undefined ? '' : fill(t[what.key], { ...what.values }));

/** What the Requests page writes into its app once it is ready, by state path: the waiting requests, and what was just decided */
export function requestsData(view: RequestsView): Record<string, unknown> {
    const t = requestsTextsOf(view.look.language);
    const several = new Set(view.requests.map((request) => request.workspace.id)).size > 1;
    return {
        '$.data.requestList': Object.fromEntries(
            view.requests.map((request, index) => [
                recordKey(index),
                {
                    id: request.id,
                    dataset: several ? `${request.dataset} · ${request.workspace.own === true ? t['requests.own'] : request.workspace.name}` : request.dataset,
                    by: request.by,
                    at: when(view.look, request.at),
                    until: when(view.look, request.until),
                    href: requestHref(request.workspace.id, request.dataset, request.id)
                }
            ])
        ),
        '$.data.requests': { notice: said(t, view.notice), error: said(t, view.error), listing: true, opened: false }
    };
}

/** What the page writes into its app for one request opened: the change asked for beside the record as it is */
export function requestData(detail: RequestDetail): Record<string, unknown> {
    const t = requestsTextsOf(detail.look.language);
    const change = changeOf(t, detail);
    return {
        '$.data.changes': Object.fromEntries(change.rows.map((row, index) => [recordKey(index), { id: recordKey(index), name: row.name, now: shown(t, row.now), asked: shown(t, row.asked) }])),
        '$.data.requests': {
            listing: false,
            opened: true,
            workspace: detail.workspace.id,
            dataset: detail.dataset,
            id: detail.id,
            detailTitle: fill(t['requests.detailTitle'], { dataset: detail.dataset }),
            detailBy: fill(t['requests.detailBy'], { name: detail.by, at: when(detail.look, detail.at), until: when(detail.look, detail.until) }),
            heading: change.heading
        }
    };
}
