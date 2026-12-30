import { describe, expect, it } from 'vitest';
import type { UiPartRepository } from '../ports/UiPartRepository.js';
import { QueryData } from './QueryData.js';

function dataset(records: Record<string, unknown>): UiPartRepository {
    return { findByName: async () => ({ revision: 4, body: { model: 'order', records } }) } as unknown as UiPartRepository;
}

const REPORT = { info: () => undefined };

describe('QueryData', () => {
    it('should group a dataset with aggregates as the logic query command does', async () => {
        // Arrange
        const query = new QueryData(dataset({ a: { customer: 'bo', amount: 5 }, b: { customer: 'ana', amount: 7 }, c: { customer: 'bo', amount: 4 } }), REPORT);

        // Act
        const result = await query.execute({ name: 'orders', group: 'customer', aggregate: { total: { sum: 'amount' } }, sort: '-total' });

        // Assert
        expect(result).toEqual({
            kind: 'found',
            revision: 4,
            records: [
                { key: 'bo', record: { customer: 'bo', total: 9 } },
                { key: 'ana', record: { customer: 'ana', total: 7 } }
            ],
            first: 0,
            total: 2
        });
    });

    it('should answer invalid for an aggregate it does not know', async () => {
        // Arrange
        const query = new QueryData(dataset({ a: { amount: 5 } }), REPORT);

        // Act
        const result = await query.execute({ name: 'orders', aggregate: { x: { median: 'amount' } } });

        // Assert
        expect(result.kind).toBe('invalid');
    });
});
