/**
 * `/assets/settings.js`, on the pages of a signed-in person that run scripts (Your apps, the editor and a running app):
 * the person's settings while the page is open (docs/design/person-settings.md).
 *
 * - It hears `/settings/person/events`, the settings in use on this device as the page's look (`mode`, `motion`) and
 *   `language`, once on opening and after each change, from this page or another page or device of the person. A new
 *   mode or motion is set on the page (`data-mode`, `data-motion` on `<html>` and `<body>`) and raised on `window` as
 *   `magnetic:settings` (`detail.changed`: the kinds that changed), so the page applies it to the apps it runs. A new
 *   language loads the page again, whose texts the server writes.
 * - `window.magneticSettings.write(change)` posts a change to `/settings/person` (`mode`, `motion`, `language`, a
 *   value or null; `persona`, the persona this device uses, '' for the base settings) and applies the answer. A change
 *   of persona is this device's: the other pages of this browser hear it on a `BroadcastChannel` and open their stream
 *   again, which reads the persona anew.
 * - `window.magneticSettings.written(change, look)` applies the answer of a change posted by other means (the editor's
 *   logic posts the Appearance sheet's choices itself): the look, and a change of persona as `write` does.
 */
export const SETTINGS_JS = String.raw`const root = document.documentElement;
const channel = (() => { try { return new BroadcastChannel('magnetic-settings'); } catch { return null; } })();
let events = null;

function apply(look) {
    if (typeof look !== 'object' || look === null) return;
    if (typeof look.language === 'string' && look.language !== root.lang) {
        location.reload();
        return;
    }
    const changed = {};
    for (const kind of ['mode', 'motion']) {
        const value = look[kind];
        if (typeof value !== 'string' || value === (root.dataset[kind] || 'system')) continue;
        root.dataset[kind] = value;
        document.body.dataset[kind] = value;
        changed[kind] = value;
    }
    window.dispatchEvent(new CustomEvent('magnetic:settings', { detail: { ...look, changed } }));
}

function listen() {
    if (events !== null) events.close();
    events = new EventSource('/settings/person/events');
    events.onmessage = (message) => {
        try { apply(JSON.parse(message.data)); } catch { /* not a look */ }
    };
}

function written(change, look) {
    if (change.persona !== undefined) {
        if (channel !== null) channel.postMessage('persona');
        listen();
    }
    apply(look);
}

async function write(change) {
    const response = await fetch('/settings/person', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) });
    if (!response.ok) throw new Error('The settings were not saved');
    const look = await response.json();
    written(change, look);
    return look;
}

if (channel !== null) channel.onmessage = () => listen();
window.magneticSettings = { write, written };
listen();
`;
