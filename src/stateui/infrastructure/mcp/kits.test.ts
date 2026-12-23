import { ARCHETYPES } from '@punyts/stateui-app/core';
import { GUIDE_TOPICS, MAX_TOPIC_CHARS } from './guide.js';
import { buildServerInstructions, pointerLine } from './instructions.js';
import { archetypeLoadedBy, createKits, KIT_GROUPS_OF, KitSession, kitInstructions, kitNotLoaded } from './kits.js';
import { succeed } from './toolKit.js';

interface Named {
    readonly name: string;
}

const core: readonly Named[] = [{ name: 'ui_guide' }, { name: 'ui_app_configure' }];
const office: Named = { name: 'ui_slide_place' };
const scene: Named = { name: 'ui_rig_pose' };

describe('kits', () => {
    it('should leave the kit topics out of the core instructions and give each a pointer line in a kit', () => {
        // Arrange
        const kitTopics = GUIDE_TOPICS.filter((topic) => topic.kit === true);

        // Act
        const core = buildServerInstructions([]);
        const inKits = ARCHETYPES.map((archetype) => kitInstructions(archetype)).join('\n');

        // Assert
        expect(kitTopics.length).toBeGreaterThan(0);
        for (const topic of kitTopics) {
            expect(core).not.toContain(pointerLine(topic));
            expect(inKits).toContain(pointerLine(topic));
        }
    });

    it('should keep every kit\'s instructions within a topic\'s length', () => {
        // Arrange
        const kits = createKits<Named>();

        // Act
        const lengths = ARCHETYPES.map((archetype) => kits[archetype].instructions.length);

        // Assert
        for (const length of lengths) expect(length).toBeLessThanOrEqual(MAX_TOPIC_CHARS);
    });

    it('should give a kit the tools of its groups, shared by the kits that include a group', () => {
        // Arrange
        const groups = { office: [office], scene: [scene] };

        // Act
        const kits = createKits<Named>(groups);

        // Assert
        expect(KIT_GROUPS_OF.deck).toContain('office');
        expect(kits.deck.tools).toEqual([office]);
        expect(kits.workbook.tools[0]).toBe(office);
        expect(kits.game3d.tools).toEqual([scene]);
        expect(kits.app.tools).toEqual([]);
    });

    it('should list the core and the loaded kit, and say when the list changed', () => {
        // Arrange
        const session = new KitSession(core, createKits<Named>({ office: [office], scene: [scene] }));

        // Act
        const first = session.load('deck');
        const listed = session.tools().map((tool) => tool.name);
        const again = session.load('document');
        const swapped = session.load('model3d');

        // Assert
        expect(first).toBe(true);
        expect(listed).toEqual(['ui_guide', 'ui_app_configure', 'ui_slide_place']);
        expect(again).toBe(false);
        expect(swapped).toBe(true);
        expect(session.tools().map((tool) => tool.name)).toEqual(['ui_guide', 'ui_app_configure', 'ui_rig_pose']);
    });

    it('should find a tool of a kit not loaded as not loaded, naming its archetypes', () => {
        // Arrange
        const session = new KitSession(core, createKits<Named>({ office: [office] }));

        // Act
        const found = session.find('ui_slide_place');

        // Assert
        expect(found).toEqual({ notLoaded: ['deck', 'document', 'workbook'] });
        expect(session.find('ui_nothing')).toBeUndefined();
        expect(kitNotLoaded('ui_slide_place', ['deck']).body).toMatchObject({ error: 'kit-not-loaded', archetypes: ['deck'] });
    });

    it('should list every tool once from the start in all', () => {
        // Arrange
        const session = new KitSession(core, createKits<Named>({ office: [office], scene: [scene], play: [office] }), 'all');

        // Act
        const listed = session.tools().map((tool) => tool.name);
        const changed = session.load('deck');

        // Assert
        expect(listed).toEqual(['ui_guide', 'ui_app_configure', 'ui_slide_place', 'ui_rig_pose']);
        expect(changed).toBe(false);
    });

    it('should load the kit a successful call names and answer its instructions from ui_app_configure', () => {
        // Arrange
        const kits = createKits<Named>({ office: [office] });
        const session = new KitSession(core, kits);

        // Act
        const configured = session.afterCall('ui_app_configure', { name: 'pitch', archetype: 'deck' }, succeed({ name: 'pitch', revision: 2 }));
        const guided = session.afterCall('ui_guide', { topic: 'workbook' }, succeed({ topic: 'workbook', text: '' }));
        const failed = session.afterCall('ui_app_configure', { name: 'pitch', archetype: 'game3d' }, { isError: true, body: { error: 'not-found' } });

        // Assert
        expect(configured.changed).toBe(true);
        expect(configured.outcome.body).toMatchObject({ name: 'pitch', kit: { archetype: 'deck', instructions: kits.deck.instructions } });
        expect(guided.changed).toBe(false);
        expect(guided.outcome.body).not.toHaveProperty('kit');
        expect(session.loaded).toBe('workbook');
        expect(failed.changed).toBe(false);
        expect(archetypeLoadedBy('ui_guide', { topic: 'logic' })).toBeUndefined();
    });
});
