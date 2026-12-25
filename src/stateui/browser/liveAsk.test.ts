import { liveAsk } from './liveAsk.js';
import type { LiveFollows, LiveTarget } from './liveAsk.js';

/** A live app that records what it is asked */
function liveTarget(): LiveTarget & { readonly asked: unknown[]; readonly values: Record<string, unknown> } {
    const asked: unknown[] = [];
    const values: Record<string, unknown> = {};
    return {
        asked,
        values,
        navigate: (screen) => asked.push({ navigate: screen }),
        view: (change) => asked.push({ view: change }),
        draw: (document) => asked.push({ draw: document }),
        undraw: () => asked.push({ undraw: true }),
        snapshot: () => ({ document: { screens: { home: { root: { component: 'panel', children: {} } } } }, data: {} }),
        liveStore: () => ({ peek: (path) => values[path], set: (path, value) => { values[path] = value; }, on: () => undefined, off: () => undefined })
    };
}

const follows = (): LiveFollows => ({ data: false, stop: () => undefined });
const raise = (): void => undefined;

describe('liveAsk', () => {
    it('should send the live app to a screen and show it in a language', () => {
        // Arrange
        const live = liveTarget();

        // Act
        const navigated = liveAsk(live, { navigate: 'about' }, raise, follows(), {});
        const viewed = liveAsk(live, { view: { locale: 'de', theme: 'dark' } }, raise, follows(), {});

        // Assert
        expect([navigated, viewed]).toEqual([true, true]);
        expect(live.asked).toEqual([{ navigate: 'about' }, { view: { locale: 'de', theme: 'dark' } }]);
    });

    it('should set a value of a node in the running app only', () => {
        // Arrange
        const live = liveTarget();

        // Act
        const answer = liveAsk(live, { set: { path: '$.screens.home.root', name: 'open', value: true } }, raise, follows(), {});

        // Assert
        expect(answer).toBe(true);
        expect(live.values).toEqual({ '$.screens.home.root.open': true });
    });

    it('should answer null for a write it cannot draw, and refuse what is not an ask', () => {
        // Arrange
        const live = liveTarget();

        // Act
        const drawn = liveAsk(live, { draw: [{ op: 'set', path: '$.screens.missing.root', value: {} }] }, raise, follows(), {});
        const refused = () => liveAsk(live, { fly: true }, raise, follows(), {});

        // Assert
        expect(drawn).toBeNull();
        expect(refused).toThrow('not a live ask');
        expect(live.asked).toEqual([]);
    });
});
