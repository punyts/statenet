import { isDeepStrictEqual } from 'node:util';
import { BYTE_VALUE_MIN, encodeBase64Url } from '@punyts/state-sync';
import { hashBytes } from '@punyts/state-sync/authority';
import { detectMedia, MAX_MEDIA_BYTES, readPictureSize, segmentKey, splitOrder, VERSION_KEY } from '@punyts/stateui-app/core';
import type { MediaParts } from '@punyts/stateui-app/core';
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
    if (bytes.byteLength > MAX_MEDIA_BYTES) return { kind: 'too-large' };
    if (bytes.byteLength === 0) return { kind: 'unsupported-type' };
    const detected = detectMedia(bytes)?.type;
    let parts: MediaParts;
    if (type === 'model') {
        if (detected !== GLB_TYPE) return { kind: 'unsupported-type' };
        parts = splitOrder(bytes, GLB_TYPE);
    } else if (type === 'texture') {
        const size = readPictureSize(bytes);
        if (detected === undefined || !TEXTURE_TYPES.includes(detected) || size === undefined) return { kind: 'unsupported-type' };
        parts = { ...splitOrder(bytes, detected), width: size.width, height: size.height };
    } else parts = splitOrder(bytes, detected ?? OCTET_STREAM);
    // the record as it is stored: a segment past the byte threshold by its reference, a smaller one as its text
    const stored = recordOf(parts, bytes.byteLength, (segment) => (segment.byteLength > BYTE_VALUE_MIN ? { '@bytes': hashBytes(segment), size: segment.byteLength } : encodeBase64Url(segment)));
    const current = await services.parts.findByName('assets', name);
    if (current !== undefined && sameAsset(current.body, { type, ...definedFields(header), file: stored })) return { kind: 'unchanged', asset: { type, ...definedFields(header), file: stored } };
    await services.bytes.refreshLimit();
    // the file's text goes in writes of at most INLINE_FILE_BYTES of new segments each, so every write stays well under
    // a sync message's 16 MiB: each step is the record of the file so far, naming the segments earlier steps wrote by
    // reference (the authority lets a write name bytes its namespace already refers to); the last step is the whole file
    const ref = (segment: Uint8Array): unknown => (segment.byteLength > BYTE_VALUE_MIN ? { '@bytes': hashBytes(segment), size: segment.byteLength } : encodeBase64Url(segment));
    let written: Awaited<ReturnType<typeof services.useCases.writeAssets.execute>> | undefined;
    for (let from = 0, done = 0; from < parts.segments.length; from = done) {
        let sum = 0;
        for (done = from; done < parts.segments.length && (done === from || sum + (parts.segments[done]?.bytes.byteLength ?? 0) <= INLINE_FILE_BYTES); done++) sum += parts.segments[done]?.bytes.byteLength ?? 0;
        const last = parts.segments[done - 1];
        const size = done === parts.segments.length ? bytes.byteLength : (last?.at ?? 0) + (last?.bytes.byteLength ?? 0);
        const step: MediaParts = { ...parts, segments: parts.segments.slice(0, done) };
        const earlier = new Set(parts.segments.slice(0, from).map((segment) => segment.bytes));
        const file = recordOf(step, size, (segment) => (earlier.has(segment) ? ref(segment) : encodeBase64Url(segment)));
        const asset: Record<string, unknown> = { type, ...definedFields(header), file };
        written = await services.useCases.writeAssets.execute({ operations: [{ op: 'set', name, asset: asset as never }] });
        if (written.kind !== 'written') break;
    }
    if (written === undefined) return { kind: 'unsupported-type' };
    if (written.kind === 'written') return { kind: 'written', asset: { type, ...definedFields(header), file: stored } };
    const message = written.kind === 'invalid' ? written.errors.map((error) => error.message).join('; ') : written.error.message;
    // the authority refuses bytes past the owner's limit
    if (message.includes('quota')) return { kind: 'quota' };
    return { kind: 'invalid', message };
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
