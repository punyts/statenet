import type { ToolOutcome } from '../../stateui/index.js';

/**
 * The agent's tools that write nodes: an app's home, a screen, a tree of nodes, an owner component and an owner
 * pattern
 */
export const NODE_WRITE_TOOLS: ReadonlySet<string> = new Set(['ui_app_create', 'ui_screen_create', 'ui_nodes_write', 'ui_composed_write', 'ui_pattern_write']);

/**
 * The tools whose input is checked after a web call: the node writes, a logic rule or an app's logic params that set
 * an image, and the data and state writes, whose URLs are refused only where an image of this turn links to them.
 * Themes refuse `url(` and icons are path data, so neither holds a URL a page loads
 */
export const CHECKED_TOOLS: ReadonlySet<string> = new Set([...NODE_WRITE_TOOLS, 'ui_logic_write', 'ui_data_write', 'ui_state_set', 'ui_app_configure']);

/**
 * The property names a library component loads from a URL by itself, without a press: `src` (image, avatar, the people
 * of avatarGroup, mediaPlayer and its tracks, the images of lightbox), `poster` (mediaPlayer) and `tiles` (map). Only
 * these, the strings of pattern and logic params, and the commands that set them are checked: a link's `href` or a
 * plain data field loads nothing by itself. A composed component's overrides keep the library's keys, so its images
 * are found by the same names. The catalog test in `imageHosts.test.ts` fails when a `url` property is missing from
 * it; a string property that loads an image, as `tiles`, is added by hand
 */
export const IMAGE_URL_PROPERTIES: ReadonlySet<string> = new Set(['src', 'poster', 'tiles']);

/** Inputs whose every string may reach an image of the nodes the pattern places or the logic sets, so they are checked */
const PARAM_KEYS: ReadonlySet<string> = new Set(['params', 'patternParams']);

/**
 * The endings of file names that a bare name in a request may have (`readme.md`, `index.ts`, `photo.png`): such a name
 * counts as a host only with a scheme or a leading `www.`
 */
const FILE_ENDINGS: ReadonlySet<string> = new Set([
    'md', 'mdx', 'txt', 'rtf', 'log', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'yml', 'yaml', 'toml', 'ini', 'env', 'lock',
    'ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'vue', 'svelte',
    'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'php', 'sh', 'bat', 'ps1', 'sql', 'exe', 'dll', 'dmg', 'apk',
    'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'ico', 'bmp', 'tif', 'tiff', 'heic',
    'mp3', 'mp4', 'm4a', 'mov', 'wav', 'webm', 'ogg', 'avi', 'mkv',
    'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'zip', 'gz', 'tgz', 'tar', 'rar', '7z'
]);

/** Where a relative URL resolves to: the app's own origin, which the page's policy allows as `'self'` */
const OWN_ORIGIN = 'https://own-origin.invalid/';
const OWN_HOST = new URL(OWN_ORIGIN).hostname;

/** The error code of a write refused for a URL on a host the person did not name */
export const IMAGE_HOST_NOT_NAMED = 'image-host-not-named';

/**
 * A refused write: the property path, and whether its image URL is on a host the person did not name (`not-named`),
 * it gives an image a value whose host cannot be known when written (`unknown`), or it joins an image to data or state
 * that holds a URL on such a host through a link written in this turn (`linked`)
 */
export interface HostRefusal {
    readonly path: string;
    readonly reason: 'not-named' | 'unknown' | 'linked';
}

/** A host as it is compared: lower case, without a leading `www.` */
const normalHost = (host: string): string => host.toLowerCase().replace(/^www\./, '');

