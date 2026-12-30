import { applyOwnerLocale, assembleApp } from '@punyts/stateui-app/core';
import type { ComponentLibrary, JsonValue as LibraryJsonValue, OwnerLocale } from '@punyts/stateui-app/core';
import { loadPartSource } from '../../application/partSource.js';
import type { BindingScope, InstanceShape } from '../../application/ports/InstanceStates.js';
import type { UiPartRepository } from '../../application/ports/UiPartRepository.js';
import { ownerOfTestPerson } from '../../domain/InstanceKey.js';
import type { InstanceKey } from '../../domain/InstanceKey.js';
import { partReferences } from '../../domain/partReferences.js';
import type { UiDocument } from '../../domain/UiApp.js';
import type { UiPart } from '../../domain/UiPart.js';

/**
 * One data binding of an app: its scope and, for a person binding, the model its records are of, or, for a shared
 * binding, the dataset part it shows. A test run's copy of a dataset is a person binding that names both
 */
export interface InstanceBinding {
    readonly scope: BindingScope;
    readonly model?: string;
    readonly dataset?: string;
    /** A family binding: the path whose value is the id of the member dataset shown, `<dataset>--<id>` */
    readonly each?: string;
    /** A family binding's readers: the binding and field whose record `<id>` lists the parties that read the member */
    readonly readers?: { readonly binding: string; readonly field: string };
}

/** What a running instance starts from: its key, the assembled document and the app's data bindings */
export interface InstanceStart {
    readonly key: InstanceKey;
    readonly document: UiDocument;
    readonly bindings: Readonly<Record<string, InstanceBinding>>;
}

/**
 * The start as JSON text without the records of its shared bindings and a test run's copies, which the dataset hub
 * keeps in step while the instance runs: two starts with the same text run the same definition. Each binding is
 * written as the app declares it (the dataset it shows, or the model of a person binding), so a test run's start and
 * a person's start of the same app have the same text: a test run's copy of a dataset is a person binding that names
 * the dataset, and comparing those made every read of the test run restart the other instances, a save waiting for a
 * durable result among them
 */
export function definitionText(start: InstanceStart): string {
    const data = start.document['data'];
    const shared = Object.keys(start.bindings).filter((name) => start.bindings[name]?.dataset !== undefined);
    const kept = data !== null && typeof data === 'object' && !Array.isArray(data) ? Object.fromEntries(Object.entries(data).filter(([name]) => !shared.includes(name))) : data;
    const declared = Object.fromEntries(Object.entries(start.bindings).map(([name, binding]) => [name, binding.dataset !== undefined ? { dataset: binding.dataset, ...(binding.each !== undefined && { each: binding.each }) } : { model: binding.model }]));
    return JSON.stringify([{ ...start.document, data: kept }, declared]);
}

/** The scope of each binding, as the port gives it */
export function bindingScopes(start: InstanceStart): InstanceShape['bindings'] {
    return Object.fromEntries(Object.entries(start.bindings).map(([name, binding]) => [name, binding.scope]));
}

/**
 * Assembles an app part with every owner part it reaches (`assembleApp` of the library). Errors of the assembly are
 * not refused here: they were reported when the parts were written, and the instance runs what assembles. In a test
 * run (`testPersonOf`, docs/design/stateui-test-runs.md) a shared binding is a person binding of its dataset's model:
 * its records start as the dataset's (which the document holds), its writes stay in the instance (checked against the model by the dataset hub), and a reset drops them.
 * With `ownerLocale`, the owner's languages and texts are laid under the app's own translations (`applyOwnerLocale`).
 * `library` is the component library, so the marks of its components (a button's @transient pressed) reach the
 * instance's path lists
 */
export async function assembleInstance(parts: UiPartRepository, app: UiPart<'apps'>, key: InstanceKey, library: ComponentLibrary, ownerLocale?: OwnerLocale): Promise<InstanceStart> {
    const source = await loadPartSource(parts, partReferences('apps', app.body), app.body, app.name);
    const assembled = assembleApp(app.body, source, { library }).document;
    // The owner's texts lie under the app's own translations (docs/design/magnetic-boards.md, Locale in layers)
    const document = ownerLocale === undefined ? assembled : applyOwnerLocale(assembled, ownerLocale, { library });
    const bindings: Record<string, InstanceBinding> = {};
    const test = ownerOfTestPerson(key.person) !== undefined;
    for (const [name, binding] of Object.entries(app.body.uses?.data ?? {})) {
        // a composed binding is computed when the app is assembled, and never stored
        if (!('dataset' in binding) && binding.scope === 'composed') continue;
        if (!('dataset' in binding)) bindings[name] = { scope: 'person', model: binding.model };
        else if (!test) bindings[name] = familyBinding(binding);
        else {
            const model = (await parts.findByName('data', binding.dataset))?.body.model;
            // a test run's family binding is the test person's own records of the family's model
            if (binding.each !== undefined) bindings[name] = { scope: 'person', model: typeof model === 'string' ? model : binding.dataset };
            else bindings[name] = typeof model === 'string' ? { scope: 'person', model, dataset: binding.dataset } : { scope: 'shared', dataset: binding.dataset };
        }
    }
    return { key, document: JSON.parse(JSON.stringify(document as unknown as LibraryJsonValue)) as UiDocument, bindings };
}

/** A shared binding as the instance keeps it: a dataset, or a family of datasets with its each path and readers */
function familyBinding(binding: { readonly dataset: string; readonly each?: string; readonly readers?: string }): InstanceBinding {
    if (binding.each === undefined) return { scope: 'shared', dataset: binding.dataset };
    const [readersBinding, field] = binding.readers?.split('.') ?? [];
    return {
        scope: 'shared',
        dataset: binding.dataset,
        each: binding.each,
        ...(readersBinding !== undefined && field !== undefined && { readers: { binding: readersBinding, field } })
    };
}
