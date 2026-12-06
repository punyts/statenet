import type { Language } from '../person/settings.js';

/**
 * The words of the Data page, in each language Magnetic speaks. English is the source; every other language must have
 * every key (the type checks it). `{name}` marks a value filled in where the text is used (`fill`). The reasons a
 * change was refused by the grants come from the server in English, as on the org pages
 */
const EN = {
    'data.pageTitle': 'Data · Magnetic',
    'data.own': 'Yours',
    'data.none': '{workspace} has no datasets yet. Ask the agent to make one for an app.',
    'data.summary': '{count} records · model {model}',
    'data.theirsNone': 'No one has shared a dataset with {workspace}.',
    'data.person': '{name} ({email})',
    'data.org': '{name} (org)',
    'data.shared': '{dataset} is shared with {name}. Their apps can read it now.',
    'data.already': '{dataset} is already shared with {name}.',
    'data.stopped': '{dataset} is no longer shared with them.',
    'data.noPerson': 'No one in Magnetic has the verified email {to}.',
    'data.noOrg': 'No org has the short name {to}.',
    'data.self': 'That is this workspace: its datasets are its own already.',
    'data.noDataset': 'This workspace has no dataset {dataset}.',
    'data.notManaged': 'You do not manage the data of that workspace.',
    'data.noShare': 'That share is not there any more.',
    'data.unavailable': 'This server cannot share data: it has no signing key.',
    'data.unknown': 'Unknown change.',
    'data.waiting': '{count} changes wait for your approval.',
    'data.waitingDrop': 'Saving their changes at once drops the {count} changes that wait.',
    'data.settingSaved': 'Saved for {dataset}. People using your apps get it with their next change.',
    'data.badSetting': 'Choose whether changes are saved or wait, and a wait of 1 to 30 days.'
};

export type DataTextKey = keyof typeof EN;
export type DataTexts = Record<DataTextKey, string>;

const DE: DataTexts = {
    'data.pageTitle': 'Daten · Magnetic',
    'data.own': 'Deiner',
    'data.none': '{workspace} hat noch keine Datensätze. Bitte den Agenten, einen für eine App anzulegen.',
    'data.summary': '{count} Einträge · Modell {model}',
    'data.theirsNone': 'Niemand hat einen Datensatz mit {workspace} geteilt.',
    'data.person': '{name} ({email})',
    'data.org': '{name} (Organisation)',
    'data.shared': '{dataset} ist mit {name} geteilt. Ihre Apps können ihn jetzt lesen.',
    'data.already': '{dataset} ist schon mit {name} geteilt.',
    'data.stopped': '{dataset} ist nicht mehr mit ihnen geteilt.',
    'data.noPerson': 'Niemand in Magnetic hat die bestätigte E-Mail {to}.',
    'data.noOrg': 'Keine Organisation hat den Kurznamen {to}.',
    'data.self': 'Das ist dieser Arbeitsbereich: Seine Datensätze gehören ihm schon.',
    'data.noDataset': 'Dieser Arbeitsbereich hat keinen Datensatz {dataset}.',
    'data.notManaged': 'Du verwaltest die Daten dieses Arbeitsbereichs nicht.',
    'data.noShare': 'Diese Freigabe gibt es nicht mehr.',
    'data.unavailable': 'Dieser Server kann keine Daten teilen: Er hat keinen Signaturschlüssel.',
    'data.unknown': 'Unbekannte Änderung.',
    'data.waiting': '{count} Änderungen warten auf deine Zustimmung.',
    'data.waitingDrop': 'Wenn ihre Änderungen sofort gespeichert werden, entfallen die {count} wartenden Änderungen.',
    'data.settingSaved': 'Für {dataset} gespeichert. Wer deine Apps nutzt, bekommt es mit der nächsten Änderung.',
    'data.badSetting': 'Wähle, ob Änderungen gespeichert werden oder warten, und eine Wartezeit von 1 bis 30 Tagen.'
};

