import type { Readable } from 'node:stream';
import {
    detectBodyType,
    detectMagicType,
    importText,
    isAllowedStreamType,
    isImportedTextType,
    isStreamRecord,
    hashOfSource,
    importedJsonProblem,
    MAX_IMPORTED_TEXT_BYTES,
    MAX_OWNER_STREAM_BYTES,
    MAX_STREAM_BYTES,
    normaliseStreamName,
    readAll,
    sourceOf,
    streamUsage
} from '../../../index.js';
import type { StreamRange, StreamRecord, StreamStore } from '../../../index.js';
import type { UseCaseReport } from '../../application/ports/UseCaseReport.js';
import { testPersonOf } from '../../domain/InstanceKey.js';
import type { JsonValue } from '../../domain/JsonValue.js';
import { instanceOfAddress, userStateAddress } from '../../domain/StateAddress.js';
import type { OwnerNames } from '../../domain/StateAddress.js';
import type { UiPart } from '../../domain/UiPart.js';
import type { InstanceViews } from '../preview/InstanceViews.js';
import type { StreamAdmissions } from '../sync/streamGuard.js';

/**
 * Most bytes whose type is checked by reading them whole (a Word or Excel file, text): the rest need a magic number, so
 * a Word, Excel or PowerPoint file over 16 MiB is refused as an unsupported type
 */
export const MAX_BODY_CHECK_BYTES = 16 * 1024 * 1024;

/** The types a browser shows in place: pictures, audio and video. Never SVG, which is not a stream's type at all */
const INLINE_TYPE = /^(?:image\/(?!svg)|audio\/|video\/)/i;

/** A step of a state path in a `/paths` URL: a key or an array index */
const STEP = /^[A-Za-z0-9_-]{1,200}$/;

/** Where a stream record lives: an instance of an app and the state path in it */
export interface StreamPlace {
    readonly app: UiPart<'apps'>;
    /** The person whose instance it is (an owner id; the owner's test person for the owner's test runs) */
    readonly person: string;
    /** The instance's address, `<owner>/instance/<app>` */
    readonly address: string;
    /** The state path in the instance, `$.data.media.records.r1.clip` */
    readonly path: string;
}

export type StreamReadAnswer =
    | { readonly kind: 'found'; readonly record: StreamRecord; readonly hash: string; readonly inline: boolean }
    | { readonly kind: 'not-found' };

export type StreamUploadAnswer =
    | { readonly kind: 'uploaded'; readonly path: string; readonly record: Readonly<Record<string, unknown>> }
    | { readonly kind: 'too-large' | 'quota' | 'unsupported-type' | 'refused' | 'not-found' };

/**
 * The browser edge of an owner's stored media (docs/design/statenet-media.md, "Stored media are streams"): a stream is
 * read by the path of the record that holds it, in the instance of the person reading, and uploaded to a path, where
 * the record is written through the instance's authority once the bytes are in the owner's stream store. A hash alone
 * reads nothing. Text uploads become state (`importText`) and keep no stream. Reports name apps, types, sizes and
 * outcomes, never a name, a hash or bytes
 */
export class StreamEdge {
    constructor(
        private readonly instances: Pick<InstanceViews, 'find' | 'valueAt' | 'write'>,
        private readonly store: StreamStore,
        private readonly ownerId: string,
        private readonly owners: OwnerNames,
        private readonly report: UseCaseReport,
        /** Told after an upload, so the collection sweeps (and the quota is read again) */
        private readonly uploaded: () => void = () => undefined,
        /** Where the records this edge writes are admitted, so the stream guards of instances and datasets let them through */
        private readonly admissions?: StreamAdmissions
    ) {}

    /** The owner's name in addresses, which keys its stream store */
    get storeOwner(): string {
        return this.owners.of(this.ownerId);
    }

    /** The `/paths` URL of a person's instance of an app (the owner's test runs when no person is named) */
    pathsOf(appId: string, person?: string): string {
        return `/paths/${userStateAddress(person ?? testPersonOf(this.ownerId), appId, this.owners)}`;
    }

    /** The address of a person's instance of an app, as `/paths` and its tokens name it */
    addressOf(appId: string, person?: string): string {
        return userStateAddress(person ?? testPersonOf(this.ownerId), appId, this.owners);
    }

    /**
     * Where the segments of a `/paths` URL point: `<owner>/instance/<app>` and the steps of a state path below it.
     * Undefined for anything else, for an app of another owner, and for a path at or below `$.runtime` or `$.server`
     */
    async place(segments: readonly string[]): Promise<StreamPlace | undefined> {
        if (segments.length < 4 || segments[1] !== 'instance') return undefined;
        const address = segments.slice(0, 3).join('/');
        const steps = segments.slice(3);
        if (!steps.every((step) => STEP.test(step)) || steps[0] === 'runtime' || steps[0] === 'server') return undefined;
        const found = instanceOfAddress(address, this.owners);
        if (found === undefined) return undefined;
        const app = await this.instances.find(found.appId);
        if (app === undefined) return undefined;
        return { app, person: found.person, address, path: `$.${steps.join('.')}` };
    }

