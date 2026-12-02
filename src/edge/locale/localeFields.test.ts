import { describe, expect, it } from 'vitest';
import { textsOf } from '../http/text.js';
import { LANGUAGE_CODE } from '@punyts/stateui-app/core';
import { LOCALE_LANGUAGES, LOCALE_PAGE_ROWS } from './LocalePage.js';
import { languageToAdd, localeFields, localeRefusal } from './localeFields.js';
import type { LocaleAnswer, LocaleAnswerRow, LocaleChoice } from './localeFields.js';

const EN = textsOf('en') as unknown as Record<string, string>;
const DE = textsOf('de') as unknown as Record<string, string>;
const names: Record<string, string> = { en: 'English', de: 'German', fr: 'French' };
const nameOf = (code: string): string => names[code] ?? code;
const first: LocaleChoice = { language: '', where: 'all', onlyMissing: false, shown: LOCALE_PAGE_ROWS, added: [], newLanguage: '', chosenDefault: '', offered: ['de', 'en', 'fr', 'ja'], preview: '' };

function row(tree: string, part: string, values: Record<string, string> = {}, library: Record<string, string> = {}): LocaleAnswerRow {
    return { tree, path: `root.children.${part}._text`, part, base: part.toUpperCase(), values, library };
}

function answer(rows: LocaleAnswerRow[], languages: string[] = ['de', 'fr'], stale: { count: number }[] = []): LocaleAnswer {
    return { locale: 'en', localeSet: false, languages, library: ['de', 'es', 'fr'], trees: [{ tree: 'app', title: '' }, { tree: 'home', title: 'Home' }, { tree: 'cart', title: 'Cart' }], rows, linked: 2, stale };
}

