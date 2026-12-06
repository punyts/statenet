import type { Language, Mode, Motion } from '../person/settings.js';

/**
 * How a page of Magnetic looks and speaks: the person's settings in use (docs/design/person-settings.md), or the
 * browser's language and the system's mode and motion
 */
export interface PageLook {
    readonly language: Language;
    readonly mode: Mode;
    /** Absent: the system's */
    readonly motion?: Motion;
}

/** The colours of Magnetic's pages: light, then dark from the system unless the person chose light, or dark by choice */
export function schemeCss(light: string, dark: string): string {
    return `:root { color-scheme: light dark; ${light} }
:root[data-mode="light"] { color-scheme: light; }
:root[data-mode="dark"] { color-scheme: dark; ${dark} }
@media (prefers-color-scheme: dark) { :root:not([data-mode="light"]) { ${dark} } }`;
}

/** The opening `<html>` of a page in a language, mode and motion */
export function htmlOpen(look: PageLook): string {
    return `<html lang="${look.language}" data-mode="${look.mode}" data-motion="${look.motion ?? 'system'}">`;
}

/** An app another person shared with the user */
export interface SharedApp {
    readonly appId: string;
    readonly name: string;
    readonly right: 'view' | 'use';
    readonly ownerName: string;
}
