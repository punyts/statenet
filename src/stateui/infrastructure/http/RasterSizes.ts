import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { decodeImage, isLossyImage, LOSSY_QUALITY } from '@punyts/stateui-app/core';
import type { BlockCompressor, LossyBlockCodec, RasterImage } from '@punyts/stateui-app/core';

/**
 * The widths an image is served at (docs/design/packs.md, "Images": sizes are derived by the edge when an image is
 * served, not stored as copies). A width outside this list is refused, so the cache holds few sizes of an image
 */
export const WIDTH_STEPS: readonly number[] = [160, 320, 480, 640, 960, 1280, 1920, 2560, 3840];

/** The bytes of derived sizes kept in memory, newest use last */
const CACHE_BYTES = 64 * 1024 * 1024;

interface WebpCodec {
    decode(bytes: Uint8Array): Promise<{ data: Uint8ClampedArray; width: number; height: number }>;
    encode(pixels: Uint8ClampedArray, width: number, height: number, options: { quality?: number; lossless?: number }): Promise<Uint8Array>;
}

let webp: Promise<WebpCodec> | undefined;

/** The WebP codec (WebAssembly, `@jsquash/webp`), loaded on first use */
const webpCodec = (): Promise<WebpCodec> =>
    (webp ??= (async () => {
        // the codec returns ImageData, which Node has no class for
        (globalThis as { ImageData?: unknown }).ImageData ??= class ImageData {
            constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
        };
        const root = createRequire(import.meta.url).resolve('@jsquash/webp/package.json').replace(/package\.json$/, '');
        const load = async (file: string) => WebAssembly.compile(await readFile(`${root}${file}`));
        const decoder = (await import(pathToFileURL(`${root}decode.js`).href)) as { init(module: WebAssembly.Module): Promise<void>; default(bytes: ArrayBuffer): Promise<{ data: Uint8ClampedArray; width: number; height: number }> };
        const encoder = (await import(pathToFileURL(`${root}encode.js`).href)) as { init(module: WebAssembly.Module): Promise<void>; default(data: unknown, options: object): Promise<ArrayBuffer> };
        await decoder.init(await load('codec/dec/webp_dec.wasm'));
        await encoder.init(await load('codec/enc/webp_enc.wasm'));
        const ImageDataOf = (globalThis as unknown as { ImageData: new (data: Uint8ClampedArray, width: number, height: number) => unknown }).ImageData;
        return {
            decode: async (bytes) => decoder.default(bytes.slice().buffer),
            encode: async (pixels, width, height, options) => new Uint8Array(await encoder.default(new ImageDataOf(pixels, width, height), options))
        };
    })());

/** The block compressor of the edge: deflate through node's zlib, lossy blocks through the WebP codec */
const compressor = async (): Promise<BlockCompressor> => {
    const codec = await webpCodec();
    const lossy: LossyBlockCodec = {
        encode: async (pixels, width, height, quality) => codec.encode(pixels, width, height, { quality: Math.round(quality * 100) }),
        decode: async (bytes, width, height) => {
            const decoded = await codec.decode(bytes);
            if (decoded.width !== width || decoded.height !== height) throw new Error('A lossy block is not the size of its place');
            return decoded.data;
        }
    };
    return {
        deflate: async (bytes) => new Uint8Array(deflateSync(bytes)),
        inflate: async (bytes, maxBytes) => new Uint8Array(inflateSync(bytes, { maxOutputLength: maxBytes })),
        lossy
    };
};

