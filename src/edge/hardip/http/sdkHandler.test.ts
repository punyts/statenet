import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { HttpCall, HttpTransport } from '@punyts/stateui-app/core';
import { transportFetch } from './fetch.js';
import { transportHandler } from './sdkHandler.js';

/** A transport whose streamed answer sends one chunk, then nothing until the source is closed; `closed` says when it was */
function stalling() {
    const state = { closed: false };
    const transport: HttpTransport = {
        async send() {
            const chunks: AsyncIterable<Uint8Array> = {
                [Symbol.asyncIterator]() {
                    let sent = false;
                    return {
                        next: () => (sent ? new Promise<IteratorResult<Uint8Array>>(() => undefined) : ((sent = true), Promise.resolve({ done: false, value: Buffer.from('he') }))),
                        return: async () => {
                            state.closed = true;
                            return { done: true, value: undefined };
                        }
                    };
                }
            };
            return { status: 200, contentType: 'text/plain', body: '', headers: { 'content-type': 'text/plain' }, chunks };
        }
    };
    return { state, transport };
}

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

    it('should fail a streamed body that sends nothing for its idle time, and close the source', async () => {
        // Arrange
        const { state, transport } = stalling();
        const handler = transportHandler(transport, { idleMs: 30 });

        // Act
        const { response } = await handler.handle({ method: 'GET', protocol: 'https:', hostname: 'bucket.example.com', path: '/k', headers: {} });
        const read = (async () => {
            for await (const chunk of response.body) void chunk;
        })();

        // Assert
        await expect(read).rejects.toMatchObject({ code: 'SUI-HTTP-TIMEOUT' });
        expect(state.closed).toBe(true);
    });
});

describe('transportFetch', () => {
    it('should fail a streamed answer that sends nothing for its idle time, and close the source', async () => {
        // Arrange
        const { state, transport } = stalling();
        const fetchOn = transportFetch(transport, { idleMs: 30 });

        // Act
        const response = await fetchOn('https://api.example.com/v1/messages', { method: 'POST', body: '{}' });
        const read = response.text();

        // Assert
        await expect(read).rejects.toMatchObject({ code: 'SUI-HTTP-TIMEOUT' });
        expect(state.closed).toBe(true);
    });
});
