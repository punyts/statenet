import { describe, expect, it, vi } from 'vitest';
import { base64Url, fillPieces, mediaPathUrl, mediaPieces, mediaReadCode, pathsSource, segmentOrder, windowPieces } from './mediaWindow.js';
import type { FileFetch } from './mediaWindow.js';

const ref = (hash: string, size: number) => ({ '@bytes': hash, size });
const RECORD = {
    type: 'video/webm',
    codec: 'vp8',
    size: 13,
    init: ref('aa', 3),
    segments: { s10: { at: 10, bytes: ref('cc', 4) }, s0: { at: 0, bytes: 'AQI' }, s2: { at: 2, bytes: ref('bb', 4) } }
};

describe('the live view page filling media windows', () => {
    it('should give the pieces of a record in the joined order with their offsets', () => {
        // Arrange
        const record = RECORD;

        // Act
        const pieces = mediaPieces(record);

        // Assert
        expect(pieces).toEqual([
            { key: 'init', offset: 0, size: 3, referenced: true, hash: 'aa' },
            { key: 's0', offset: 3, size: 2, referenced: false },
            { key: 's2', offset: 5, size: 4, referenced: true, hash: 'bb' },
            { key: 's10', offset: 9, size: 4, referenced: true, hash: 'cc' }
        ]);
    });

    it('should refuse a value that is not a media record', () => {
        // Arrange
        const values = [undefined, 'text', { type: 'video/webm' }, { type: 'video/webm', segments: { s0: { bytes: 3 } } }];

        // Act
        const pieces = values.map((value) => mediaPieces(value));

        // Assert
        expect(pieces).toEqual([undefined, undefined, undefined, undefined]);
    });

    it('should order segment keys by number and skip other keys', () => {
        // Arrange
        const segments = { s10: 1, s2: 1, s0: 1, x: 1, s01: 1 };

        // Act
        const keys = segmentOrder(segments);

        // Assert
        expect(keys).toEqual(['s0', 's2', 's10']);
    });

    it('should take the referenced segments of a window and init', () => {
        // Arrange
        const pieces = mediaPieces(RECORD) ?? [];

        // Act
        const wanted = windowPieces(pieces, 's1', 4);

        // Assert
        expect(wanted.map((piece) => piece.key)).toEqual(['init', 's2']);
    });

    it('should fetch one byte range and write each piece as base64url text', async () => {
        // Arrange
        const pieces = windowPieces(mediaPieces(RECORD) ?? [], 's0', 11);
        const fetcher = vi.fn<FileFetch>(async () => new Response(new Uint8Array([1, 2, 3, 0, 0, 4, 5, 6, 7, 8, 9, 10, 11]), { status: 200 }));

        // Act
        const outcome = await fillPieces('/paths/app', '$.data.clip', pieces, fetcher);

        // Assert
        expect(fetcher.mock.calls[0]?.[0]).toBe('/paths/app/data/clip');
        expect(fetcher.mock.calls[0]?.[1].headers).toEqual({ range: 'bytes=0-12' });
        expect(outcome).toEqual({
            ok: true,
            writes: [
                { path: '$.data.clip.init', value: base64Url(new Uint8Array([1, 2, 3])) },
                { path: '$.data.clip.segments.s2.bytes', value: base64Url(new Uint8Array([4, 5, 6, 7])) },
                { path: '$.data.clip.segments.s10.bytes', value: base64Url(new Uint8Array([8, 9, 10, 11])) }
            ]
        });
    });

    it('should slice a partial answer from the start of its range', async () => {
        // Arrange
        const pieces = windowPieces(mediaPieces(RECORD) ?? [], 's2', 1).filter((piece) => piece.key === 's2');
        const fetcher = vi.fn<FileFetch>(async () => new Response(new Uint8Array([4, 5, 6, 7]), { status: 206 }));

        // Act
        const outcome = await fillPieces('/paths/app', '$.data.clip', pieces, fetcher);

        // Assert
        expect(fetcher.mock.calls[0]?.[1].headers).toEqual({ range: 'bytes=5-8' });
        expect(outcome).toEqual({ ok: true, writes: [{ path: '$.data.clip.segments.s2.bytes', value: base64Url(new Uint8Array([4, 5, 6, 7])) }] });
    });

    it('should answer a refused or failed fetch with its code', async () => {
        // Arrange
        const pieces = windowPieces(mediaPieces(RECORD) ?? [], 's0', 1);
        const refused = vi.fn<FileFetch>(async () => new Response(null, { status: 403 }));
        const broken = vi.fn<FileFetch>(async () => {
            throw new TypeError('down');
        });
        const short = vi.fn<FileFetch>(async () => new Response(new Uint8Array([1]), { status: 200 }));

        // Act
        const outcomes = await Promise.all([refused, broken, short].map((fetcher) => fillPieces('/paths/app', '$.data.clip', pieces, fetcher)));

        // Assert
        expect(outcomes.map((outcome) => (outcome.ok ? 'ok' : outcome.code))).toEqual(['unauthorized', 'offline', 'internal']);
    });

    it('should name the paths source, record URLs and read codes', () => {
        // Arrange
        const page = 'https://example.test/apps/x';

        // Act
        const source = pathsSource('/paths/app/', 'g1', page);
        const none = pathsSource('', undefined, page);
        const url = mediaPathUrl('/paths/app/', '$.data.clip');
        const codes = [404, 401, 403, 500].map(mediaReadCode);

        // Assert
        expect(source).toEqual({ url: 'https://example.test/paths/app', grant: 'g1' });
        expect(none).toBeUndefined();
        expect(url).toBe('/paths/app/data/clip');
        expect(codes).toEqual(['not_found', 'unauthorized', 'unauthorized', 'internal']);
    });
});
