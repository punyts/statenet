import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { byteRefsIn, decodeBase64Url, hashOfRef, isByteRef, textOfBytes } from '@punyts/state-sync';
import { readAll } from '@punyts/state-sync/authority';
import type { ByteRange, ByteTier } from '@punyts/state-sync/authority';
import { detectMedia, isMediaRecord, isRasterImage, isRecordValue, MAX_MEDIA_BYTES, MediaError, mediaPartsOf, segmentKey } from '@punyts/stateui-app/core';
import type { MediaParts, MediaRecord, RasterImage } from '@punyts/stateui-app/core';
import { detectBodyType, importedJsonProblem, importOfficeApart, importText, isImportedOfficeType, isImportedTextType, MAX_IMPORTED_TEXT_BYTES, normaliseStreamName } from '../../../index.js';
import type { UseCaseReport } from '../../application/ports/UseCaseReport.js';
import { testPersonOf } from '../../domain/InstanceKey.js';
import type { JsonValue } from '../../domain/JsonValue.js';
import { instanceOfAddress, userStateAddress } from '../../domain/StateAddress.js';
import type { OwnerNames } from '../../domain/StateAddress.js';
import type { UiPart } from '../../domain/UiPart.js';
import type { InstanceViews } from '../preview/InstanceViews.js';
import { RasterSizes } from './RasterSizes.js';

/** The types a browser shows in place: pictures, audio and video. Never SVG, which no upload has */
const INLINE_TYPE = /^(?:image\/(?!svg)|audio\/|video\/)/i;

/** A step of a state path in a `/paths` URL: a key or an array index */
const STEP = /^[A-Za-z0-9_-]{1,200}$/;

/** Where a media record lives: an instance of an app and the state path in it */
export interface MediaPlace {
    readonly app: UiPart<'apps'>;
    /** The person whose instance it is (an owner id; the owner's test person for the owner's test runs) */
    readonly person: string;
    /** The instance's address, `<owner>/instance/<app>` */
    readonly address: string;
    /** The state path in the instance, `$.data.media.records.r1.clip` */
    readonly path: string;
}

/** One piece of a record as served: its bytes by reference, or inline text under the byte threshold */
export type MediaPiece = { readonly size: number } & ({ readonly hash: string } | { readonly bytes: Uint8Array });

/** A record found at a place, ready to serve joined */
export interface FoundMedia {
    readonly type: string;
    /** The bytes of `init` and every segment together */
    readonly size: number;
    /** A tag of the pieces' hashes, for `ETag` */
    readonly tag: string;
    readonly inline: boolean;
    readonly pieces: readonly MediaPiece[];
}

export type MediaReadAnswer = ({ readonly kind: 'found' } & FoundMedia) | { readonly kind: 'not-found' };

export type MediaUploadAnswer =
    | { readonly kind: 'uploaded'; readonly path: string; readonly record: Readonly<Record<string, unknown>> }
    | { readonly kind: 'too-large' | 'quota' | 'unsupported-type' | 'refused' | 'not-found' };

export type MediaCopyAnswer =
    | { readonly kind: 'copied'; readonly path: string; readonly record: Readonly<Record<string, unknown>> }
    | { readonly kind: 'too-large' | 'quota' | 'refused' | 'not-found' };

/** The segments of a record in their order: `s0`, `s1`, … by number */
const orderedSegments = (record: MediaRecord): MediaRecord['segments'][string][] =>
    Object.keys(record.segments)
        .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
        .map((key) => record.segments[key] as MediaRecord['segments'][string]);

const pieceOf = (value: unknown): MediaPiece | undefined => {
    if (isByteRef(value)) return { hash: hashOfRef(value), size: value.size };
    if (typeof value !== 'string') return undefined;
    const bytes = decodeBase64Url(value);
    return bytes === undefined ? undefined : { bytes, size: bytes.byteLength };
};

/**
 * The browser edge of an owner's media (docs/design/statenet-media.md, "Media records"): a media record is read by the
 * path that holds it, in the instance of the person reading, its `init` and segments joined; an upload is checked by
 * magic number and remuxed or split without transcoding, its pieces held in the owner's byte tier, and written to the
 * path as a record through the instance's authority. Text uploads become state (`importText`). Reports name apps,
 * types, sizes and outcomes, never a name, a hash or bytes
 */
export class MediaEdge {
    private readonly sizes = new RasterSizes();

