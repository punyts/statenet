import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { PreconditionFailedError } from '@punyts/state-sync/authority';
import type { ObjectStore } from '@punyts/state-sync/authority';
import { Readable } from 'node:stream';
import { transportHandler } from '../edge/hardip/http/sdkHandler.js';
import { pinnedTransport } from '../edge/hardip/http/transport.js';

/** How long a request to the bucket may take before its answer starts: an upload's part goes out first */
const BUCKET_TIMEOUT_MS = 60_000;

/** How big each part of an upload is (8 MiB): a byte value is at most 100 MiB, so at most 13 parts */
const PART_BYTES = 8 * 1024 * 1024;

/** The bucket's place in the client's region, given as `<bucket>` or `<bucket>/<prefix>` */
export interface S3ObjectStoreOptions {
    readonly bucket: string;
    /** Keys start with it (`magnetic/`), so one bucket can serve several stores */
    readonly prefix?: string;
    readonly region?: string;
    /** A client of its own, for tests */
    readonly client?: S3Client;
}

/**
 * The statenet's record in an S3 bucket (docs/design/statenet-persistence.md): namespaces are small objects moved with
 * conditional puts (`If-Match`, `If-None-Match`), and byte contents (docs/design/statenet-media.md) stream: the credentials
 * are the machine's (its role), objects are private to the bucket and written in parts as they arrive, so no value is
 * held whole in memory; a read of a range asks the bucket for that range only. Its requests go out through the http
 * primitive's pinned transport (`transportHandler`)
 */
export const createS3ObjectStore = (options: S3ObjectStoreOptions): ObjectStore => {
    const client = options.client ?? new S3Client({ ...(options.region !== undefined && { region: options.region }), requestHandler: transportHandler(pinnedTransport(), { timeoutMs: BUCKET_TIMEOUT_MS }) });
    const Bucket = options.bucket;
    const prefix = options.prefix ?? '';
    const missing = (error: unknown): boolean => error instanceof NoSuchKey || (error as { name?: string }).name === 'NoSuchKey';
    return {
        async get(key) {
            try {
                const answer = await client.send(new GetObjectCommand({ Bucket, Key: prefix + key }));
                const bytes = answer.Body === undefined ? new Uint8Array() : await answer.Body.transformToByteArray();
                return { bytes, etag: answer.ETag ?? '' };
            } catch (error) {
                if (missing(error)) return undefined;
                throw error;
            }
        },
        async put(key, bytes, condition) {
            try {
                const answer = await client.send(
                    new PutObjectCommand({
                        Bucket,
                        Key: prefix + key,
                        Body: bytes,
                        ...(condition !== undefined && ('ifMatch' in condition ? { IfMatch: condition.ifMatch } : { IfNoneMatch: condition.ifNoneMatch }))
                    })
                );
                return answer.ETag ?? '';
            } catch (error) {
                const { name, $metadata } = error as { name?: string; $metadata?: { httpStatusCode?: number } };
                // 412: the tag no longer matches; 409: a conditional write raced another
                if (name === 'PreconditionFailed' || $metadata?.httpStatusCode === 412 || $metadata?.httpStatusCode === 409) throw new PreconditionFailedError(key);
                throw error;
            }
        },
        async write(key, content) {
            const upload = new Upload({ client, params: { Bucket, Key: prefix + key, Body: Readable.from(content) }, partSize: PART_BYTES, queueSize: 2 });
            await upload.done();
        },
        async read(key, range) {
            try {
                const answer = await client.send(new GetObjectCommand({ Bucket, Key: prefix + key, ...(range !== undefined && { Range: `bytes=${range.start}-${range.end}` }) }));
                const body = answer.Body as AsyncIterable<Uint8Array> | undefined;
                return body ?? (async function* () {})();
            } catch (error) {
                if (missing(error)) return undefined;
                throw error;
            }
        },
        async copy(from, to) {
            await client.send(new CopyObjectCommand({ Bucket, CopySource: `${Bucket}/${encodeURI(prefix + from)}`, Key: prefix + to }));
        },
        async remove(key) {
            await client.send(new DeleteObjectCommand({ Bucket, Key: prefix + key }));
        },
        async list(listed) {
            const found: { key: string; writtenAt: number }[] = [];
            let token: string | undefined;
            do {
                const page = await client.send(new ListObjectsV2Command({ Bucket, Prefix: prefix + listed, ...(token !== undefined && { ContinuationToken: token }) }));
                for (const each of page.Contents ?? []) {
                    if (each.Key !== undefined) found.push({ key: each.Key.slice(prefix.length), writtenAt: each.LastModified?.getTime() ?? 0 });
                }
                token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
            } while (token !== undefined);
            return found;
        }
    };
};
