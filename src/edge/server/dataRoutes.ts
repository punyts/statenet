import type { OrgStore } from '../stores/index.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { StateUiServices } from '../../stateui/index.js';
import type { EdgeStores } from '../stores/index.js';
import { type EdgeDirectory } from '../stores/directory.js';
import { OrgError } from '../stores/orgs.js';
import { type User } from '../accounts/identity.js';
import type { DatasetRightHolder, StateGrants } from '../grants/StateGrants.js';
import { datasetAddress, datasetOf } from '../grants/StateGrants.js';
import { dataTextsOf } from '../http/dataText.js';
import type { DataSaid, DataTextKey } from '../http/dataText.js';
import type { PageLook } from '../http/pages.js';
import { fill } from '../http/text.js';
import type { PendingRequests } from '../requests/PendingRequests.js';
import type { SharedData } from '../sharing/SharedData.js';
import { DEFAULT_DATASET_SETTING } from '../stores/apps.js';
import { isRetentionDays } from '../../stateui/application/ports/DataChangeLog.js';
import { DATA_PAGE, dataData, dataHref, dataTitle, principalName } from '../settings/DataApp.js';
import type { OwnDataset, Principal, SharedDataset } from '../settings/DataApp.js';
import { managedWorkspaces } from '../settings/SettingsPages.js';
import type { ManagedWorkspace, SendSeedPage } from '../settings/SettingsPages.js';


export interface DataRouteContext {
    readonly stores: EdgeStores;
    readonly orgs: OrgStore;
    /** Absent when the server has no signing key: the page lists, and nothing can be shared */
    readonly grants?: StateGrants;
    readonly sharedData?: SharedData;
    /** The requests that wait on the workspace's datasets, counted per dataset */
    readonly pending?: PendingRequests;
    /** A workspace's services, to list its datasets */
    readonly workspace: (workspaceId: string) => Promise<StateUiServices>;
    readonly signedIn: (request: IncomingMessage) => Promise<{ readonly user: User } | undefined>;
    readonly readForm: (request: IncomingMessage) => Promise<URLSearchParams>;
    readonly lookOf: (request: IncomingMessage, userId: string) => Promise<PageLook>;
    readonly sendSeedPage: SendSeedPage;
    readonly wantsJson: (request: IncomingMessage) => boolean;
    readonly sendJson: (response: ServerResponse, status: number, body: unknown) => void;
    readonly redirect: (response: ServerResponse, location: string) => void;
    readonly report: (message: string, fields?: Record<string, unknown>) => void;
}

/** A refusal the page shows in the person's language */
class Refused extends Error {
    constructor(readonly said: DataSaid) {
        super(typeof said === 'string' ? said : said.key);
    }
}

const refused = (key: DataTextKey, values?: Record<string, string>): Refused => new Refused({ key, ...(values !== undefined && { values }) });

/** What a change did, named in the next page's `done` with the dataset opened and whom it was shared with (`to`) */
const DONE = ['shared', 'already', 'stopped', 'settingSaved', 'given', 'taken'] as const;
type Done = (typeof DONE)[number];

/** What a change did: the dataset, and the workspace it was shared with or no longer is */
interface Changed {
    readonly done: Done;
    readonly dataset: string;
    readonly to?: string;
}

/** Who ids name: an org's workspace (its org's name) or a person (their name and email) */
export async function principalsOf(directory: EdgeDirectory, ids: readonly string[]): Promise<Map<string, Principal>> {
    const found = new Map<string, Principal>(await directory.principals(ids));
    for (const id of ids) if (!found.has(id)) found.set(id, { id, name: id });
    return found;
}

/**
 * `GET /settings/data` (`?w=<workspace>&d=<dataset>`): the Data app, the datasets of a workspace the person manages
 * (their own, or an org's they are an admin or owner of), one opened with whom it is shared; and the datasets other
 * owners shared with the workspace. `POST /settings/data` shares one by a person's verified email or an org's short
 * name, stops a share or saves a dataset's setting, answering where to go (`{ next }`) or why not (`{ message }`)
 * (docs/design/magnetic-shared-data.md). Answers true when it handled the request
 */
