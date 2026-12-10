import type { UiDocument } from '../domain/UiApp.js';
import { collectIconNames } from './collectIconNames.js';
import type { ComponentCatalog, ComponentEntry } from './ports/ComponentCatalog.js';

const entries: Record<string, Partial<ComponentEntry>> = {
    icon: { tier: 'root', shape: { properties: { name: { type: 'icon' }, size: { type: 'string' } } } },
    panel: { tier: 'root', shape: { properties: { padding: { type: 'string' } } } },
    badgeRow: { tier: 'composed', tree: { component: 'panel', children: { mark: { component: 'icon', name: 'star' } } } }
};

const catalog: Pick<ComponentCatalog, 'get'> = { get: (name: string) => entries[name] as ComponentEntry | undefined };

describe('collectIconNames', () => {
    it('should collect an icon name set by an override of an owner composed component', () => {
        // Arrange
        const document = {
            composed: { point: { component: 'panel', children: { icon: { component: 'icon', name: 'puzzle' } } } },
            screens: { home: { root: { component: 'point', children: { icon: { name: 'palette' } } } } }
        } as unknown as UiDocument;

        // Act
        const names = collectIconNames(document, catalog);

        // Assert
        expect([...names].sort()).toEqual(['palette', 'puzzle']);
    });

    it('should collect an icon name set by an override of a library composed component', () => {
        // Arrange
        const document = { screens: { home: { root: { component: 'badgeRow', children: { mark: { name: 'bolt' } } } } } } as unknown as UiDocument;

        // Act
        const names = collectIconNames(document, catalog);

        // Assert
        expect([...names]).toEqual(['bolt']);
    });

    it('should not read a string as an icon when the property is not typed icon', () => {
        // Arrange
        const document = { composed: { point: { component: 'panel', children: { icon: { component: 'icon', size: 'lg' } } } }, screens: { home: { root: { component: 'point', padding: 'lg' } } } } as unknown as UiDocument;

        // Act
        const names = collectIconNames(document, catalog);

        // Assert
        expect([...names]).toEqual([]);
    });

    it('should stop at a composed component that contains itself', () => {
        // Arrange
        const document = { composed: { loop: { component: 'loop', children: { icon: { component: 'icon', name: 'repeat' } } } }, screens: { home: { root: { component: 'loop' } } } } as unknown as UiDocument;

        // Act
        const names = collectIconNames(document, catalog);

        // Assert
        expect([...names]).toEqual(['repeat']);
    });
});
