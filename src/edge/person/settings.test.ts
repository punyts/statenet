import { changedSettings, personaEditChange, personaEditOf, isSettingsAddress, languageOf, lookOf, NO_SETTINGS, personSettingsModel, personSettingsOf, settingsAddress, settingsInUse, settingsProblem, settingsState } from './settings.js';
import { TEST_SYSTEM_SEED } from '../testing/systemSeed.js';

describe("a person's settings", () => {
    it('should read the system seed\'s model, whose persona stays on the device', () => {
        // Act
        const model = personSettingsModel(TEST_SYSTEM_SEED);

        // Assert
        expect(Object.keys(model.fields)).toEqual(['mode', 'motion', 'language', 'persona']);
        expect(model['@local']).toEqual(['persona']);
    });

    it('should take settings and personas the model allows, and refuse a value, a key or a name it does not', () => {
        // Arrange
        const good = { mode: 'dark', language: 'de', personas: { work: { mode: 'light' }, home: {} } };
        const model = personSettingsModel(TEST_SYSTEM_SEED);

        // Act
        const problems = [
            settingsProblem(good, model),
            settingsProblem({ mode: 'sepia' }, model),
            settingsProblem({ persona: 'work' }, model),
            settingsProblem({ colour: 'red' }, model),
            settingsProblem({ personas: { '12': { mode: 'dark' } } }, model),
            settingsProblem({ personas: { work: { language: 'xx' } } }, model),
            settingsProblem({ personas: { work: { persona: 'home' } } }, model),
            settingsProblem(['dark'], model)
        ];

        // Assert
        expect(problems[0]).toBeUndefined();
        expect(problems.slice(1).every((problem) => typeof problem === 'string')).toBe(true);
        expect(problems[2]).toBe('$.persona stays on the device');
        expect(problems.join(' ')).not.toContain('sepia');
    });

    it('should lay the persona in use over the base, and fall back to the system and the browser for what neither sets', () => {
        // Arrange
        const settings = personSettingsOf({ mode: 'dark', motion: 'reduced', personas: { work: { mode: 'light', language: 'fr' } } });

        // Act
        const base = lookOf(settingsInUse(settings), 'de-DE,de;q=0.9');
        const work = lookOf(settingsInUse(settings, 'work'), 'de-DE,de;q=0.9');
        const missing = lookOf(settingsInUse(settings, 'home'), undefined);
        const none = lookOf(settingsInUse(NO_SETTINGS), 'es');

        // Assert
        expect(base).toEqual({ mode: 'dark', motion: 'reduced', language: 'de' });
        expect(work).toEqual({ mode: 'light', motion: 'reduced', language: 'fr' });
        expect(missing).toEqual({ mode: 'dark', motion: 'reduced', language: 'en' });
        expect(none).toEqual({ mode: 'system', motion: 'system', language: 'es' });
    });

    it('should set and remove settings and personas, and store the base before the personas', () => {
        // Arrange
        const settings = personSettingsOf({ mode: 'dark', language: 'de', personas: { work: { mode: 'light' } } });

        // Act
        const changed = changedSettings(settings, { mode: null, motion: 'full', personas: { work: null, home: { language: 'es' } } });
        const state = settingsState(changed);

        // Assert
        expect(state).toEqual({ language: 'de', motion: 'full', personas: { home: { language: 'es' } } });
        expect(Object.keys(state).at(-1)).toBe('personas');
        expect(settingsState(changedSettings(changed, { personas: { home: null } }))).toEqual({ language: 'de', motion: 'full' });
    });

    it("should name a person's settings by their number and know the address", () => {
        // Act
        const address = settingsAddress('4242');

        // Assert
        expect(address).toBe('4242/settings');
        expect(isSettingsAddress(address)).toBe(true);
        expect(isSettingsAddress('4242/instance/app')).toBe(false);
        expect(languageOf('pt-BR, fr;q=0.5')).toBe('fr');
    });

    it('should read an edit of one persona by value: a new one, a rename, a removal, and refuse names the route refuses', () => {
        // Arrange
        const settings = personSettingsOf({ personas: { work: { mode: 'light' }, home: {} } });

        // Act
        const made = personaEditOf({ was: '', name: 'travel', mode: 'dark', motion: '', language: null }, settings);
        const renamed = personaEditOf({ was: 'work', name: 'office', mode: 'light' }, settings);
        const removed = personaEditOf({ was: 'home', name: '' }, settings);
        const refused = [
            personaEditOf({ was: '', name: '12' }, settings),
            personaEditOf({ was: '', name: 'my work' }, settings),
            personaEditOf({ was: '', name: 'home' }, settings),
            personaEditOf({ was: 'gone', name: 'gone' }, settings),
            personaEditOf({ was: '', name: '' }, settings),
            personaEditOf({ was: '', name: 'x', mode: 3 }, settings),
            personaEditOf('travel', settings)
        ];

        // Assert
        expect(made).toEqual({ was: '', name: 'travel', set: { mode: 'dark' } });
        expect(personaEditChange(made as Exclude<typeof made, string>)).toEqual({ travel: { mode: 'dark' } });
        expect(personaEditChange(renamed as Exclude<typeof renamed, string>)).toEqual({ work: null, office: { mode: 'light' } });
        expect(personaEditChange(removed as Exclude<typeof removed, string>)).toEqual({ home: null });
        expect(refused.every((problem) => typeof problem === 'string')).toBe(true);
    });
});
