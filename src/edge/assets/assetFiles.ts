import { isDeepStrictEqual } from 'node:util';
import { BYTE_VALUE_MIN, encodeBase64Url } from '@punyts/state-sync';
import { hashBytes } from '@punyts/state-sync/authority';
import { detectMedia, MAX_MEDIA_BYTES, readPictureSize, segmentKey, splitOrder, VERSION_KEY } from '@punyts/stateui-app/core';
import type { MediaParts } from '@punyts/stateui-app/core';
import { PartsUnavailableError } from '../../stateui/application/ports/UiPartRepository.js';
import type { StateUiServices } from '../../stateui/index.js';

/** The asset types a file is uploaded to: a GLB model, a PNG or JPEG texture, or an original file kept as sent */
export const FILE_ASSET_TYPES = ['model', 'texture', 'source'] as const;
export type FileAssetType = (typeof FILE_ASSET_TYPES)[number];

/** The file type of a model asset, and the types a texture takes */
const GLB_TYPE = 'model/gltf-binary';
const TEXTURE_TYPES: readonly string[] = ['image/png', 'image/jpeg'];
/** The type of a source file whose magic number names nothing */
const OCTET_STREAM = 'application/octet-stream';

/** The largest file written as text in the asset write: its base64 stays well under a sync message's 16 MiB */
const INLINE_FILE_BYTES = 8 * 1024 * 1024;

/** The header fields an asset file takes beside its bytes; `WriteAssets` checks their shapes */
export const FILE_ASSET_FIELDS = ['title', 'summary', 'taxonomy', 'tags', 'purposes', 'textures', 'bounds', 'clips', 'colliders', 'source', 'path', 'format'] as const;
export type FileAssetHeader = Partial<Record<(typeof FILE_ASSET_FIELDS)[number], unknown>>;

export type FileAssetAnswer =
    | { readonly kind: 'written' | 'unchanged'; readonly asset: Readonly<Record<string, unknown>> }
    | { readonly kind: 'too-large' | 'unsupported-type' | 'quota' }
    | { readonly kind: 'invalid'; readonly message: string };

/** The fields of a header that are not asset file fields, to refuse */
export function unknownHeaderFields(header: Record<string, unknown>): string[] {
    return Object.keys(header).filter((key) => !(FILE_ASSET_FIELDS as readonly string[]).includes(key));
}

/**
 * Writes a file as an asset of the workspace (docs/design/magnetic-market.md, "Asset upload"): checked by magic number
 * (a model is a GLB 2, a texture a PNG or JPEG with its size read; a source takes any bytes), split as sent into 1 MiB
 * order segments, and the asset written through `WriteAssets` with `file` the media record of their text, so every
 * check an asset write has applies and the workspace's authority holds each segment in the owner's byte tier. An asset
 * already holding the same file and fields is not written again. What is held stays in the tier's memory until the
 * caller flushes it (`flushAssetBytes`), so a batch is stored together. Past the owner's limit nothing is written:
 * `quota`
 */
export async function writeFileAsset(services: StateUiServices, name: string, type: FileAssetType, bytes: Uint8Array, header: FileAssetHeader): Promise<FileAssetAnswer> {
    return (await writeFileAssets(services, [{ name, type, bytes, header }]))[0] as FileAssetAnswer;
}

/** One file to write as an asset */
export interface AssetFile {
    readonly name: string;
    readonly type: FileAssetType;
    readonly bytes: Uint8Array;
    readonly header: FileAssetHeader;
}

/** A file checked and split, with the asset as it is stored */
interface SplitFile {
    readonly index: number;
    readonly file: AssetFile;
    readonly parts: MediaParts;
    readonly asset: Record<string, unknown>;
}

/**
 * Writes several files as assets, each as `writeFileAsset` writes one, answering each in the order given. The files that
 * changed are written together, as many to one write (`WriteAssets`, one save of the parts) as fit in
 * `INLINE_FILE_BYTES` of text; a larger file is written alone, in steps. A write that fails answers for all its files
 */
export async function writeFileAssets(services: StateUiServices, files: readonly AssetFile[]): Promise<FileAssetAnswer[]> {
    const answers: FileAssetAnswer[] = [];
    const changed: SplitFile[] = [];
    for (const [index, file] of files.entries()) {
        const checked = splitFile(file);
        if ('refused' in checked) {
            answers.push(checked.refused);
            continue;
        }
        const split = checked.parts;
        const asset = { type: file.type, ...definedFields(file.header), file: recordOf(split, file.bytes.byteLength, ref) };
        const current = await services.parts.findByName('assets', file.name);
        answers.push({ kind: current !== undefined && sameAsset(current.body, asset) ? 'unchanged' : 'written', asset });
        if (answers[index]?.kind === 'written') changed.push({ index, file, parts: split, asset });
    }
    if (changed.length === 0) return answers;
    await services.bytes.refreshLimit();
    const fail = (group: readonly SplitFile[], answer: FileAssetAnswer): void => {
        for (const { index } of group) answers[index] = answer;
    };
    let group: SplitFile[] = [];
    let sum = 0;
    const flush = async (): Promise<void> => {
        if (group.length === 0) return;
        const pending = group;
        group = [];
        sum = 0;
        const write = (files: readonly SplitFile[]) => services.useCases.writeAssets.execute({ operations: files.map(({ file, parts }) => ({ op: 'set' as const, name: file.name, asset: { type: file.type, ...definedFields(file.header), file: recordOf(parts, file.bytes.byteLength, encodeBase64Url) } as never })) });
        const written = await write(pending).catch((error: unknown) => {
            // a batch the authority refused (a quota) says not why: each file alone does
            if (pending.length > 1 && error instanceof PartsUnavailableError) return undefined;
            throw error;
        });
        if (written === undefined || (written.kind !== 'written' && pending.length > 1)) {
            for (const each of pending) {
                const alone = await write([each]);
                if (alone.kind !== 'written') fail([each], failure(alone));
            }
        } else if (written.kind !== 'written') fail(pending, failure(written));
    };
    for (const each of changed) {
        if (each.file.bytes.byteLength > INLINE_FILE_BYTES) {
            const answer = await writeInSteps(services, each);
            if (answer !== undefined) answers[each.index] = answer;
            continue;
        }
        if (sum + each.file.bytes.byteLength > INLINE_FILE_BYTES || group.length >= MAX_FILES_PER_WRITE) await flush();
        group.push(each);
        sum += each.file.bytes.byteLength;
    }
    await flush();
    return answers;
}

