import type { FunctionCode, LogicEffectFunction } from '@punyts/stateui-app/core';
import type { InstanceCatalog, LogicInstance } from '../../stateui/index.js';
import type { DataChangeKind, DataChangeLog, DataChangeQuery, LoggedDataChange } from '../../stateui/application/ports/DataChangeLog.js';
import type { UiPartRepository } from '../../stateui/application/ports/UiPartRepository.js';
import type { CallLimits } from '@punyts/stateui-app/core';
import type { CallReport } from '../connections/httpEffect.js';
import { CallRefused } from '@punyts/stateui-app/core';
import { FAMILY_MARK } from '../../stateui/infrastructure/sync/DatasetHub.js';

/** Its name in the host's catalog */
const HISTORY_NAME = 'history';
/** The path apps run it by: `logic.effects.<name>: { request, run: "$.functions.host.history", value, ... }` */
export const HISTORY_EFFECT = `$.functions.host.${HISTORY_NAME}`;
/** Its GUID, kept for its life */
const HISTORY_EFFECT_ID = '7c2e9a41-3f6d-4b8e-a0c5-9d1e2f4b6a83';

/** How many reads each app may make a minute */
export const HISTORY_READS_PER_MINUTE = 120;
/** The most entries one read answers, and the number when the request names none */
export const MAX_HISTORY_ENTRIES = 500;
export const DEFAULT_HISTORY_ENTRIES = 100;

/** What an app asks for: a binding of a dataset it uses, and the filters, all optional */
export interface HistoryRequest {
    readonly data: string;
    readonly key?: string;
    readonly party?: string;
    readonly from?: string;
    readonly to?: string;
    readonly before?: number;
    readonly limit?: number;
}

/** Options of the history effect of one running app */
export interface HistoryEffectOptions {
    readonly log: Pick<DataChangeLog, 'read'>;
    /** The workspace's parts, where the app's bindings are */
    readonly parts: () => Pick<UiPartRepository, 'findById' | 'findByName'>;
    readonly workspaceId: string;
    readonly instance: LogicInstance;
    readonly limits: CallLimits;
    /** One line a read: workspace, app, the dataset, entries and time; never a key, a party or a value */
    readonly report: CallReport;
}

/** How a timeline shows each kind */
const LOOK: Record<DataChangeKind, { readonly icon: string; readonly tone: string }> = {
    added: { icon: 'plus', tone: 'success' },
    changed: { icon: '', tone: 'info' },
    deleted: { icon: 'trash', tone: 'danger' },
    started: { icon: '', tone: 'neutral' },
    stopped: { icon: '', tone: 'warning' }
};

/** An entry as the effect's value holds it: the log's fields, and the ones a `timeline` shows (title, time, text, icon, tone) */
function entryOf(change: LoggedDataChange): Record<string, string | number | null> {
    // the log's own entries (started, stopped) name the dataset
    const path = change.key === '' ? change.dataset : change.field === undefined ? change.key : `${change.key}.${change.field}`;
    return {
        seq: change.seq,
        key: change.key,
        field: change.field ?? '',
        kind: change.kind,
        party: change.party,
        actor: change.actor ?? '',
        at: change.at,
        title: path,
        time: change.at,
        text: change.kind,
        icon: LOOK[change.kind].icon,
        tone: LOOK[change.kind].tone
    };
}

const isTime = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));

/** The query a request makes, or why it is refused */
function queryOf(asked: Partial<HistoryRequest>, dataset: string): DataChangeQuery {
    for (const name of ['key', 'party'] as const) if (asked[name] !== undefined && typeof asked[name] !== 'string') throw new CallRefused('SUI-HISTORY-REQUEST', { reason: `${name} is a string` });
    for (const name of ['from', 'to'] as const) if (asked[name] !== undefined && !isTime(asked[name])) throw new CallRefused('SUI-HISTORY-REQUEST', { reason: `${name} is a date-time` });
    if (asked.before !== undefined && !(Number.isInteger(asked.before) && asked.before > 0)) throw new CallRefused('SUI-HISTORY-REQUEST', { reason: 'before is the seq of an entry it read' });
    const limit = asked.limit ?? DEFAULT_HISTORY_ENTRIES;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_HISTORY_ENTRIES) throw new CallRefused('SUI-HISTORY-REQUEST', { reason: `limit is 1 to ${MAX_HISTORY_ENTRIES}` });
    return {
        dataset,
        limit,
        ...(asked.key !== undefined && { key: asked.key }),
        ...(asked.party !== undefined && { party: asked.party }),
        ...(asked.from !== undefined && { from: new Date(asked.from).toISOString() }),
        ...(asked.to !== undefined && { to: new Date(asked.to).toISOString() }),
        ...(asked.before !== undefined && { before: asked.before })
    };
}

