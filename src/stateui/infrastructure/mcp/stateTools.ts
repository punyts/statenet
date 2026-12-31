import { isMediaRecord } from '@punyts/stateui-app/core';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import type { MediaEdge } from '../http/MediaEdge.js';
import type { InstanceViews } from '../preview/InstanceViews.js';
import { isRunTarget, RUN_APP_FIELDS, runName, runTargets } from './runTarget.js';
import { defineInput, fail, READ_ONLY, statePath, succeed, WRITES } from './toolKit.js';
import type { ToolImage, ToolImageType, ToolOutcome, UiToolDefinition } from './toolKit.js';

/** The most keys an unknown path's message lists of the closest part */
const MAX_HELD_KEYS = 12;

const EXPECTED_REVISION = {
    type: 'integer',
    minimum: 1,
    description: 'The revision you last read. When the app has changed since, nothing is written and the result says the current revision'
} as const;

/** The longest ui_state_get waits for a value */
export const MAX_STATE_WAIT_MS = 120_000;

const STATE_GET = defineInput({
    ...RUN_APP_FIELDS,
    path: {
        type: 'string',
        description: 'A path to read just that part, such as "$.data.cart" or "$.app.children.main.children.form"; without it the whole state'
    },
    full: { type: 'boolean', description: 'true: return data: URIs and strings over 300 characters whole. By default they are shortened, so an image does not fill the result' },
    waitMs: { type: 'integer', minimum: 0, maximum: MAX_STATE_WAIT_MS, description: `With path: wait up to this many milliseconds (at most ${MAX_STATE_WAIT_MS}) for the value at path to change, or to equal is, before answering, to wait for what a person does in the app` },
    is: { type: 'json', description: 'With waitMs: the value to wait for at path. Without it the wait ends at the first change of that value' }
});

const STATE_SET = defineInput({
    ...RUN_APP_FIELDS,
    path: { type: 'string', required: true, description: 'A data path such as "$.data.cart.c1.qty", or a node property a user can change such as "$.app.children.name.value" or "$.screens.home.children.name.value"' },
    value: { type: 'json', description: 'The new value; leave it out with remove' },
    remove: { type: 'boolean', description: 'true: remove the entry at a "$.data..." path, such as a record, instead of setting a value; at a node property, content too, drop what the instance holds so the definition shows' },
    logic: {
        type: 'boolean',
        description: 'false: write the value as it is, with no guard asking and no rule or machine firing, to set up a test. Default true: the write counts as a change by the user'
    },
    expectedRevision: EXPECTED_REVISION
});

const STATE_RESET = defineInput({ ...RUN_APP_FIELDS, expectedRevision: EXPECTED_REVISION });

/** Strings longer than this are shortened in ui_state_get unless full is set */
const LONG_STRING = 300;
const KEPT_CHARS = 80;

/** A copy of a value with data: URIs and other long strings shortened to a note of their length */
function elideLong(value: unknown): unknown {
    if (typeof value === 'string') {
        if (value.length <= LONG_STRING) return value;
        if (value.startsWith('data:')) {
            const header = value.slice(0, Math.max(0, value.indexOf(',')) || 40);
            return `${header},… (${value.length} chars; full: true returns it)`;
        }
        return `${value.slice(0, KEPT_CHARS)}… (${value.length} chars; full: true returns it)`;
    }
    if (Array.isArray(value)) return value.map(elideLong);
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, elideLong(item)]));
    }
    return value;
}