export function dataRoutes(context: DataRouteContext) {
    const { stores, orgs, grants } = context;
    const directory = stores.directory;

    const managed = (user: User): Promise<ManagedWorkspace[]> => managedWorkspaces(orgs, user);

    async function datasetsOf(workspaceId: string): Promise<OwnDataset[]> {
        const services = await context.workspace(workspaceId);
        const shares = grants === undefined ? [] : await grants.datasetShares(workspaceId);
        const people = await principalsOf(
            directory,
            shares.map((share) => share.subject)
        );
        const summaries = await services.parts.list('data');
        const settings = grants === undefined ? new Map() : await grants.datasetSettings(workspaceId);
        const waiting = new Map<string, number>();
        for (const request of (await context.pending?.of([workspaceId])) ?? []) waiting.set(request.dataset, (waiting.get(request.dataset) ?? 0) + 1);
        const datasets: OwnDataset[] = [];
        for (const summary of [...summaries].sort((a, b) => a.name.localeCompare(b.name))) {
            const part = await services.parts.findByName('data', summary.name);
            if (part === undefined) continue;
            const body = part.body as { model?: string; audit?: boolean; records?: Record<string, unknown> };
            const model = body.model === undefined || body.model === '' ? undefined : await services.parts.findByName('models', body.model);
            const fields = Object.keys((model?.body as { fields?: Record<string, unknown> } | undefined)?.fields ?? {});
            const rights = grants === undefined ? [] : await grants.datasetRights(workspaceId, summary.name);
            const named = await principalsOf(
                directory,
                rights.flatMap((right) => ('person' in right.holder ? [right.holder.person] : []))
            );
            datasets.push({
                name: summary.name,
                model: body.model ?? '',
                count: Object.keys(body.records ?? {}).length,
                shares: shares.filter((share) => datasetOf(share.address)?.dataset === summary.name).map((share) => ({ id: share.id, with: people.get(share.subject) as Principal })),
                setting: settings.get(summary.name) ?? DEFAULT_DATASET_SETTING,
                waiting: waiting.get(summary.name) ?? 0,
                rights: rights.map((right) => ('person' in right.holder ? { ...right, named: named.get(right.holder.person) as Principal } : right)),
                fields,
                audit: body.audit === true
            });
        }
        return datasets;
    }

    async function sharedWith(workspaceId: string): Promise<SharedDataset[]> {
        if (grants === undefined) return [];
        const shares = await grants.datasetsSharedWith(workspaceId);
        const owners = await principalsOf(
            directory,
            shares.map((share) => datasetOf(share.address)?.owner ?? '')
        );
        const seen = new Set<string>();
        return shares.flatMap((share) => {
            const data = datasetOf(share.address);
            if (data === undefined || seen.has(share.address)) return [];
            seen.add(share.address);
            return [{ dataset: data.dataset, owner: owners.get(data.owner) as Principal }];
        });
    }

    async function show(response: ServerResponse, request: IncomingMessage, user: User, workspaceId: string, extra: { opened?: string; done?: URLSearchParams; error?: DataSaid } = {}, status = 200): Promise<void> {
        const workspaces = await managed(user);
        const workspace = workspaces.find((each) => each.id === workspaceId) ?? (workspaces[0] as ManagedWorkspace);
        const look = await context.lookOf(request, user.id);
        const datasets = await datasetsOf(workspace.id);
        const org = (await orgs.of(user.id)).find((each) => each.workspaceId === workspace.id);
        const groups = org === undefined ? undefined : (await orgs.groups(user.id, org.id)).map((group) => ({ id: group.id, name: group.name }));
        const notice = extra.done === undefined ? undefined : await doneOf(extra.done, datasets, dataTextsOf(look.language));
        await context.sendSeedPage(
            request,
            response,
            look,
            DATA_PAGE,
            dataTitle(look),
            dataData({
                look,
                workspaces,
                workspace,
                datasets,
                ...(extra.opened !== undefined && { opened: extra.opened }),
                ...(stores.dataChanges !== undefined && { retention: await stores.dataChanges.retention(workspace.id) }),
                sharedWithUs: await sharedWith(workspace.id),
                canShare: grants !== undefined,
                ...(groups !== undefined && { groups }),
                ...(notice !== undefined && { notice }),
                ...(extra.error !== undefined && { error: extra.error })
            }),
            status
        );
    }

    /** What a change did, said on the page it leads to: of a dataset of the workspace, and with whom the directory knows */
    async function doneOf(query: URLSearchParams, datasets: readonly OwnDataset[], t: ReturnType<typeof dataTextsOf>): Promise<DataSaid | undefined> {
        const done = query.get('done') as Done | null;
        const dataset = query.get('d') ?? '';
        if (done === null || !DONE.includes(done) || !datasets.some((each) => each.name === dataset)) return undefined;
        if (done === 'settingSaved' || done === 'stopped' || done === 'given' || done === 'taken') return { key: `data.${done}`, values: { dataset } };
        // a name only of whom the dataset is shared with now: an address must not look up anyone else
        const to = query.get('to') ?? '';
        const share = datasets.find((each) => each.name === dataset)?.shares.find((each) => each.with.id === to);
        return share === undefined ? undefined : { key: `data.${done}`, values: { dataset, name: principalName(t, share.with) } };
    }

    /** The workspace a person's words name: a person by verified email, or an org by short name */
    async function recipient(to: string): Promise<Principal> {
        if (to.includes('@')) {
            const row = await directory.verifiedPerson(to);
            if (row === undefined) throw refused('data.noPerson', { to });
            return { id: row.id, name: row.name, email: row.email };
        }
        const org = await orgs.bySlug(to.toLowerCase());
        if (org === undefined) throw refused('data.noOrg', { to });
        return { id: org.workspaceId, name: org.name, org: true };
    }

    /** Who a right is given to: a person by verified email, or the members, a role or a group of the workspace's org */
    async function holderOf(user: User, workspaceId: string, who: string, email: string): Promise<DatasetRightHolder> {
        if (who === 'person') {
            const row = email.includes('@') ? await directory.verifiedPerson(email) : undefined;
            if (row === undefined) throw refused('data.noPerson', { to: email });
            if (row.id === workspaceId) throw refused('data.self');
            return { person: row.id };
        }
        const org = (await orgs.of(user.id)).find((each) => each.workspaceId === workspaceId);
        if (org === undefined) throw refused('data.badRight');
        if (who === 'members') return { members: true };
        if (who === 'role-admin') return { role: 'admin' };
        if (who === 'role-builder') return { role: 'builder' };
        const group = who.startsWith('group-') ? (await orgs.groups(user.id, org.id)).find((each) => each.id === who.slice('group-'.length)) : undefined;
        if (group === undefined) throw refused('data.badRight');
        return { group: group.id };
    }

    /** Turns a dataset's change log on or off: its body's `audit`, written again when it differs (a write that lost a race is tried again) */
    async function setAudit(services: StateUiServices, dataset: string, on: boolean): Promise<void> {
        for (let attempt = 0; attempt < 3; attempt++) {
            const part = await services.parts.findByName('data', dataset);
            if (part === undefined) throw refused('data.noDataset', { dataset });
            const { audit: _audit, ...body } = part.body;
            if ((part.body.audit === true) === on) return;
            const written = await services.parts.write('data', dataset, { ...body, ...(on && { audit: true }) }, part.revision);
            if (written.kind === 'written') return;
            if (written.kind !== 'conflict') throw new Error(`The change log of a dataset was not ${on ? 'turned on' : 'turned off'}: ${written.kind}`);
        }
        throw new Error('The change log of a dataset was not changed: it kept changing');
    }

    async function change(user: User, form: URLSearchParams): Promise<Changed> {
        const workspaceId = form.get('w') ?? user.id;
        if (!(await managed(user)).some((each) => each.id === workspaceId)) throw refused('data.notManaged');
        if (grants === undefined) throw refused('data.unavailable');
        switch (form.get('do')) {
            case 'share': {
                const dataset = (form.get('dataset') ?? '').trim();
                const to = (form.get('to') ?? '').trim();
                const services = await context.workspace(workspaceId);
                if ((await services.parts.findByName('data', dataset)) === undefined) throw refused('data.noDataset', { dataset });
                const subject = await recipient(to);
                if (subject.id === workspaceId) throw refused('data.self');
                if ((await grants.datasetShare(subject.id, workspaceId, dataset)) !== undefined) return { done: 'already', dataset, to: subject.id };
                await grants.issue({ issuer: workspaceId, subject: subject.id, address: datasetAddress(workspaceId, dataset), prefix: '$', rights: ['read'], standing: true, by: user.id });
                context.report('Dataset shared', { workspace: workspaceId, dataset, with: subject.id });
                return { done: 'shared', dataset, to: subject.id };
            }
            case 'stop': {
                const id = form.get('id') ?? '';
                const share = (await grants.datasetShares(workspaceId)).find((each) => each.id === id);
                const data = share === undefined ? undefined : datasetOf(share.address);
                if (share === undefined || data === undefined) throw refused('data.noShare');
                const revoked = await grants.revoke(workspaceId, id, new Date(), user.id);
                context.sharedData?.revoked(revoked);
                context.report('Dataset share stopped', { workspace: workspaceId, dataset: data.dataset, with: share.subject });
                return { done: 'stopped', dataset: data.dataset };
            }
            case 'setting': {
                const dataset = (form.get('dataset') ?? '').trim();
                const rights = form.get('rights');
                const requestDays = Number(form.get('days') ?? '');
                if ((rights !== 'write' && rights !== 'request' && rights !== 'read' && rights !== 'add') || !Number.isInteger(requestDays) || requestDays < 1 || requestDays > 30) throw refused('data.badSetting');
                // the change log (G8): whether the dataset keeps one, and how long the workspace keeps its entries
                // an empty audit or retention is one the page does not offer: it is left as it is
                const sentAudit = form.get('audit');
                const audit = sentAudit === '' ? null : sentAudit;
                const retention = form.get('retention');
                const days = retention === null || retention === '' ? undefined : Number(retention);
                if ((audit !== null && audit !== 'true' && audit !== 'false') || (days !== undefined && !isRetentionDays(days))) throw refused('data.badSetting');
                const services = await context.workspace(workspaceId);
                if ((await services.parts.findByName('data', dataset)) === undefined) throw refused('data.noDataset', { dataset });
                const revoked = await grants.setDatasetSetting(workspaceId, dataset, { rights, requestDays }, user.id);
                if (audit !== null && stores.dataChanges !== undefined) await setAudit(services, dataset, audit === 'true');
                if (days !== undefined) await stores.dataChanges?.setRetention(workspaceId, days);
                context.report('Dataset setting saved', { workspace: workspaceId, dataset, rights, requestDays, revoked, ...(audit !== null && { audit }), ...(days !== undefined && { retention: days }) });
                return { done: 'settingSaved', dataset };
            }
            case 'give': {
                const dataset = (form.get('dataset') ?? '').trim();
                const services = await context.workspace(workspaceId);
                const part = await services.parts.findByName('data', dataset);
                if (part === undefined) throw refused('data.noDataset', { dataset });
                const right = form.get('right');
                const key = (form.get('key') ?? '').trim();
                const field = (form.get('field') ?? '').trim();
                if (right !== 'write' && right !== 'request') throw refused('data.badRight');
                if (field !== '') {
                    const modelName = (part.body as { model?: string }).model ?? '';
                    const model = modelName === '' ? undefined : await services.parts.findByName('models', modelName);
                    if (!Object.hasOwn((model?.body as { fields?: Record<string, unknown> } | undefined)?.fields ?? {}, field)) throw refused('data.badRight');
                }
                const holder = await holderOf(user, workspaceId, form.get('who') ?? 'person', (form.get('email') ?? '').trim());
                await grants.giveDatasetRight(workspaceId, dataset, { holder, ...(key !== '' && { key }), ...(field !== '' && { field }), right }, user.id);
                context.report('Dataset right given', { workspace: workspaceId, dataset, right });
                return { done: 'given', dataset };
            }
            case 'remove': {
                const dataset = await grants.removeDatasetRight(workspaceId, form.get('id') ?? '', user.id).catch((error: unknown) => {
                    if (error instanceof OrgError && error.status === 404) throw refused('data.noRight');
                    throw error;
                });
                context.report('Dataset right taken back', { workspace: workspaceId, dataset });
                return { done: 'taken', dataset };
            }
            default:
                throw refused('data.unknown');
        }
    }

    return async (request: IncomingMessage, response: ServerResponse, method: string, path: string): Promise<boolean> => {
        if (path !== '/settings/data') return false;
        const who = await context.signedIn(request);
        if (who === undefined) {
            context.redirect(response, `/signin?next=${encodeURIComponent('/settings/data')}`);
            return true;
        }
        if (method === 'GET') {
            const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
            const opened = query.get('d');
            await show(response, request, who.user, query.get('w') ?? who.user.id, { ...(opened !== null && { opened }), done: query });
            return true;
        }
        if (method === 'POST') {
            const form = await context.readForm(request);
            const workspaceId = form.get('w') ?? who.user.id;
            try {
                const changed = await change(who.user, form);
                context.redirect(response, `${dataHref(workspaceId, changed.dataset)}&done=${changed.done}${changed.to === undefined ? '' : `&to=${encodeURIComponent(changed.to)}`}`);
            } catch (error) {
                const said = error instanceof Refused ? error.said : error instanceof OrgError ? error.message : undefined;
                if (said === undefined) throw error;
                const status = error instanceof OrgError ? error.status : 400;
                if (context.wantsJson(request)) {
                    const t = dataTextsOf((await context.lookOf(request, who.user.id)).language);
                    context.sendJson(response, status, { message: typeof said === 'string' ? said : fill(t[said.key], { ...said.values }) });
                } else await show(response, request, who.user, workspaceId, { ...(form.get('dataset') !== null && { opened: form.get('dataset') as string }), error: said }, status);
            }
            return true;
        }
        return false;
    };
}
