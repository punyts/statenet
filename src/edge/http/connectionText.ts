import type { Language } from '../person/settings.js';

/**
 * The words of the Connections page, in each language Magnetic speaks. English is the source; every other language
 * must have every key (the type checks it). `{name}` marks a value filled in where the text is used (`fill`). The
 * reasons a change was refused come from the server in English, as on the org pages
 */
const EN = {
    'connections.pageTitle': 'Connections · Magnetic',
    'connections.own': 'Yours',
    'connections.off': '{org} has turned connections off: its apps cannot call outside APIs, and Try is off. Its admins can turn them on again in the org’s settings.',
    'connections.none': '{workspace} has no connections yet.',
    'connections.auth.none': 'No sign-in.',
    'connections.auth.keyHeader': 'A key in the {name} header: {state}.',
    'connections.auth.keyQuery': 'A key in the {name} query parameter: {state}.',
    'connections.auth.oauthClient': 'OAuth 2 client credentials as {client}; client secret {state}.',
    'connections.auth.oauthCode': 'OAuth 2 sign-in as {client}; client secret {state}; {connected}.',
    'connections.state.set': 'set',
    'connections.state.notSet': 'not set yet',
    'connections.state.connected': 'connected',
    'connections.state.notConnected': 'not connected yet',
    'connections.key': 'Key',
    'connections.clientSecret': 'Client secret',
    'connections.secretIsSet': 'Set: type a new one to replace it',
    'connections.secretNotSet': 'Not set',
    'connections.connect': 'Connect',
    'connections.connectAgain': 'Connect again',
    'connections.answersValue': 'a value',
    'connections.answersRecords': 'records at',
    'connections.answered': 'Answered {status}:',
    'connections.deleteBox': 'Delete {name}: apps that call it stop working',
    'connections.made': 'The connection {name} is made. Add its endpoints.',
    'connections.kept': 'Kept.',
    'connections.saved': 'Saved.',
    'connections.endpointAdded': 'The endpoint is added.',
    'connections.endpointRemoved': 'The endpoint is removed.',
    'connections.deleted': 'The connection {name} is deleted.',
    'connections.connected': '{name} is connected.',
    'connections.stale': 'That sign-in is not one this page started, or it took too long. Press Connect again.',
    'connections.providerRefused': 'The provider did not connect it ({reason}).',
    'connections.notFinished': 'The sign-in could not be finished.'
};

export type ConnectionTextKey = keyof typeof EN;
export type ConnectionTexts = Record<ConnectionTextKey, string>;

const DE: ConnectionTexts = {
    'connections.pageTitle': 'Verbindungen · Magnetic',
    'connections.own': 'Deiner',
    'connections.off': '{org} hat Verbindungen ausgeschaltet: Ihre Apps können keine externen APIs aufrufen, und Testen ist aus. Ihre Admins können sie in den Einstellungen der Organisation wieder einschalten.',
    'connections.none': '{workspace} hat noch keine Verbindungen.',
    'connections.auth.none': 'Keine Anmeldung.',
    'connections.auth.keyHeader': 'Ein Schlüssel im Header {name}: {state}.',
    'connections.auth.keyQuery': 'Ein Schlüssel im Query-Parameter {name}: {state}.',
    'connections.auth.oauthClient': 'OAuth-2-Client-Credentials als {client}; Client-Secret {state}.',
    'connections.auth.oauthCode': 'OAuth-2-Anmeldung als {client}; Client-Secret {state}; {connected}.',
    'connections.state.set': 'gesetzt',
    'connections.state.notSet': 'noch nicht gesetzt',
    'connections.state.connected': 'verbunden',
    'connections.state.notConnected': 'noch nicht verbunden',
    'connections.key': 'Schlüssel',
    'connections.clientSecret': 'Client-Secret',
    'connections.secretIsSet': 'Gesetzt: gib einen neuen ein, um ihn zu ersetzen',
    'connections.secretNotSet': 'Nicht gesetzt',
    'connections.connect': 'Verbinden',
    'connections.connectAgain': 'Erneut verbinden',
    'connections.answersValue': 'einen Wert',
    'connections.answersRecords': 'Datensätze unter',
    'connections.answered': 'Antwort {status}:',
    'connections.deleteBox': '{name} löschen: Apps, die sie aufrufen, funktionieren nicht mehr',
    'connections.made': 'Die Verbindung {name} ist angelegt. Füge ihre Endpunkte hinzu.',
    'connections.kept': 'Behalten.',
    'connections.saved': 'Gespeichert.',
    'connections.endpointAdded': 'Der Endpunkt ist hinzugefügt.',
    'connections.endpointRemoved': 'Der Endpunkt ist entfernt.',
    'connections.deleted': 'Die Verbindung {name} ist gelöscht.',
    'connections.connected': '{name} ist verbunden.',
    'connections.stale': 'Diese Anmeldung hat nicht diese Seite begonnen, oder sie hat zu lange gedauert. Drücke erneut Verbinden.',
    'connections.providerRefused': 'Der Anbieter hat sie nicht verbunden ({reason}).',
    'connections.notFinished': 'Die Anmeldung konnte nicht abgeschlossen werden.'
};