    constructor(
        private readonly instances: Pick<InstanceViews, 'find' | 'valueAt' | 'write'>,
        private readonly tier: ByteTier,
        private readonly ownerId: string,
        private readonly owners: OwnerNames,
        private readonly report: UseCaseReport,
        /** Told after an upload, so the collection sweeps */
        private readonly uploaded: () => void = () => undefined
    ) {}

    /** The owner's name in addresses, which keys its bytes */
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
    async place(segments: readonly string[]): Promise<MediaPlace | undefined> {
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

    /** The media record at a place, as pieces to serve */
    async read(place: MediaPlace): Promise<MediaReadAnswer> {
        const found = this.found(await this.instances.valueAt(place.app, place.person, place.path));
        return found === undefined ? { kind: 'not-found' } : { kind: 'found', ...found };
    }

    /** A value as a record to serve, or undefined when it is none or a piece is not bytes */
    found(value: unknown): FoundMedia | undefined {
        if (!isMediaRecord(value)) return undefined;
        const pieces: MediaPiece[] = [];
        for (const raw of [...(value.init === undefined ? [] : [value.init]), ...orderedSegments(value).map((segment) => segment.bytes)]) {
            const piece = pieceOf(raw);
            if (piece === undefined) return undefined;
            pieces.push(piece);
        }
        const tag = createHash('sha256');
        for (const piece of pieces) tag.update('hash' in piece ? piece.hash : createHash('sha256').update(piece.bytes).digest('hex'));
        return { type: value.type, size: pieces.reduce((sum, piece) => sum + piece.size, 0), tag: tag.digest('hex'), inline: INLINE_TYPE.test(value.type), pieces };
    }

    /** The joined bytes of a found record, or a range of them (both ends included); undefined when a piece is missing */
    async open(found: FoundMedia, range?: ByteRange): Promise<AsyncIterable<Uint8Array> | undefined> {
        const start = range?.start ?? 0;
        const end = range?.end ?? found.size - 1;
        const wanted: { piece: MediaPiece; from: number; to: number }[] = [];
        let offset = 0;
        for (const piece of found.pieces) {
            const pieceEnd = offset + piece.size - 1;
            if (pieceEnd >= start && offset <= end) wanted.push({ piece, from: Math.max(0, start - offset), to: Math.min(piece.size - 1, end - offset) });
            offset += piece.size;
        }
        const owner = this.storeOwner;
        const tier = this.tier;
        const bytesOf = (piece: MediaPiece): Promise<Uint8Array | undefined> => ('hash' in piece ? tier.read(owner, piece.hash) : Promise.resolve(piece.bytes));
        // the first piece is read before answering, so a record whose bytes are gone is a 404, not a cut-off body
        const first = wanted[0];
        const firstBytes = first === undefined ? undefined : await bytesOf(first.piece);
        if (first !== undefined && firstBytes === undefined) return undefined;
        const hashes = wanted.flatMap(({ piece }) => ('hash' in piece ? [piece.hash] : []));
        return (async function* () {
            for (let index = 0; index < wanted.length; index++) {
                const { piece, from, to } = wanted[index] as (typeof wanted)[number];
                // the hot tier reads the next pieces while this one is sent
                tier.readAhead(owner, hashes.slice(index + 1, index + 3));
                const bytes = index === 0 ? firstBytes : await bytesOf(piece);
                if (bytes === undefined) throw new Error('A piece of a media record is missing');
                yield bytes.subarray(from, to + 1);
            }
        })();
    }

    /** The whole joined bytes of a value that is a media record, or undefined when it is none or a piece is missing */
    async joined(value: unknown): Promise<Uint8Array | undefined> {
        const found = this.found(value);
        if (found === undefined) return undefined;
        const content = await this.open(found).catch(() => undefined);
        return content === undefined ? undefined : readAll(content).catch(() => undefined);
    }

    /**
     * Uploads to a place: the bytes are read whole (at most 100 MiB), checked by magic number, remuxed or split into
     * pieces of at most 2 MiB, each held in the owner's byte tier, and the record of their references is written at
     * the path through the instance's authority; a list there gets it appended, and the answer names the item's path.
     * Text is imported as state, and a Word or workbook file is held and imported as state too
     */
    async upload(place: MediaPlace, name: string, content: Readable): Promise<MediaUploadAnswer> {
        const owner = this.storeOwner;
        const refuse = (kind: 'too-large' | 'quota' | 'unsupported-type' | 'refused' | 'not-found', size?: number): MediaUploadAnswer => {
            this.report.info('Upload refused', { app: place.app.name, reason: kind, ...(size !== undefined && { size }) });
            return { kind };
        };
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of content as AsyncIterable<Uint8Array>) {
            size += chunk.byteLength;
            if (size > MAX_MEDIA_BYTES) return refuse('too-large');
            chunks.push(chunk);
        }
        if (size === 0) return refuse('unsupported-type');
        const bytes = Buffer.concat(chunks);
        const fileName = normaliseStreamName(name);
        // a file whose magic number names a media type is media, even when its bytes also read as text (a small PDF)
        const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const textType = detectMedia(view) === undefined ? detectBodyType(fileName, bytes) : undefined;
        let record: Record<string, unknown>;
        if (textType !== undefined && isImportedTextType(textType)) {
            if (size > MAX_IMPORTED_TEXT_BYTES) return refuse('too-large', size);
            const imported = importText(textType, new TextDecoder('utf-8').decode(bytes));
            // imported JSON is the person's text: it may not make up a byte reference or bring keys state refuses
            if (importedJsonProblem(imported) !== undefined) return refuse('unsupported-type', size);
            record = { type: textType, size, name: fileName, content: imported };
        } else {
            let parts: MediaParts;
            try {
                parts = mediaPartsOf(view);
            } catch (error) {
                if (error instanceof MediaError) return refuse('unsupported-type', size);
                throw error;
            }
            //the owner's hashes and usage before anything is held, so the quota counts what is stored
            await this.tier.load(owner);
            const held = this.hold(owner, parts, size);
            // what was held before the quota ran out leaves memory now, stored for the collection to remove
            if (held === undefined) return (await this.release(owner), refuse('quota', size));
            record = held;
            // a Word or workbook file keeps its bytes and also comes in as the document's or sheet's state
            const type = record['type'];
            if (typeof type === 'string' && isImportedOfficeType(type)) {
                // read in a worker with its own heap and a timeout: a package can be made to unpack huge
                const imported = await importOfficeApart(type, view);
                if (imported !== undefined && importedJsonProblem(imported) === undefined) record = { ...record, content: imported };
                else this.report.info('Upload not imported', { app: place.app.name, type });
            }
        }
        const written = await this.write(place, record);
        if (written === undefined) return (await this.release(owner), refuse('refused', size));
        this.report.info('Upload stored', { app: place.app.name, type: record['type'] as string, size });
        this.uploaded();
        return { kind: 'uploaded', path: written, record };
    }

