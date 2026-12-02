import { fill, textsOf } from '../http/text.js';
import type { Preferences } from '../stores/preferences.js';

/** The system seed's app of "Your apps" (stateui-mcp's `scripts/system/home.mjs`), served at `/` */
export const HOME_PAGE = 'magnetic-home';

/** The models of Your apps' data: the inspector leaves them out of a person's copy */
export const HOME_MODELS: readonly string[] = ['magnetic-home', 'magnetic-card'];

/** One card of Your apps: an app, an org or an invite */
export interface HomeCard {
    readonly id: string;
    readonly name: string;
    /** A line under the name: when it changed, or who shared it */
    readonly note: string;
    /** An app of the person's own: no Shared mark */
    readonly own?: boolean;
    /** An app of theirs, or a share they accepted: it opens on a press. False while a share waits for Accept or Reject */
    readonly answered?: boolean;
}

/** The person's agent use, in words and in cents for the ring */
export interface HomeUsage {
    /** "You have used $1.20 of $5.00." */
    readonly line: string;
    /** "Today: $0.20" */
    readonly today: string;
    readonly usedCents: number;
    /** What they may use in all; the used cents again when there is no limit, which fills the ring */
    readonly totalCents: number;
    readonly tone: 'accent' | 'warning' | 'danger';
}

/** What Your apps shows: the person's apps and the apps shared with them, their orgs, the invites waiting for them, their agent use and who they are */
export interface HomeData {
    /** The shares waiting for an answer, then the person's own apps, then the shares they accepted */
    readonly apps: readonly HomeCard[];
    /** An org's id, its name, and the person's role in words */
    readonly orgs?: readonly HomeCard[];
    /** An invite's id, "Join <org>", and the role and who sent it */
    readonly invites?: readonly HomeCard[];
    /** False: Make an org hides, as nobody makes one */
    readonly makeOrgs?: boolean;
    /** Whether the person runs the server: Admin shows */
    readonly admin?: boolean;
    readonly usage?: HomeUsage;
    readonly person?: { readonly name: string; readonly email: string };
    /** How many changes people asked for wait for this person's decision (docs/design/statenet-requests.md, R3c) */
    readonly requests?: number;
}

/** The cards of a list, keyed by id in their order, as a record grid reads them */
function byId(cards: readonly HomeCard[]): Record<string, HomeCard> {
    return Object.fromEntries(cards.map((card) => [card.id, card]));
}

/**
 * What the page writes into Your apps once it is ready, by state path (src/http/appPage.ts): the lists of cards and the
 * person's record, whose `modeNow` and `languageNow` let the page's logic tell a choice from the server's own write
 */
export function homeData(data: HomeData, prefs: Preferences): Record<string, unknown> {
    const usage = data.usage ?? { line: '', today: '', usedCents: 0, totalCents: 1, tone: 'accent' };
    const requests = data.requests ?? 0;
    return {
        '$.data.apps': byId(data.apps),
        '$.data.orgs': byId(data.orgs ?? []),
        '$.data.invites': byId(data.invites ?? []),
        '$.data.home': {
            requestsLine: requests === 0 ? '' : fill(textsOf(prefs.language)['home.requestsWaiting'], { count: String(requests) }),
            admin: data.admin === true,
            makeOrg: data.makeOrgs !== false,
            name: data.person?.name ?? '',
            email: data.person?.email ?? '',
            mode: prefs.mode,
            modeNow: prefs.mode,
            language: prefs.language,
            languageNow: prefs.language,
            usageLine: usage.line,
            usageToday: usage.today,
            usedCents: usage.usedCents,
            totalCents: Math.max(1, usage.totalCents),
            usageTone: usage.tone
        }
    };
}

/** The lists a Your apps page carries, read back from its HTML: what a person saw (tests, `homeOf`) */
export function homeOfPage(html: string): HomeData {
    const json = /<script type="application\/json" id="page-app-data">(.*?)<\/script>/s.exec(html)?.[1];
    if (json === undefined) return { apps: [] };
    const data = JSON.parse(json) as Record<string, Record<string, HomeCard> | undefined>;
    const list = (path: string): HomeCard[] => Object.values(data[path] ?? {});
    return { apps: list('$.data.apps'), orgs: list('$.data.orgs'), invites: list('$.data.invites') };
}