/** URLs with a scheme */
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`()]+/gi;
/**
 * Bare host names such as `images.example.com`, in any script: whole, so a match never starts or ends inside a longer
 * word or label (`my_blog.blogspot.com` names nothing, rather than `blogspot.com`)
 */
const HOST_PATTERN = /(?<![\p{L}\p{N}_.-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+\p{L}{2,63}(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}])/gu;

/** The host of a URL as the browser reads it (punycode, lower case), or undefined when it has none */
function hostOfUrl(text: string): string | undefined {
    try {
        const host = new URL(text).hostname;
        return host === '' ? undefined : normalHost(host);
    } catch {
        return undefined;
    }
}

/** Whether a bare name reads as a file name (`readme.md`): its ending is a file's, and it has no leading `www.` */
const isFileName = (name: string): boolean => FILE_ENDINGS.has(name.split('.').at(-1)?.toLowerCase() ?? '') && !/^www\./i.test(name);

/**
 * The hosts the person named in the text of their request: the hosts of its URLs, and the bare host names in the
 * text outside them that are not file names
 */
export function namedHosts(text: string): string[] {
    const hosts = new Set<string>();
    for (const match of text.matchAll(URL_PATTERN)) {
        const host = hostOfUrl(match[0]);
        if (host !== undefined) hosts.add(host);
    }
    const rest = text.replace(URL_PATTERN, ' ');
    for (const match of rest.matchAll(HOST_PATTERN)) {
        if (isFileName(match[0])) continue;
        const host = hostOfUrl(`https://${match[0]}/`);
        if (host !== undefined) hosts.add(host);
    }
    return [...hosts];
}

/**
 * The host a URL value loads from when it is not the app's own origin, or `null` when it cannot be read as a URL at
 * all. Undefined for what the page's policy allows without another host: a `data:` URL, a relative path and an empty
 * value. The value is resolved as the browser resolves it, so `//host` and `/\host` name a host
 */
export function remoteHostOf(value: string): string | null | undefined {
    let url: URL;
    try {
        url = new URL(value.trim(), OWN_ORIGIN);
    } catch {
        return null;
    }
    // A relative path resolves to the own origin; a `data:` URL, or any other URL without a host, loads from no host
    if (url.hostname === OWN_HOST || url.hostname === '') return undefined;
    return url.hostname.toLowerCase();
}

/**
 * Whether a host is one the person named: the same host, with or without `www.`. A subdomain is not named, so naming
 * `blogspot.com` or `s3.amazonaws.com` does not name a host anyone can make under it
 */
export function isNamedHost(host: string, named: readonly string[]): boolean {
    const own = normalHost(host);
    return named.some((name) => own === name);
}

const isTemplate = (value: string): boolean => value.includes('{{');

/**
 * Whether a string loads from a host the person did not name. A string no browser reads as a URL loads nothing, so
 * it passes, unless it is a template whose result may be one, or it is an image's own value
 */
function unnamed(value: string, image: boolean, named: readonly string[]): boolean {
    const host = remoteHostOf(value);
    if (host === undefined) return false;
    if (host === null) return image || isTemplate(value);
    return !isNamedHost(host, named);
}

/** Whether a string is a URL on a host the person did not name, as data or state may hold one */
const unnamedUrl = (value: string, named: readonly string[]): boolean => {
    const host = remoteHostOf(value);
    return typeof host === 'string' && !isNamedHost(host, named);
};

/** Whether a command target (`.src`, `#hero.src`, `$.screens.home.children.hero.src`) is an image property */
const targetsImage = (target: string): boolean => IMAGE_URL_PROPERTIES.has(target.split('.').at(-1) ?? '');

/** Whether a command value is a written string, not a path (`$…`, `#…`, `.…`) or a template the command reads */
const isLiteral = (value: unknown): value is string => typeof value === 'string' && !isTemplate(value) && !/^[$#.]/.test(value.trim());

/** The segments of a state path (`$.data.p.photo`, `$.data.list[0].src`) */
const segmentsOf = (path: string): string[] => path.trim().split(/[.[\]]+/).filter((part) => part !== '');

/**
 * Whether two state paths overlap, one inside the other. `*` stands for any one segment: the binding of a dataset,
 * which an app may name apart from the dataset, and the key `add` makes
 */
function overlaps(one: readonly string[], other: readonly string[]): boolean {
    const length = Math.min(one.length, other.length);
    for (let index = 0; index < length; index++) {
        if (one[index] !== other[index] && one[index] !== '*' && other[index] !== '*') return false;
    }
    return true;
}

/** The paths under `prefix` of the strings in `value` that are URLs on a host the person did not name */
function unnamedLeaves(value: unknown, prefix: readonly string[], named: readonly string[], into: string[][] = []): string[][] {
    if (typeof value === 'string') {
        if (unnamedUrl(value, named)) into.push([...prefix]);
    } else if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) unnamedLeaves(item, [...prefix, String(index)], named, into);
    } else if (typeof value === 'object' && value !== null) {
        for (const [name, item] of Object.entries(value)) unnamedLeaves(item, [...prefix, name], named, into);
    }
    return into;
}