/** The most files one write takes: a write of assets takes at most 50 operations */
const MAX_FILES_PER_WRITE = 50;

/** A segment past the byte threshold by its reference, a smaller one as its text */
const ref = (segment: Uint8Array): unknown => (segment.byteLength > BYTE_VALUE_MIN ? { '@bytes': hashBytes(segment), size: segment.byteLength } : encodeBase64Url(segment));

/** A file checked by its magic number and split into its order segments, or why it is refused */
function splitFile(file: AssetFile): { readonly parts: MediaParts } | { readonly refused: FileAssetAnswer } {
    const { bytes, type } = file;
    if (bytes.byteLength > MAX_MEDIA_BYTES) return { refused: { kind: 'too-large' } };
    if (bytes.byteLength === 0) return { refused: { kind: 'unsupported-type' } };
    const detected = detectMedia(bytes)?.type;
    if (type === 'model') return detected === GLB_TYPE ? { parts: splitOrder(bytes, GLB_TYPE) } : { refused: { kind: 'unsupported-type' } };
    if (type === 'texture') {
        const size = readPictureSize(bytes);
        if (detected === undefined || !TEXTURE_TYPES.includes(detected) || size === undefined) return { refused: { kind: 'unsupported-type' } };
        return { parts: { ...splitOrder(bytes, detected), width: size.width, height: size.height } };
    }
    return { parts: splitOrder(bytes, detected ?? OCTET_STREAM) };
}

/**
 * Writes a large file's text in writes of at most INLINE_FILE_BYTES of new segments each, so every write stays well
 * under a sync message's 16 MiB: each step is the record of the file so far, naming the segments earlier steps wrote by
 * reference (the authority lets a write name bytes its namespace already refers to); the last step is the whole file.
 * Undefined when every step landed
 */
async function writeInSteps(services: StateUiServices, split: SplitFile): Promise<FileAssetAnswer | undefined> {
    const { file, parts } = split;
    for (let from = 0, done = 0; from < parts.segments.length; from = done) {
        let sum = 0;
        for (done = from; done < parts.segments.length && (done === from || sum + (parts.segments[done]?.bytes.byteLength ?? 0) <= INLINE_FILE_BYTES); done++) sum += parts.segments[done]?.bytes.byteLength ?? 0;
        const last = parts.segments[done - 1];
        const size = done === parts.segments.length ? file.bytes.byteLength : (last?.at ?? 0) + (last?.bytes.byteLength ?? 0);
        const step: MediaParts = { ...parts, segments: parts.segments.slice(0, done) };
        const earlier = new Set(parts.segments.slice(0, from).map((segment) => segment.bytes));
        const record = recordOf(step, size, (segment) => (earlier.has(segment) ? ref(segment) : encodeBase64Url(segment)));
        const written = await services.useCases.writeAssets.execute({ operations: [{ op: 'set', name: file.name, asset: { type: file.type, ...definedFields(file.header), file: record } as never }] });
        if (written.kind !== 'written') return failure(written);
    }
    return undefined;
}

/** The answer for a write of assets that failed: the authority refuses bytes past the owner's limit */
function failure(written: Exclude<Awaited<ReturnType<StateUiServices['useCases']['writeAssets']['execute']>>, { kind: 'written' }>): FileAssetAnswer {
    const message = written.kind === 'invalid' ? written.errors.map((error) => error.message).join('; ') : written.error.message;
    return message.includes('quota') ? { kind: 'quota' } : { kind: 'invalid', message };
}

/** Stores the bytes the workspace's tier holds in memory, and tells the collection to sweep what nothing references */
export async function flushAssetBytes(services: StateUiServices): Promise<void> {
    await services.bytes.tier.flush(services.bytes.owner);
    services.byteCollection.schedule();
}

/** A media record of order segments: its type, size, picture size and each segment's reference at its offset */
function recordOf(parts: MediaParts, size: number, refOf: (bytes: Uint8Array) => unknown): Record<string, unknown> {
    const segments: Record<string, unknown> = {};
    for (const [index, segment] of parts.segments.entries()) segments[segmentKey(index)] = { at: segment.at, bytes: refOf(segment.bytes) };
    return {
        type: parts.type,
        codec: parts.codec,
        size,
        ...(parts.width !== undefined && { width: parts.width }),
        ...(parts.height !== undefined && { height: parts.height }),
        segments
    };
}

/** The header's fields that have a value */
function definedFields(header: FileAssetHeader): Record<string, unknown> {
    return Object.fromEntries(Object.entries(header).filter(([, value]) => value !== undefined));
}

/** Whether a stored asset body is the asset, its release stamp aside */
function sameAsset(body: unknown, asset: Record<string, unknown>): boolean {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
    const { [VERSION_KEY]: _version, ...rest } = body as Record<string, unknown>;
    return isDeepStrictEqual(rest, asset);
}