/** The picture types ui_state_get shows as an image when the path holds a media record of one */
const IMAGE_TYPES: readonly ToolImageType[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** The largest picture ui_state_get shows, in bytes: a model takes images up to about 5 MB */
export const MAX_STATE_IMAGE_BYTES = 4 * 1024 * 1024;

/**
 * The image of a media record, its bytes read from the owner's byte tier: undefined for a value that is no picture's record;
 * a note instead of the image when the picture is too large or its bytes are not stored
 */
async function imageOf(value: unknown, streams: Pick<MediaEdge, 'found' | 'joined'> | undefined): Promise<{ image?: ToolImage; note?: string } | undefined> {
    if (streams === undefined || !isMediaRecord(value) || !IMAGE_TYPES.includes(value.type as ToolImageType)) return undefined;
    const size = streams.found(value)?.size ?? 0;
    if (size > MAX_STATE_IMAGE_BYTES) return { note: `The picture is ${size} bytes; at most ${MAX_STATE_IMAGE_BYTES} are shown` };
    const bytes = await streams.joined(value);
    if (bytes === undefined) return { note: 'The bytes of the picture are not held' };
    return { image: { data: Buffer.from(bytes).toString('base64'), mimeType: value.type as ToolImageType } };
}

function invalidArgument(parsed: { argument: string; message: string }): ToolOutcome {
    return fail('invalid-argument', parsed.message, { argument: parsed.argument });
}

function conflict(named: Record<string, unknown>, currentRevision: number): ToolOutcome {
    return fail('conflict', `The app is at revision ${currentRevision}, not the revision expected. Read it again and repeat; nothing was written`, { ...named, currentRevision });
}

export interface StateToolDependencies {
    readonly useCases: Pick<UiBuilderUseCases, 'findPartApp' | 'getPartState' | 'setPartState' | 'resetInstance'>;
    readonly instanceViews: Pick<InstanceViews, 'view'>;
    /** The owner's media: ui_state_get shows a picture's media record as the image; absent, it returns the record only */
    readonly streams?: Pick<MediaEdge, 'found' | 'joined'>;
}

/** The run-time state tools: read, set and reset the state of an app part's instance */
export function createStateTools(dependencies: StateToolDependencies): readonly UiToolDefinition[] {
    const { useCases, instanceViews, streams } = dependencies;
    const resolve = runTargets({ useCases, instanceViews });
    return [
        {
            name: 'ui_state_get',
            description:
                'Run time: read the app state as { data, app } (and screens and route for an app with screens): the data, and what users typed, picked or opened. It reads the instance of the app part from the server (source "instance"). path reads one part; a node property the instance has not changed is read from the definition (source "definition"). Long strings are shortened unless full is true. A path holding a stored png, jpeg, gif or webp (a stream record) also returns the picture as an image, so you can see an upload. waitMs with path waits for that value to change (or to equal is) before answering, to listen while the user types or picks; waited says whether it did before the time ran out or the instance moved. Reading changes nothing. Returns { app, revision, source, state, preview }, or with path { app, revision, source, path, value, preview, waited? }; revision is the definition\'s, preview says whether a view is open and lists its runtime errors.',
            inputSchema: STATE_GET.schema,
            annotations: READ_ONLY,
            run: async (args) => {
                const parsed = STATE_GET.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { path, full, waitMs } = parsed.value;
                if (waitMs !== undefined && path === undefined) return fail('invalid-argument', 'waitMs waits for the value at a path: pass path too', { argument: 'path' });
                if (waitMs === undefined && Object.hasOwn(parsed.value, 'is')) return fail('invalid-argument', 'is is the value a wait waits for: pass waitMs too', { argument: 'waitMs' });
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const wait = waitMs === undefined ? undefined : { ms: waitMs, ...(Object.hasOwn(parsed.value, 'is') && { is: parsed.value.is }) };
                const read = await useCases.getPartState.execute(target.part, path, wait);
                const waited = read.waited === undefined ? {} : { waited: read.waited };
                const named = runName(target);
                const shown = (value: unknown): unknown => (full === true ? value : elideLong(value));
                if (path === undefined) return succeed({ ...named, revision: read.revision, source: read.source, state: shown(read.state), preview: read.preview });
                const at = read.at;
                if (at === undefined || !at.found) {
                    const closest = at?.closest ?? '$';
                    // The keys the closest part holds, so the next read can name one (a record's key, a node's child)
                    const near = (await useCases.getPartState.execute(target.part, closest)).at?.value;
                    const keys = near !== null && typeof near === 'object' && !Array.isArray(near) ? Object.keys(near) : [];
                    const holds = keys.slice(0, MAX_HELD_KEYS);
                    const listed = holds.length === 0 ? '' : `, which holds ${holds.join(', ')}${keys.length > holds.length ? ` and ${keys.length - holds.length} more` : ''}`;
                    return fail('unknown-path', `Nothing is at ${path}; the closest part that exists is ${closest}${listed}`, { ...named, path, closest, ...(holds.length > 0 && { holds }), ...waited });
                }
                const picture = await imageOf(at.value, streams);
                const body = { ...named, revision: read.revision, source: at.source, path, value: shown(at.value), preview: read.preview, ...waited };
                return succeed(picture?.note === undefined ? body : { ...body, image: picture.note }, picture?.image === undefined ? [] : [picture.image]);
            }
        },
        {
            name: 'ui_state_set',
            description:
                'Run time: set one value in the state of the instance of an app part: a data path or a node property a user can change. remove: true removes an entry under $.data, such as a record ($.data.tasks.t2); null would leave an empty record. The write counts as a change by the user: guards may refuse it and rules fire. logic: false skips both, to set up a test. Never the definition: content, links, runtime and exposed properties are refused with the reason, and $.theme and the other definition roots (change the part) and a shared dataset (ui_data_write). Open views follow at once. The revision counts definition writes only, so it does not change. Returns { app, revision, path }.',
            inputSchema: STATE_SET.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = STATE_SET.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { path, value, remove, logic, expectedRevision } = parsed.value;
                if (remove === true && value !== undefined) return fail('invalid-argument', 'Pass value or remove: true, not both', { argument: 'remove' });
                if (remove !== true && value === undefined) return fail('invalid-argument', 'value is required, or remove: true to remove the entry', { argument: 'value' });
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const named = runName(target);
                const input = {
                    path: statePath(path),
                    ...(remove === true ? { remove } : { value }),
                    ...(expectedRevision !== undefined && { expectedRevision }),
                    ...(logic === false && { logic })
                };
                const result = await useCases.setPartState.execute(target.app, input);
                switch (result.kind) {
                    case 'written':
                        return succeed({ ...named, revision: result.revision, path: result.path });
                    case 'refused':
                        return fail(result.reason, result.message, named);
                    case 'invalid':
                        return fail('invalid-value', 'The value does not fit this path; nothing was written', { ...named, errors: result.errors });
                    case 'conflict':
                        return conflict(named, result.currentRevision);
                    case 'not-found':
                        return fail('not-found', 'No application with this id', named);
                }
            }
        },
        {
            name: 'ui_state_reset',
            description:
                'Run time: put the state back to the definition. The instance of the app part is dropped with the person\'s own records: the running instance stops, its views reconnect to a fresh one, and its logic starts again. No guard or rule runs; machines are in their initial states after it and the trace is empty. Open views follow at once. Use it between test runs. The definition and its revision do not change. Returns { app, revision }.',
            inputSchema: STATE_RESET.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = STATE_RESET.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { expectedRevision } = parsed.value;
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const named = runName(target);
                const result = await useCases.resetInstance.execute(target.app, expectedRevision);
                switch (result.kind) {
                    case 'reset':
                        return succeed({ ...named, revision: result.revision });
                    case 'conflict':
                        return conflict(named, result.currentRevision);
                    case 'not-found':
                        return fail('not-found', `No app named "${target.app}"`, named);
                }
            }
        }
    ];
}