    /**
     * Keeps bytes the server made, such as a printed PDF, as a media record named `name`: checked by magic number,
     * split into pieces held in the owner's byte tier and stored at once. The caller writes the record into state (an
     * effect's answer); until something refers to it the collection removes it after its grace
     */
    async keep(name: string, bytes: Uint8Array): Promise<{ readonly kind: 'kept'; readonly record: Record<string, unknown> } | { readonly kind: 'too-large' | 'quota' | 'unsupported-type' }> {
        if (bytes.byteLength > MAX_MEDIA_BYTES) return { kind: 'too-large' };
        let parts: MediaParts;
        try {
            parts = mediaPartsOf(bytes);
        } catch (error) {
            if (error instanceof MediaError) return { kind: 'unsupported-type' };
            throw error;
        }
        const owner = this.storeOwner;
        await this.tier.load(owner);
        const held = this.hold(owner, parts, bytes.byteLength);
        if (held === undefined) return (await this.release(owner), { kind: 'quota' });
        await this.tier.flush(owner);
        this.uploaded();
        return { kind: 'kept', record: { ...held, name: normaliseStreamName(name) } };
    }

    /** Stores the pieces a refused upload held, so they leave memory; the collection removes them after its grace */
    private async release(owner: string): Promise<void> {
        await this.tier.flush(owner).catch(() => undefined);
        this.uploaded();
    }