const FR: ConnectionTexts = {
    'connections.pageTitle': 'Connexions · Magnetic',
    'connections.own': 'Le vôtre',
    'connections.off': '{org} a désactivé les connexions : ses applications ne peuvent pas appeler d’API externes, et Essayer est désactivé. Ses administrateurs peuvent les réactiver dans les paramètres de l’organisation.',
    'connections.none': '{workspace} n’a pas encore de connexion.',
    'connections.auth.none': 'Aucune authentification.',
    'connections.auth.keyHeader': 'Une clé dans l’en-tête {name} : {state}.',
    'connections.auth.keyQuery': 'Une clé dans le paramètre de requête {name} : {state}.',
    'connections.auth.oauthClient': 'Identifiants client OAuth 2 en tant que {client} ; secret client {state}.',
    'connections.auth.oauthCode': 'Connexion OAuth 2 en tant que {client} ; secret client {state} ; {connected}.',
    'connections.state.set': 'défini',
    'connections.state.notSet': 'pas encore défini',
    'connections.state.connected': 'connectée',
    'connections.state.notConnected': 'pas encore connectée',
    'connections.key': 'Clé',
    'connections.clientSecret': 'Secret client',
    'connections.secretIsSet': 'Défini : saisissez-en un nouveau pour le remplacer',
    'connections.secretNotSet': 'Non défini',
    'connections.connect': 'Connecter',
    'connections.connectAgain': 'Connecter à nouveau',
    'connections.answersValue': 'une valeur',
    'connections.answersRecords': 'des enregistrements à',
    'connections.answered': 'Réponse {status} :',
    'connections.deleteBox': 'Supprimer {name} : les applications qui l’appellent cessent de fonctionner',
    'connections.made': 'La connexion {name} est créée. Ajoutez ses points d’accès.',
    'connections.kept': 'Gardé.',
    'connections.saved': 'Enregistré.',
    'connections.endpointAdded': 'Le point d’accès est ajouté.',
    'connections.endpointRemoved': 'Le point d’accès est retiré.',
    'connections.deleted': 'La connexion {name} est supprimée.',
    'connections.connected': '{name} est connectée.',
    'connections.stale': 'Cette connexion n’a pas été lancée par cette page, ou elle a pris trop de temps. Appuyez à nouveau sur Connecter.',
    'connections.providerRefused': 'Le fournisseur ne l’a pas connectée ({reason}).',
    'connections.notFinished': 'La connexion n’a pas pu être terminée.'
};

const ES: ConnectionTexts = {
    'connections.pageTitle': 'Conexiones · Magnetic',
    'connections.own': 'El tuyo',
    'connections.off': '{org} ha desactivado las conexiones: sus aplicaciones no pueden llamar a API externas y Probar está desactivado. Sus administradores pueden volver a activarlas en los ajustes de la organización.',
    'connections.none': '{workspace} aún no tiene conexiones.',
    'connections.auth.none': 'Sin autenticación.',
    'connections.auth.keyHeader': 'Una clave en el encabezado {name}: {state}.',
    'connections.auth.keyQuery': 'Una clave en el parámetro de consulta {name}: {state}.',
    'connections.auth.oauthClient': 'Credenciales de cliente OAuth 2 como {client}; secreto de cliente {state}.',
    'connections.auth.oauthCode': 'Inicio de sesión OAuth 2 como {client}; secreto de cliente {state}; {connected}.',
    'connections.state.set': 'definido',
    'connections.state.notSet': 'aún no definido',
    'connections.state.connected': 'conectada',
    'connections.state.notConnected': 'aún no conectada',
    'connections.key': 'Clave',
    'connections.clientSecret': 'Secreto de cliente',
    'connections.secretIsSet': 'Definido: escribe uno nuevo para reemplazarlo',
    'connections.secretNotSet': 'No definido',
    'connections.connect': 'Conectar',
    'connections.connectAgain': 'Conectar de nuevo',
    'connections.answersValue': 'un valor',
    'connections.answersRecords': 'registros en',
    'connections.answered': 'Respuesta {status}:',
    'connections.deleteBox': 'Eliminar {name}: las aplicaciones que la llaman dejan de funcionar',
    'connections.made': 'La conexión {name} está creada. Añade sus puntos de acceso.',
    'connections.kept': 'Guardado.',
    'connections.saved': 'Guardado.',
    'connections.endpointAdded': 'El punto de acceso está añadido.',
    'connections.endpointRemoved': 'El punto de acceso está quitado.',
    'connections.deleted': 'La conexión {name} está eliminada.',
    'connections.connected': '{name} está conectada.',
    'connections.stale': 'Este inicio de sesión no lo empezó esta página, o tardó demasiado. Pulsa Conectar de nuevo.',
    'connections.providerRefused': 'El proveedor no la conectó ({reason}).',
    'connections.notFinished': 'No se pudo terminar el inicio de sesión.'
};

const ALL: Record<Language, ConnectionTexts> = { en: EN, de: DE, fr: FR, es: ES };

/** Every text of the Connections page in a language */
export function connectionTextsOf(language: Language): ConnectionTexts {
    return ALL[language];
}

/** What the page says after a change: a text of its own with its values, or a reason from the server (in English) */
export type Said = { readonly key: ConnectionTextKey; readonly values?: Readonly<Record<string, string>> } | string;
