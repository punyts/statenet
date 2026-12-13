import { Script } from 'node:vm';
import { INSPECT_JS } from './inspect.js';
import { SHELL_JS } from './shell.js';
import { VIEWS_JS } from './views.js';

describe("The editor's page scripts", () => {
    it.each([
        ['shell', SHELL_JS],
        ['inspect', INSPECT_JS],
        ['views', VIEWS_JS]
    ])('should parse the %s script, so a name declared twice at its top fails here and not on the page', (_name, script) => {
        // Arrange
        const compile = (): Script => new Script(script);

        // Act and Assert: compiled only, never run
        expect(compile).not.toThrow();
    });
});
