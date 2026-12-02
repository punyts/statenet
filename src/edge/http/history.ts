/**
 * The inspector's Undo and Redo.
 *
 * Undo is a stack of the inspector's last setting writes, each with the writes that take it back (`back`) and the
 * writes that make it again (`forward`), which Redo sends. A write is a node write (`operations`, through
 * `POST /edit/<id>/nodes`), one language's translations (`language` and `writes`, through
 * `POST /edit/<id>/views/locale`) or logic units set or removed (`units`, through `POST /edit/<id>/views/logic`, as the
 * Logic view's forms save them). The page script keeps the stacks; these functions only say what they hold next.
 *
 * These functions are also the page script's own: `HISTORY_JS` is their text. So each must stay self-contained, using
 * only its arguments, the language and the others of this file by name
 */

/** The most steps Undo keeps: the oldest goes when one more is written */
export const UNDO_STEPS = 20;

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

/** The two stacks, the next step last */
export interface History {
    readonly undo: readonly HistoryStep[];
    readonly redo: readonly HistoryStep[];
}

/** The stacks after a step was written: it is the next Undo, the oldest goes past max, and nothing is left to redo */
export function recorded(history: History, step: HistoryStep, max: number): History {
    return { undo: [...history.undo, step].slice(-max), redo: [] };
}

/** The stacks after the next Undo was written: its step is the next Redo */
export function undone(history: History): History {
    const step = history.undo[history.undo.length - 1];
    if (!step) return history;
    return { undo: history.undo.slice(0, -1), redo: [...history.redo, step] };
}

/** The stacks after the next Redo was written: its step is the next Undo again */
export function redone(history: History): History {
    const step = history.redo[history.redo.length - 1];
    if (!step) return history;
    return { undo: [...history.undo, step], redo: history.redo.slice(0, -1) };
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
export const HISTORY_JS = `const UNDO_STEPS = ${UNDO_STEPS};\n${[recorded, undone, redone, overlayPath, translationStep, linkBack, unitStep].map((each) => each.toString()).join('\n')}\n`;