/** A data or state write's URL on an unnamed host: where the input holds it, and the state path it writes */
interface UrlWrite {
    readonly at: string;
    readonly state: readonly string[];
}

/** A command under a logic rule or a node's `on` that writes to a `$` path: a `value` it writes, or a `$` path it copies `from` */
type StateCommand = { readonly path: string; readonly target: string } & ({ readonly value: unknown } | { readonly from: string });

/**
 * The commands under `value` (in a logic rule or a node's `on`) that write to a `$` path (their `target`, or the `into`
 * of a `query`), with their input path
 */
function* stateCommands(value: unknown, path: string): Generator<StateCommand> {
    if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) yield* stateCommands(item, `${path}[${index}]`);
        return;
    }
    if (typeof value !== 'object' || value === null) return;
    const record = value as Record<string, unknown>;
    const target = typeof record['target'] === 'string' ? record['target'] : record['into'];
    if (typeof record['command'] === 'string' && typeof target === 'string' && target.trim().startsWith('$')) {
        if (typeof record['from'] === 'string') yield { path, target, from: record['from'] };
        else if ('value' in record) yield { path, target, value: record['value'] };
    }
    for (const [name, item] of Object.entries(record)) yield* stateCommands(item, path === '' ? name : `${path}.${name}`);
}

/**
 * The URLs on unnamed hosts that a write puts into data or state: a `ui_data_write` record or field (under
 * `$.data.*.<path>`, as the app may bind the dataset under another name), a `ui_state_set` value, and a command of a
 * logic rule or a node's `on` that sets a `$` path. A command that copies `from` a path given such a URL (`copy`,
 * `pull-data`, `query`, or `set` with `from`) gives its target one too. With `web` false (a turn without a web call)
 * only what moves an earlier such URL is followed: a URL written then did not come from the web
 */
function urlWrites(tool: string, input: Record<string, unknown>, named: readonly string[], written: readonly (readonly string[])[], web: boolean): UrlWrite[] {
    const found: UrlWrite[] = [];
    const add = (value: unknown, at: string, state: readonly string[]): void => {
        if (!web) return;
        for (const leaf of unnamedLeaves(value, [], named)) found.push({ at: [at, ...leaf].filter((part) => part !== '').join('.'), state: [...state, ...leaf] });
    };
    if (tool !== 'ui_data_write' && tool !== 'ui_state_set') {
        for (const command of stateCommands(input, '')) {
            if ('value' in command) add(command.value, `${command.path}.value`, segmentsOf(command.target));
            else if (written.some((each) => overlaps(each, segmentsOf(command.from)))) found.push({ at: `${command.path}.from`, state: segmentsOf(command.target) });
        }
        return found;
    }
    if (tool === 'ui_data_write' && Array.isArray(input['operations'])) {
        for (const [index, operation] of (input['operations'] as unknown[]).entries()) {
            if (typeof operation !== 'object' || operation === null) continue;
            const { op, path, value } = operation as { op?: unknown; path?: unknown; value?: unknown };
            const below = op === 'add' || typeof path !== 'string' ? ['*'] : segmentsOf(path);
            add(value, `operations[${index}].value`, ['$', 'data', '*', ...below]);
        }
    } else if (tool === 'ui_state_set' && typeof input['path'] === 'string') {
        add(input['value'], 'value', segmentsOf(input['path']));
    }
    return found;
}

/**
 * What the walk of a write reads: the hosts named, the state paths given URLs on unnamed hosts by the writes of a
 * web turn (this one or an earlier one), and the image links it finds
 */
interface WalkContext {
    readonly named: readonly string[];
    readonly written: readonly (readonly string[])[];
    readonly links: string[][];
    /**
     * Whether the turn made a web call. Without one, only an image linked or copied to state a web turn gave a URL on
     * an unnamed host is refused: a URL written now did not come from the web
     */
    readonly web: boolean;
    /** Set to walk the whole write, noting every link, rather than stop at its first refusal */
    readonly all?: boolean;
}

