import { BrowserUnavailableError, INTERACT_ACTIONS, MAX_FULL_PAGE_HEIGHT, MAX_HOLD_MS, PATHLESS_ACTIONS } from '../preview/previewBrowser.js';
import { defineInput, fail, SHOWS, succeed, WRITES } from './toolKit.js';
import { isRunTarget, RUN_APP_FIELDS, runName, runTargets } from './runTarget.js';
import type { InteractStep, PreviewBrowser, PreviewScreen } from '../preview/previewBrowser.js';
import type { RunTarget, RunTargetDependencies } from './runTarget.js';
import type { ToolOutcome, UiToolDefinition } from './toolKit.js';
import type { UiBuilderUseCases } from '../../config/createUiBuilder.js';
import { DRAG_OFFSET_FORM, dragTargetOf } from '../preview/dragTarget.js';

export const MAX_INTERACT_ACTIONS = 20;

const SCREEN_FIELDS = {
    screen: { type: 'string', description: 'With app: a screen to show first, such as "about"; the instance moves there, as a navigate would. Without it the screen the instance is on' },
    params: { type: 'object', description: 'With screen: the params of the screen, such as { "id": "o42" }' }
} as const;

const PREVIEW = defineInput({ ...RUN_APP_FIELDS, ...SCREEN_FIELDS });

const SCREENSHOT = defineInput({
    ...RUN_APP_FIELDS,
    ...SCREEN_FIELDS,
    path: { type: 'string', description: 'A node to capture alone, such as "$.app.children.form" or a drawing; rows, cards and shapes have runtime paths (ui_tree with rendered: true). Without it the whole page' },
    width: { type: 'integer', minimum: 200, maximum: 3840, description: 'Viewport width in pixels (default 1280)' },
    height: { type: 'integer', minimum: 200, maximum: 4000, description: 'Viewport height in pixels (default 800)' },
    mode: { type: 'string', description: 'A "mode" overlay name from ui_tokens_list, such as "dark", applied to the headless page before the capture' },
    fullPage: { type: 'boolean', description: `Grow the height to everything the page can scroll to (at most ${MAX_FULL_PAGE_HEIGHT} px) and capture it all; page captures only, height is the starting height` }
});

const INTERACT = defineInput({
    ...RUN_APP_FIELDS,
    actions: {
        type: 'list',
        required: true,
        minItems: 1,
        maxItems: MAX_INTERACT_ACTIONS,
        description: `What to do in the app, in order (at most ${MAX_INTERACT_ACTIONS}). The run stops at the first action that fails`,
        items: {
            action: {
                type: 'string',
                required: true,
                enum: INTERACT_ACTIONS,
                description:
                    'click, hover: the control of the node. fill: type value into a field. press: send the key value to the control of the node. select: pick an option of a select field. choose: pick an option by its value or label (radioField, segmented, select). focus: focus the control inside the node, or else its nearest focusable ancestor (a board card, a list row). key: press the key value on whatever has focus; no path (Space then ArrowRight moves a picked board card). drag: drag the node with the mouse onto the node whose path is value (both must fit on screen together), or by the offset value "+dx,+dy" (page pixels, signed whole numbers such as "+40,-10") from the middle of its box. A shape of a drawing (path from ui_tree with rendered: true) takes click, press, hover, focus, key (key with its path focuses it first) and drag; fill, select and choose are refused. A drag of a shape that is not draggable (interactive: true and draggable) is refused and moves nothing; a draggable shape writes its position once, on release'
            },
            path: { type: 'string', description: 'The node, such as "$.app.children.form.children.email"; every action but key needs one. ui_tree shows the paths, and with rendered: true the paths of rows and cards' },
            value: {
                type: 'string',
                description: 'The text for fill, the key for press and key (Enter, Tab, Space, ArrowDown), the option value or label for select and choose, for drag the path of the drop target or an offset "+dx,+dy" in page pixels ("+40,-10": 40 right, 10 up)'
            },
            hold: {
                type: 'integer',
                minimum: 1,
                maximum: MAX_HOLD_MS,
                description: `For key and press: hold the key down this many milliseconds (at most ${MAX_HOLD_MS}), as a player steering a scene3d game does; the call then waits for the game's bodies to rest`
            }
        }
    }
});

function invalidArgument(parsed: { argument: string; message: string }): ToolOutcome {
    return fail('invalid-argument', parsed.message, { argument: parsed.argument });
}

