import type { Language } from '../person/settings.js';

/**
 * The words of the Requests page (docs/design/statenet-requests.md, R3c), in each language Magnetic speaks. English is
 * the source; every other language must have every key (the type checks it). `{name}` marks a value filled in where
 * the text is used (`fill`)
 */
const EN = {
    'requests.pageTitle': 'Requests · Magnetic',
    'requests.own': 'Yours',
    'requests.detailTitle': 'A change to {dataset}',
    'requests.detailBy': 'Asked by {name} on {at}. It waits until {until}.',
    'requests.newRecord': 'A new record {key}',
    'requests.record': 'The record {key}',
    'requests.removeRecord': 'Remove the record {key}',
    'requests.whole': 'Replace the records of {dataset}',
    'requests.at': 'At {path}',
    'requests.nothing': '(none)',
    'requests.approved': 'The change to {dataset} is saved.',
    'requests.rejected': 'The change to {dataset} is rejected.',
    'requests.refused': 'The change to {dataset} could not be saved ({code}).',
    'requests.gone': 'That request is no longer waiting.',
    'requests.noAnswer': 'The dataset did not answer. Try again.',
    'requests.notManaged': 'You do not manage the data of that workspace.',
    'requests.someone': 'someone'
};

export type RequestsTextKey = keyof typeof EN;
export type RequestsTexts = Record<RequestsTextKey, string>;

const DE: RequestsTexts = {
    'requests.pageTitle': 'Anfragen · Magnetic',
    'requests.own': 'Deiner',
    'requests.detailTitle': 'Eine Änderung an {dataset}',
    'requests.detailBy': 'Angefragt von {name} am {at}. Sie wartet bis {until}.',
    'requests.newRecord': 'Ein neuer Eintrag {key}',
    'requests.record': 'Der Eintrag {key}',
    'requests.removeRecord': 'Den Eintrag {key} entfernen',
    'requests.whole': 'Die Einträge von {dataset} ersetzen',
    'requests.at': 'Bei {path}',
    'requests.nothing': '(keiner)',
    'requests.approved': 'Die Änderung an {dataset} ist gespeichert.',
    'requests.rejected': 'Die Änderung an {dataset} ist abgelehnt.',
    'requests.refused': 'Die Änderung an {dataset} konnte nicht gespeichert werden ({code}).',
    'requests.gone': 'Diese Anfrage wartet nicht mehr.',
    'requests.noAnswer': 'Der Datensatz hat nicht geantwortet. Versuche es noch einmal.',
    'requests.notManaged': 'Du verwaltest die Daten dieses Arbeitsbereichs nicht.',
    'requests.someone': 'jemandem'
};

const FR: RequestsTexts = {
    'requests.pageTitle': 'Demandes · Magnetic',
    'requests.own': 'Le vôtre',
    'requests.detailTitle': 'Un changement de {dataset}',
    'requests.detailBy': 'Demandé par {name} le {at}. Il attend jusqu’au {until}.',
    'requests.newRecord': 'Un nouvel enregistrement {key}',
    'requests.record': 'L’enregistrement {key}',
    'requests.removeRecord': 'Supprimer l’enregistrement {key}',
    'requests.whole': 'Remplacer les enregistrements de {dataset}',
    'requests.at': 'À {path}',
    'requests.nothing': '(aucun)',
    'requests.approved': 'Le changement de {dataset} est enregistré.',
    'requests.rejected': 'Le changement de {dataset} est refusé.',
    'requests.refused': 'Le changement de {dataset} n’a pas pu être enregistré ({code}).',
    'requests.gone': 'Cette demande n’attend plus.',
    'requests.noAnswer': 'Le jeu de données n’a pas répondu. Réessayez.',
    'requests.notManaged': 'Vous ne gérez pas les données de cet espace.',
    'requests.someone': 'quelqu’un'
};

const ES: RequestsTexts = {
    'requests.pageTitle': 'Solicitudes · Magnetic',
    'requests.own': 'El tuyo',
    'requests.detailTitle': 'Un cambio en {dataset}',
    'requests.detailBy': 'Pedido por {name} el {at}. Espera hasta el {until}.',
    'requests.newRecord': 'Un registro nuevo {key}',
    'requests.record': 'El registro {key}',
    'requests.removeRecord': 'Quitar el registro {key}',
    'requests.whole': 'Reemplazar los registros de {dataset}',
    'requests.at': 'En {path}',
    'requests.nothing': '(ninguno)',
    'requests.approved': 'El cambio en {dataset} está guardado.',
    'requests.rejected': 'El cambio en {dataset} está rechazado.',
    'requests.refused': 'El cambio en {dataset} no se pudo guardar ({code}).',
    'requests.gone': 'Esa solicitud ya no espera.',
    'requests.noAnswer': 'El conjunto de datos no respondió. Inténtalo de nuevo.',
    'requests.notManaged': 'No gestionas los datos de ese espacio.',
    'requests.someone': 'alguien'
};

const ALL: Record<Language, RequestsTexts> = { en: EN, de: DE, fr: FR, es: ES };

/** Every text of the Requests page in a language */
export function requestsTextsOf(language: Language): RequestsTexts {
    return ALL[language];
}
