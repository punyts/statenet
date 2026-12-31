import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import type { UiDocument } from '../../domain/UiApp.js';
import type { UiPart } from '../../domain/UiPart.js';

/** What a key of `uses.data` binds: a shared dataset (a part) or the person's own records of a model */
export type BindingScope = 'shared' | 'person';

/** What a running instance is made of: the assembled document and the scope of each data binding */
export interface InstanceShape {
    /** The app assembled from its parts: the app node (`app`), `screens`, `start`, `data` (by binding), the bound `logic` */
    readonly document: UiDocument;
    readonly bindings: Readonly<Record<string, BindingScope>>;
}

export interface InstanceWriteOptions {
    /** False writes the value as it is: no guard asks and no rule fires. Default true */
    readonly logic?: boolean;
    /** The person whose instance is written: the owner's test person when not named */
    readonly person?: string;
}

/**
 * What a write sets: a value, undefined to delete, or a function of the value at the path, called in the same
 * synchronous step as the write, so nothing comes between the read and the write (an append to a list)
 */
export type InstanceWriteValue = JsonValue | undefined | ((current: unknown) => JsonValue);

/**
 * The running instances of owner apps, for the owner's test runs (`testPersonOf`, docs/design/stateui-test-runs.md),
 * whose shared datasets are copies: one state-sync authority each, whose state is the assembled view (`$.app` and `$.screens` sparse, `$.route`, `$.data` by binding) with the person's instance laid
 * over it. The app is given as its part, so the caller has read it (and its revision) once
 */
export interface InstanceStates {
    /** Assembles the app as its instance runs it */
    shape(app: UiPart<'apps'>): Promise<InstanceShape>;

    /** A tool's write to the instance: asked of the guards, written, and seen by the logic. The reason when a guard refused it */
    write(app: UiPart<'apps'>, path: string, value: InstanceWriteValue, options?: InstanceWriteOptions): Promise<string | undefined>;

    /** A copy of the instance's state */
    state(app: UiPart<'apps'>): Promise<JsonObject>;

    /**
     * Resolves true at the instance's next change, false after `timeoutMs` or when the instance closes here (it moved to
     * another server or stopped)
     */
    nextChange(app: UiPart<'apps'>, timeoutMs: number): Promise<boolean>;

    /**
     * Stops the app's running instance, if one runs: its views' sockets close and its state is saved. `whileStopped`
     * runs before anything can start it again (a reset removes the saved instance there), so the next use starts over
     * what is stored then
     */
    stop(app: UiPart<'apps'>, whileStopped: () => Promise<void>): Promise<void>;
}
