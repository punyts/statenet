import { describe, expect, it } from 'vitest';
import { formatAddress, instanceOfAddress, isPartAddress, parseAddress, partIndexAddress, partStateAddress, userStateAddress } from './StateAddress.js';
import type { OwnerNames } from './StateAddress.js';
import { defaultsPersonOf } from './InstanceKey.js';

const APP = '0F8FAD5B-D9CB-469F-A165-70867728950E';
const app = APP.toLowerCase();

/** A workspace `w1` owned by number 7, and a person `u7` who is number 12 */
const NUMBERS: OwnerNames = {
    of: (id) => ({ w1: '7', u7: '12' })[id] ?? id,
    idOf: (owner) => ({ 7: 'w1', 12: 'u7' })[owner]
};

describe('StateAddress', () => {
    it("should put a person's state of an app under instance in that person's tree", () => {
        // Act
        const address = userStateAddress('u7', APP);

        // Assert
        expect(address).toBe(`u7/instance/${app}`);
    });

    it("should put the owner's own state of their app in the owner's tree", () => {
        // Act
        const address = userStateAddress('w1', APP);

        // Assert
        expect(address).toBe(`w1/instance/${app}`);
    });

    it('should name owners by their numbers where they have them, and find the person and app of an address again', () => {
        // Act
        const mine = userStateAddress('w1', APP, NUMBERS);
        const theirs = userStateAddress('u7', APP, NUMBERS);

        // Assert
        expect([mine, theirs]).toEqual([`7/instance/${app}`, `12/instance/${app}`]);
        expect(instanceOfAddress(mine, NUMBERS)).toEqual({ appId: app, person: 'w1' });
        expect(instanceOfAddress(theirs, NUMBERS)).toEqual({ appId: app, person: 'u7' });
        expect(instanceOfAddress(`99/instance/${app}`, NUMBERS)).toBeUndefined();
        expect(instanceOfAddress('7/data/orders', NUMBERS)).toBeUndefined();
    });

    it("should put an org's team defaults of an app under defaults in the org's tree, and find them again", () => {
        // Act
        const address = userStateAddress(defaultsPersonOf('w1'), APP, NUMBERS);

        // Assert
        expect(address).toBe(`7/defaults/${app}`);
        expect(instanceOfAddress(address, NUMBERS)).toEqual({ appId: app, person: 'defaults-w1' });
    });

    it("should put a part under the key of its kind in its owner's tree, apps, components and patterns under component", () => {
        // Act
        const app = partStateAddress('w1', 'apps', 'shop', NUMBERS);
        const model = partStateAddress('w1', 'models', 'task', NUMBERS);

        // Assert
        expect([app, model, partIndexAddress('w1', NUMBERS)]).toEqual(['7/component/shop', '7/model/task', '7/system/parts']);
        expect(isPartAddress(model, 'w1', NUMBERS)).toBe(true);
        expect(isPartAddress('7/system/parts', 'w1', NUMBERS)).toBe(false);
        expect(instanceOfAddress(app, NUMBERS)).toBeUndefined();
    });

    it('should read back what it writes, and nothing else', () => {
        // Act
        const parsed = parseAddress(formatAddress({ owner: '7', branch: 'data', key: 'Orders' }));

        // Assert
        expect(parsed).toEqual({ owner: '7', branch: 'data', key: 'Orders' });
        for (const text of ['o/apps', 'o/other/a', 'o/instance/a/x', '/instance/a', 'o b/instance/a', 'o/a/user']) expect(parseAddress(text), text).toBeUndefined();
        expect(() => formatAddress({ owner: 'a/b', branch: 'instance', key: 'x' })).toThrow();
    });
});
