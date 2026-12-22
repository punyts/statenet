import type { ReleasedBody } from '../../stateui/domain/releasedBody.js';
import { assetNode, bindingOfSample, fieldsFill, freeName, libraryBlocks, themeBlocks, wordsOf } from './blocks.js';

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

    it('should list the shapes, props, images and clips of the assets layer by taxonomy root, and leave out icons', () => {
        // Arrange
        const releases = [
            release('assets', 'universal.bpmn.userTask', { type: 'shape', taxonomy: 'diagrams.bpmn', title: 'User task', summary: 'A task a person does', tags: ['task'] }),
            release('assets', 'chat', { type: 'icon', taxonomy: 'ui.communication', outline: ['M4 5h16'] }),
            release('data', 'business.accounting.sampleCashEntries', { model: 'x' })
        ];

        // Act
        const blocks = libraryBlocks('assets', releases, isLibrary(true), fromOf);

        // Assert
        expect(blocks).toEqual([
            { name: 'universal.bpmn.userTask', title: 'User task', summary: 'A task a person does', purposes: ['task', 'diagrams.bpmn', 'Bpmn'], icon: 'photo', group: 'diagrams', type: 'shape', from: 'library.universal.bpmn.userTask@1.0.0' }
        ]);
    });

    it('should place a shape or prop as its component and an image over its record raster', () => {
        // Act, Assert
        expect(assetNode('universal.bpmn.userTask', 'shape')).toEqual({ component: 'universal.bpmn.userTask' });
        expect(assetNode('images.wood.oak', 'image')).toEqual({ component: 'image', '<-raster': '$.runtime.assets.images.wood.oak.records.image' });
        expect(assetNode('universal.biped.clips', 'clip')).toBeUndefined();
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

    it('should fill the columns of a table and the x and series of a chart from the fields of a model, and nothing for other parts', () => {
        // Arrange
        const fields = {
            date: { type: 'date' },
            amount: { type: 'number', label: 'Amount (EUR)' },
            memo: { type: 'string' },
            tags: { type: 'array' },
            balanceAfter: { type: 'quantity', units: 'money' }
        };

        // Act
        const table = fieldsFill('table', fields);
        const chart = fieldsFill('chart', fields);
        const list = fieldsFill('list', fields);
        const noNumbers = fieldsFill('chart', { memo: { type: 'string' } });

        // Assert
        expect(table).toEqual({ columns: {
            date: { _title: 'Date', field: 'date' },
            amount: { _title: 'Amount (EUR)', field: 'amount' },
            memo: { _title: 'Memo', field: 'memo' },
            balanceAfter: { _title: 'Balance after', field: 'balanceAfter' }
        } });
        expect(chart).toEqual({ x: 'date', series: { amount: { field: 'amount', _label: 'Amount (EUR)' }, balanceAfter: { field: 'balanceAfter', _label: 'Balance after' } } });
        expect(list).toEqual({});
        expect(noNumbers).toEqual({});
    });
});
