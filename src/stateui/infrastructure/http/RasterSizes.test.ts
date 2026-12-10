import { deflateSync, inflateSync } from 'node:zlib';
import { encodeImage } from '@punyts/stateui-app/core';
import type { BlockCompressor } from '@punyts/stateui-app/core';
import { RasterSizes, scaleDown, servedWidth } from './RasterSizes.js';

const lossless: BlockCompressor = {
    deflate: async (bytes) => new Uint8Array(deflateSync(bytes)),
    inflate: async (bytes, maxBytes) => new Uint8Array(inflateSync(bytes, { maxOutputLength: maxBytes }))
};

/** RGBA pixels of a width and height: the left half red, the right half blue, opaque */
const halves = (width: number, height: number): Uint8ClampedArray => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const at = (y * width + x) * 4;
            pixels.set(x < width / 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], at);
        }
    }
    return pixels;
};

/** The width and height of a lossless or lossy WebP picture, from its VP8L or VP8 header */
const webpSize = (bytes: Uint8Array): { width: number; height: number } => {
    const chunk = String.fromCharCode(...bytes.subarray(12, 16));
    if (chunk === 'VP8L') {
        const bits = bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24);
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    return { width: (bytes[26]! | (bytes[27]! << 8)) & 0x3fff, height: (bytes[28]! | (bytes[29]! << 8)) & 0x3fff };
};

describe('RasterSizes', () => {
    it('should scale pixels down by the mean of the pixels each covers', () => {
        // Arrange
        const pixels = halves(4, 2);

        // Act
        const scaled = scaleDown(pixels, { width: 4, height: 2 }, 2, 1);

        // Assert
        expect([...scaled]).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
    });

    it('should serve an image at a width step, never wider than the image', () => {
        // Act
        const widths = [servedWidth({ width: 1000 }, 640), servedWidth({ width: 300 }, 640), servedWidth({ width: 300 }, undefined)];

        // Assert
        expect(widths).toEqual([640, 300, 300]);
    });

    it('should make a lossless image one WebP picture at the width asked for, and keep it', async () => {
        // Arrange
        const image = await encodeImage(halves(400, 200), 400, 200, lossless, { block: 64 });
        const sizes = new RasterSizes();

        // Act
        const picture = await sizes.picture(image, 'tag', 160);
        const again = await sizes.picture(image, 'tag', 160);

        // Assert
        expect(String.fromCharCode(...picture.subarray(0, 4), ...picture.subarray(8, 12))).toBe('RIFFWEBP');
        expect(webpSize(picture)).toEqual({ width: 160, height: 80 });
        expect(again).toBe(picture);
    });
    it('should share one render among readers of the same size at once, and render one at a time when bounded so', async () => {
        // Arrange
        const image = await encodeImage(halves(400, 200), 400, 200, lossless, { block: 64 });
        const sizes = new RasterSizes(undefined, 1);

        // Act
        const [a, b, c] = await Promise.all([sizes.picture(image, 'tag', 160), sizes.picture(image, 'tag', 160), sizes.picture(image, 'tag', 320)]);

        // Assert
        expect(b).toBe(a);
        expect(webpSize(c)).toEqual({ width: 320, height: 160 });
    });
});
