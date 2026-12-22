import { ARCHETYPES } from '@punyts/stateui-app/core';
import type { Archetype } from '@punyts/stateui-app/core';

/** How to build one archetype: what it is, its steps, the guide topics it reads and the knowledge it searches */
export interface ArchetypeGuide {
    /** What it is, one line */
    readonly summary: string;
    /** Its build steps, plain sentences */
    readonly steps: string;
    /** The guide topics it reads, by name */
    readonly topics: readonly string[];
    /** The knowledge kinds a search reads by default; absent, every kind */
    readonly knowledge?: readonly string[];
}

const SEARCH = 'Pass archetype to every search (ui_patterns_search, ui_components_search, ui_parts_search, knowledge_search): its own come first, the others marked outside: true, and archetype any reaches them all, as a deck that needs a chart does.';

/** The guide of each archetype (docs/design/build-archetypes.md) */
export const ARCHETYPE_GUIDES: Readonly<Record<Archetype, ArchetypeGuide>> = Object.freeze({
    app: {
        summary: 'screens over data: forms, lists, dashboards, a store or a tool',
        steps: 'The build steps of the server instructions, in order: plan, theme, data, app (a shell pattern as home), screens, sections, logic, check.',
        topics: ['parts', 'links', 'tables', 'logic', 'saving', 'texts', 'colours']
    },
    deck: {
        summary: 'slides to present, with notes, builds and narration',
        steps: 'Plan the slides and their story. A theme. ui_app_create with archetype deck and home { pattern: "universal.slides.deck" }; place a slide per child from the layouts of the library bundle universal.slides (ui_parts_search with library: true, then ui_version take). Fill each slide with texts, images and charts; speaker notes in _notes. Check with ui_screenshot.',
        topics: ['slides', 'texts', 'drawing', 'colours'],
        knowledge: ['design', 'guide']
    },
    document: {
        summary: 'pages to print or export to Word: a report, a letter, a manual',
        steps: 'Plan the pages and their headings. A theme. ui_app_create with archetype document and home { pattern: "universal.docs.report" } (or universal.docs.letter); place pages from the library bundle universal.docs. Headings, figures and tables number themselves; a list over the outline is the table of contents. Check that no page overflows its paper.',
        topics: ['documents', 'texts', 'spreadsheets'],
        knowledge: ['design', 'guide']
    },
    workbook: {
        summary: 'a spreadsheet: sheets of cells and formulas, charts of ranges',
        steps: 'Plan the sheets, their columns and formulas. ui_app_create with archetype workbook and home { pattern: "universal.sheets.editor" }; keep the workbook as a record of the model universal.sheets.workbook to share it; chart a range with universal.sheets.chart. Check the formulas with ui_state_get.',
        topics: ['spreadsheets', 'sheet-commands'],
        knowledge: ['design', 'guide']
    },
    diagram: {
        summary: 'a drawing of shapes and connectors: a flowchart, a floor plan, a network',
        steps: 'Plan the shapes and how they connect. ui_app_create with archetype diagram and a screen whose root is a drawing; take ready shapes of a notation from the library (ui_parts_search with library: true, "a BPMN user task"), connect them with connectors, and lay a tree out with treeDiagram.',
        topics: ['drawing', 'drawing-shapes', 'colours'],
        knowledge: ['guide']
    },
    game2d: {
        summary: 'a 2D game: a drawing whose shapes move under play, with keys and contact',
        steps: 'Plan the court, the bodies, the controls and the rules. ui_app_create with archetype game2d and a screen whose root is a drawing with play and keys; give each moving shape a body (dynamic, kinematic or static), velocity and bounds, control keys for the player, and logic on the drawing\'s key and the shapes\' contact events for the score and the rounds. Check with ui_interact.',
        topics: ['drawing', 'drawing-play', 'logic', 'tables'],
        knowledge: ['guide']
    },
    model3d: {
        summary: 'a 3D model: shapes, surfaces and rigged figures in a scene3d',
        steps: 'Plan the model, its parts and its surfaces. ui_app_create with archetype model3d and a screen whose root is a scene3d with lights and a camera; build from meshes, shapes and modelled solids, or take rigs and props from the universal org (ui_parts_search with library: true). Check with ui_screenshot from several cameras.',
        topics: ['scene3d', 'scene3d-models', 'scene3d-modeling', 'scene3d-shapes', 'scene3d-surface', 'scene3d-character'],
        knowledge: ['guide']
    },
    game3d: {
        summary: 'a 3D game: a scene3d with play, bodies, behaviours and travel',
        steps: 'Plan the world, the player, the rules and the rounds. ui_app_create with archetype game3d and a screen whose root is a scene3d with play; give bodies to what moves, behaviours to what acts, keys to the player, and logic on contact for the score. Take figures, props and play kits from the universal org (ui_parts_search with library: true). Check with ui_interact.',
        topics: ['scene3d', 'scene3d-play', 'scene3d-behavior', 'scene3d-travel', 'scene3d-blocks', 'scene3d-staging'],
        knowledge: ['guide']
    }
});

/** The guide text of one archetype: what it is, its steps, the topics to read and how to search */
export function archetypeGuideText(archetype: Archetype): string {
    const guide = ARCHETYPE_GUIDES[archetype];
    return [`${archetype}: ${guide.summary}.`, guide.steps, `Read the topics ${guide.topics.join(', ')} before the steps they name.`, SEARCH].join('\n\n');
}

/** The index of the archetypes: one line each, then how to choose */
export function archetypesText(): string {
    return [
        'An app has one archetype, what it is built as; ui_app_create archetype sets it (app by default) and ui_app_configure changes it. Choose it first: it picks the steps, the topics and what searches show first. ui_guide <archetype> gives its steps.',
        ARCHETYPES.map((archetype) => `- ${archetype}: ${ARCHETYPE_GUIDES[archetype].summary}`).join('\n'),
        SEARCH
    ].join('\n\n');
}

/** The knowledge kinds a search for an archetype reads by default; undefined for every kind */
export function archetypeKnowledge(archetype: Archetype): readonly string[] | undefined {
    return ARCHETYPE_GUIDES[archetype].knowledge;
}