    /** The stream record at a place, when it is one the store holds and its type is one a stream may have */
    async read(place: StreamPlace): Promise<StreamReadAnswer> {
        const record = await this.instances.valueAt(place.app, place.person, place.path);
        if (!isStreamRecord(record) || !isAllowedStreamType(record.type) || isImportedTextType(record.type)) return { kind: 'not-found' };
        const hash = hashOfSource(record.source) as string;
        const stored = await this.store.stat(this.storeOwner, hash);
        if (stored === undefined || stored.size !== record.size) return { kind: 'not-found' };
        return { kind: 'found', record, hash, inline: INLINE_TYPE.test(record.type) };
    }

    /** The bytes of a stream found by `read` */
    open(hash: string, range?: StreamRange): Promise<AsyncIterable<Uint8Array> | undefined> {
        return this.store.open(this.storeOwner, hash, range);
    }

    /**
     * Uploads to a place: the bytes go to the owner's stream store, their type is checked by magic number (a Word or
     * Excel file and text by their body), and the record is written at the path through the instance's authority; a
     * list there gets the record appended, and the answer names the item's path. Text is imported as state and keeps no
     * stream. Bytes stored by this upload are removed again when it is refused
     */
    async upload(place: StreamPlace, name: string, content: Readable): Promise<StreamUploadAnswer> {
        const owner = this.storeOwner;
        const put = await this.store.put(owner, content, MAX_STREAM_BYTES);
        if (put.kind !== 'stored') {
            this.report.info('Upload refused', { app: place.app.name, reason: put.kind });
            return { kind: put.kind === 'too-large' ? 'too-large' : 'unsupported-type' };
        }
        const refuse = async (kind: 'too-large' | 'quota' | 'unsupported-type' | 'refused' | 'not-found'): Promise<StreamUploadAnswer> => {
            // only bytes this upload stored, and only while no later upload stored them again
            if (put.created) await this.store.remove(owner, put.hash, put.storedAt);
            this.report.info('Upload refused', { app: place.app.name, reason: kind, size: put.size });
            return { kind };
        };
        const fileName = normaliseStreamName(name);
        let type = detectMagicType(put.head, put.size);
        let bytes: Uint8Array | undefined;
        if (type === undefined) {
            if (put.size > MAX_BODY_CHECK_BYTES) return refuse('unsupported-type');
            const opened = await this.store.open(owner, put.hash);
            if (opened === undefined) return refuse('not-found');
            bytes = await readAll(opened);
            type = detectBodyType(fileName, bytes);
        }
        if (type === undefined || !isAllowedStreamType(type)) return refuse('unsupported-type');
        let record: Record<string, unknown>;
        if (isImportedTextType(type)) {
            if (put.size > MAX_IMPORTED_TEXT_BYTES) return refuse('too-large');
            const content = importText(type, new TextDecoder('utf-8').decode(bytes));
            // imported JSON is the person's text: it may not make up a stream record or bring keys state refuses
            if (importedJsonProblem(content) !== undefined) return refuse('unsupported-type');
            record = { type, size: put.size, name: fileName, content };
            // text keeps no stream: the state is the upload
            if (put.created) await this.store.remove(owner, put.hash, put.storedAt);
        } else {
            if (put.created && (await streamUsage(this.store, owner)) > MAX_OWNER_STREAM_BYTES) return refuse('quota');
            record = { type, size: put.size, source: sourceOf(put.hash), name: fileName };
            this.admissions?.admit(record as unknown as StreamRecord);
        }
        const written = await this.write(place, record);
        if (written === undefined) {
            if (!isImportedTextType(type)) return refuse('refused');
            return { kind: 'refused' };
        }
        this.report.info('Upload stored', { app: place.app.name, type, size: put.size, created: put.created });
        this.uploaded();
        return { kind: 'uploaded', path: written, record };
    }

    /**
     * Writes a record at a place through the instance's guards and shared datasets, appended when a list is there; the
     * list is read and written in one step. The path it landed at, or undefined when refused
     */
    private async write(place: StreamPlace, record: Record<string, unknown>): Promise<string | undefined> {
        // a list the definition holds and the instance does not yet is appended to as well
        const defined = await this.instances.valueAt(place.app, place.person, place.path);
        let index: number | undefined;
        const value = (current: unknown): JsonValue => {
            const there = current === undefined ? defined : current;
            if (!Array.isArray(there)) return record as JsonValue;
            index = there.length;
            return [...(there as JsonValue[]), record as JsonValue];
        };
        let refused: string | undefined;
        try {
            refused = await this.instances.write(place.app, place.person, place.path, value);
        } catch (error) {
            refused = error instanceof Error ? error.name : 'unknown';
        }
        if (refused !== undefined) {
            this.report.info('Upload record refused', { app: place.app.name });
            return undefined;
        }
        return index === undefined ? place.path : `${place.path}.${index}`;
    }
}
