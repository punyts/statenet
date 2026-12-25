/**
 * `/assets/inspect.js`: what the inspector still needs of the window, after `/assets/host.js` and `/assets/shell.js`,
 * until the shell goes (docs/design/editor-all-stateui.md, 6q).
 *
 * The inspector is the editor's own: what is selected and what its tabs show (`INSPECT_READ_LOGIC`, 6i), what a person
 * changes of the part (`INSPECT_WRITES_LOGIC`, 6j), the Blocks and placing (`BLOCKS_LOGIC`, 6k), and what it reads of
 * and asks of the live app (`LIVE_LOGIC`, 6p: the document, the values of the part's events, the app's data, a write
 * drawn before the server answers). This script only opens the inspector with the Select tool and closes it with the
 * Use tool or its close button, which lets the selection go, and has Escape close the Link chooser, then let the
 * selection go.
 */
export const INSPECT_JS = String.raw`const shell = window.magneticShell;
const host = window.stateuiHost;
const editor = shell ? shell.editor : null;

// The Select tool opens the inspector. Closing it, or going back to using the app, lets the selection go too: nothing
// stays outlined in an app you are using. Panning with the hand keeps both, to move around what you inspect
function closeInspector() {
    shell.showInspector(false);
    unselect();
}

/** Lets go of the selection, which is the editor's logic's (INSPECT_READ_LOGIC, docs/design/editor-all-stateui.md 6i) */
function unselect() { editor.set({ inspectPath: '' }); }
function selected() { const path = editor.state.inspectSelected; return typeof path === 'string' && path !== '' ? path : null; }

/** What the script hears of the editor's own nodes (EDITOR_HEARING) */
function onHeard(name) {
    if (name === 'inspectorClose') { closeInspector(); if (shell.tool() !== 'use') shell.setTool('use'); }
}

/** The person is typing: the key's own target, inside any app's shadow DOM, is a field */
function typing(event) { const target = event.composedPath()[0]; return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)); }
/** Closes the properties section's Link chooser while it is open on the selected part; true when it was */
function closeLink() {
    const held = editor.state.propertiesHeld;
    if (!selected() || !held || !held.linking || held.path !== selected()) return false;
    editor.set({ propertiesIntent: { cancel: true } });
    return true;
}

// Escape closes an open Link chooser, then lets go of the selection (what is placed is the Blocks': BLOCKS_LOGIC)
function letGo() {
    if (closeLink()) return true;
    if (selected()) { unselect(); return true; }
    return false;
}

if (host && shell) {
    shell.onTool((tool) => {
        if (tool === 'select') shell.showInspector(true);
        if (tool === 'use') closeInspector();
    });
    shell.onEscape(letGo);
    // The editor's keys are its key bindings; Escape typed in the open Link chooser's From or Field, which hold the focus
    // while it is open, closes it (the binding leaves an Escape typed in a field to the field)
    document.addEventListener('keydown', (event) => {
        if (!shell.editing() || event.ctrlKey || event.metaKey || event.altKey || event.key !== 'Escape' || !typing(event)) return;
        if (closeLink()) event.preventDefault();
    });
    editor.onHeard(onHeard);
}
`;
