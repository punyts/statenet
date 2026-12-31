import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { HttpCall, HttpTransport } from '@punyts/stateui-app/core';
import { transportHandler } from './sdkHandler.js';

/** A transport that keeps each call and answers it from `answer` */
function recording(answer: (call: HttpCall) => { status: number; body: string; headers?: Record<string, string> }) {
    const calls: HttpCall[] = [];
    const transport: HttpTransport = {
        async send(call) {
            calls.push(call);
            const { status, body, headers = {} } = answer(call);
            const bytes = Buffer.from(body);
            return { status, contentType: headers['content-type'] ?? '', body: '', headers, chunks: (async function* () { yield bytes; })() };
        }
    };
    return { calls, transport };
}

const client = (transport: HttpTransport): S3Client =>
    new S3Client({ region: 'us-east-2', credentials: { accessKeyId: 'AKIDTEST', secretAccessKey: 'secret' }, requestHandler: transportHandler(transport), maxAttempts: 1 });

describe('transportHandler', () => {
    it('should send the SDK\'s signed request through the transport, streamed, and give its answer back as a stream', async () => {
        // Arrange
        const { calls, transport } = recording(() => ({ status: 200, body: 'hello', headers: { 'content-type': 'text/plain', etag: '"e1"' } }));

        // Act
        const answer = await client(transport).send(new GetObjectCommand({ Bucket: 'bucket', Key: 'a b/c.txt' }));
        const text = await answer.Body?.transformToString();

        // Assert
        expect(text).toBe('hello');
        expect(answer.ETag).toBe('"e1"');
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ method: 'GET', url: 'https://bucket.s3.us-east-2.amazonaws.com/a%20b/c.txt?x-id=GetObject', stream: true });
        expect(calls[0]?.headers?.['authorization']).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDTEST\//);
    });

    it('should send a body as bytes and read an error answer as the SDK\'s error', async () => {
        // Arrange
        const { calls, transport } = recording(() => ({ status: 403, body: '<Error><Code>AccessDenied</Code><Message>No</Message></Error>', headers: { 'content-type': 'application/xml' } }));

        // Act
        const put = client(transport).send(new PutObjectCommand({ Bucket: 'bucket', Key: 'k', Body: 'bytes' }));

        // Assert
        await expect(put).rejects.toMatchObject({ name: 'AccessDenied' });
        expect(calls[0]?.method).toBe('PUT');
        expect(Buffer.from(calls[0]?.body as Uint8Array).toString()).toBe('bytes');
    });
});
