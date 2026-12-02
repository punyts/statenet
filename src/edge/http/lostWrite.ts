/**
 * A write of the app whose answer was lost: the connection dropped while it was sent, so the page cannot tell from the
 * answer whether the server made it. After the reconnect the editor reads the app's revision from the server and decides
 * from it: a write moves the revision on from the one it was sent at, so a revision past that one says the write was
 * made ("Saved"), and the same one says it was not ("Not saved").
 *
 * The function is also the page script's own: `LOST_WRITE_JS` is its text, so it stays self-contained.
 */

/**
 * Whether a lost write was made: true when the server's revision `now` is past `sentAt`, the revision the write was sent
 * at; false when it is not; null when either is unknown (still offline), so the next reconnect asks again
 */
export function lostWriteSaved(sentAt: number | null, now: number | null): boolean | null {
    if (typeof sentAt !== 'number' || typeof now !== 'number') return null;
    return now > sentAt;
}

/** The function above as page script text */
export const LOST_WRITE_JS = `${lostWriteSaved.toString()}\n`;
