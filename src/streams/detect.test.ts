import { describe, it, expect } from 'vitest';
import {
    ALLOWED_STREAM_TYPES,
    detectStreamType,
    detectMagicType,
    detectMediaType,
    GLB_TYPE,
    isAllowedStreamType,
    isImportedTextType,
    MAX_STREAM_NAME_LENGTH,
    normaliseStreamName,
    zipEntryNames
} from './detect.js';

const utf8 = (text: string) => new TextEncoder().encode(text);

/** A minimal ZIP: a local header, central directory entries and the end record */
function zip(...names: string[]): Uint8Array {
    const parts: number[] = [0x50, 0x4b, 0x03, 0x04, ...new Array<number>(26).fill(0)];
    const directoryStart = parts.length;
    for (const name of names) {
        const bytes = [...utf8(name)];
        const header = new Array<number>(46).fill(0);
        header.splice(0, 4, 0x50, 0x4b, 0x01, 0x02);
        header[28] = bytes.length;
        parts.push(...header, ...bytes);
    }
    const directorySize = parts.length - directoryStart;
    const end = new Array<number>(22).fill(0);
    end.splice(0, 4, 0x50, 0x4b, 0x05, 0x06);
    end[10] = names.length;
    end[12] = directorySize;
    end[16] = directoryStart;
    return Uint8Array.from([...parts, ...end]);
}

/** The allowed file types every library keeps, in order: the same literal is in stateui-components' `files.test.ts` */
const SHARED_FILE_TYPES = [
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'text/csv',
    'text/markdown',
    'application/json',
    'model/gltf-binary',
    'audio/mpeg',
    'audio/mp4',
    'audio/ogg',
    'audio/wav',
    'video/mp4',
    'video/webm'
];

/** A GLB: the `glTF` magic, the version and the length in the header (the file's own size unless given), then a JSON chunk */
function glb(options: { version?: number; length?: number } = {}): Uint8Array {
    const json = utf8('{"asset":{"version":"2.0"}}  ');
    const bytes = new Uint8Array(12 + 8 + json.length);
    const view = new DataView(bytes.buffer);
    bytes.set([0x67, 0x6c, 0x54, 0x46]);
    view.setUint32(4, options.version ?? 2, true);
    view.setUint32(8, options.length ?? bytes.length, true);
    view.setUint32(12, json.length, true);
    view.setUint32(16, 0x4e4f534a, true);
    bytes.set(json, 20);
    return bytes;
}

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

