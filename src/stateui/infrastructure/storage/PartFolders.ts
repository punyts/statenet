import { join, resolve } from 'node:path';
import { isKeyName } from '@punyts/stateui-app/core';
import { isPersonId } from '../../domain/InstanceKey.js';
import type { PartKind } from '../../domain/partName.js';
import { isPartKind } from '../../domain/UiPart.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAppId(value: string): boolean {
    return UUID.test(value);
}

/** True for a UUID, the only form of a part id that reaches a path */
export const isPartId = isAppId;

/**
 * The layout of the data directory. The owner's parts are namespaces, kept by the statenet's file storage in
 * `<dataDir>/state/` (`createFileEpochStorage`), each at `<owner>/<key>/<name>`. The folder per kind is the layout of
 * part files outside the statenet:
 *
 *     <dataDir>/<kind>/<id>.json     id, kind, name and the body of one part (kinds: `PART_KINDS`)
 *
 * Each app also has a side folder named by its part id:
 *
 *     <dataDir>/<appId>/errors.json  the bounded preview error log
 *     <dataDir>/<appId>/files.json   metadata of the uploaded files
 *     <dataDir>/<appId>/files/<id>   the bytes of one uploaded file
 *
 * Each person's instances and person datasets (O2.7), keyed by app id so a rename moves nothing. A person is an owner
 * id; the owner's own instances are under the owner's id:
 *
 *     <dataDir>/people/<person>/apps/<ownerId>/<appId>.json      the instance: the diff over the definition
 *     <dataDir>/people/<person>/data/<appId>/<binding>.json      { model, records } of one person binding (a capital as ^ and its small letter)
 *
 * Only kinds, UUIDs and binding key names reach a path: anything else is refused here, so no input can name a file outside `root`
 */
export class PartFolders {
    readonly root: string;

    constructor(dataDir: string) {
        this.root = resolve(dataDir);
    }

    kindDir(kind: PartKind): string {
        if (!isPartKind(kind)) throw new Error('Not a part kind');
        return join(this.root, kind);
    }

    partFile(kind: PartKind, partId: string): string {
        if (!UUID.test(partId)) throw new Error('A part id is a UUID');
        return join(this.kindDir(kind), `${partId.toLowerCase()}.json`);
    }

    /** A person's diff of one app of one owner; the owner's own when no person is named */
    instanceFile(ownerId: string, appId: string, person: string = ownerId): string {
        if (!UUID.test(ownerId)) throw new Error('An owner id is a UUID');
        if (!UUID.test(appId)) throw new Error('An app id is a UUID');
        return join(this.personDir(person), 'apps', ownerId.toLowerCase(), `${appId.toLowerCase()}.json`);
    }

    /** The folder of a person's datasets of one app */
    personDataDir(appId: string, person: string): string {
        if (!UUID.test(appId)) throw new Error('An app id is a UUID');
        return join(this.personDir(person), 'data', appId.toLowerCase());
    }

    private personDir(person: string): string {
        const id = person.toLowerCase();
        if (!isPersonId(id)) throw new Error('A person is an owner id: letters, digits and dashes');
        return join(this.root, 'people', id);
    }

    /**
     * The records of one person binding. A binding name is a key name (`[A-Za-z_][A-Za-z0-9_]*`); each capital becomes
     * `^` and its small letter (`notesByDay` is `notes^by^day.json`), so two names that differ in case get two files on a
     * file system that ignores case
     */
    personDataFile(appId: string, binding: string, person: string): string {
        if (!isKeyName(binding)) throw new Error('A binding name is a key name');
        const file = binding.replace(/[A-Z]/g, (capital) => `^${capital.toLowerCase()}`);
        return join(this.personDataDir(appId, person), `${file}.json`);
    }

    dir(appId: string): string {
        if (!UUID.test(appId)) throw new Error('An app id is a UUID');
        return join(this.root, appId.toLowerCase());
    }

    errorsFile(appId: string): string {
        return join(this.dir(appId), 'errors.json');
    }

}
