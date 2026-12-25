import { Script } from 'node:vm';
import { APP_PAGE_JS } from './appPage.js';

describe("The pages' scripts", () => {
    it('should parse the app page script, so a name declared twice at its top fails here and not on the page', () => {
        // Arrange
        const compile = (): Script => new Script(APP_PAGE_JS);

        // Act and Assert: compiled only, never run
        expect(compile).not.toThrow();
    });
});
