import { dataTextsOf } from '../http/dataText.js';
import type { DataSaid, DataTexts } from '../http/dataText.js';
import type { PageLook } from '../http/pages.js';
import { fill } from '../http/text.js';
import type { DatasetRight } from '../grants/StateGrants.js';
import type { DatasetSetting } from '../stores/apps.js';
import { recordKey, workspaceRecords } from './SettingsPages.js';
import type { ManagedWorkspace } from './SettingsPages.js';

/** The system seed's Data app (magnetic's `scripts/system/data.mjs`), served at `/settings/data` */
export const DATA_PAGE = 'magnetic-data';

/** Who a dataset is shared with, or who shared one: a person (name and email) or an org */
export interface Principal {
    readonly id: string;
    readonly name: string;
    readonly email?: string;
    readonly org?: boolean;
}

/** One dataset of the workspace, with the shares that hold now */
export interface OwnDataset {
    readonly name: string;
    readonly model: string;
    readonly count: number;
    readonly shares: ReadonlyArray<{ readonly id: string; readonly with: Principal }>;
    /** What people using the workspace's apps may do to it (docs/design/statenet-requests.md, R3c) */
    readonly setting: DatasetSetting;
    /** How many of their changes wait for a decision */
    readonly waiting: number;
    /** The rights given on it, with the person or group each names (docs/design/statenet-record-field-rights.md) */
    readonly rights: ReadonlyArray<DatasetRight & { readonly named?: Principal }>;
    /** The fields of its model, which a right may name */
    readonly fields: readonly string[];
    /** Whether it keeps a change log (docs/design/stateui-hard-ip-gaps.md, G8) */
    readonly audit?: boolean;
}

/** One dataset another owner shared with the workspace */
export interface SharedDataset {
    readonly dataset: string;
    readonly owner: Principal;
}

/** What `GET /settings/data` shows */
export interface DataView {
    readonly look: PageLook;
    readonly workspaces: readonly ManagedWorkspace[];
    readonly workspace: ManagedWorkspace;
    readonly datasets: readonly OwnDataset[];
    /** The dataset opened: the first when none is asked for */
    readonly opened?: string;
    readonly sharedWithUs: readonly SharedDataset[];
    /** False: this server has no signing key, so nothing can be shared */
    readonly canShare: boolean;
    /** The org's groups when the workspace is an org's: a right may be given to its members, a role or a group */
    readonly groups?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    /** The days the workspace keeps its datasets' change logs; absent when the server keeps none */
    readonly retention?: number;
    readonly notice?: DataSaid;
    readonly error?: DataSaid;
}

/** The page's title in the person's language */
export const dataTitle = (look: PageLook): string => dataTextsOf(look.language)['data.pageTitle'];

/** A principal as the page names it */
export const principalName = (t: DataTexts, principal: Principal): string =>
    principal.org === true ? fill(t['data.org'], { name: principal.name }) : principal.email === undefined ? principal.name : fill(t['data.person'], { name: principal.name, email: principal.email });

/** The page of a workspace's datasets with one opened */
export const dataHref = (workspaceId: string, dataset?: string): string => `/settings/data?w=${encodeURIComponent(workspaceId)}${dataset === undefined ? '' : `&d=${encodeURIComponent(dataset)}`}`;

/**
 * What the Data page writes into its app once it is ready, by state path: the workspaces, the datasets, the one opened
 * with whom it is shared, its setting and who may change what of it, the datasets shared with the workspace, and what was just done or refused, in
 * the person's language
 */
