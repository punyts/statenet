import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ThemeOrgPresets } from './ThemeOrgPresets.js';

describe('ThemeOrgPresets', () => {
    it('should read the seed theme org with zinc first, then the platforms, shadcn/ui and the editors by name', () => {
        // Act
        const presets = ThemeOrgPresets.fromSeed().presets();

        // Assert
        expect(presets).toHaveLength(23);
        expect(presets.slice(0, 5).map((preset) => preset.name)).toEqual(['zinc', 'cupertino', 'fluent', 'material', 'blue']);
        expect(presets.at(-1)).toMatchObject({ name: 'tokyoNight', address: 'themes.theme.universal.editor.tokyoNight' });
        expect(presets.every((preset) => preset.summary.includes(':'))).toBe(true);
    });

    it('should give a platform preset the address of its presentation facet, and a theme without one none', () => {
        // Act
        const presets = ThemeOrgPresets.fromSeed();

        // Assert
        expect(presets.preset('cupertino')?.presentation).toBe('themes.theme.universal.presentation.cupertino');
        expect(presets.preset('zinc')?.presentation).toBeUndefined();
    });

    it('should give a preset its tokens and overlays, and none for a folder that is not there', async () => {
        // Arrange
        const dir = await mkdtemp(join(tmpdir(), 'theme-org-'));
        await mkdir(join(dir, 'theme'));
        const body = { '@part': { kind: 'themes' }, summary: 'Calm: blue', tokens: { radius: { sm: '2px' } }, overlays: { dark: { kind: 'mode', tokens: {} } } };
        await writeFile(join(dir, 'theme', 'universal.editor.calm.json'), JSON.stringify(body));

        try {
            // Act
            const calm = ThemeOrgPresets.fromSeed(dir).preset('calm');
            const none = ThemeOrgPresets.fromSeed(join(dir, 'missing')).presets();

            // Assert
            expect(calm).toEqual({ name: 'calm', address: 'themes.theme.universal.editor.calm', summary: 'Calm: blue', tokens: body.tokens, overlays: body.overlays });
            expect(none).toEqual([]);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
