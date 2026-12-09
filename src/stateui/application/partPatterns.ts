import { VERSION_KEY, patternComponents } from '@punyts/stateui-app/core';
import type { ComponentLibrary, PatternPart } from '@punyts/stateui-app/core';
import type { LibraryReleases } from './LibraryReleases.js';
import type { PatternCatalog, PatternEntry } from './ports/PatternCatalog.js';
import type { UiPartRepository } from './ports/UiPartRepository.js';

/** A pattern part's body without its `@version` */
function patternOf(body: object): PatternPart {
    const { [VERSION_KEY]: _version, ...pattern } = body as Record<string, unknown>;
    return pattern as unknown as PatternPart;
}

/**
 * The pattern parts an owner can start a screen from (docs/design/packs.md, "What stays in code"): its own `patterns`
 * parts (written by `ui_pattern_write`, or taken) and the newest release of each public owner's pattern (the library's
 * screen patterns among them), an own pattern winning over a library pattern of its name. Read at each call, so a
 * pattern written or released a moment ago is found. Each entry lists the components its tree uses, through the
 * component library
 */
export class PartPatterns {
    constructor(
        private readonly parts: Pick<UiPartRepository, 'list' | 'findByName'>,
        private readonly components: ComponentLibrary,
        private readonly catalogOf: (entries: readonly PatternEntry[]) => PatternCatalog,
        private readonly releases?: LibraryReleases
    ) {}

    async catalog(): Promise<PatternCatalog> {
        const entries: PatternEntry[] = [];
        for (const summary of await this.parts.list('patterns')) {
            const part = await this.parts.findByName('patterns', summary.name);
            if (part === undefined) continue;
            const pattern = patternOf(part.body);
            entries.push({ ...pattern, name: part.name, components: patternComponents(pattern, this.components) });
        }
        if (this.releases !== undefined) {
            const releases = this.releases;
            for (const release of await releases.latest(['patterns'])) {
                const pattern = patternOf(release.body);
                entries.push({ ...pattern, name: release.name, components: patternComponents(pattern, this.components), from: releases.fromOf(release) });
            }
        }
        return this.catalogOf(entries);
    }
}