/** The drawings and scenes that did not finish drawing within the wait, for a result: `scenes: "pending"` and their paths */
function pendingScenes(pending: readonly string[] | undefined): { scenes?: 'pending'; pending?: readonly string[] } {
    return pending === undefined || pending.length === 0 ? {} : { scenes: 'pending', pending };
}

function browserUnavailable(error: BrowserUnavailableError): ToolOutcome {
    return fail('browser-unavailable', error.message);
}

/**
 * Where a preview or screenshot opens: the screen and params given, checked against the instance's screens. undefined
 * when none is given; an error for an unknown screen
 */
function screenOf(target: RunTarget, screen: string | undefined, params: Readonly<Record<string, unknown>> | undefined): PreviewScreen | undefined | ToolOutcome {
    if (screen === undefined) return params === undefined ? undefined : fail('invalid-argument', 'params go with a screen', { argument: 'params' });
    if (!target.screens.includes(screen)) {
        const known = target.screens.length > 0 ? `its screens: ${target.screens.join(', ')}` : 'it has no screens';
        return fail('invalid-argument', `The app has no screen "${screen}"; ${known}`, { argument: 'screen', screens: target.screens });
    }
    return { screen, ...(params !== undefined && { params }) };
}

function isOutcome(value: PreviewScreen | undefined | ToolOutcome): value is ToolOutcome {
    return value !== undefined && 'isError' in value;
}

export interface BrowserToolDependencies {
    readonly useCases: Pick<UiBuilderUseCases, 'findPartApp' | 'getPartState'>;
    readonly browser: Pick<PreviewBrowser, 'open' | 'screenshot' | 'interact'>;
    readonly instanceViews: RunTargetDependencies['instanceViews'];
    /** The URL a person opens for an app, such as `https://magnetic.example/apps/<id>` behind a proxy */
    readonly viewUrl: (appId: string) => string;
}


