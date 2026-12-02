import { MAGNETIC_CSS } from './pages.js';

describe('MAGNETIC_CSS', () => {
    it("should give a settings page's text boxes the look of its other fields, sized to fit a phone", () => {
        // Act
        const rule = MAGNETIC_CSS.split('\n').find((line) => line.startsWith('main.settings input,')) ?? '';

        // Assert
        expect(rule).toContain('main.settings textarea');
        expect(rule).toContain('border: 1px solid var(--line)');
        expect(rule).toContain('background: var(--paper)');
        expect(rule).toContain('box-sizing: border-box');
    });
});
