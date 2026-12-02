import { describe, expect, it } from 'vitest';
import { addressOfEntry } from './StateGrants.js';

describe('addressOfEntry', () => {
    it('should read every step after data as the name of the dataset a grant covers whole, dotted or not', () => {
        // Arrange
        const entries = [
            { owner: '9', pattern: '$.data.business.budget.sampleBudgets' },
            { owner: '9', pattern: '$.data.orders' },
            { owner: '9', pattern: '$.instance.app-1.data' }
        ];

        // Act
        const read = entries.map(addressOfEntry);

        // Assert
        expect(read).toEqual([
            { address: '9/data/business.budget.sampleBudgets', prefix: '$' },
            { address: '9/data/orders', prefix: '$' },
            { address: '9/instance/app-1', prefix: '$.data' }
        ]);
    });
});