/**
 * The host's catalog entry of the history effect, the same for every app; its code is made for each running instance
 * (`loadFor`), bound to that app
 */
export function historyCatalog(options: Omit<HistoryEffectOptions, 'instance'>): InstanceCatalog {
    return {
        name: 'host',
        entries: [
            {
                id: HISTORY_EFFECT_ID,
                path: HISTORY_EFFECT,
                kind: 'effect',
                runs: ['server'],
                summary:
                    "Reads the change log of a dataset the app binds (a dataset with audit on): who added, changed or deleted which record and field, and when, newest first, never values. Filter by a record's key, a party, a time range (from, to) and before (the seq of the last entry read, for the next page). The value is { entries, next }, entries a map a timeline shows as it is",
                inputs: {
                    type: 'object',
                    properties: {
                        data: { type: 'string' },
                        key: { type: 'string' },
                        party: { type: 'string' },
                        from: { type: 'string' },
                        to: { type: 'string' },
                        before: { type: 'integer' },
                        limit: { type: 'integer' }
                    },
                    required: ['data']
                },
                outputs: {}
            }
        ],
        load: () => {
            throw new Error('The history effect runs only for an app');
        },
        loadFor: (_id: string, instance: LogicInstance) => historyEffect({ ...options, instance }) as FunctionCode
    };
}

/**
 * The `history` effect of one app (docs/design/stateui-hard-ip-gaps.md, G8): the request names a binding of the app
 * (`uses.data`), never a dataset, so an app reads the log of the datasets it already reads and no other. A family's
 * binding (`each`) and a binding of one of its members (`<family>--<id>`) are refused, since members have their own readers. The value is `{ entries, next }`: the entries
 * keyed `c<seq>`, newest first, and `next` the `before` of the following page, or null at the end
 */
export function historyEffect(options: HistoryEffectOptions): LogicEffectFunction {
    const { workspaceId, instance } = options;
    return async (request) => {
        const asked = (request ?? {}) as Partial<HistoryRequest>;
        if (typeof asked.data !== 'string') throw new CallRefused('SUI-HISTORY-REQUEST', { reason: 'it names a binding of the app: { data, key?, party?, from?, to?, before?, limit? }' });
        const app = await options.parts().findById('apps', instance.appId);
        const binding = (app?.body.uses?.data ?? {})[asked.data];
        if (binding === undefined || !('dataset' in binding)) throw new CallRefused('SUI-HISTORY-DATA', { name: asked.data, reason: 'the app binds no dataset by that name' });
        if (binding.each !== undefined) throw new CallRefused('SUI-HISTORY-DATA', { name: asked.data, reason: 'it binds a dataset family, whose members keep no shared log' });
        const dataset = binding.dataset;
        // a member of a family (`<family>--<id>`) is read only by the parties its family's readers name, which a plain
        // binding never checks: its log is never read here
        if (dataset.includes(FAMILY_MARK)) throw new CallRefused('SUI-HISTORY-DATA', { name: asked.data, reason: 'it binds a member of a dataset family, whose log apps do not read' });
        const query = queryOf(asked, dataset);
        if (!options.limits.take(`${workspaceId}/${instance.appId}`)) throw new CallRefused('SUI-RUN-RATE', { limit: HISTORY_READS_PER_MINUTE, name: 'history reads' });
        const started = Date.now();
        const changes = await options.log.read(workspaceId, query);
        options.report('Dataset history read', { workspace: workspaceId, app: instance.appId, dataset, entries: changes.length, ms: Date.now() - started });
        const entries = Object.fromEntries(changes.map((change) => [`c${change.seq}`, entryOf(change)]));
        const last = changes.at(-1);
        return { value: { entries, next: changes.length === query.limit && last !== undefined ? last.seq : null } as never };
    };
}