/** RGBA pixels scaled down to `width` by `height`, each pixel the mean of the source pixels it covers */
export const scaleDown = (pixels: Uint8ClampedArray, from: { width: number; height: number }, width: number, height: number): Uint8ClampedArray => {
    const out = new Uint8ClampedArray(width * height * 4);
    const sx = from.width / width;
    const sy = from.height / height;
    for (let y = 0; y < height; y++) {
        const y0 = Math.floor(y * sy);
        const y1 = Math.max(y0 + 1, Math.min(from.height, Math.floor((y + 1) * sy)));
        for (let x = 0; x < width; x++) {
            const x0 = Math.floor(x * sx);
            const x1 = Math.max(x0 + 1, Math.min(from.width, Math.floor((x + 1) * sx)));
            let r = 0;
            let g = 0;
            let b = 0;
            let a = 0;
            for (let yy = y0; yy < y1; yy++) {
                for (let xx = x0; xx < x1; xx++) {
                    const at = (yy * from.width + xx) * 4;
                    const alpha = pixels[at + 3] as number;
                    // colours are weighed by their alpha, so a clear pixel lends no colour to its neighbours
                    r += (pixels[at] as number) * alpha;
                    g += (pixels[at + 1] as number) * alpha;
                    b += (pixels[at + 2] as number) * alpha;
                    a += alpha;
                }
            }
            const count = (y1 - y0) * (x1 - x0);
            const at = (y * width + x) * 4;
            out[at] = a === 0 ? 0 : r / a;
            out[at + 1] = a === 0 ? 0 : g / a;
            out[at + 2] = a === 0 ? 0 : b / a;
            out[at + 3] = a / count;
        }
    }
    return out;
};

/** The width an image is served at: the step asked for (or the image's own width), never wider than the image */
/** How many pictures are rendered at once */
const RENDERS = 2;

export const servedWidth = (image: Pick<RasterImage, 'width'>, asked: number | undefined): number => Math.min(image.width, asked ?? image.width);

/**
 * Sizes of raster images, derived when served: the blocks decoded, scaled down to a width step and encoded as one WebP
 * picture, lossy for a lossy image and lossless otherwise. The newest sizes are kept in memory by the image's tag.
 * Renders are bounded: at most `RENDERS` at once (a decoded image can be 64 MB), the rest wait, and readers of the same
 * size at once share one render
 */
export class RasterSizes {
    private readonly cache = new Map<string, Uint8Array>();
    private readonly rendering = new Map<string, Promise<Uint8Array>>();
    private readonly waiting: (() => void)[] = [];
    private running = 0;
    private cached = 0;

    constructor(private readonly maxBytes = CACHE_BYTES, private readonly renders = RENDERS) {}

    /** The WebP picture of an image (its blocks as text) at a width, by the image's tag */
    async picture(image: RasterImage, tag: string, width: number): Promise<Uint8Array> {
        const key = `${tag}:${width}`;
        const kept = this.cache.get(key);
        if (kept !== undefined) {
            this.cache.delete(key);
            this.cache.set(key, kept);
            return kept;
        }
        const shared = this.rendering.get(key);
        if (shared !== undefined) return shared;
        const render = this.bounded(() => this.render(image, key, width)).finally(() => this.rendering.delete(key));
        this.rendering.set(key, render);
        return render;
    }

    private async bounded<T>(run: () => Promise<T>): Promise<T> {
        if (this.running >= this.renders) await new Promise<void>((resolve) => this.waiting.push(resolve));
        this.running++;
        try {
            return await run();
        } finally {
            this.running--;
            this.waiting.shift()?.();
        }
    }

    private async render(image: RasterImage, key: string, width: number): Promise<Uint8Array> {
        const codec = await compressor();
        const pixels = await decodeImage(image, codec, '$', { onBlockError: () => undefined });
        const height = Math.max(1, Math.round((image.height * width) / image.width));
        const scaled = width === image.width ? pixels : scaleDown(pixels, image, width, height);
        const lossy = isLossyImage(image);
        const picture = await (await webpCodec()).encode(scaled, width, height, lossy ? { quality: Math.round(LOSSY_QUALITY * 100) } : { lossless: 1 });
        this.keep(key, picture);
        return picture;
    }

    private keep(key: string, picture: Uint8Array): void {
        if (picture.byteLength > this.maxBytes) return;
        this.cache.set(key, picture);
        this.cached += picture.byteLength;
        for (const [old, bytes] of this.cache) {
            if (this.cached <= this.maxBytes) break;
            this.cache.delete(old);
            this.cached -= bytes.byteLength;
        }
    }
}
