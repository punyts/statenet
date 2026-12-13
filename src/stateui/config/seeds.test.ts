import { afterEach, describe, expect, it } from 'vitest';
import { createStatenetParts } from './statenetParts.js';
import { installStarters, SHAPE_SHOWCASE_PREFIX, shapeStarters } from './seeds.js';
import { SHAPES_OWNER_ID } from './workspaceServices.js';
import { SHOWCASE_APP } from './seeds.js';
import type { UiPartBodies } from '../domain/UiPart.js';

const closers: Array<() => Promise<void>> = [];
const quiet = { info: () => undefined };

afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
});

function parts(): ReturnType<typeof createStatenetParts> {
    const made = createStatenetParts({});
    closers.push(() => made.close());
    return made;
}

describe('the shapes showcase starters', () => {
    it('should hold the shapes showcase apps, their scheme themes and a link to the shapes org for every shape they draw', async () => {
        // Arrange
        const names = (value: unknown, found: Set<string>): Set<string> => {
            if (Array.isArray(value)) value.forEach((item) => names(item, found));
            else if (typeof value === 'object' && value !== null) for (const [key, child] of Object.entries(value)) key === 'component' && typeof child === 'string' ? found.add(child) : names(child, found);
            return found;
        };

        // Act
        const seed = await shapeStarters();

        // Assert
        const apps = seed.filter((namespace) => (namespace.state['@part'] as { kind: string }).kind === 'apps');
        const themes = seed.filter((namespace) => (namespace.state['@part'] as { kind: string }).kind === 'themes');
        const links = new Map(seed.filter((namespace) => '@link' in namespace.state).map((namespace) => [namespace.path.split('/')[1] as string, namespace.state]));
        expect(apps.map((app) => app.path.split('/')[1])).toEqual([`${SHAPE_SHOWCASE_PREFIX}clipart`, `${SHAPE_SHOWCASE_PREFIX}engineering`, `${SHAPE_SHOWCASE_PREFIX}infographics`, `${SHAPE_SHOWCASE_PREFIX}mechanical`, `${SHAPE_SHOWCASE_PREFIX}places`, `${SHAPE_SHOWCASE_PREFIX}software`, `${SHAPE_SHOWCASE_PREFIX}work`, `${SHAPE_SHOWCASE_PREFIX}world`]);
        expect(themes.map((theme) => theme.path.split('/')[1])).toEqual(['duotone', 'mono', 'outline', 'spectrum', 'tritone'].map((scheme) => `${SHAPE_SHOWCASE_PREFIX}${scheme}`));
        expect(apps.length + themes.length + links.size).toBe(seed.length);
        const drawn = [...names(apps.map((app) => app.state), new Set())].filter((name) => name.startsWith('universal.'));
        expect(drawn.length).toBeGreaterThan(300);
        for (const name of drawn) expect(links.get(name)?.['@link'], name).toMatchObject({ owner: SHAPES_OWNER_ID, name, range: expect.stringMatching(/^\^1\./) });
        for (const state of links.values()) expect(Object.keys(state).sort()).toEqual(['@link', '@part']);
    });

    it('should add the shapes showcase to a workspace that holds parts, and leave a deleted one deleted', async () => {
        // Arrange
        const made = parts();
        await made.parts.create({ kind: 'models', name: 'product', body: { fields: { title: { type: 'string' } } } as UiPartBodies['models'] });

        // Act
        await installStarters({ parts: made.parts, report: quiet });
        const places = await made.parts.findByName('apps', `${SHAPE_SHOWCASE_PREFIX}places`);
        await made.parts.delete('apps', `${SHAPE_SHOWCASE_PREFIX}places`, places?.revision ?? 0);
        const again = await installStarters({ parts: made.parts, report: quiet });

        // Assert
        const apps = (await made.parts.list('apps')).map((app) => app.name);
        expect(apps).toContain(`${SHAPE_SHOWCASE_PREFIX}software`);
        expect(apps).toContain(`${SHAPE_SHOWCASE_PREFIX}engineering`);
        expect(apps).not.toContain(`${SHAPE_SHOWCASE_PREFIX}places`);
        expect(apps).not.toContain(SHOWCASE_APP);
        expect(again).toBe(false);
    });
});
