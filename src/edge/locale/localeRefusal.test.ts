import { describe, expect, it } from 'vitest';
import { textsOf } from '../http/text.js';
import { localeRefusal } from './localeRefusal.js';

const DE = textsOf('de') as unknown as Record<string, string>;

describe('localeRefusal', () => {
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
});
