import { Script } from 'node:vm';
import { APP_PAGE_JS } from './appPage.js';
import { SETTINGS_JS } from './settingsScript.js';

describe("The pages' scripts", () => {
    it.each([
        ['app-page', APP_PAGE_JS],
        ['settings', SETTINGS_JS]
    ])('should parse the %s script, so a name declared twice at its top fails here and not on the page', (_name, script) => {
        // Arrange
        const compile = (): Script => new Script(script);

        // Act and Assert: compiled only, never run
        expect(compile).not.toThrow();
    });
});
