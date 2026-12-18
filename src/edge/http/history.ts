/**
 * The steps of the editor's Undo and Redo.
 *
 * The editor's write effects keep the history (`$.data.writes.history`, stateui-app's `LogicRevision.history`): a
 * write sent with a step in its `undo` field (`{ what, back }`) is the next Undo, and Undo and Redo replay the steps'
 * writes, each `{ effect, request }`. A write the page makes is a node write (`operations`, the `nodesWrite` effect,
 * `POST /edit/<id>/nodes`), one language's translations (`language` and `writes`, `viewsWrite` at
 * `POST /edit/<id>/views/locale`) or logic units set or removed (`units`, `viewsWrite` at `POST /edit/<id>/views/logic`).
 * These functions say what a step holds and turn it into the effects' form.
 *
 * These functions are also the page scripts' own: `HISTORY_JS` is their text. So each must stay self-contained, using
 * only its arguments, the language and the others of this file by name
 */

/** An operation of a node write, or of a language's translations (with the tree it is in) */
export interface HistoryOperation {
    readonly op: 'set' | 'remove' | 'add' | 'move';
    readonly path: string;
    readonly value?: unknown;
    readonly tree?: string;
}

/** A logic unit (`<group>.<name>`) set to a value or removed */
export interface HistoryUnit {
    readonly unit: string;
    readonly value?: unknown;
    readonly remove?: true;
}

/** One write of a step: a node write, the translations of one language, or logic units */
export interface HistoryWrite {
    readonly operations?: readonly HistoryOperation[];
    readonly language?: string;
    readonly writes?: readonly HistoryOperation[];
    readonly units?: readonly HistoryUnit[];
}

/** A step: what Undo and Redo say it is, the writes that make it, and the writes that take it back, each in order */
export interface HistoryStep {
    readonly what: string;
    readonly forward: readonly HistoryWrite[];
    readonly back: readonly HistoryWrite[];
}

/** A write of the history: the write effect's name and the request it is sent (app included, revision left to the effect) */
export interface EffectWrite {
    readonly effect: 'nodesWrite' | 'viewsWrite';
    readonly request: Readonly<Record<string, unknown>>;
}

/** A write of a step in the form the editor's write effects replay it */
export function effectWrite(app: string, write: HistoryWrite): EffectWrite {
    if (write.operations) return { effect: 'nodesWrite', request: { app, operations: write.operations } };
    if (write.units) return { effect: 'viewsWrite', request: { app, what: 'logic', units: write.units } };
    return { effect: 'viewsWrite', request: { app, what: 'locale', language: write.language, writes: write.writes } };
}

/** The `undo` field of a write that is a step: what it is, and the writes that take it back (its own request makes it again) */
export function undoOf(app: string, what: string, back: readonly HistoryWrite[]): { what: string; back: EffectWrite[] } {
    return { what, back: back.map((write) => effectWrite(app, write)) };
}

/** A node's path below its tree, as an overlay names it: $.screens.home.children.title is root.children.title */
export function overlayPath(path: string, tree: string): string {
    const base = tree === 'app' ? '$.app' : '$.screens.' + tree;
    return 'root' + path.slice(base.length);
}

/**
 * The step of one translation written: write, and back to what the app held before it (held, undefined when the text
 * had no translation in that language)
 */
export function translationStep(what: string, language: string, write: HistoryOperation, held: unknown): HistoryStep {
    const back = typeof held === 'string' && held !== '' ? { tree: write.tree, op: 'set' as const, path: write.path, value: held } : { tree: write.tree, op: 'remove' as const, path: write.path };
    return { what, forward: [{ language, writes: [write] }], back: [{ language, writes: [back] }] };
}

/**
 * The way back of a link of a text: the node write back (operations), then, per language, the translations the text
 * held (translations, by language), which the link dropped and the text, a literal again, may hold once more. path is
 * the text's path as an overlay names it, in tree
 */
export function linkBack(operations: readonly HistoryOperation[], translations: Readonly<Record<string, unknown>> | undefined, tree: string, path: string): HistoryWrite[] {
    const held = Object.entries(translations || {}).filter((entry) => typeof entry[1] === 'string' && entry[1] !== '');
    return [{ operations }, ...held.map(([language, value]) => ({ language, writes: [{ tree, op: 'set' as const, path, value }] }))];
}

/**
 * The step of a logic unit saved: set to value (null removes it), and back to what the app held before (held,
 * undefined for a unit that was not there)
 */
export function unitStep(what: string, unit: string, value: unknown, held: unknown): HistoryStep {
    const forward = value === null || value === undefined ? { unit, remove: true as const } : { unit, value };
    const back = held === null || held === undefined ? { unit, remove: true as const } : { unit, value: held };
    return { what, forward: [{ units: [forward] }], back: [{ units: [back] }] };
}

/** The functions' text, for the page script */
export const HISTORY_JS = `${[effectWrite, undoOf, overlayPath, translationStep, linkBack, unitStep].map((each) => each.toString()).join('\n')}\n`;