export function dataData(view: DataView): Record<string, unknown> {
    const t = dataTextsOf(view.look.language);
    const said = (what: DataSaid | undefined): string => (what === undefined ? '' : typeof what === 'string' ? what : fill(t[what.key], { ...what.values }));
    const w = view.workspace.id;
    const here = view.workspace.own === true ? t['data.own'] : view.workspace.name;
    const summary = (dataset: OwnDataset): string => fill(t['data.summary'], { count: String(dataset.count), model: dataset.model });
    const opened = view.datasets.find((each) => each.name === view.opened) ?? view.datasets[0];
    const waiting = opened?.waiting ?? 0;
    const groups = view.groups ?? [];
    const groupName = (id: string): string => groups.find((group) => group.id === id)?.name ?? id;
    const who = (right: OwnDataset['rights'][number]): string => {
        const holder = right.holder;
        if ('person' in holder) return right.named === undefined ? holder.person : principalName(t, right.named);
        if ('members' in holder) return t['data.members'];
        if ('role' in holder) return holder.role === 'admin' ? t['data.admins'] : t['data.builders'];
        return fill(t['data.group'], { name: groupName(holder.group) });
    };
    const what = (right: DatasetRight): string => {
        const scope =
            right.key === undefined && right.field === undefined
                ? t['data.whatAll']
                : right.field === undefined
                  ? fill(t['data.whatRecord'], { key: right.key ?? '' })
                  : right.key === undefined
                    ? fill(t['data.whatField'], { field: right.field })
                    : fill(t['data.whatRecordField'], { key: right.key, field: right.field });
        return fill(t[right.right === 'write' ? 'data.canWrite' : 'data.canRequest'], { what: scope });
    };
    const holders: Array<[string, string]> = [['person', t['data.aPerson']]];
    if (view.groups !== undefined) {
        holders.push(['members', t['data.members']], ['role-admin', t['data.admins']], ['role-builder', t['data.builders']]);
        for (const group of groups) holders.push([`group-${group.id}`, fill(t['data.group'], { name: group.name })]);
    }
    return {
        '$.data.rights': Object.fromEntries((opened?.rights ?? []).map((right, index) => [recordKey(index), { id: right.id, who: who(right), what: what(right) }])),
        '$.data.holders': Object.fromEntries(holders.map(([id, name]) => [id, { id, name }])),
        '$.data.fields': Object.fromEntries([['every', { id: '', name: t['data.everyField'] }], ...(opened?.fields ?? []).map((name) => [`field-${name}`, { id: name, name }])]),
        '$.data.workspaces': workspaceRecords(view.workspaces, t['data.own']),
        '$.data.datasets': Object.fromEntries(view.datasets.map((dataset, index) => [recordKey(index), { id: dataset.name, name: dataset.name, summary: summary(dataset), href: dataHref(w, dataset.name) }])),
        '$.data.shares': Object.fromEntries((opened?.shares ?? []).map((share, index) => [recordKey(index), { id: share.id, name: principalName(t, share.with) }])),
        '$.data.theirs': Object.fromEntries(
            view.sharedWithUs.map((shared, index) => [
                recordKey(index),
                { id: recordKey(index), dataset: shared.dataset, owner: principalName(t, shared.owner), read: JSON.stringify({ owner: shared.owner.id, dataset: shared.dataset }) }
            ])
        ),
        '$.data.dataPage': {
            notice: said(view.notice),
            error: said(view.error),
            workspace: w,
            workspaceNow: w,
            several: view.workspaces.length > 1,
            unavailable: !view.canShare,
            noneLine: view.datasets.length === 0 ? fill(t['data.none'], { workspace: here }) : '',
            theirsLine: view.sharedWithUs.length === 0 ? fill(t['data.theirsNone'], { workspace: here }) : '',
            opened: opened !== undefined,
            canShare: view.canShare && opened !== undefined,
            ...(opened !== undefined && {
                dataset: opened.name,
                summary: summary(opened),
                rights: opened.setting.rights,
                days: opened.setting.requestDays,
                audit: opened.audit === true,
                canAudit: view.retention !== undefined,
                retention: view.retention ?? 0,
                isOrg: view.groups !== undefined,
                noRightsLine: fill(t['data.noRights'], { dataset: opened.name }),
                waitingLine: waiting === 0 ? '' : `${fill(t['data.waiting'], { count: String(waiting) })} ${fill(t['data.waitingDrop'], { count: String(waiting) })}`
            })
        }
    };
}
