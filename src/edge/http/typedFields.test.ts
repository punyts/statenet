import { TYPED_FIELDS_JS, keepTyped, typedBy } from './typedFields.js';
import { INSPECT_JS } from './inspect.js';

/** The inspector's fields as drawn: a text field typed in and a choice beside it, in a panel */
const FIELDS = {
    component: 'panel',
    children: {
        text: { component: 'textField', _label: 'Text', value: 'Uno', '@id': 'prop0' },
        align: { component: 'choice', _label: 'Align', value: 'center', '@id': 'prop1' },
        more: { component: 'panel', children: { name: { component: 'textField', value: 'first', '@id': 'nameField' } } }
    }
};

describe('keepTyped', () => {
    it('should draw a field typed in with what was typed and the others as the part now is', () => {
        // Act
        const { node, kept } = keepTyped(FIELDS, { prop0: 'One more' });

        // Assert
        expect(kept).toBe(true);
        expect(node).toEqual({ ...FIELDS, children: { ...FIELDS.children, text: { ...FIELDS.children.text, value: 'One more' } } });
        expect(FIELDS.children.text.value).toBe('Uno');
    });

    it('should reach a field inside a nested panel', () => {
        // Act
        const { node } = keepTyped(FIELDS, { nameField: 'opening' });

        // Assert
        expect((node['children'] as Record<string, { children: Record<string, { value: unknown }> }>)['more']?.children['name']?.value).toBe('opening');
    });

    it('should say nothing was kept when the typed text is what the part holds, or the field is not drawn', () => {
        // Act
        const same = keepTyped(FIELDS, { prop0: 'Uno', gone: 'x' });
        const none = keepTyped(FIELDS, {});

        // Assert
        expect(same.kept).toBe(false);
        expect(same.node).toEqual(FIELDS);
        expect(none).toEqual({ node: FIELDS, kept: false });
    });
});

describe('typedBy', () => {
    it('should take a report that holds what the focused text control holds', () => {
        // Act and Assert
        expect(typedBy({ tag: 'INPUT', type: 'text', value: 'One more' }, 'One more')).toBe(true);
        expect(typedBy({ tag: 'INPUT', type: 'number', value: '5' }, 5)).toBe(true);
        expect(typedBy({ tag: 'TEXTAREA', type: 'textarea', value: 'a' }, 'a')).toBe(true);
    });

    it('should refuse a choice drawn while the person types elsewhere, a checkbox and no focus', () => {
        // Act and Assert
        expect(typedBy({ tag: 'INPUT', type: 'text', value: 'One more' }, 'center')).toBe(false);
        expect(typedBy({ tag: 'INPUT', type: 'checkbox', value: 'on' }, 'on')).toBe(false);
        expect(typedBy(null, 'x')).toBe(false);
        expect(typedBy({ tag: 'INPUT', type: 'text', value: 'true' }, true)).toBe(false);
    });
});

describe('TYPED_FIELDS_JS', () => {
    it("should be part of the inspector's page script", () => {
        // Act and Assert
        expect(INSPECT_JS).toContain(TYPED_FIELDS_JS);
    });
});
