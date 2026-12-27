import type { AppBlueprint, FunctionKind, LogicSide, PartRef, PartSource } from '@punyts/stateui-app/core';
import type { JsonObject, JsonValue } from '../../domain/JsonValue.js';
import type { PartKind } from '../../domain/partName.js';
import type { UiBuildError } from '../../domain/UiBuildError.js';
import type { UiDocument } from '../../domain/UiApp.js';
import type { UiPartBodies } from '../../domain/UiPart.js';

/** One text-on-surface pair of a theme in one mode; `unresolved` when either side is not an opaque colour */
export type ContrastPair =
    | { readonly mode: string; readonly text: string; readonly surface: string; readonly ratio: number; readonly passesAA: boolean }
    | { readonly mode: string; readonly text: string; readonly surface: string; readonly ratio: 'unresolved' };

/**
 * Whether a value may be written to one property of a component through `ui_state_set`. `exposed` and `runtime`
 * properties belong to controllers; `content` is a `_` property (`ok` with `content: true`)
 */
export type PropertyCheck =
    | { readonly kind: 'ok'; readonly content: boolean }
    | { readonly kind: 'unknown-component' }
    | { readonly kind: 'unknown-property' }
    | { readonly kind: 'runtime' }
    | { readonly kind: 'exposed' }
    | { readonly kind: 'invalid'; readonly errors: readonly UiBuildError[] };

/** An error of an assembled app, with the part that holds its path: the app, a component, the theme, a dataset or a module */
export interface UiPartError extends UiBuildError {
    readonly part: PartRef;
}

/** A function an app names: the operator's entry for it, or `missing` when this server does not run it */
export type AppFunction =
    | { readonly path: string; readonly kind: FunctionKind; readonly runs: readonly LogicSide[]; readonly summary: string }
    | { readonly path: string; readonly missing: true };

/** Checks documents against the component library. Errors and warnings share one list; see `isValid` */
/** A themed property a node leaves unset: the value it shows and where that comes from (ancestor, narrow, theme, suggested, default) */
export interface ThemedValue {
    readonly name: string;
    readonly value: JsonValue | undefined;
    readonly from: string;
}

/** The themed values of a resolved node, given the resolved nodes above it, nearest first */
export type ThemedReader = (node: JsonObject, ancestors: readonly JsonObject[]) => readonly ThemedValue[];

export interface UiAppValidator {
    /**
     * The node at a document path merged with its component defaults, or `undefined` when there is none.
     * Runtime properties (the shape's `runtime` flag: `current`, `status`, `slots`) are left out: controllers own them
     */
    resolveNode(document: UiDocument, path: readonly string[]): JsonObject | undefined;
    /**
     * The content overlay of one language for the whole application: component overlays plus the document's own
     * `locales[code]`, as a sparse tree that mirrors `app`. `undefined` when the language has no overlay at all
     */
    localeOverlay(document: UiDocument, code: string): JsonObject | undefined;
    /**
     * Reads the themed values of the nodes of an assembled app (docs/design/theme-presentation.md) under its theme
     * `theme` (the instance's choice; the document's own or first theme when it names none), at full width
     */
    themedReader(document: UiDocument, theme?: string): ThemedReader;
    /**
     * Checks `value` against the shape of `property` on `component` (a root component name). Errors carry state
     * paths below `nodeStatePath`, the state path of the node. An icon name is checked against the icon set, after the
     * app's own icon names in `ownIcons`
     */
    checkProperty(component: string, property: string, value: JsonValue, nodeStatePath: string, ownIcons?: ReadonlySet<string>): PropertyCheck;
    /**
     * Assembles an app from its blueprint and the parts it uses (`parts`: what the app reaches, loaded by the caller) and
     * checks the result; each error names the part that holds it. `name` is the app's part name. A blocking error
     * `tolerate` names does not stop the later checks (the document limits, the untranslated paths); it comes back as it is
     */
    validateAssembled(blueprint: AppBlueprint, parts: PartSource, name: string, tolerate?: (error: UiBuildError) => boolean): readonly UiPartError[];
    /** Each function path the assembled app names, once, with what this server runs at it */
    appFunctions(blueprint: AppBlueprint, parts: PartSource): readonly AppFunction[];
    /**
     * The document the runtime mounts for an app: its blueprint assembled with the parts it uses (`parts`, loaded by
     * the caller). What assembles is returned; the errors are `validateAssembled`'s
     */
    assembleApp(blueprint: AppBlueprint, parts: PartSource): UiDocument;
    /**
     * `validateAppLocale` for one language of one tree of an assembled app (from `assembleApp`): the app node with the
     * app's `locales[code]`, or the screen `screen` with its own `locales[code]`. The overlay's errors, then a
     * `SUI-LOCALE-MISSING` warning for each content path the language does not translate. Empty when the tree does not resolve
     */
    validateLocale(document: UiDocument, code: string, screen?: string): readonly UiBuildError[];
    /** The contrast of each text token on its surface in each mode of a theme (the shipped modes and its own) */
    themeContrast(theme: UiPartBodies['themes']): readonly ContrastPair[];
    /**
     * A pattern's tree as an app takes it (docs/design/theme-presentation.md): each look value moved into its node's
     * `suggested`, chosen below the theme, except at the `fixed` paths
     */
    suggestThemed(tree: JsonObject, fixed: readonly string[]): JsonObject;
    /**
     * The errors and warnings of one part on its own, by the reader of its kind: an app's blueprint and the errors of
     * the assembled app that the app itself holds, a theme's tokens and overlays, a module, a model, a dataset's shape and
     * records against its model, a component's tree, a pattern's shape. `parts` holds what the part names (an app's
     * parts, a component's nested components, a dataset's model). `uses` are the bindings of the app a component belongs
     * to (its `app`): the component is checked with them bound, so it may link that app's data, as a frame's header does
     */
    validatePart<K extends PartKind>(kind: K, name: string, body: UiPartBodies[K], parts: PartSource, uses?: AppBlueprint['uses']): readonly UiBuildError[];
}
