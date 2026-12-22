import { type AppMoveInput, type AppMoveRecord, type AppMoveStore } from '../../../stores/apps.js';
import { appPattern, ownerSubject, type PermissionKind } from '../../../stores/permissions.js';
import { auditWrite } from '../../audit.js';
import { textKey, type AuditRecord } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { collection, recordAt, remove, set, type EdgeRecords, type EdgeWrite } from '../../records.js';
import { PermissionBook } from './PermissionBook.js';
import { asJson, type StoredPermission } from './shared.js';

/**
 * What a move needs of the tables that stay in Postgres: the byte streams and the StateUI app tables. statenet-server
 * fills it. Each step may run again after a move was cut short and changes nothing the second time
 */
export interface AppMoveRows {
    /**
     * Copies into the org's byte store the streams the app's parts hold (`partHashes`) and the ones its instances in
     * the person's workspace hold (their state and the log and history of its changes); the person's store keeps its own
     */
    copyStreams(input: AppMoveInput): Promise<void>;
    /** Moves the app's rows in the app tables (its chats, its preview errors) from the person's workspace to the org's */
    moveAppRows(input: AppMoveInput): Promise<void>;
}

/** A move as the person's records keep it (`appMoves.<textKey(appId)>`) */
interface MoveRecord {
    readonly appId: string;
    readonly orgId: string;
    readonly copied?: unknown;
    readonly moved: boolean;
    readonly startedAt: string;
    /** The app's links and openings on their way to the org's records: taken off the person's in the same change */
    readonly links?: Readonly<Record<string, StoredPermission>>;
}

/** The kinds of entry that move with an app: its links, and the entries of the people who opened them */
const MOVING: readonly PermissionKind[] = ['link.view', 'link.use', 'link.remix', 'opened'];

const moveOf = (records: JsonObject, appId: string): MoveRecord | undefined => recordAt(records, 'appMoves', textKey(appId)) as MoveRecord | undefined;

/**
 * Moves of apps from a person's own workspace into an org's, each kept in the person's records
 * (`appMoves.<textKey(appId)>`) and finished from there when cut short. `move` copies the bytes the app refers to and
 * moves its rows in the app tables (`AppMoveRows`), then moves its links and the entries of the people who opened them
 * from the person's records to the org's: taken off the person's and kept in the move in one change, then written in
 * the org's records with the mover's `creator` entry and the audit entry in one change, then the move is marked done.
 * A move tried again after any step picks up from the move's record
 */
export class AppMoves implements AppMoveStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly rows: AppMoveRows,
        private readonly now: () => Date = () => new Date()
    ) {}

    async pending(userId: string, appId: string): Promise<AppMoveRecord | undefined> {
        const move = moveOf(await this.records.read(userId), appId);
        return move === undefined ? undefined : { orgId: move.orgId, moved: move.moved, ...(move.copied !== undefined && { copied: move.copied }) };
    }

    async start(userId: string, appId: string, orgId: string): Promise<void> {
        const move: MoveRecord = { appId, orgId, moved: false, startedAt: this.now().toISOString() };
        await this.records.change(userId, (records) => ({ writes: moveOf(records, appId) === undefined ? [set(asJson(move), 'appMoves', textKey(appId))] : [], result: undefined }));
    }

    async copied(userId: string, appId: string, copied: unknown): Promise<void> {
        await this.records.change(userId, (records) => ({ writes: moveOf(records, appId) === undefined ? [] : [set(asJson(copied), 'appMoves', textKey(appId), 'copied')], result: undefined }));
    }

    async move(input: AppMoveInput): Promise<void> {
        const { appId, userId } = input;
        const key = textKey(appId);
        const pattern = appPattern(appId);
        await this.rows.copyStreams(input);
        await this.rows.moveAppRows(input);

        // the links leave the person's records and wait in the move, in one change
        const links = await this.records.change(input.from, (records) => {
            const move = moveOf(records, appId);
            const waiting: Record<string, StoredPermission> = { ...(move?.links ?? {}) };
            const writes: EdgeWrite[] = [];
            for (const [id, record] of Object.entries(collection(records, 'permissions'))) {
                const entry = record as unknown as StoredPermission;
                if (entry.pattern !== pattern || !MOVING.includes(entry.kind as PermissionKind)) continue;
                waiting[id] = entry;
                writes.push(remove('permissions', id));
            }
            if (writes.length > 0 && move !== undefined) writes.push(set(asJson(waiting), 'appMoves', key, 'links'));
            return { writes, result: { waiting, startedAt: move?.startedAt ?? '' } };
        });

        // they land in the org's records with the mover's management and the audit entry, once
        const at = this.now();
        await this.records.change(input.into, (records) => {
            const book = new PermissionBook(input.intoNumber, records);
            for (const [id, entry] of Object.entries(links.waiting)) if (!book.has(id)) book.put(id, entry);
            book.ensureCreator(pattern, ownerSubject(input.fromNumber), userId, at);
            const audited = Object.values(collection(records, 'audit')).some((value) => {
                const entry = value as unknown as AuditRecord;
                return entry.action === 'app.moved_in' && entry.targetId === appId && entry.actorId === userId && entry.at >= links.startedAt;
            });
            const writes = [...book.writes];
            if (!audited) writes.push(auditWrite({ orgId: input.orgId, workspaceId: input.into, actorId: userId, action: 'app.moved_in', targetKind: 'app', targetId: appId, detail: input.detail }, at));
            return { writes, result: undefined };
        });

        await this.records.change(input.from, (records) => {
            const move = moveOf(records, appId);
            if (move === undefined) return { writes: [], result: undefined };
            return { writes: [set(true, 'appMoves', key, 'moved'), ...(move.links === undefined ? [] : [remove('appMoves', key, 'links')])], result: undefined };
        });
    }

    async forget(userId: string, appId: string): Promise<void> {
        await this.records.change(userId, (records) => ({ writes: moveOf(records, appId) === undefined ? [] : [remove('appMoves', textKey(appId))], result: undefined }));
    }
}
