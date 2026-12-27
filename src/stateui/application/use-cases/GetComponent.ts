import { nearestNames } from '../../domain/nearestNames.js';
import type { JsonValue } from '../../domain/JsonValue.js';
import type { ComponentCatalog } from '../ports/ComponentCatalog.js';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import { toComponentView } from '../componentView.js';
import type { ComponentView } from '../componentView.js';

export type GetComponentResult =
    | { readonly kind: 'found'; readonly component: ComponentView }
    /** `nearest` lists up to three known names close to the one asked for; it may be empty */
    | { readonly kind: 'not-found'; readonly name: string; readonly nearest: readonly string[] };

/**
 * One component in the compact form an agent builds from (`toComponentView`): the library's, else one of the owner's
 * composed parts (`ui_composed_write`, or taken with a pattern), as the component search lists both
 */
export class GetComponent {
    constructor(
        private readonly catalog: Pick<ComponentCatalog, 'get' | 'list'>,
        private readonly parts: Pick<UiPartRepository, 'list' | 'findByName'>
    ) {}

    async execute(asked: string): Promise<GetComponentResult> {
        // A library part's full name (`universal.composed.confirmDialog`) names the component by its last segment
        const short = asked.split('.').at(-1) as string;
        const name = short !== asked && this.catalog.get(asked) === undefined && (await this.parts.findByName('components', asked)) === undefined ? short : asked;
        const entry = this.catalog.get(name);
        if (entry !== undefined) return { kind: 'found', component: toComponentView(entry) };
        const part = await this.parts.findByName('components', name);
        if (part !== undefined) return { kind: 'found', component: ownerView(part.name, part.body as unknown as Record<string, JsonValue | undefined>) };
        const owned = (await this.parts.list('components')).map((summary) => summary.name);
        return { kind: 'not-found', name: asked, nearest: nearestNames(name, [...this.catalog.list().map((item) => item.name), ...owned]) };
    }
}

/** An owner's composed part as the library's composed components are answered: its tree and exposed paths, with the search fields it has, the app it belongs to and, for a frame, its content and menu paths */
function ownerView(name: string, body: Record<string, JsonValue | undefined>): ComponentView {
    const view: Record<string, JsonValue> = { name, tier: 'composed', source: 'owner' };
    for (const key of ['category', 'summary', 'purposes', 'app', 'frame'] as const) {
        const value = body[key];
        if (value !== undefined) view[key] = value;
    }
    view['example'] = { component: name };
    if (body['tree'] !== undefined) view['tree'] = body['tree'];
    view['exposes'] = body['exposes'] ?? [];
    return view;
}
