import { fill, textsOf } from '../http/text.js';
import type { UiInstanceRepository } from '../../stateui/index.js';
import type { PageLook } from '../http/pages.js';
import { isLanguage, LANGUAGE_NAMES, SETTING_KEYS } from '../person/settings.js';
import type { SettingKey, SettingsSet } from '../person/settings.js';

/** The system seed's app of "Your apps" (magnetic's `scripts/system/home.mjs`), served at `/` */
export const HOME_PAGE = 'magnetic-home';

/** The persona menu's option for the base settings: never a persona's name, which starts with a letter */
export const BASE_PERSONA = '-';

/** The models of Your apps' data: the inspector leaves them out of a person's copy */
export const HOME_MODELS: readonly string[] = ['magnetic-home', 'magnetic-card'];

/** The person binding of Your apps that holds the page's own fields, the tab shown among them */
export const HOME_BINDING = 'home';

/** The tab Your apps opens on when the person kept none */
export const FIRST_TAB = 'apps';

/** A tab's key as a page names it: a person's own copy of Your apps may have tabs of its own */
const TAB_KEY = /^[A-Za-z][A-Za-z0-9-]{0,62}$/;

/** Whether a value can be a tab's key */
export function isTabKey(value: unknown): value is string {
    return typeof value === 'string' && TAB_KEY.test(value);
}

/**
 * The tab the person last showed on Your apps, kept in their instance of the page (`<person>/apps/<app>`, the records of
 * its `home` binding: docs/design/statenet-seed.md, Decisions), or the first tab
 */
export async function keptTab(instances: UiInstanceRepository, appId: string): Promise<string> {
    const tab = (await instances.getData(appId, HOME_BINDING)).value?.records['tab'];
    return isTabKey(tab) ? tab : FIRST_TAB;
}

/** Keeps the tab shown in the person's instance of Your apps; the page runs unsynced, so nothing else writes there */
export async function keepTab(instances: UiInstanceRepository, appId: string, tab: string): Promise<void> {
    const kept = (await instances.getData(appId, HOME_BINDING)).value;
    await instances.writeData(appId, HOME_BINDING, { model: HOME_MODELS[0] as string, records: { ...(kept?.records ?? {}), tab } });
}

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
    /** The app's own count for the person, which its logic sets with `badge` (docs/design/stateui-hard-ip-gaps.md, G5); 0 shows none */
    readonly badge?: number;
}

/** A notice as Your apps lists it */
export interface HomeNotice {
    readonly id: string;
    readonly app: string;
    readonly title: string;
    readonly body: string;
    /** Opens it: marks it read and goes to its page */
    readonly href: string;
    readonly read: boolean;
    /** When it came, in words */
    readonly when: string;
}

/** How notices reach the person, and the key a browser subscribes to push with when the server sends push */
export interface HomeNoticeSettings {
    readonly emailNotices: boolean;
    readonly pushNotices: boolean;
    readonly dailyDigest: boolean;
    readonly push?: { readonly key: string; readonly worker: string };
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
    /** Whether the person runs the server: Admin shows */
    readonly admin?: boolean;
    readonly usage?: HomeUsage;
    readonly person?: { readonly name: string; readonly email: string };
    /** How many changes people asked for wait for this person's decision (docs/design/statenet-requests.md, R3c) */
    readonly requests?: number;
    /**
     * The person's personas, each a sparse set by name, and the one this device uses ('' for the base settings): the
     * Profile tab lists them to edit, and its persona menu shows while there is one (docs/design/person-settings.md)
     */
    readonly personas?: Readonly<Record<string, SettingsSet>>;
    readonly persona?: string;
    /** The person's newest notices, and how many are unread (G5) */
    readonly notices?: readonly HomeNotice[];
    readonly unread?: number;
    readonly noticeSettings?: HomeNoticeSettings;
}

/**
 * A persona as the Profile tab's cards and form read it: what it sets in words, and each setting, or '-' where it
 * leaves it to the base
 */
