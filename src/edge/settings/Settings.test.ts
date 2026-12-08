import { Settings, SettingsError, type SettingsReach, type SettingsRecord, seedSettings, settingsProblems } from './Settings.js';
import { TEST_SYSTEM_SEED } from '../testing/systemSeed.js';

const DEFAULTS: SettingsRecord = { name: 'Magnetic', places: 100, topUps: '10, 25, 50', betaOrgName: 'Magnetic beta', companyOrgName: '', operator: '', contactEmail: '' };

/** A dataset in memory, counting its reads */
function memoryReach(stored?: unknown): SettingsReach & { reads: number; stored: unknown } {
    const reach = {
        reads: 0,
        stored,
        read: async () => {
            reach.reads++;
            return reach.stored;
        },
        write: async (record: SettingsRecord) => {
            reach.stored = record;
        }
    };
    return reach;
}

describe('Settings', () => {
    it("should take the system seed's record as the defaults, with Magnetic's name and no privacy contact", () => {
        // Arrange and Act
        const record = seedSettings(TEST_SYSTEM_SEED);

        // Assert
        expect(record).toEqual(DEFAULTS);
    });

    it('should use the defaults until it reaches the dataset, then what the dataset holds, a wrong field taking the default', async () => {
        // Arrange
        const settings = new Settings(DEFAULTS);
        const reach = memoryReach({ ...DEFAULTS, name: 'Acme Apps', places: 0, topUps: 'a lot', operator: 'Acme Ltd', contactEmail: 'privacy@acme.example' });
        const before = settings.current;

        // Act
        await settings.attach(reach);

        // Assert
        expect(before).toMatchObject({ name: 'Magnetic', places: 100, topUps: [10, 25, 50], privacy: undefined, companyOrgName: undefined });
        expect(settings.current).toMatchObject({ name: 'Acme Apps', places: undefined, topUps: [10, 25, 50], betaOrgName: 'Magnetic beta', privacy: { operator: 'Acme Ltd', email: 'privacy@acme.example' } });
    });

    it('should save a record and use it at once, and refuse one with problems by field', async () => {
        // Arrange
        const settings = new Settings(DEFAULTS);
        const reach = memoryReach(undefined);
        await settings.attach(reach);

        // Act
        await settings.save({ ...DEFAULTS, places: 3, topUps: '20, 5, 20' });
        const refused = await settings.save({ ...DEFAULTS, name: ' ', places: -1, operator: 'Acme Ltd' }).catch((error: unknown) => error);

        // Assert
        expect(settings.current).toMatchObject({ places: 3, topUps: [5, 20] });
        expect(reach.stored).toMatchObject({ places: 3, topUps: '20, 5, 20' });
        expect(refused).toBeInstanceOf(SettingsError);
        expect(Object.keys((refused as SettingsError).problems).sort()).toEqual(['contactEmail', 'name', 'places']);
    });

    it('should read the dataset again once what it read is half a minute old, since another server may have saved', async () => {
        // Arrange
        let now = 0;
        const settings = new Settings(DEFAULTS, () => now);
        const reach = memoryReach({ ...DEFAULTS, places: 5 });
        await settings.attach(reach);
        reach.stored = { ...DEFAULTS, places: 7 };

        // Act
        const fresh = settings.current.places;
        now = 31_000;
        const stale = settings.current.places;
        await settings.load();

        // Assert
        expect([fresh, stale, settings.current.places]).toEqual([5, 5, 7]);
        expect(reach.reads).toBeGreaterThanOrEqual(2);
    });

    it('should not let a read that began before a save put back what the save replaced', async () => {
        // Arrange: a read held until the save is done
        const settings = new Settings(DEFAULTS);
        const reach = memoryReach({ ...DEFAULTS, places: 5 });
        await settings.attach(reach);
        let release: () => void = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        const read = reach.read;
        reach.read = async () => {
            const stored = reach.stored;
            await held;
            return stored;
        };

        // Act
        const reading = settings.load();
        await settings.save({ ...DEFAULTS, places: 9 });
        release();
        await reading;

        // Assert
        expect(settings.current.places).toBe(9);
        reach.read = read;
    });

    it('should keep the defaults when the dataset cannot be read at start', async () => {
        // Arrange
        const errors: unknown[] = [];
        const settings = new Settings(DEFAULTS, Date.now, (error) => errors.push(error));

        // Act
        await settings.attach({ read: async () => Promise.reject(new Error('no dataset')), write: async () => undefined });

        // Assert
        expect(settings.current.name).toBe('Magnetic');
        expect(errors).toHaveLength(1);
    });

    it('should refuse top-ups that are not whole dollars from 1 to 1000 or are none, and a contact that is not an email', () => {
        // Arrange and Act
        const problems = settingsProblems({ ...DEFAULTS, topUps: '10, 0.5', operator: 'Acme Ltd', contactEmail: 'nobody' });
        const none = settingsProblems({ ...DEFAULTS, topUps: ' , ' });

        // Assert
        expect(Object.keys(problems).sort()).toEqual(['contactEmail', 'topUps']);
        expect(Object.keys(none)).toEqual(['topUps']);
    });
});
