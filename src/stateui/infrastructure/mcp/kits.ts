import { ARCHETYPES, isArchetype } from '@punyts/stateui-app/core';
import type { Archetype } from '@punyts/stateui-app/core';
import { ARCHETYPE_GUIDES, archetypeGuideText } from '../../application/archetypeGuides.js';
import { GUIDE_TOPICS } from './guide.js';
import { pointerLine } from './instructions.js';
import { fail } from './toolKit.js';
import type { ToolOutcome } from './toolKit.js';

/**
 * The tool groups several kits share (docs/design/mcp-archetype-kits.md): office tools for decks, documents and
 * workbooks, scene tools for 3D, play-loop tools for games and drawing tools for diagrams and 2D games. A kit includes
 * a group's definitions, never copies of them under other names
 */
export const KIT_GROUPS = ['office', 'scene', 'play', 'drawing'] as const;

export type KitGroup = (typeof KIT_GROUPS)[number];

/** The groups each archetype's kit includes; the app kit has none */
export const KIT_GROUPS_OF: Readonly<Record<Archetype, readonly KitGroup[]>> = Object.freeze({
    app: [],
    deck: ['office'],
    document: ['office'],
    workbook: ['office'],
    diagram: ['drawing'],
    game2d: ['drawing', 'play'],
    model3d: ['scene'],
    game3d: ['scene', 'play']
});

/** The tools of each group; a group no tools are written for yet is empty */
export type KitGroupTools<T> = Partial<Readonly<Record<KitGroup, readonly T[]>>>;

/** What one archetype's kit adds to the core: its tools and its instructions */
export interface Kit<T> {
    readonly archetype: Archetype;
    readonly tools: readonly T[];
    /** The archetype's build steps and the pointer lines of its kit topics: at most a topic's length */
    readonly instructions: string;
}

/**
 * The instructions of an archetype's kit: its guide (what it is, its steps, its topics, how to search), then one
 * pointer line for each kit topic it reads, which the core instructions leave out. `ui_guide <archetype>` answers it
 */
export function kitInstructions(archetype: Archetype): string {
    const reads = new Set(ARCHETYPE_GUIDES[archetype].topics);
    const pointers = GUIDE_TOPICS.filter((topic) => topic.kit === true && reads.has(topic.name)).map(pointerLine);
    return pointers.length > 0 ? `${archetypeGuideText(archetype)}\n\n${pointers.join('\n')}` : archetypeGuideText(archetype);
}

/** Every archetype's kit, from the tools of the groups */
export function createKits<T>(groups: KitGroupTools<T> = {}): Readonly<Record<Archetype, Kit<T>>> {
    return Object.freeze(
        Object.fromEntries(ARCHETYPES.map((archetype) => [archetype, { archetype, tools: KIT_GROUPS_OF[archetype].flatMap((group) => groups[group] ?? []), instructions: kitInstructions(archetype) }]))
    ) as unknown as Readonly<Record<Archetype, Kit<T>>>;
}

/** The archetype a successful call loads: `archetype` of ui_app_create and ui_app_configure, the topic of ui_guide */
export function archetypeLoadedBy(name: string, args: Readonly<Record<string, unknown>>): Archetype | undefined {
    const value = name === 'ui_guide' ? args['topic'] : name === 'ui_app_create' || name === 'ui_app_configure' ? args['archetype'] : undefined;
    return isArchetype(value) ? value : undefined;
}

/** How a session's kits are listed: one at a time, loaded by the archetype, or every kit from the start for a client that does not list the tools again */
export type KitMode = 'one' | 'all';

/** What a call to a session's tools found: a tool listed now, a tool of kits not loaded, or nothing */
export type KitLookup<T> = { readonly tool: T } | { readonly notLoaded: readonly Archetype[] } | undefined;

/**
 * One session's tools: the core and the kit loaded (docs/design/mcp-archetype-kits.md). The MCP server and the node's
 * server keep one per MCP session; `all` lists every kit's tools from the start, so loading only answers the
 * instructions
 */
export class KitSession<T extends { readonly name: string }> {
    private loadedKit: Archetype | undefined;
    private readonly allTools: readonly T[];

    constructor(
        private readonly core: readonly T[],
        private readonly kits: Readonly<Record<Archetype, Kit<T>>>,
        private readonly mode: KitMode = 'one'
    ) {
        const seen = new Set<string>();
        this.allTools = [...core, ...ARCHETYPES.flatMap((archetype) => kits[archetype].tools)].filter((tool) => !seen.has(tool.name) && seen.add(tool.name) !== undefined);
    }

    /** The archetype whose kit is loaded; undefined before the first load */
    get loaded(): Archetype | undefined {
        return this.loadedKit;
    }

    /** The tools listed now: the core and the loaded kit's, or every tool once in `all` */
    tools(): readonly T[] {
        if (this.mode === 'all') return this.allTools;
        return this.loadedKit === undefined ? this.core : [...this.core, ...this.kits[this.loadedKit].tools];
    }

    /** The tool of a call, or the archetypes whose kits hold it when none of them is loaded */
    find(name: string): KitLookup<T> {
        const tool = this.tools().find((entry) => entry.name === name);
        if (tool !== undefined) return { tool };
        const holders = ARCHETYPES.filter((archetype) => this.kits[archetype].tools.some((entry) => entry.name === name));
        return holders.length > 0 ? { notLoaded: holders } : undefined;
    }

    /** Loads an archetype's kit in place of the one before; true when the listed tools changed */
    load(archetype: Archetype): boolean {
        const before = this.tools();
        this.loadedKit = archetype;
        const after = this.tools();
        return before.length !== after.length || before.some((tool, at) => tool !== after[at]);
    }

    /**
     * After a call: a successful call that names an archetype loads its kit. ui_app_create and ui_app_configure answer
     * the kit's instructions as `kit`, since MCP gives server instructions only at the start; ui_guide answers them
     * already. `changed` says whether the listed tools changed, for `tools/list_changed`
     */
    afterCall(name: string, args: Readonly<Record<string, unknown>>, outcome: ToolOutcome): { readonly outcome: ToolOutcome; readonly changed: boolean } {
        if (outcome.isError) return { outcome, changed: false };
        const archetype = archetypeLoadedBy(name, args);
        if (archetype === undefined) return { outcome, changed: false };
        const changed = this.load(archetype);
        if (name === 'ui_guide') return { outcome, changed };
        return { outcome: { ...outcome, body: { ...outcome.body, kit: { archetype, instructions: this.kits[archetype].instructions } } }, changed };
    }
}

/** The answer to a call of a tool whose kit is not loaded: it names the archetypes to load */
export function kitNotLoaded(name: string, archetypes: readonly Archetype[]): ToolOutcome {
    return fail('kit-not-loaded', `${name} is a tool of the ${archetypes.join(' or ')} kit: set the app's archetype with ui_app_configure, or read ui_guide ${archetypes[0] ?? ''}, to load it`, { tool: name, archetypes });
}