export type PersonaCard = { readonly id: string; readonly name: string; readonly note: string } & Readonly<Record<SettingKey, string>>;

/** What a persona sets, in words ("Appearance: Dark · Motion: Reduced · Deutsch") */
export function personaNote(set: SettingsSet, language: PageLook['language']): string {
    const t = textsOf(language);
    const words = (key: string): string => (t as unknown as Record<string, string | undefined>)[key] ?? key;
    const parts = [
        ...(set.mode === undefined ? [] : [`${t['prefs.mode']}: ${words(`prefs.${set.mode}`)}`]),
        ...(set.motion === undefined ? [] : [`${t['prefs.motion']}: ${words(`prefs.${set.motion}`)}`]),
        ...(set.language === undefined ? [] : [isLanguage(set.language) ? LANGUAGE_NAMES[set.language] : set.language])
    ];
    return parts.length === 0 ? t['prefs.personaEmpty'] : parts.join(' · ');
}

/** A persona's card: its name, its note and its settings, '-' for one it leaves to the base */
function personaCard(name: string, set: SettingsSet, language: PageLook['language']): PersonaCard {
    const settings = Object.fromEntries(SETTING_KEYS.map((key) => [key, set[key] ?? BASE_PERSONA])) as Record<SettingKey, string>;
    return { id: name, name, note: personaNote(set, language), ...settings };
}

/** The cards of a list, keyed by id in their order, as a record grid reads them */
function byId(cards: readonly HomeCard[]): Record<string, HomeCard> {
    return Object.fromEntries(cards.map((card) => [card.id, card]));
}

/**
 * What the page writes into Your apps once it is ready, by state path (src/http/appPage.ts): the lists of cards and the
 * person's record, whose `opensOn` is the tab the person last showed (`keptTab`): the page's logic shows it and keeps a
 * new choice. The look and language are not data: the page loads the app in them (`$.theme.active`,
 * `$.locale`), and its Profile tab's menus write the person's settings (`/assets/app-page.js`)
 */
export function homeData(data: HomeData, look: PageLook, tab: string = FIRST_TAB): Record<string, unknown> {
    const sets = data.personas ?? {};
    const personas = Object.keys(sets);
    const usage = data.usage ?? { line: '', today: '', usedCents: 0, totalCents: 1, tone: 'accent' };
    const requests = data.requests ?? 0;
    return {
        '$.data.apps': byId(data.apps),
        '$.data.orgs': byId(data.orgs ?? []),
        '$.data.invites': byId(data.invites ?? []),
        '$.data.notices': Object.fromEntries((data.notices ?? []).map((notice) => [notice.id, notice])),
        '$.data.home': {
            opensOn: tab,
            requestsLine: requests === 0 ? '' : fill(textsOf(look.language)['home.requestsWaiting'], { count: String(requests) }),
            admin: data.admin === true,
            name: data.person?.name ?? '',
            email: data.person?.email ?? '',
            persona: data.persona === undefined || data.persona === '' ? BASE_PERSONA : data.persona,
            personas: Object.fromEntries([[BASE_PERSONA, { _label: textsOf(look.language)['prefs.basePersona'] }], ...personas.map((name) => [name, { _label: name }])]),
            personaSets: Object.fromEntries(Object.entries(sets).map(([name, set]) => [name, personaCard(name, set, look.language)])),
            usageLine: usage.line,
            usageToday: usage.today,
            usedCents: usage.usedCents,
            totalCents: Math.max(1, usage.totalCents),
            usageTone: usage.tone,
            unread: data.unread ?? 0,
            emailNotices: data.noticeSettings?.emailNotices ?? true,
            pushNotices: data.noticeSettings?.pushNotices ?? false,
            dailyDigest: data.noticeSettings?.dailyDigest ?? false,
            pushKey: data.noticeSettings?.push?.key ?? '',
            pushWorker: data.noticeSettings?.push?.worker ?? ''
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