const FR: DataTexts = {
    'data.pageTitle': 'Données · Magnetic',
    'data.own': 'Le vôtre',
    'data.none': '{workspace} n’a pas encore de jeu de données. Demandez à l’agent d’en créer un pour une app.',
    'data.summary': '{count} enregistrements · modèle {model}',
    'data.theirsNone': 'Personne n’a partagé de jeu de données avec {workspace}.',
    'data.person': '{name} ({email})',
    'data.org': '{name} (organisation)',
    'data.shared': '{dataset} est partagé avec {name}. Ses apps peuvent le lire dès maintenant.',
    'data.already': '{dataset} est déjà partagé avec {name}.',
    'data.stopped': '{dataset} n’est plus partagé avec eux.',
    'data.noPerson': 'Personne dans Magnetic n’a l’e-mail vérifié {to}.',
    'data.noOrg': 'Aucune organisation n’a le nom court {to}.',
    'data.self': 'C’est cet espace : ses jeux de données sont déjà les siens.',
    'data.noDataset': 'Cet espace n’a pas de jeu de données {dataset}.',
    'data.notManaged': 'Vous ne gérez pas les données de cet espace.',
    'data.noShare': 'Ce partage n’existe plus.',
    'data.unavailable': 'Ce serveur ne peut pas partager de données : il n’a pas de clé de signature.',
    'data.unknown': 'Changement inconnu.',
    'data.waiting': '{count} changements attendent votre accord.',
    'data.waitingDrop': 'Enregistrer leurs changements tout de suite abandonne les {count} changements en attente.',
    'data.settingSaved': 'Enregistré pour {dataset}. Les personnes qui utilisent vos apps l’ont à leur prochain changement.',
    'data.badSetting': 'Choisissez si les changements sont enregistrés ou attendent, et une attente de 1 à 30 jours.'
};

const ES: DataTexts = {
    'data.pageTitle': 'Datos · Magnetic',
    'data.own': 'El tuyo',
    'data.none': '{workspace} aún no tiene conjuntos de datos. Pide al agente que cree uno para una app.',
    'data.summary': '{count} registros · modelo {model}',
    'data.theirsNone': 'Nadie ha compartido un conjunto de datos con {workspace}.',
    'data.person': '{name} ({email})',
    'data.org': '{name} (organización)',
    'data.shared': '{dataset} está compartido con {name}. Sus apps ya pueden leerlo.',
    'data.already': '{dataset} ya está compartido con {name}.',
    'data.stopped': '{dataset} ya no está compartido con ellos.',
    'data.noPerson': 'Nadie en Magnetic tiene el correo verificado {to}.',
    'data.noOrg': 'Ninguna organización tiene el nombre corto {to}.',
    'data.self': 'Ese es este espacio: sus conjuntos de datos ya son suyos.',
    'data.noDataset': 'Este espacio no tiene el conjunto de datos {dataset}.',
    'data.notManaged': 'No gestionas los datos de ese espacio.',
    'data.noShare': 'Ese permiso ya no existe.',
    'data.unavailable': 'Este servidor no puede compartir datos: no tiene clave de firma.',
    'data.unknown': 'Cambio desconocido.',
    'data.waiting': '{count} cambios esperan tu aprobación.',
    'data.waitingDrop': 'Guardar sus cambios al momento descarta los {count} cambios que esperan.',
    'data.settingSaved': 'Guardado para {dataset}. Quien usa tus apps lo tendrá con su próximo cambio.',
    'data.badSetting': 'Elige si los cambios se guardan o esperan, y una espera de 1 a 30 días.'
};

const ALL: Record<Language, DataTexts> = { en: EN, de: DE, fr: FR, es: ES };

/** Every text of the Data page in a language */
export function dataTextsOf(language: Language): DataTexts {
    return ALL[language];
}

/** What the page says after a change: a text of its own with its values, or a reason from the server (in English) */
export type DataSaid = { readonly key: DataTextKey; readonly values?: Readonly<Record<string, string>> } | string;
