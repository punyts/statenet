import type { JsonValue } from '@punyts/state-sync';
import type { OwnerNumbers } from '../../../../node/OwnerNumbers.js';
import type { PermissionRecord } from '../../layout.js';

/** What the access stores need of the owners' numbers: a person's, an org's or a workspace's number, and back */
export type OwnerNames = Pick<OwnerNumbers, 'nameOf' | 'idOfName'>;

/** A permission as its owner's records keep it: `PermissionRecord`, with the hash its link token is found by and the day it was revoked */
export interface StoredPermission extends PermissionRecord {
    /** `tokenKey(token)`: the `permission-token` lookup keys by it, so no lookup holds a link's token */
    readonly tokenHash?: string;
    /** `dayKey(revokedAt)`: the `permission-revoked` lookup keys by it, for `revokedSince` */
    readonly revokedDay?: string;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const NUMBER = /^[0-9]+$/;

/** A record as a value to write: a plain object whose optional fields are left out, never undefined */
export const asJson = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;

/** The owner number of an id (a person's, an org's or a workspace's), or undefined when it has none */
export async function numberOf(numbers: OwnerNames, id: string): Promise<string | undefined> {
    if (!UUID.test(id)) return undefined;
    const name = await numbers.nameOf(id.toLowerCase());
    return NUMBER.test(name) ? name : undefined;
}

/** The workspace id an owner number stands for (its records' owner), or undefined when no owner has it */
export async function workspaceOfNumber(numbers: OwnerNames, number: string): Promise<string | undefined> {
    if (!NUMBER.test(number)) return undefined;
    const id = await numbers.idOfName(number);
    return id === number ? undefined : id;
}

/** The one id an owner's records are changed by: its workspace's, whichever of its ids names it */
export async function canonicalOwner(numbers: OwnerNames, id: string): Promise<string> {
    const number = await numberOf(numbers, id);
    return (number === undefined ? undefined : await workspaceOfNumber(numbers, number)) ?? id;
}

/** Dollars rounded to a number of places, as the tables' numeric columns kept them */
export const roundTo = (dollars: number, places: number): number => {
    const scale = 10 ** places;
    return Math.round(dollars * scale) / scale;
};