    /**
     * The raster image at a place, its blocks as text (a reference read from the owner's bytes), with a tag of its blocks
     * for `ETag`; undefined when the value is no raster image or a block's bytes are gone
     */
    async raster(place: MediaPlace): Promise<{ readonly image: RasterImage; readonly tag: string } | undefined> {
        const value = await this.valueAt(place);
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
        const record = value as Record<string, unknown>;
        const pixels = record['pixels'];
        if (typeof pixels !== 'object' || pixels === null || Array.isArray(pixels)) return undefined;
        const owner = this.storeOwner;
        const tag = createHash('sha256');
        const rows: Record<string, Record<string, string>> = {};
        for (const [rowKey, row] of Object.entries(pixels as Record<string, unknown>)) {
            if (typeof row !== 'object' || row === null || Array.isArray(row)) return undefined;
            const cols: Record<string, string> = {};
            for (const [colKey, block] of Object.entries(row as Record<string, unknown>)) {
                if (isByteRef(block)) {
                    const bytes = await this.tier.read(owner, hashOfRef(block));
                    if (bytes === undefined) return undefined;
                    cols[colKey] = textOfBytes(bytes, block.prefix);
                    tag.update(`${rowKey}.${colKey}:${hashOfRef(block)};`);
                } else if (typeof block === 'string') {
                    cols[colKey] = block;
                    tag.update(`${rowKey}.${colKey}:${createHash('sha256').update(block).digest('hex')};`);
                } else return undefined;
            }
            rows[rowKey] = cols;
        }
        const image = { width: record['width'], height: record['height'], block: record['block'], pixel: record['pixel'], pixels: rows };
        if (!isRasterImage(image)) return undefined;
        tag.update(`${image.width}x${image.height}/${image.block}/${image.pixel}`);
        return { image, tag: tag.digest('hex') };
    }

    /** A raster image as one WebP picture at a width (`RasterSizes`) */
    picture(raster: { readonly image: RasterImage; readonly tag: string }, width: number): Promise<Uint8Array> {
        return this.sizes.picture(raster.image, raster.tag, width);
    }

    /** The value at a place in the instance of its person */
    valueAt(place: MediaPlace): Promise<unknown> {
        return this.instances.valueAt(place.app, place.person, place.path);
    }

    /**
     * Copies the record at a place of `source` (this owner's edge or another's) to a place of this owner: every byte it
     * refers to is read from the source owner's bytes and held for this owner, then the record is written at the target
     * through the instance's authority (a list there gets it appended). A record is copied whole, its metadata included
     * (docs/design/statenet-media.md, "A record is the unit of media"). The caller has checked read at the source and
     * write at the target
     */
    async copy(source: MediaEdge, from: MediaPlace, to: MediaPlace): Promise<MediaCopyAnswer> {
        const value = await source.valueAt(from);
        if (!isRecordValue(value) || (value as Record<string, unknown>)['live'] === true) return { kind: 'not-found' };
        const refs = byteRefsIn(value as Parameters<typeof byteRefsIn>[0], '$');
        const size = refs.reduce((sum, found) => sum + found.ref.size, 0);
        if (size > MAX_MEDIA_BYTES) return { kind: 'too-large' };
        const owner = this.storeOwner;
        await this.tier.load(owner);
        for (const { ref } of refs) {
            const bytes = await source.tier.read(source.storeOwner, hashOfRef(ref));
            if (bytes === undefined) return (await this.release(owner), { kind: 'not-found' });
            if (this.tier.hold(owner, bytes) === undefined) return (await this.release(owner), { kind: 'quota' });
        }
        const record = structuredClone(value) as Record<string, unknown>;
        const written = await this.write(to, record);
        if (written === undefined) return (await this.release(owner), { kind: 'refused' });
        this.report.info('Record copied', { app: to.app.name, size, owners: source === this ? 'same' : 'other' });
        this.uploaded();
        return { kind: 'copied', path: written, record };
    }

    /** The record of media parts with every piece held in the owner's byte tier; undefined past the owner's quota */
    private hold(owner: string, parts: MediaParts, size: number): Record<string, unknown> | undefined {
        const record: Record<string, unknown> = { type: parts.type, codec: parts.codec, size };
        if (parts.duration !== undefined) record['duration'] = parts.duration;
        if (parts.width !== undefined) record['width'] = parts.width;
        if (parts.height !== undefined) record['height'] = parts.height;
        if (parts.init !== undefined) {
            const init = this.tier.hold(owner, parts.init);
            if (init === undefined) return undefined;
            record['init'] = init;
        }
        const segments: Record<string, unknown> = {};
        for (const [index, segment] of parts.segments.entries()) {
            const bytes = this.tier.hold(owner, segment.bytes);
            if (bytes === undefined) return undefined;
            segments[segmentKey(index)] = { at: segment.at, bytes };
        }
        record['segments'] = segments;
        return record;
    }

    /**
     * Writes a record at a place through the instance's guards and shared datasets, appended when a list is there; the
     * list is read and written in one step. The path it landed at, or undefined when refused
     */
    private async write(place: MediaPlace, record: Record<string, unknown>): Promise<string | undefined> {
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
