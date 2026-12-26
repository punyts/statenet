import type { ComposedFrame } from '@punyts/stateui-app/core';
import { isJsonObject } from '../domain/JsonValue.js';
import type { JsonObject } from '../domain/JsonValue.js';
import type { UiPart, UiPartBodies } from '../domain/UiPart.js';
import type { PartKind } from '../domain/partName.js';
import type { UiPartRepository, UiPartSummary } from './ports/UiPartRepository.js';
import type { PatternSlot } from './partAppCheck.js';

/** The key a framed screen's content node takes in the frame's content (docs/design/framed-screens.md) */
export const FRAMED_CONTENT_KEY = 'main';

/** The name `ui_app_create` gives an app's frame: the app's name with `-frame` */
export function frameName(app: string): string {
    return `${app}-frame`;
}

/** A frame's slot: a path in the frame component's tree, which `ui_composed_write` changes */
export interface FrameSlot {
    readonly name: string;
    readonly path: string;
    readonly description: string;
}

/** The menu of a framed app as a new screen leaves it: whether the frame's menu lists the screen, and where to add it */
export interface FramedMenu {
    readonly listed: boolean;
    /** The frame component, which `ui_composed_write` changes */
    readonly component: string;
    /** The path in its tree of the menu's items, keyed by screen name */
    readonly path: string;
}

/** The frame of an owner composed component, when it is one */
export function frameOf(body: unknown): ComposedFrame | undefined {
    if (!isJsonObject(body)) return undefined;
    const frame = body['frame'];
    if (!isJsonObject(frame) || typeof frame['content'] !== 'string') return undefined;
    return { content: frame['content'], ...(typeof frame['menu'] === 'string' && { menu: frame['menu'] }) };
}

/** The value at a dotted path of an object; undefined when a step is missing */
export function valueAt(root: JsonObject, path: string): unknown {
    let at: unknown = root;
    for (const key of path.split('.')) at = isJsonObject(at) ? at[key] : undefined;
    return at;
}

/** Writes a value at a dotted path of an object, making the objects on the way */
export function writeAtPath(root: JsonObject, path: string, value: unknown): void {
    const keys = path.split('.');
    let at = root as Record<string, unknown>;
    for (const key of keys.slice(0, -1)) {
        const next = at[key];
        if (!isJsonObject(next)) at[key] = {};
        at = at[key] as Record<string, unknown>;
    }
    at[keys[keys.length - 1] as string] = value;
}

/**
 * A screen root that places a frame with the screen's content in it: `{ component: <frame> }` with the content node
 * under `FRAMED_CONTENT_KEY` at the frame's content path, merged over the frame as any composed use is
 */
export function framedRoot(frame: string, at: ComposedFrame, content: JsonObject): JsonObject {
    const root: JsonObject = { component: frame };
    writeAtPath(root, at.content, { [FRAMED_CONTENT_KEY]: content });
    return root;
}

/** The node path in an app of a framed screen's content node, which its pattern's slot paths start from */
export function framedBase(screen: string, at: ComposedFrame): string {
    return `$.screens.${screen}.${at.content}.${FRAMED_CONTENT_KEY}`;
}

/** The menu items of a frame: one `menuItem` per screen, keyed by its name, labelled with its title */
export function menuItems(screens: readonly { readonly name: string; readonly title?: string }[]): JsonObject {
    return Object.fromEntries(screens.map((screen) => [screen.name, { component: 'menuItem', _label: screen.title ?? screen.name, screen: screen.name }]));
}

/** The slots of a frame pattern other than its content, as paths in the frame component's tree */
export function frameSlots(slots: readonly PatternSlot[], base: string, content: string): FrameSlot[] {
    return slots.filter((slot) => slot.name !== content).map((slot) => ({ name: slot.name, path: slot.path.startsWith(`${base}.`) ? slot.path.slice(base.length + 1) : slot.path, description: slot.description }));
}

/**
 * The owner's parts with one more not yet stored, so an app and the frame it places are checked together before
 * either is created
 */
export function withPendingPart<K extends PartKind>(parts: UiPartRepository, kind: K, name: string, body: UiPartBodies[K]): UiPartRepository {
    const now = new Date();
    const pending = { id: '00000000-0000-4000-8000-000000000000', kind, name, revision: 1, body, createdAt: now, updatedAt: now } as UiPart<K>;
    return new Proxy(parts, {
        get(target, property, receiver) {
            if (property === 'findByName') {
                return async (k: PartKind, n: string) => (k === kind && n === name ? pending : target.findByName(k, n));
            }
            if (property === 'list') {
                return async (k: PartKind): Promise<readonly UiPartSummary[]> => {
                    const listed = await target.list(k);
                    return k === kind ? [...listed, { id: pending.id, kind, name, revision: 1, updatedAt: now }].sort((a, b) => a.name.localeCompare(b.name)) : listed;
                };
            }
            const value = Reflect.get(target, property, receiver) as unknown;
            return typeof value === 'function' ? value.bind(target) : value;
        }
    });
}
