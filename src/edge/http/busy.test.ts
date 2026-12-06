import { describe, expect, it } from 'vitest';
import { isInstanceBusy } from './busy.js';

describe('An instance still on another server', () => {
    it('should know the errors of an instance on another server, and no others', () => {
        // Arrange
        const busy = [new Error("The app's instance is busy on another server; try again"), new Error("The app's instance runs on another server")];
        const others = [new Error('No app at alice/apps/x'), 'busy'];

        // Act
        const known = [...busy, ...others].map(isInstanceBusy);

        // Assert
        expect(known).toEqual([true, true, false, false]);
    });
});