describe('detectStreamType', () => {
    it('should recognise the images and the PDF by their magic numbers', () => {
        expect(detectStreamType('a.bin', PNG)).toBe('image/png');
        expect(detectStreamType('a.bin', Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
        expect(detectStreamType('a.bin', utf8('GIF89a....'))).toBe('image/gif');
        expect(detectStreamType('a.bin', utf8('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
        expect(detectStreamType('a.bin', utf8('%PDF-1.7\n'))).toBe('application/pdf');
    });

    it('should ignore the name: a PNG named .txt is a PNG', () => {
        expect(detectStreamType('notes.txt', PNG)).toBe('image/png');
    });

    it('should accept Word and Excel files by ZIP content types and extension', () => {
        expect(detectStreamType('a.docx', zip('[Content_Types].xml', 'word/document.xml'))).toBe(
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        expect(detectStreamType('a.xlsx', zip('[Content_Types].xml'))).toBe(
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
    });

    it('should refuse a ZIP without [Content_Types].xml, with another extension, or cut short', () => {
        expect(detectStreamType('a.docx', zip('word/document.xml'))).toBeUndefined();
        expect(detectStreamType('a.zip', zip('[Content_Types].xml'))).toBeUndefined();
        expect(detectStreamType('a.docx', zip('[Content_Types].xml').subarray(0, 40))).toBeUndefined();
    });

    it('should type text by extension and call other text plain', () => {
        expect(detectStreamType('a.txt', utf8('hello'))).toBe('text/plain');
        expect(detectStreamType('a.csv', utf8('a,b\n1,2'))).toBe('text/csv');
        expect(detectStreamType('a.md', utf8('# Title'))).toBe('text/markdown');
        expect(detectStreamType('a.json', utf8('{"a":1}'))).toBe('application/json');
        expect(detectStreamType('a.log', utf8('line'))).toBe('text/plain');
        expect(detectStreamType('noextension', utf8('line'))).toBe('text/plain');
    });

    it('should refuse JSON that does not parse', () => {
        expect(detectStreamType('a.json', utf8('{nope'))).toBeUndefined();
    });

    it('should refuse HTML and SVG by extension and by content', () => {
        expect(detectStreamType('a.html', utf8('<p>x</p>'))).toBeUndefined();
        expect(detectStreamType('a.svg', utf8('<svg/>'))).toBeUndefined();
        expect(detectStreamType('a.txt', utf8('  <!DOCTYPE html><html></html>'))).toBeUndefined();
        expect(detectStreamType('a.txt', utf8('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeUndefined();
        expect(detectStreamType('a.txt', utf8('<?xml version="1.0"?><a/>'))).toBeUndefined();
    });

    it('should refuse an executable renamed to a text or image name', () => {
        const exe = Uint8Array.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
        expect(detectStreamType('a.txt', exe)).toBeUndefined();
        expect(detectStreamType('a.png', exe)).toBeUndefined();
    });

    it('should refuse text with a NUL byte or invalid UTF-8', () => {
        expect(detectStreamType('a.txt', Uint8Array.from([0x61, 0x00, 0x62]))).toBeUndefined();
        expect(detectStreamType('a.txt', Uint8Array.from([0xc3, 0x28]))).toBeUndefined();
    });
});

describe('GLB detection', () => {
    it('should recognise a GLB 2 whose header length is the file size, whatever its name', () => {
        expect(detectStreamType('chair.glb', glb())).toBe(GLB_TYPE);
        expect(detectStreamType('chair.bin', glb())).toBe(GLB_TYPE);
        expect(GLB_TYPE).toBe('model/gltf-binary');
    });

    it('should take the whole size apart from the head, as an upload passes only the head', () => {
        const file = glb();
        const head = file.subarray(0, 12);

        expect(detectMagicType(head, file.length)).toBe(GLB_TYPE);
        expect(detectMagicType(head)).toBeUndefined();
    });

    it('should refuse a GLB cut below its header length or longer than it', () => {
        const file = glb();

        expect(detectStreamType('a.glb', file.subarray(0, file.length - 1))).toBeUndefined();
        expect(detectStreamType('a.glb', file.subarray(0, 8))).toBeUndefined();
        expect(detectStreamType('a.glb', Uint8Array.from([...file, 0]))).toBeUndefined();
    });

    it('should refuse a wrong version or a wrong length in the header', () => {
        expect(detectStreamType('a.glb', glb({ version: 1 }))).toBeUndefined();
        expect(detectStreamType('a.glb', glb({ length: 0 }))).toBeUndefined();
        expect(detectStreamType('a.glb', glb({ length: 1000 }))).toBeUndefined();
    });

    it('should refuse a .gltf, and HTML, SVG or text named .glb', () => {
        expect(detectStreamType('scene.gltf', utf8('{"asset":{"version":"2.0"},"buffers":[{"uri":"scene.bin"}]}'))).toBeUndefined();
        expect(detectStreamType('a.glb', utf8('<!doctype html><script>1</script>'))).toBeUndefined();
        expect(detectStreamType('a.glb', utf8('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeUndefined();
        expect(detectStreamType('a.glb', utf8('just text'))).toBeUndefined();
        expect(detectStreamType('a.txt', utf8('glTF text that starts like a model'))).toBeUndefined();
    });

    it('should leave the other types as they were', () => {
        expect(detectStreamType('a.png', PNG)).toBe('image/png');
        expect(detectStreamType('a.json', utf8('{"a":1}'))).toBe('application/json');
        expect(detectStreamType('a.svg', utf8('<svg/>'))).toBeUndefined();
        expect(isImportedTextType(GLB_TYPE)).toBe(false);
    });
});

describe('audio and video detection', () => {
    const bytes = (...parts: (string | number[])[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? Array.from(part, (character) => character.charCodeAt(0)) : part)));

    it('should recognise MP3, M4A, MP4, WebM, Ogg and WAV by their containers, whatever their names', () => {
        // Assert
        expect(detectStreamType('song.bin', bytes('ID3', [3, 0, 0, 0, 0, 0, 0]))).toBe('audio/mpeg');
        expect(detectMediaType(bytes([0xff, 0xfb, 0x90, 0x64]))).toBe('audio/mpeg');
        expect(detectMediaType(bytes([0, 0, 0, 0x20], 'ftypM4A ', [0, 0, 0, 0]))).toBe('audio/mp4');
        expect(detectMediaType(bytes([0, 0, 0, 0x18], 'ftypisom', [0, 0, 2, 0]))).toBe('video/mp4');
        expect(detectMediaType(bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84], 'webm'))).toBe('video/webm');
        expect(detectMediaType(bytes('OggS', [0, 2]))).toBe('audio/ogg');
        expect(detectMediaType(bytes('RIFF', [0x24, 0, 0, 0], 'WAVEfmt '))).toBe('audio/wav');
    });

    it('should refuse QuickTime, Matroska, a reserved MPEG header and text that starts like media', () => {
        // Assert
        expect(detectMediaType(bytes([0, 0, 0, 0x14], 'ftypqt  '))).toBeUndefined();
        expect(detectMediaType(bytes([0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x82, 0x88], 'matroska'))).toBeUndefined();
        expect(detectMediaType(bytes([0xff, 0xe8, 0x90]))).toBeUndefined();
        expect(detectStreamType('notes.txt', utf8('ID3 tags are metadata'))).toBe('text/plain');
        expect(detectStreamType('notes.txt', utf8('abcdftyp is a box'))).toBe('text/plain');
        expect(detectStreamType('notes.txt', utf8('OggS and more'))).toBe('text/plain');
        expect(detectStreamType('a.png', PNG)).toBe('image/png');
    });
});

describe('zipEntryNames', () => {
    it('should list entries and return undefined for non-ZIP bytes', () => {
        expect(zipEntryNames(zip('a', 'b/c'))).toEqual(['a', 'b/c']);
        expect(zipEntryNames(utf8('plain'))).toBeUndefined();
    });
});

describe('normaliseStreamName', () => {
    it('should apply NFC and remove control characters', () => {
        expect(normaliseStreamName('é\u0000x\n.txt')).toBe('éx.txt');
    });

    it('should cut to 255 characters by code point', () => {
        expect(Array.from(normaliseStreamName('😀'.repeat(300))).length).toBe(MAX_STREAM_NAME_LENGTH);
    });

    it('should name an empty result file', () => {
        expect(normaliseStreamName('')).toBe('file');
        expect(normaliseStreamName(' \u0007 ')).toBe('file');
    });
});

describe('allowed types', () => {
    it('should not allow HTML, SVG or octet-stream', () => {
        for (const type of ['text/html', 'image/svg+xml', 'application/octet-stream']) expect(isAllowedStreamType(type)).toBe(false);
        expect(ALLOWED_STREAM_TYPES).toHaveLength(18);
    });

    it('should be the one list the components library keeps too', () => {
        // `@punyts/stateui-components` exports no file-type list and the server's domain cannot import it, so both
        // libraries pin their list to this literal (its `files.test.ts` has the same one)
        expect(ALLOWED_STREAM_TYPES).toEqual(SHARED_FILE_TYPES);
    });

});

describe('isImportedTextType', () => {
    it('should accept the four text types only', () => {
        for (const type of ['text/plain', 'text/csv', 'text/markdown', 'application/json']) expect(isImportedTextType(type)).toBe(true);
        for (const type of ['image/png', 'application/pdf']) expect(isImportedTextType(type)).toBe(false);
    });
});