/** The refusal of an image that takes its value from the `$` path `source`, noted as a link: `linked` where a web turn gave that path a URL on an unnamed host */
function linkedRefusal(source: string, path: string, context: WalkContext): HostRefusal | undefined {
    const target = segmentsOf(source);
    context.links.push(target);
    return context.written.some((each) => overlaps(each, target)) ? { path, reason: 'linked' } : undefined;
}

/**
 * The first refusal under `value`: an image URL on a host the person did not name, a value whose host cannot be known
 * where it reaches an image, or an image linked to state a web turn gave such a URL. `params` is set inside pattern
 * and logic params, whose strings may reach an image. Every `<-` link of an image to a `$` path, and every command that
 * sets an image from one, is noted in the context
 */
function walk(value: unknown, path: string, key: string, params: boolean, context: WalkContext): HostRefusal | undefined {
    if (typeof value === 'string') {
        const link = key.startsWith('<-');
        const image = IMAGE_URL_PROPERTIES.has(link ? key.slice(2) : key);
        if (link) {
            if (!image) return undefined;
            // A link to a node or a row takes a value no write can be followed to
            if (/^[#.]/.test(value.trim())) return context.web ? { path, reason: 'unknown' } : undefined;
            return linkedRefusal(value, path, context);
        }
        if (!context.web || (!image && !params)) return undefined;
        if (isTemplate(value)) return { path, reason: 'unknown' };
        return unnamed(value, image, context.named) ? { path, reason: 'not-named' } : undefined;
    }
    if (typeof value !== 'object' || value === null) return undefined;
    if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) {
            const found = walk(item, `${path}[${index}]`, key, params, context);
            if (found !== undefined && context.all !== true) return found;
        }
        return undefined;
    }
    const record = value as Record<string, unknown>;
    // A command that sets an image (in a node's `on` or a logic rule) writes only a URL whose host is checked here: a
    // value it reads from a path (`value: '$…'`, or `from` in `set`, `copy` and `pull-data`) has a host that cannot be known
    if (typeof record['command'] === 'string' && typeof record['target'] === 'string' && targetsImage(record['target'])) {
        const from = typeof record['from'] === 'string' ? 'from' : 'value' in record ? 'value' : undefined;
        if (from !== undefined) {
            const at = path === '' ? from : `${path}.${from}`;
            const read = record[from];
            const source = from === 'from' || (typeof read === 'string' && read.trim().startsWith('$')) ? (read as string) : undefined;
            const linked = source === undefined ? undefined : linkedRefusal(source, at, context);
            const refused: HostRefusal | undefined = !context.web
                ? linked
                : !isLiteral(read)
                  ? { path: at, reason: 'unknown' }
                  : unnamed(read, true, context.named)
                    ? { path: at, reason: 'not-named' }
                    : undefined;
            if (refused !== undefined && context.all !== true) return refused;
        }
    }
    for (const [name, item] of Object.entries(record)) {
        const found = walk(item, path === '' ? name : `${path}.${name}`, name, params || PARAM_KEYS.has(name), context);
        if (found !== undefined && context.all !== true) return found;
    }
    return undefined;
}

/** The first refusal of a write's nodes, logic and params, reading a `ui_nodes_write` operation at its node path */
function walkInput(tool: string, input: Record<string, unknown>, context: WalkContext): HostRefusal | undefined {
    const operations = input['operations'];
    if (tool === 'ui_nodes_write' && Array.isArray(operations)) {
        for (const operation of operations) {
            if (typeof operation !== 'object' || operation === null) continue;
            const { op, path, value, key } = operation as { op?: unknown; path?: unknown; value?: unknown; key?: unknown };
            if (typeof path !== 'string') continue;
            const at = op === 'add' ? `${path}.children.${typeof key === 'string' ? key : '(new)'}` : path;
            const found = walk(value, at, at.split('.').at(-1) ?? '', false, context);
            if (found !== undefined && context.all !== true) return found;
        }
        return walk(Object.fromEntries(Object.entries(input).filter(([name]) => name !== 'operations')), '', '', false, context);
    }
    // A data write's records and a state value are data, not nodes: only their URLs are followed, through the links
    if (tool === 'ui_data_write' || tool === 'ui_state_set') return undefined;
    return walk(input, '', '', false, context);
}