/** The tools that need the headless browser: the preview, screenshots and interaction */
export function createBrowserTools(dependencies: BrowserToolDependencies): readonly UiToolDefinition[] {
    const { useCases, browser, viewUrl, instanceViews } = dependencies;
    const resolve = runTargets({ useCases, instanceViews });

    /** The runtime errors the views of the target reported */
    async function viewErrors(target: RunTarget): Promise<readonly unknown[]> {
        return (await useCases.getPartState.execute(target.part)).preview.errors;
    }

    return [
        {
            name: 'ui_preview',
            description:
                'Run time: open the headless browser page of the app, or reload it when it is already open, and wait until it has rendered the current definition. It shows the instance of the app part (screen and params open a screen first, and the instance stays there). Nothing of the definition changes. Returns { app, revision, url, rendered, errors }: url is the address a person opens in a browser to watch the same live app (it follows every later write), rendered says whether the headless page showed it within 10 seconds, and errors are the runtime errors the views reported. Validate first. If Chromium is not installed the url still works for a person and rendered is false with a note.',
            inputSchema: PREVIEW.schema,
            annotations: SHOWS,
            run: async (args) => {
                const parsed = PREVIEW.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const at = screenOf(target, parsed.value.screen, parsed.value.params);
                if (isOutcome(at)) return at;
                const { appId, revision } = target;
                let rendered = false;
                let note: string | undefined;
                try {
                    rendered = (await browser.open(appId, target.viewRevision, at)).rendered;
                } catch (error) {
                    if (!(error instanceof BrowserUnavailableError)) throw error;
                    note = error.message;
                }
                return succeed({
                    ...runName(target),
                    revision,
                    url: viewUrl(appId),
                    rendered,
                    errors: await viewErrors(target),
                    ...(note !== undefined && { note })
                });
            }
        },
        {
            name: 'ui_screenshot',
            description:
                'Run time: take a PNG screenshot of the app in the headless browser: the whole page, or one node when path is given. With app it shows the instance of the app part, and screen and params capture that screen (the instance stays on it). Optional width and height set the viewport, fullPage: true captures the whole scrolling height, mode switches the theme overlay (such as "dark") for the capture. The capture waits until every drawing has drawn (up to 10 seconds); one that did not is named in pending, with scenes: "pending", and the capture is still taken. Nothing of the definition changes. Returns the image and a short summary { app, revision, target, width, height, mode?, screen?, scenes?, pending? }. Use it to check what the user will see after a write.',
            inputSchema: SCREENSHOT.schema,
            annotations: SHOWS,
            run: async (args) => {
                const parsed = SCREENSHOT.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const { path, width, height, mode, fullPage, screen } = parsed.value;
                if (fullPage === true && path !== undefined) return fail('invalid-argument', 'fullPage captures the page; leave path out, or capture the node without fullPage', { argument: 'fullPage' });
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const at = screenOf(target, screen, parsed.value.params);
                if (isOutcome(at)) return at;
                const { appId, revision, viewRevision } = target;
                try {
                    if (at !== undefined) await browser.open(appId, viewRevision, at);
                    const shot = await browser.screenshot(appId, viewRevision, {
                        ...(path !== undefined && { path }),
                        ...(width !== undefined && { width }),
                        ...(height !== undefined && { height }),
                        ...(mode !== undefined && { mode }),
                        ...(fullPage === true && { fullPage })
                    });
                    return succeed(
                        {
                            ...runName(target),
                            revision,
                            target: shot.target,
                            width: shot.width,
                            height: shot.height,
                            ...(mode !== undefined && { mode }),
                            ...(screen !== undefined && { screen }),
                            ...pendingScenes(shot.pending)
                        },
                        [{ data: shot.png.toString('base64'), mimeType: 'image/png' }]
                    );
                } catch (error) {
                    if (error instanceof BrowserUnavailableError) return browserUnavailable(error);
                    if (error instanceof Error && error.name === 'InteractionError') return fail('not-rendered', error.message, { ...runName(target), ...(path !== undefined && { path }) });
                    throw error;
                }
            }
        },
        {
            name: 'ui_interact',
            description:
                'Run time: act on the running app in the headless page like a user, on the instance of an app part: click, hover, fill, press, select, choose (by option value or label), focus and drag (onto another node, or by an offset "+dx,+dy" in page pixels) on nodes by path, and key on whatever has focus. The interactive shapes of a drawing are reached by their paths too (ui_tree with rendered: true lists them). An action on a node behind an open modal fails. Actions run in order and stop at the first failure; an action whose element was re-rendered meanwhile is tried again. Returns { app, revision, results, errors, raised, cursor }: one result per action, the runtime errors raised meanwhile, and the events of nodes with an @id the app raised (also readable with ui_events_read). What the actions change is the instance\'s state, never the definition. The call is an error when an action failed.',
            inputSchema: INTERACT.schema,
            annotations: WRITES,
            run: async (args) => {
                const parsed = INTERACT.parse(args);
                if (!parsed.ok) return invalidArgument(parsed);
                const pathless = parsed.value.actions.findIndex((item) => item.path === undefined && !PATHLESS_ACTIONS.includes(item.action));
                if (pathless >= 0) return fail('invalid-argument', `Action ${pathless} (${parsed.value.actions[pathless]?.action}) needs a path`, { argument: `actions.${pathless}.path` });
                const held = parsed.value.actions.findIndex((item) => item.hold !== undefined && item.action !== 'key' && item.action !== 'press');
                if (held >= 0) return fail('invalid-argument', `Action ${held} (${parsed.value.actions[held]?.action}) cannot hold: only key and press hold a key`, { argument: `actions.${held}.hold` });
                // A drag value that starts like an offset must be a whole one: refused here, before the page is opened
                for (const [index, item] of parsed.value.actions.entries()) {
                    if (item.action !== 'drag' || item.value === undefined) continue;
                    const dragTarget = dragTargetOf(item.value);
                    if ('error' in dragTarget) return fail('invalid-argument', dragTarget.error, { argument: `actions.${index}.value`, form: DRAG_OFFSET_FORM });
                }
                const target = await resolve(parsed.value);
                if (!isRunTarget(target)) return target;
                const { appId, revision } = target;
                const steps: InteractStep[] = parsed.value.actions.map((item) => ({
                    action: item.action,
                    ...(item.path !== undefined && { path: item.path }),
                    ...(item.value !== undefined && { value: item.value }),
                    ...(item.hold !== undefined && { hold: item.hold })
                }));
                try {
                    const result = await browser.interact(appId, target.viewRevision, steps);
                    const failed = result.results.some((step) => !step.ok);
                    const body = { ...runName(target), revision, results: result.results, errors: result.errors, raised: result.events, cursor: result.cursor, ...pendingScenes(result.pending), ...(result.moving !== undefined && { moving: result.moving }) };
                    return failed ? { isError: true, body: { error: 'action-failed', message: 'An action failed; the later actions did not run', ...body } } : succeed(body);
                } catch (error) {
                    if (error instanceof BrowserUnavailableError) return browserUnavailable(error);
                    throw error;
                }
            }
        }
    ];
}