describe("The Locale view's fields", () => {
    it('should list the default first as Default and count each language, a component translation counting as translated, each Translate named with its language', () => {
        // Arrange
        const read = answer([row('home', 'title', { de: 'Titel' }), row('home', 'close', {}, { de: 'Schließen' }), row('cart', 'pay')]);

        // Act
        const fields = localeFields(read, first, EN, nameOf);

        // Assert
        expect(fields['languages']).toEqual([
            { id: 'en', code: 'en', name: 'English · en', count: 'Default', translate: '', remove: '', isDefault: true, notDefault: false, saved: true },
            { id: 'de', code: 'de', name: 'German · de', count: '2 of 3 translated', translate: 'Translate into German', remove: 'Remove German', isDefault: false, notDefault: true, saved: true },
            { id: 'fr', code: 'fr', name: 'French · fr', count: '0 of 3 translated', translate: 'Translate into French', remove: 'Remove French', isDefault: false, notDefault: true, saved: true }
        ]);
        expect(fields.language).toBe('de');
        expect(fields['linked']).toBe('Linked texts follow their data and are not translated here: 2');
        expect(fields['noStale']).toBe(true);
    });

    it('should name Remove and its confirm in French and Spanish with the bare lowercase names Intl.DisplayNames gives', () => {
        // Arrange
        const read = answer([row('home', 'title', { de: 'Titel' })], ['de']);
        const fr = textsOf('fr') as unknown as Record<string, string>;
        const es = textsOf('es') as unknown as Record<string, string>;
        const frName = (code: string): string => new Intl.DisplayNames(['fr'], { type: 'language' }).of(code) ?? code;
        const esName = (code: string): string => new Intl.DisplayNames(['es'], { type: 'language' }).of(code) ?? code;

        // Act
        const french = localeFields(read, first, fr, frName)['languages'] as Array<Record<string, unknown>>;
        const spanish = localeFields(read, first, es, esName)['languages'] as Array<Record<string, unknown>>;

        // Assert
        expect(french[1]).toMatchObject({ remove: 'Retirer la langue allemand' });
        expect(spanish[1]).toMatchObject({ remove: 'Quitar el idioma alemán' });
        expect(fr['views.locale.removeConfirm']!.replace('{name}', 'allemand').replace('{count}', '3')).toBe('Retirer la langue allemand et ses 3 traductions ?');
        expect(es['views.locale.removeConfirm']!.replace('{name}', 'alemán').replace('{count}', '3')).toBe('¿Quitar el idioma alemán y sus 3 traducciones?');
    });

    it('should leave the default out of the languages to translate into, even when the read names it', () => {
        // Act
        const fields = localeFields(answer([row('home', 'title')], ['en', 'de']), { ...first, language: 'en' }, EN, nameOf);

        // Assert
        expect(fields['languageOptions']).toEqual({ de: { _label: 'German' } });
        expect(fields.language).toBe('de');
    });

    it('should show a row per text with where it is, its translation and the component translation as placeholder, filtered by where and to the missing ones', () => {
        // Arrange
        const read = answer([row('app', 'toast'), row('home', 'title', { de: 'Titel' }), row('home', 'close', {}, { de: 'Schließen' }), row('cart', 'pay')]);

        // Act
        const all = localeFields(read, first, EN, nameOf);
        const home = localeFields(read, { ...first, where: 'screen-home' }, EN, nameOf);
        const missing = localeFields(read, { ...first, onlyMissing: true }, EN, nameOf);

        // Assert
        expect(all['whereOptions']).toEqual({ all: { _label: 'All' }, app: { _label: 'The app itself' }, 'screen-home': { _label: 'Home' }, 'screen-cart': { _label: 'Cart' } });
        expect((all['rows'] as unknown[])[1]).toEqual({ id: 'home:root.children.title._text', where: 'Home', part: 'title', base: 'TITLE', value: 'Titel', label: 'title in German', placeholder: '', shown: 'Home · title' });
        expect((all['rows'] as unknown[])[2]).toMatchObject({ value: '', placeholder: 'Schließen' });
        expect((all['rows'] as Array<{ shown: string }>)[0]?.shown).toBe('The app itself · toast');
        expect((home['rows'] as Array<{ part: string }>).map((each) => each.part)).toEqual(['title', 'close']);
        expect((missing['rows'] as Array<{ part: string }>).map((each) => each.part)).toEqual(['toast', 'pay']);
    });

    it('should list a language the person added after the saved ones, saved with its first translation, and offer it to translate into', () => {
        // Act: Japanese added; German added too, which the app already holds
        const fields = localeFields(answer([row('home', 'title', { de: 'Titel' })], ['de']), { ...first, added: ['ja', 'de'], language: 'ja' }, EN, nameOf);

        // Assert
        expect((fields['languages'] as unknown[]).slice(1)).toEqual([
            { id: 'de', code: 'de', name: 'German · de', count: '1 of 1 translated', translate: 'Translate into German', remove: 'Remove German', isDefault: false, notDefault: true, saved: true },
            { id: 'ja', code: 'ja', name: 'ja · ja', count: 'Saved with its first translation', translate: 'Translate into ja', remove: 'Remove ja', isDefault: false, notDefault: true, saved: false }
        ]);
        expect(fields['languageOptions']).toEqual({ de: { _label: 'German' }, ja: { _label: 'ja' } });
        expect(fields.language).toBe('ja');
        expect((fields['rows'] as Array<{ label: string; value: string }>)[0]).toMatchObject({ label: 'title in ja', value: '' });
    });

    it('should offer to add the languages offered but the default and those held, then Another code, which shows its field', () => {
        // Act
        const fields = localeFields(answer([row('home', 'title')], ['de']), first, EN, nameOf);
        const added = localeFields(answer([row('home', 'title')], ['de']), { ...first, added: ['ja'] }, EN, nameOf);
        const other = localeFields(answer([row('home', 'title')], ['de']), { ...first, newLanguage: 'other' }, EN, nameOf);
        const gone = localeFields(answer([row('home', 'title')], ['de']), { ...first, newLanguage: 'de' }, EN, nameOf);

        // Assert
        expect(fields['addOptions']).toEqual({ fr: { _label: 'French' }, ja: { _label: 'ja' }, other: { _label: 'Another code' } });
        expect(fields).toMatchObject({ newLanguage: '', noOther: true });
        expect(Object.keys(added['addOptions'] as object)).toEqual(['fr', 'other']);
        expect(other).toMatchObject({ newLanguage: 'other', noOther: false });
        expect(gone).toMatchObject({ newLanguage: '', noOther: true });
        expect(LOCALE_LANGUAGES.length).toBeGreaterThanOrEqual(30);
        expect(LOCALE_LANGUAGES.every((code) => LANGUAGE_CODE.test(code))).toBe(true);
    });

    it('should offer as the default the default (not set while the app names none), the languages added and those offered, none that holds translations, the codes not offered first and then the offered ones in their order', () => {
        // Arrange: German holds translations; Japanese is held by the page
        const read = answer([row('home', 'title', { de: 'Titel' })], ['de']);

        // Act
        const unset = localeFields(read, { ...first, added: ['ja', 'pt-BR'] }, EN, nameOf);
        const set = localeFields({ ...read, locale: 'fr', localeSet: true }, first, EN, nameOf);

        // Assert
        expect(unset['defaultLanguage']).toBe('en');
        expect(unset['defaultOptions']).toEqual({ 'pt-BR': { _label: 'pt-BR' }, en: { _label: 'English (not set)' }, fr: { _label: 'French' }, ja: { _label: 'ja' } });
        expect(Object.keys(unset['defaultOptions'] as object)).toEqual(['pt-BR', 'en', 'fr', 'ja']);
        expect(set['defaultLanguage']).toBe('fr');
        expect(Object.keys(set['defaultOptions'] as object)).toEqual(['en', 'fr', 'ja']);
        expect(set['defaultOptions']).toEqual({ en: { _label: 'English' }, fr: { _label: 'French' }, ja: { _label: 'ja' } });
    });

    it('should keep the default choices in one order when the default changes, so a keyboard moving through them does not see them move', () => {
        // Arrange
        const read = answer([row('home', 'title')], []);

        // Act
        const before = localeFields(read, first, EN, nameOf);
        const after = localeFields({ ...read, locale: 'fr', localeSet: true }, first, EN, nameOf);

        // Assert
        expect(Object.keys(before['defaultOptions'] as object)).toEqual(['de', 'en', 'fr', 'ja']);
        expect(Object.keys(after['defaultOptions'] as object)).toEqual(['de', 'en', 'fr', 'ja']);
    });

    it('should show the language chosen and not yet made the default while it is a choice, else the default', () => {
        // Arrange: German holds translations, so it is no choice
        const read = answer([row('home', 'title', { de: 'Titel' })], ['de']);

        // Act
        const chosen = localeFields(read, { ...first, chosenDefault: 'fr' }, EN, nameOf);
        const holdsTranslations = localeFields(read, { ...first, chosenDefault: 'de' }, EN, nameOf);
        const none = localeFields(read, first, EN, nameOf);

        // Assert
        expect(chosen['defaultLanguage']).toBe('fr');
        expect(holdsTranslations['defaultLanguage']).toBe('en');
        expect(none['defaultLanguage']).toBe('en');
    });

    it("should say a refusal in the person's words: a path that is gone (which also refuses a default), a linked text and a default that holds translations", () => {
        // Arrange: what ui_app_configure answers for a default while the app holds a stale translation path
        const stale = [{ code: 'SUI-LOCALE-WARN', severity: 'warning' }, { code: 'SUI-LOCALE-PATH', severity: 'error', statePath: '$.screens.home.children.gone' }];

        // Act
        const path = localeRefusal(stale);
        const linked = localeRefusal([{ code: 'SUI-LOCALE-LINKED', statePath: '$.screens.home.children.total' }]);
        const base = localeRefusal([{ code: 'SUI-LOCALE-BASE' }]);
        const other = localeRefusal([{ code: 'SUI-APP-REVISION' }]);

        // Assert
        expect(path).toEqual({ key: 'views.locale.refused.path', path: '$.screens.home.children.gone' });
        expect(linked).toEqual({ key: 'views.locale.refused.linked', path: '$.screens.home.children.total' });
        expect(base).toEqual({ key: 'views.locale.refused.default', path: '' });
        expect(other).toBeUndefined();
        expect(localeRefusal(null)).toBeUndefined();
    });

    it('should name a language in the German refusal of a default as neuter, as the German Remove confirm does', () => {
        // Act
        const refused = DE['views.locale.refused.default'];

        // Assert
        expect(refused).toBe('{name} hat Übersetzungen; entferne sie, bevor du es zur Standardsprache machst');
        expect(DE['views.locale.removeConfirm']).toContain('seine');
    });

    it('should add the language chosen or the code typed, and refuse a code of another shape or the default', () => {
        // Act
        const pattern = LANGUAGE_CODE.source;

        // Assert
        expect(languageToAdd('fr', '', 'en', pattern)).toEqual({ code: 'fr' });
        expect(languageToAdd('other', ' pt-BR ', 'en', pattern)).toEqual({ code: 'pt-BR' });
        expect(languageToAdd('other', 'Portuguese', 'en', pattern)).toEqual({ refused: 'views.locale.codeShape' });
        expect(languageToAdd('other', 'en', 'en', pattern)).toEqual({ refused: 'views.locale.isDefault' });
        expect(languageToAdd('other', '  ', 'en', pattern)).toBeUndefined();
        expect(languageToAdd('', '', 'en', pattern)).toBeUndefined();
    });

    it('should count the translations of the texts that are gone, not the places that name them', () => {
        // Act: one stale node holding two translations, and one stale text
        const fields = localeFields(answer([row('home', 'title')], ['de'], [{ count: 2 }, { count: 1 }]), first, EN, nameOf);

        // Assert
        expect(fields).toMatchObject({ stale: 'Translations of texts that are gone: 3', noStale: false });
    });

    it('should show a hundred rows at a time, with Show more while more are left', () => {
        // Arrange
        const read = answer(Array.from({ length: 150 }, (_, index) => row('home', `t${index}`)));

        // Act
        const shown = localeFields(read, first, EN, nameOf);
        const more = localeFields(read, { ...first, shown: LOCALE_PAGE_ROWS * 2 }, EN, nameOf);

        // Assert
        expect((shown['rows'] as unknown[]).length).toBe(100);
        expect(shown['noMore']).toBe(false);
        expect((more['rows'] as unknown[]).length).toBe(150);
        expect(more['noMore']).toBe(true);
    });

    it('should say why no row shows: the app has no texts, no language besides the default exists, or every text is translated', () => {
        // Act
        const noTexts = localeFields(answer([]), first, EN, nameOf);
        const noLanguages = localeFields(answer([row('home', 'title')], []), first, EN, nameOf);
        const allDone = localeFields(answer([row('home', 'title', { de: 'Titel' })], ['de']), { ...first, onlyMissing: true }, EN, nameOf);
        const some = localeFields(answer([row('home', 'title')], ['de']), first, EN, nameOf);

        // Assert
        expect(noTexts).toMatchObject({ empty: 'This app has no texts to translate yet', hasRows: false, noRows: true });
        expect(noLanguages).toMatchObject({ empty: 'Add a language to translate the app’s texts', hasRows: false, languageOptions: {}, language: '' });
        expect(allDone).toMatchObject({ empty: 'Every text is translated', hasRows: false });
        expect(some).toMatchObject({ empty: '', hasRows: true, noRows: false });
    });

    it('should say why no row shows in the place Where names: it has no texts, or every text there is translated', () => {
        // Arrange: texts on home only, one translated into German
        const read = answer([row('home', 'title', { de: 'Titel' }), row('home', 'add')], ['de']);

        // Act
        const cart = localeFields(read, { ...first, where: 'screen-cart' }, EN, nameOf);
        const cartMissing = localeFields(read, { ...first, where: 'screen-cart', onlyMissing: true }, EN, nameOf);
        const homeDone = localeFields(answer([row('home', 'title', { de: 'Titel' }), row('cart', 'pay')], ['de']), { ...first, where: 'screen-home', onlyMissing: true }, EN, nameOf);

        // Assert
        expect(cart).toMatchObject({ empty: 'There are no texts to translate here', hasRows: false });
        expect(cartMissing).toMatchObject({ empty: 'There are no texts to translate here', hasRows: false });
        expect(homeDone).toMatchObject({ empty: 'Every text here is translated', hasRows: false });
    });

    it("should offer to show the app in the default, the app's languages and the library's, a library language the app lacks as built-in texts only, but no language the page holds that the library lacks", () => {
        // Arrange: German and Japanese translated, Italian added on the page and not yet saved
        const read = answer([row('home', 'title', { de: 'Titel', ja: 'タイトル' })], ['de', 'ja']);

        // Act
        const fields = localeFields(read, { ...first, added: ['it'] }, EN, nameOf);

        // Assert: in that order, the default chosen
        expect(fields['previewOptions']).toEqual({
            en: { _label: 'English' },
            de: { _label: 'German' },
            ja: { _label: 'ja' },
            es: { _label: 'es (built-in texts only)' },
            fr: { _label: 'French (built-in texts only)' }
        });
        expect(fields.preview).toBe('en');
    });

    it('should offer a language the page holds that the library ships as built-in texts only, as the runtime shows it before its first translation', () => {
        // Arrange: German translated, Spanish added on the page and not yet saved
        const read = answer([row('home', 'title', { de: 'Titel' })], ['de']);

        // Act
        const fields = localeFields(read, { ...first, added: ['es'], preview: 'es' }, EN, nameOf);

        // Assert
        expect(fields['previewOptions']).toEqual({
            en: { _label: 'English' },
            de: { _label: 'German' },
            es: { _label: 'es (built-in texts only)' },
            fr: { _label: 'French (built-in texts only)' }
        });
        expect(fields.preview).toBe('es');
    });

    it('should keep the language chosen to show the app in while it is offered, else show the default', () => {
        // Arrange
        const read = answer([row('home', 'title', { de: 'Titel' })], ['de']);

        // Act
        const french = localeFields(read, { ...first, preview: 'fr' }, EN, nameOf);
        const held = localeFields(read, { ...first, added: ['it'], preview: 'it' }, EN, nameOf);
        const libraryDefault = localeFields({ ...read, locale: 'de', languages: ['en'] }, { ...first, preview: 'de' }, EN, nameOf);

        // Assert: a held language is not offered; a library language that is the default is offered once, as the default
        expect(french.preview).toBe('fr');
        expect(held.preview).toBe('en');
        expect(libraryDefault.preview).toBe('de');
        expect(libraryDefault['previewOptions']).toEqual({
            de: { _label: 'German' },
            en: { _label: 'English' },
            es: { _label: 'es (built-in texts only)' },
            fr: { _label: 'French (built-in texts only)' }
        });
    });
});