/**
 * What the agent's turns in one app have put where, kept from turn to turn: the state paths that writes of a turn with
 * a web call gave a URL on a host the person did not name, and the state paths an image is linked to (by a write, or
 * in the app as read at a web turn's first checked write). Kept by `AgentTurns` per app while the server runs
 */
export interface ImageHostMemory {
    readonly written: string[][];
    readonly links: string[][];
}

/** An empty memory, for an app no turn has written to yet */
export const emptyImageHostMemory = (): ImageHostMemory => ({ written: [], links: [] });

/**
 * The image hosts of one turn: what the agent's writes put where, so that a write is refused only where a URL on a
 * host the person did not name, which may have come from the web, reaches an image. A data field or a link's `href`
 * holds any URL. After a web call in the turn, an image property, a pattern or logic param and a command that sets an
 * image take only a URL on a named host. In any turn, an image may not be linked or copied to data or state that a
 * write of a web turn gave a URL on an unnamed host, in either order: the memory carries both sides across turns
 */
export class TurnImageHosts {
    constructor(
        private readonly named: readonly string[],
        private readonly memory: ImageHostMemory = emptyImageHostMemory()
    ) {}

    /** Notes the image links of the app as it stands (its resolved document), so that a data write is checked against them too */
    noteLinks(document: unknown): void {
        const context: WalkContext = { named: this.named, written: [], links: [], web: false, all: true };
        walk(document, '', '', false, context);
        this.memory.links.push(...context.links);
    }

    /**
     * The first refusal of a checked write, or undefined when it may run. `web` is whether the turn has made a web
     * call. A `ui_nodes_write` operation is read at its node path (`root.children.hero.src`); another tool's input at
     * its own path (`tree.images.dock.src`, `operations[0].value.photo`). Never the URL itself
     */
    refusal(tool: string, input: unknown, web: boolean): HostRefusal | undefined {
        if (!CHECKED_TOOLS.has(tool) || typeof input !== 'object' || input === null) return undefined;
        const record = input as Record<string, unknown>;
        const context: WalkContext = { named: this.named, written: this.memory.written, links: [], web };
        const found = walkInput(tool, record, context);
        if (found !== undefined) return found;
        // A write that gives data a URL is refused where an image, of the app or of this same write, links to it
        const links = [...this.memory.links, ...context.links];
        const linked = urlWrites(tool, record, this.named, this.memory.written, web).find((write) => links.some((link) => overlaps(link, write.state)));
        return linked === undefined ? undefined : { path: linked.at, reason: 'linked' };
    }

    /** Notes what a write that ran put in: its image links and the state paths it gave URLs on unnamed hosts */
    record(tool: string, input: unknown, web: boolean): void {
        if (!CHECKED_TOOLS.has(tool) || typeof input !== 'object' || input === null) return;
        const record = input as Record<string, unknown>;
        const context: WalkContext = { named: this.named, written: [], links: [], web, all: true };
        walkInput(tool, record, context);
        this.memory.links.push(...context.links);
        this.memory.written.push(...urlWrites(tool, record, this.named, this.memory.written, web).map((write) => [...write.state]));
    }
}

/** The tool error of a refused write: the property path and why, in words the model can act on */
export function imageHostRefusal(refusal: HostRefusal): ToolOutcome {
    const { path } = refusal;
    const message =
        refusal.reason === 'not-named'
            ? `Not run: ${path} is a URL on a host the person did not name in their request. After a web search or fetch in this turn, an image may load only from a host the person named. Leave it out, or ask the person to name its host.`
            : refusal.reason === 'linked'
              ? `Not run: ${path} joins an image to a URL on a host the person did not name in their request: the image links to, or is set from, data or state that a write of a turn with a web search or fetch gave that URL. An image may load only from a host the person named; a URL kept as data and not shown as an image is fine. Leave the image's link out, or ask the person to name its host.`
              : `Not run: ${path} gives an image a value whose host is not known when it is written (a {{ }} template, a link to another node, or a command that sets it from a path or template). After a web search or fetch in this turn, an image takes only a written URL on a host the person named, a path of the app's own files, a data: URL, or a link to data. Write the URL itself, or ask the person to name its host.`;
    return { isError: true, body: { error: IMAGE_HOST_NOT_NAMED, message, path } };
}
