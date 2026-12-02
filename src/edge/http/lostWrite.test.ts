import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { LOST_WRITE_JS, lostWriteSaved } from './lostWrite.js';
import { SHELL_JS } from './shell.js';

describe('lostWriteSaved', () => {
    it('should say Saved when the revision moved past the one the write was sent at, and Not saved when it did not', () => {
        // Arrange
        const sentAt = 7;

        // Act
        const answers = [lostWriteSaved(sentAt, 8), lostWriteSaved(sentAt, 7)];

        // Assert
        expect(answers).toEqual([true, false]);
    });

    it('should not decide while the revision could not be read', () => {
        // Arrange
        const unread = null;

        // Act
        const answers = [lostWriteSaved(7, unread), lostWriteSaved(null, 8)];

        // Assert
        expect(answers).toEqual([null, null]);
    });

    it("should be the page script's own function", () => {
        // Arrange
        const page = runInNewContext(`${LOST_WRITE_JS}({ lostWriteSaved })`) as { lostWriteSaved: typeof lostWriteSaved };

        // Act
        const answer = page.lostWriteSaved(3, 4);

        // Assert
        expect(answer).toBe(true);
        expect(SHELL_JS).toContain(LOST_WRITE_JS);
    });
});
