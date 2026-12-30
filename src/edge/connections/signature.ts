import { createHmac, timingSafeEqual } from 'node:crypto';
import type { HookCheck, SignatureCheck } from '../stores/connections.js';

/** An inbound request as a check sees it: the raw body, as the sender signed it */
export interface InboundRequest {
    readonly method: string;
    /** The full URL it was posted to, as the sender knows it (the public origin and the hook's path, with its query) */
    readonly url: string;
    /** Header names lower-cased */
    readonly headers: Readonly<Record<string, string>>;
    readonly body: Buffer;
}

/** The seconds a timestamped signature may be from now, either way, when its scheme names none */
export const DEFAULT_WINDOW_SECONDS = 300;

/** Two texts compared in constant time */
function same(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
}

/** A header's `name=value` pairs, in order (a name may come more than once) */
function pairsOf(header: string): Array<readonly [string, string]> {
    return header
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.includes('='))
        .map((part) => {
            const at = part.indexOf('=');
            return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
        });
}

/** The URL followed by the form's params sorted by name, each name then its value: what a URL-and-form signature signs */
export function urlFormText(url: string, body: Buffer): string {
    const params = [...new URLSearchParams(body.toString('utf8'))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return url + params.map(([name, value]) => name + value).join('');
}

/** The signed bytes of a scheme: the body, the URL and sorted form, or the timestamp joined to the body by `base` */
function signedOf(check: SignatureCheck, request: InboundRequest, timestamp: string | undefined): Buffer {
    const signs = check.signs ?? 'body';
    if (signs === 'url-form') return Buffer.from(urlFormText(request.url, request.body), 'utf8');
    if (signs === 'body') return request.body;
    const [before, after] = (check.base ?? '{timestamp}.{body}').split('{body}') as [string, string | undefined];
    return Buffer.concat([Buffer.from(before.replace('{timestamp}', timestamp ?? ''), 'utf8'), request.body, Buffer.from((after ?? '').replace('{timestamp}', timestamp ?? ''), 'utf8')]);
}

/**
 * Whether a request passes a hook's check (P1, providers as data): a token compared in constant time, or a signature
 * scheme: the HMAC of what the scheme signs with the hook's secret, read from its header (any of several signatures
 * passes, for a rotated secret). A timestamped scheme refuses a timestamp outside its window as a replay. Neither the
 * secret nor the body is ever logged
 */
export function passes(check: HookCheck, request: InboundRequest, secret: string | undefined, now: Date = new Date()): boolean {
    if (secret === undefined || check.kind === 'adapter') return false;
    const given = request.headers[check.header.toLowerCase()];
    if (given === undefined || given.trim() === '') return false;
    if (check.kind === 'token') return same(given.trim(), secret);
    let timestamp: string | undefined;
    let signatures: string[];
    if (check.pairs !== undefined) {
        const pairs = pairsOf(given);
        timestamp = pairs.find(([name]) => name === check.pairs?.timestamp)?.[1];
        signatures = pairs.filter(([name]) => name === check.pairs?.signature).map(([, value]) => value);
    } else {
        signatures = given
            .split(',')
            .map((part) => part.trim())
            .filter((part) => check.prefix === undefined || part.startsWith(check.prefix))
            .map((part) => (check.prefix === undefined ? part : part.slice(check.prefix.length)));
    }
    if (check.timestampHeader !== undefined) timestamp = request.headers[check.timestampHeader.toLowerCase()]?.trim();
    const timed = check.pairs !== undefined || check.timestampHeader !== undefined;
    if (timed) {
        if (timestamp === undefined || !/^\d{1,12}$/.test(timestamp)) return false;
        const window = check.window ?? DEFAULT_WINDOW_SECONDS;
        if (Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp)) > window) return false;
    }
    if (signatures.length === 0) return false;
    const digest = createHmac(check.algorithm, secret).update(signedOf(check, request, timestamp)).digest(check.encoding);
    return signatures.some((signature) => same(signature, digest));
}
