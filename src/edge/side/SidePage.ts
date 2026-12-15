import { contractOf } from '../pages/contracts.js';
import type { PageContract } from '../pages/contracts.js';
import { hearingIds } from '../http/raised.js';
import type { Hearing } from '../http/raised.js';

/** The app name of the side panel's page, in every workspace that has it */
export const SIDE_APP = 'magnetic-side';

/** The types a model's field takes, as `ui_model_write` takes them */
export const FIELD_TYPES: readonly string[] = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'any', 'url'];

/**
 * The side panel's data by namespace, each with every section hidden: one record at `$.data.<namespace>` with a model
 * of its own (`magnetic-side-<namespace>`), named for the part of the panel its fields are about. A field's name is
 * unique across the namespaces, so the page script names a field alone and `SIDE_FIELDS` says where it is
 */
export const SIDE_RECORDS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
    // The part shown: its title, its notes, and which of the things to do with it are offered
    part: {
        title: '',
        note: '',
        detail: '',
        path: '',
        noNote: true,
        noDetail: true,
        noPath: true,
        noNotes: true,
        noActions: true,
        noOpenApp: true,
        noOpenLogic: true,
        noEditTheme: true,
        noMakeDefault: true,
        noRemoveTheme: true,
        noUse: true,
        noOpenConnections: true
    },
    // The screens or functions of the part, each pressed to show it
    links: { links: [], linksTitle: '', noLinks: true },
    // The form that adds something: what is typed (`form`), its labels and choices, and its button
    form: {
        form: { name: '', choice: '', second: '', record: [] },
        formNote: '',
        nameLabel: '',
        choiceLabel: '',
        secondLabel: '',
        choices: {},
        submitText: '',
        noForm: true,
        noName: true,
        noChoice: true,
        noSecond: true,
        noRecord: true
    },
    // A logic unit as a form: its lines, a note (why it shows as JSON, a refusal), who made it, and the switch to JSON and back
    unit: {
        unitLines: [],
        unitNote: '',
        noUnitNote: true,
        madeBy: '',
        noMadeBy: true,
        openPartText: '',
        noJsonSwitch: true,
        noFormSwitch: true,
        noUnit: true,
        noUnitPart: true
    },
    // JSON to edit, and a function's schemas
    code: { code: '', codeLabel: '', noCode: true, noSave: true, noDelete: true, inputs: '', outputs: '', noInputs: true, noOutputs: true },
    // A dataset's records, and the line under them: that there are more, or what a function is
    dataset: { records: [], noRecords: true, more: '', noMore: true },
    // A model's fields
    model: { fields: [], noFields: true },
    // A connection: its base URL, a new secret, its endpoints and what a try answered
    connection: { baseUrl: '', secret: '', noManage: true, noSecret: true, noConnect: true, endpoints: [], noEndpoints: true, tried: '', noTried: true }
};

/**
 * Where each field the page script names is: a field of the panel's data to its data path (`title` to
 * `$.data.part.title`), made from the records. The script (src/http/views.ts, `sideWrite`) keeps the field names
 * and writes each at its path here
 */
export const SIDE_FIELDS: Readonly<Record<string, string>> = (() => {
    const paths: Record<string, string> = {};
    for (const [namespace, blank] of Object.entries(SIDE_RECORDS)) {
        for (const name of Object.keys(blank)) {
            if (paths[name] !== undefined) throw new Error(`The side panel's field ${name} is in two namespaces`);
            paths[name] = `$.data.${namespace}.${name}`;
        }
    }
    return paths;
})();

/** Everything the panel shows, hidden, by field: what the page script writes before it shows one kind of part */
export const SIDE_BLANK: Readonly<Record<string, unknown>> = Object.assign({}, ...Object.values(SIDE_RECORDS)) as Record<string, unknown>;

/** The data path of a field of the side panel, or of a part of one (`form.name`) */
function s(field: string): string {
    const [name, ...rest] = field.split('.');
    const path = SIDE_FIELDS[name as string];
    if (path === undefined) throw new Error(`The side panel has no field ${String(name)}`);
    return [path, ...rest].join('.');
}

/**
 * What the page script hears of the side panel (src/http/raised.ts). The fields it reads when a button is pressed are
 * kept as they change: the base URL, the secret, the code and the form's name, choice and second line; a record's value
 * in the form comes with its row (`recordValue`)
 */
export const SIDE_HEARING: Hearing = {
    'close.press': { name: 'close' },
    'openApp.press': { name: 'openApp' },
    'openLogic.press': { name: 'openLogic' },
    'editTheme.press': { name: 'editTheme' },
    'makeDefault.press': { name: 'makeDefault' },
    'removeTheme.press': { name: 'removeTheme' },
    'use.press': { name: 'use' },
    'openConnections.press': { name: 'openConnections' },
    'link.press': { name: 'link', from: 'row.id' },
    'code.change': { name: 'code', keep: s('code') },
    'save.press': { name: 'save', from: s('code') },
    'delete.press': { name: 'delete' },
    'cell.change': { name: 'cell', from: 'row', merge: 'value' },
    'removeRecord.press': { name: 'removeRecord', from: 'row.key' },
    'fieldType.change': { name: 'fieldType', from: 'row', merge: 'type' },
    'fieldRequired.change': { name: 'fieldRequired', from: 'row', merge: 'required' },
    'removeField.press': { name: 'removeField', from: 'row.name' },
    'baseUrl.change': { keep: s('baseUrl') },
    'saveUrl.press': { name: 'baseUrl', from: s('baseUrl') },
    'secret.change': { keep: s('secret') },
    'keep.press': { name: 'secret', from: s('secret') },
    'connect.press': { name: 'connect' },
    'try.press': { name: 'try', from: 'row.endpoint' },
    'removeEndpoint.press': { name: 'removeEndpoint', from: 'row.endpoint' },
    'name.change': { keep: s('form.name') },
    'choice.change': { name: 'choose', keep: s('form.choice'), from: s('form.choice') },
    'second.change': { keep: s('form.second') },
    'recordValue.input': { name: 'recordValue', from: 'row', merge: 'value' },
    'recordValue.change': { name: 'recordValue', from: 'row', merge: 'value' },
    'submit.press': { name: 'submit', from: s('form') },
    'unitChoice.change': { name: 'unitChoice', from: 'row', merge: 'value' },
    'unitLine.change': { name: 'unitLine', from: 'row', merge: 'value' },
    'unitToggle.change': { name: 'unitToggle', from: 'row', merge: 'value' },
    'unitAdd.press': { name: 'unitAdd', from: 'row.id' },
    'unitUp.press': { name: 'unitUp', from: 'row.id' },
    'unitRemove.press': { name: 'unitRemove', from: 'row.id' },
    'unitJson.press': { name: 'unitJson' },
    'unitForm.press': { name: 'unitForm', from: s('code') },
    'unitSave.press': { name: 'unitSave' },
    'unitOpenPart.press': { name: 'unitOpenPart' }
};

/** The side panel's contract with `views.ts` */
export const SIDE: PageContract = contractOf(SIDE_APP, 'Side panel', hearingIds(SIDE_HEARING));
