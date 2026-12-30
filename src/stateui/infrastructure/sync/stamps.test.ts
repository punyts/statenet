import type { ModelPart } from '@punyts/stateui-app/core';
import { describe, expect, it } from 'vitest';
import type { JsonValue } from '../../domain/JsonValue.js';
import { stampAdded, stampRecords } from './stamps.js';

const MODEL = { fields: { text: { type: 'string' }, author: { type: 'string', stamp: 'actor' }, sent: { type: 'dateTime', stamp: 'now' } } } as unknown as ModelPart;
const BASE = '$.data.records';
const NOW = '2026-12-29T10:00:00.000Z';
const FIRST = { text: 'Hi', author: 'p-owner', sent: '2026-12-01T09:00:00.000Z' };
const BOB = { party: 'p-bob', owner: false };
const OWNER = { party: 'p-owner', owner: true };

/** The dataset's state as the handler reads it: one record, `first` */
const get = (path: string): JsonValue | undefined => {
    const state: Record<string, JsonValue> = { '$.data': { model: 'note', records: { first: FIRST } }, [BASE]: { first: FIRST }, [`${BASE}.first`]: FIRST };
    return state[path];
};

describe('stampRecords', () => {
    it('should stamp the records a merge adds and adjust it to the whole map, keeping the others', () => {
        // Arrange
        const change = { path: BASE, op: 'merge', value: { hey: { text: 'Hey' } } };

        // Act
        const verdict = stampRecords(MODEL, BASE, change, get, BOB, NOW);

        // Assert
        expect(verdict).toEqual({ value: { first: FIRST, hey: { text: 'Hey', author: 'p-bob', sent: NOW } } });
    });

    it('should keep the stamps of a record a merge changes in part', () => {
        // Arrange
        const change = { path: `${BASE}.first`, op: 'merge', value: { text: 'Changed' } };

        // Act
        const verdict = stampRecords(MODEL, BASE, change, get, BOB, NOW);

        // Assert
        expect(verdict).toBeUndefined();
    });

    it('should stamp the records of a write of the whole data and give the data back with them', () => {
        // Arrange
        const change = { path: '$.data', op: 'set', value: { model: 'note', records: { first: FIRST, hey: { text: 'Hey' } } } };

        // Act
        const verdict = stampRecords(MODEL, BASE, change, get, BOB, NOW);

        // Assert
        expect(verdict).toEqual({ value: { model: 'note', records: { first: FIRST, hey: { text: 'Hey', author: 'p-bob', sent: NOW } } } });
    });

    it("should refuse the namespace replaced whole by anyone but the owner, and the owner's replacing that changes a stamp", () => {
        // Arrange
        const changed = { path: '$', op: 'replace', value: { data: { model: 'note', records: { first: { ...FIRST, author: 'p-bob' } } } } };
        const added = { path: '$', op: 'replace', value: { data: { model: 'note', records: { first: FIRST, hey: { text: 'Hey', sent: NOW } } } } };

        // Act
        const verdicts = [stampRecords(MODEL, BASE, added, get, BOB, NOW), stampRecords(MODEL, BASE, changed, get, OWNER, NOW), stampRecords(MODEL, BASE, added, get, OWNER, NOW)];

        // Assert
        expect(verdicts.map((verdict) => verdict !== undefined && 'reason' in verdict)).toEqual([true, true, false]);
        expect(verdicts[2]).toBeUndefined();
    });

    it('should refuse a record or records that are not an object, and leave a write beside the records alone', () => {
        // Arrange
        const scalar = { path: `${BASE}.first`, op: 'set', value: 7 };
        const records = { path: '$.data', op: 'set', value: 7 };
        const beside = { path: '$.data.model', op: 'set', value: 'other' };

        // Act
        const verdicts = [scalar, records, beside].map((change) => stampRecords(MODEL, BASE, change, get, OWNER, NOW));

        // Assert
        expect(verdicts.map((verdict) => verdict !== undefined && 'reason' in verdict)).toEqual([true, true, false]);
    });
});

describe('stampAdded', () => {
    it('should give the records not there before the time they are added, and leave the others', () => {
        // Act
        const stamped = stampAdded(MODEL, { first: FIRST }, { first: FIRST, hey: { text: 'Hey' } }, NOW);

        // Assert
        expect(stamped).toEqual({ first: FIRST, hey: { text: 'Hey', sent: NOW } });
    });
});
