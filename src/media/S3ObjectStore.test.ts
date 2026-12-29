import type { S3Client } from '@aws-sdk/client-s3';
import { createS3ObjectStore } from './S3ObjectStore.js';

/** A client that answers each command by its name and records what it was asked */
const fakeClient = (answer: (name: string, input: Record<string, unknown>) => unknown) => {
    const asked: { name: string; input: Record<string, unknown> }[] = [];
    const client = {
        send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
            asked.push({ name: command.constructor.name, input: command.input });
            return answer(command.constructor.name, command.input);
        }
    } as unknown as S3Client;
    return { client, asked };
};

describe('S3 byte objects', () => {
    it('should read a range under the prefix, and answer undefined for a missing key', async () => {
        // Arrange
        const { client, asked } = fakeClient((name, input) => {
            if (input['Key'] === 'm/gone') throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
            return { Body: (async function* () { yield new Uint8Array([1, 2, 3]); })() };
        });
        const objects = createS3ObjectStore({ bucket: 'b', prefix: 'm/', client });

        // Act
        const read = await objects.read('w/o/h', { start: 5, end: 7 });
        const chunks: Uint8Array[] = [];
        for await (const chunk of read!) chunks.push(chunk);
        const missing = await objects.read('gone');

        // Assert
        expect(asked[0]).toEqual({ name: 'GetObjectCommand', input: { Bucket: 'b', Key: 'm/w/o/h', Range: 'bytes=5-7' } });
        expect(chunks).toEqual([new Uint8Array([1, 2, 3])]);
        expect(missing).toBeUndefined();
    });

    it('should list every page without the prefix, and copy and remove under it', async () => {
        // Arrange
        const { client, asked } = fakeClient((name, input) =>
            name !== 'ListObjectsV2Command'
                ? {}
                : input['ContinuationToken'] === undefined
                  ? { Contents: [{ Key: 'm/w/o/a', LastModified: new Date(5) }], IsTruncated: true, NextContinuationToken: 't' }
                  : { Contents: [{ Key: 'm/w/o/b', LastModified: new Date(6) }], IsTruncated: false }
        );
        const objects = createS3ObjectStore({ bucket: 'b', prefix: 'm/', client });

        // Act
        const listed = await objects.list('w/o/');
        await objects.copy('w/o/pending-1-x', 'w/o/h');
        await objects.remove('w/o/pending-1-x');

        // Assert
        expect(listed).toEqual([
            { key: 'w/o/a', writtenAt: 5 },
            { key: 'w/o/b', writtenAt: 6 }
        ]);
        expect(asked.slice(2)).toEqual([
            { name: 'CopyObjectCommand', input: { Bucket: 'b', CopySource: 'b/m/w/o/pending-1-x', Key: 'm/w/o/h' } },
            { name: 'DeleteObjectCommand', input: { Bucket: 'b', Key: 'm/w/o/pending-1-x' } }
        ]);
    });
});
