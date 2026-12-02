import { INSPECT_JS } from './inspect.js';
import { PLURAL_FIELD_JS, pluralFormsShown } from './pluralField.js';

describe('pluralFormsShown', () => {
    it('should show the forms of a plural text as one line, in the order the text holds them', () => {
        // Act
        const shown = pluralFormsShown({ one: '{count} part', other: '{count} parts' });

        // Assert
        expect(shown).toBe('one: {count} part · other: {count} parts');
    });

    it('should give nothing for a string, an array, an empty object, a form outside the list or a form that is not a text', () => {
        // Act
        const shown = ['{count} parts', ['one'], {}, { one: 'a', several: 'b' }, { one: 'a', other: 2 }, null, undefined].map(pluralFormsShown);

        // Assert
        expect(shown).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
    });

    it('should be the inspector script\'s own, which draws a plural text read only with a note', () => {
        // Assert
        expect(INSPECT_JS).toContain(PLURAL_FIELD_JS);
        expect(INSPECT_JS).toContain("pluralFormsShown(value) !== undefined");
        expect(INSPECT_JS).toContain("T['inspect.pluralForms']");
    });
});
