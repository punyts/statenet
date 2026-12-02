import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the Locale view's page, in every workspace that has it */
export const LOCALE_APP = 'magnetic-locale';

/**
 * The languages Add a language offers (Decision 9), by code: any other is typed as Another code. Shown by their names in
 * the editor's language, without the app's default and the languages the app or the page already holds
 */
export const LOCALE_LANGUAGES: readonly string[] = ['ar', 'bn', 'cs', 'da', 'de', 'el', 'en', 'es', 'fa', 'fi', 'fr', 'he', 'hi', 'hu', 'id', 'it', 'ja', 'ko', 'nb', 'nl', 'pl', 'pt', 'pt-BR', 'ro', 'ru', 'sv', 'th', 'tr', 'uk', 'vi', 'zh', 'zh-TW'];

/** The most texts the list shows before Show more, and how many more each press shows */
export const LOCALE_PAGE_ROWS = 100;

/**
 * What the page script hears of the Locale view (src/http/raised.ts): a language's Translate picks it to translate
 * into and its Remove removes it, Add a language adds the language chosen (or typed as Another code, which the choice
 * shows), Remove them removes the stale translations, the default language's choice names the language the app's texts
 * are written in, the three choices of the texts list change what it shows, a
 * translation typed comes with its row, Show more shows the next rows, and Show the app in picks the language that
 * Show on the board and Open the run page show the app in
 */
export const LOCALE_HEARING: Hearing = {
    'back.press': { name: 'back' },
    'refused.close': { name: 'dismiss' },
    'newLanguage.change': { name: 'chooseNew', keep: '$.data.locale.newLanguage' },
    'otherLanguage.change': { keep: '$.data.locale.otherLanguage' },
    'addLanguage.press': { name: 'addLanguage' },
    'languageTranslate.press': { name: 'translate', from: 'row.id' },
    'languageRemove.press': { name: 'removeLanguage', from: 'row.id' },
    'removeStale.press': { name: 'removeStale' },
    'defaultLanguage.change': { name: 'chooseDefault' },
    'setDefault.press': { name: 'setDefault' },
    'translationValue.change': { name: 'translation', from: 'row', merge: 'value' },
    'language.change': { name: 'pickLanguage' },
    'where.change': { name: 'pickWhere' },
    'onlyMissing.change': { name: 'pickMissing' },
    'moreRows.press': { name: 'more' },
    'previewLanguage.change': { name: 'choosePreview', keep: '$.data.locale.preview' },
    'previewBoard.press': { name: 'previewBoard' },
    'previewRun.press': { name: 'previewRun' }
};

/** The Locale view's contract with `views.ts` */
export const LOCALE: PageContract = contractOf(LOCALE_APP, 'Locale', hearingIds(LOCALE_HEARING));
