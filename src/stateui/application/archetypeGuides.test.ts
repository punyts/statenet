import { describe, expect, it } from 'vitest';
import { ARCHETYPES } from '@punyts/stateui-app/core';
import { GUIDE_TOPIC_NAMES } from '../infrastructure/mcp/guide.js';
import { ARCHETYPE_GUIDES, archetypeGuideText, archetypeKnowledge, archetypesText } from './archetypeGuides.js';
import { rankForArchetype } from './archetypeRanking.js';

describe('archetype guides', () => {
    it('should give every archetype a guide whose topics exist', () => {
        // Arrange
        const topics = new Set(GUIDE_TOPIC_NAMES);

        // Act
        const missing = ARCHETYPES.flatMap((archetype) => ARCHETYPE_GUIDES[archetype].topics.filter((topic) => !topics.has(topic)));

        // Assert
        expect(missing).toEqual([]);
        expect(Object.keys(ARCHETYPE_GUIDES)).toEqual([...ARCHETYPES]);
    });

    it('should name each archetype in the index and give each its own steps', () => {
        // Arrange
        const index = archetypesText();

        // Act
        const deck = archetypeGuideText('deck');

        // Assert
        for (const archetype of ARCHETYPES) expect(index).toContain(`- ${archetype}:`);
        expect(deck).toContain('universal.slides.deck');
        expect(deck).toContain('archetype any');
    });

    it('should read every knowledge kind for an app and the guide for a game', () => {
        // Arrange
        const archetypes = ['app', 'game2d'] as const;

        // Act
        const kinds = archetypes.map(archetypeKnowledge);

        // Assert
        expect(kinds).toEqual([undefined, ['guide']]);
    });

    it('should rank what fits first, mark the rest outside and call a result weak whose best is outside', () => {
        // Arrange
        const result = { results: [{ name: 'a' }, { name: 'b' }], weak: false };

        // Act
        const ranked = rankForArchetype(result, (name) => name === 'z', 2);

        // Assert
        expect(ranked.results).toEqual([{ name: 'a', outside: true }, { name: 'b', outside: true }]);
        expect(ranked.weak).toBe(true);
    });
});
