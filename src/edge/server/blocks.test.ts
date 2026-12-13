import type { ReleasedBody } from '../../stateui/domain/releasedBody.js';
import { bindingOfSample, freeName, libraryBlocks, themeBlocks, wordsOf } from './blocks.js';

const release = (kind: ReleasedBody['kind'], name: string, body: ReleasedBody['body']): ReleasedBody => ({ kind, id: name, name, version: '1.0.0', hash: 'h', body });
const isLibrary = (library: boolean) => (): boolean => library;
const fromOf = (each: ReleasedBody): string => `library.${each.name}@${each.version}`;

describe('the editor blocks', () => {
    it('should list the library screen patterns with their title param as the card title', () => {
        // Arrange
        const releases = [
            release('patterns', 'business.accounting.cashBook', { kind: 'screen', summary: 'The cash book', purposes: ['cash book'], params: { title: { type: 'string', default: 'Cash book' } } }),
            release('patterns', 'universal.list.section', { kind: 'section', summary: 'A section' }),
            release('data', 'business.accounting.sampleCashEntries', { model: 'x' })
        ];

        // Act
        const blocks = libraryBlocks('screens', releases, isLibrary(true), fromOf);

        // Assert
        expect(blocks).toEqual([
            { name: 'business.accounting.cashBook', title: 'Cash book', summary: 'The cash book', purposes: ['cash book', 'Accounting'], icon: 'layout-dashboard', group: 'business', from: 'library.business.accounting.cashBook@1.0.0' }
        ]);
    });

    it('should name a sample dataset by its records and a logic module by its subject', () => {
        // Arrange
        const releases = [release('data', 'business.accounting.sampleCashEntries', { model: 'x' }), release('logic', 'business.humanResources.logic', { needs: {} })];

        // Act
        const data = libraryBlocks('data', releases, isLibrary(true), fromOf);
        const logic = libraryBlocks('logic', releases, isLibrary(true), fromOf);

        // Assert
        expect(data.map((block) => [block.title, block.summary, block.icon])).toEqual([['Cash entries', 'Accounting', 'database']]);
        expect(logic.map((block) => [block.title, block.icon])).toEqual([['Human resources', 'git-branch']]);
    });

    it('should leave out the releases of other public owners', () => {
        // Arrange
        const releases = [release('data', 'textures.brick', { model: 'image' })];

        // Act
        const blocks = libraryBlocks('data', releases, isLibrary(false), fromOf);

        // Assert
        expect(blocks).toEqual([]);
    });

    it('should make a block of each theme preset with its own name as the title', () => {
        // Act
        const blocks = themeBlocks([{ name: 'rosePine', summary: 'Rosé Pine: soho vibes' }, { name: 'zinc', summary: 'Plain grey' }]);

        // Assert
        expect(blocks.map((block) => [block.name, block.title, block.summary])).toEqual([['rosePine', 'Rosé Pine', 'soho vibes'], ['zinc', 'Zinc', 'Plain grey']]);
    });

    it('should turn names into words and find a free name', () => {
        // Act
        const words = wordsOf('sampleCashEntries');
        const name = freeName('nord', (each) => each === 'nord' || each === 'nord-2');
        const binding = bindingOfSample('business.accounting.sampleCashEntries');

        // Assert
        expect(words).toBe('Sample cash entries');
        expect(binding).toBe('cashEntries');
        expect(name).toBe('nord-3');
    });
});
