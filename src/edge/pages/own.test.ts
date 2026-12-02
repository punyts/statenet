import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { OWN_JS, ownWrites } from './own.js';

/** A page's own map: two nodes' state decided by fields of `$.data.page` and `$.data.bar` */
const OWN = {
    '$.data.page.noNotice': ['homeNoticePart.hidden'],
    '$.data.bar.look.save': ['save.variant'],
    '$.data.bar.look.open': ['openPart.variant'],
    '$.data.bar.narrow': ['openPart.hidden', 'barNoticePart.hidden']
};

/** Where each place is in the page's state */
const PATHS: Record<string, string> = {
    'openPart.hidden': '$.screens.home.children.bar.children.open.hidden',
    'barNoticePart.hidden': '$.screens.home.children.bar.children.notice.hidden'
};

describe("a node's own state in a page", () => {
    it('should take a write of a field to its nodes by id, and split a record written above such fields', () => {
        // Arrange
        const writes = [
            { path: '$.data.page', value: { notice: 'Full', noNotice: false } },
            { path: '$.data.bar', value: { zoom: '50%', look: { save: 'solid', open: 'ghost' } } },
            { path: '$.data.bar.narrow', value: true },
            { path: '$.data.other', value: 1 }
        ];

        // Act
        const placed = ownWrites(OWN, writes);

        // Assert
        expect(placed).toEqual([
            { path: '$.data.page', value: { notice: 'Full' } },
            { path: '#homeNoticePart.hidden', value: false, optional: true },
            { path: '$.data.bar', value: { zoom: '50%', look: {} } },
            { path: '#save.variant', value: 'solid', optional: true },
            { path: '#openPart.variant', value: 'ghost', optional: true },
            { path: '#openPart.hidden', value: true, optional: true },
            { path: '#barNoticePart.hidden', value: true, optional: true },
            { path: '$.data.other', value: 1 }
        ]);
    });

    it('should take a write to the state path a caller gives for a place, and keep what else a write carries', () => {
        // Arrange
        const writes = [{ path: '$.data.bar.narrow', value: true }, { path: '$.data.other', value: 1, optional: true }];

        // Act
        const placed = ownWrites(OWN, writes, (target) => PATHS[target] as string);

        // Assert
        expect(placed).toEqual([
            { path: '$.screens.home.children.bar.children.open.hidden', value: true },
            { path: '$.screens.home.children.bar.children.notice.hidden', value: true },
            { path: '$.data.other', value: 1, optional: true }
        ]);
    });

    it('should give the page scripts the text of ownWrites itself, which runs alone and answers the same', () => {
        // Arrange
        const writes = [
            { path: '$.data.page', value: { notice: 'Full', noNotice: false } },
            { path: '$.data.bar', value: { zoom: '50%', look: { save: 'solid', open: 'ghost' } }, optional: true },
            { path: '$.data.bar.narrow', value: true }
        ];

        // Act: the script runs in a context of its own, with nothing of this module or of Node in reach
        const inPage = JSON.parse(runInNewContext(`${OWN_JS}JSON.stringify(ownWrites(${JSON.stringify(OWN)}, ${JSON.stringify(writes)}))`, {}) as string) as unknown;

        // Assert
        expect(OWN_JS).toMatch(/^function ownWrites\(own, writes, place\) \{/);
        expect(OWN_JS.endsWith('}\n')).toBe(true);
        expect(inPage).toEqual(ownWrites(OWN, writes));
        expect(inPage).toContainEqual({ path: '#homeNoticePart.hidden', value: false, optional: true });
    });
});
