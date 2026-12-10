import type { Language } from '../person/settings.js';

/**
 * The words of the Agent use page, in each language Magnetic speaks. English is the source; every other language must
 * have every key (the type checks it). `{name}` marks a value filled in where the text is used (`fill`)
 */
const EN = {
    'billing.pageTitle': 'Agent use · Magnetic',
    'billing.gift': 'Given by Magnetic',
    'billing.firstOnly': 'This beta has reached its {people} people, who each got {amount} of free agent use. We’ll contact you when we run the next beta test.',
    'billing.betaLink': 'The free {amount} of agent use in this beta comes with its invite link.',
    'billing.addOf': 'Add {amount}',
    'billing.payment': 'Payment',
    'billing.refund': 'Refund',
    'billing.paid': '{amount} of agent use is added. Thank you.',
    'billing.pending': 'Thank you. Your payment is being confirmed: it shows here in a moment.',
    'billing.cancelled': 'The payment was cancelled. Nothing was charged.',
    'billing.badAmount': 'Choose one of the amounts offered.',
    'billing.failed': 'The payment provider could not start a checkout. Try again in a moment.',
    'billing.packPaid': 'The pack is yours to take into your workspace. Thank you.',
    'billing.badPack': 'That pack is not offered for sale or lease, or you hold it already.',
    'billing.buyPack': 'Buy {title} for {price}',
    'billing.leasePack': 'Lease {title} for {price} a {period}',
    'billing.month': 'month',
    'billing.year': 'year',
    'billing.owned': 'Yours',
    'billing.leased': 'Leased',
    'billing.forSale': 'For sale',
    'billing.forLease': 'For lease'
} as const;

export type BillingTextKey = keyof typeof EN;
export type BillingTexts = Record<BillingTextKey, string>;

const DE: BillingTexts = {
    'billing.pageTitle': 'Agentennutzung · Magnetic',
    'billing.gift': 'Von Magnetic geschenkt',
    'billing.firstOnly': 'Diese Beta hat ihre {people} Personen erreicht, die je {amount} kostenlose Agentennutzung bekamen. Wir melden uns, wenn wir den nächsten Betatest starten.',
    'billing.betaLink': 'Die kostenlosen {amount} Agentennutzung dieser Beta gibt es mit ihrem Einladungslink.',
    'billing.addOf': '{amount} hinzufügen',
    'billing.payment': 'Zahlung',
    'billing.refund': 'Erstattung',
    'billing.paid': '{amount} Agentennutzung ist hinzugefügt. Danke.',
    'billing.pending': 'Danke. Deine Zahlung wird bestätigt: Sie erscheint hier gleich.',
    'billing.cancelled': 'Die Zahlung wurde abgebrochen. Es wurde nichts berechnet.',
    'billing.badAmount': 'Wähl einen der angebotenen Beträge.',
    'billing.failed': 'Der Zahlungsanbieter konnte den Bezahlvorgang nicht starten. Versuch es gleich noch einmal.',
    'billing.packPaid': 'Das Paket gehört dir und kann in deinen Arbeitsbereich übernommen werden. Danke.',
    'billing.badPack': 'Dieses Paket wird nicht verkauft oder vermietet, oder du hast es schon.',
    'billing.buyPack': '{title} für {price} kaufen',
    'billing.leasePack': '{title} für {price} pro {period} mieten',
    'billing.month': 'Monat',
    'billing.year': 'Jahr',
    'billing.owned': 'Gehört dir',
    'billing.leased': 'Gemietet',
    'billing.forSale': 'Zu kaufen',
    'billing.forLease': 'Zu mieten'
};

const FR: BillingTexts = {
    'billing.pageTitle': 'Utilisation de l’agent · Magnetic',
    'billing.gift': 'Offert par Magnetic',
    'billing.firstOnly': 'Cette bêta a atteint ses {people} personnes, qui ont chacune reçu {amount} d’utilisation gratuite de l’agent. Nous vous contacterons lors du prochain test bêta.',
    'billing.betaLink': 'Les {amount} gratuits d’utilisation de l’agent de cette bêta viennent avec son lien d’invitation.',
    'billing.addOf': 'Ajouter {amount}',
    'billing.payment': 'Paiement',
    'billing.refund': 'Remboursement',
    'billing.paid': '{amount} d’utilisation de l’agent ajoutés. Merci.',
    'billing.pending': 'Merci. Votre paiement est en cours de confirmation : il apparaîtra ici dans un instant.',
    'billing.cancelled': 'Le paiement a été annulé. Rien n’a été débité.',
    'billing.badAmount': 'Choisissez l’un des montants proposés.',
    'billing.failed': 'Le prestataire de paiement n’a pas pu ouvrir le paiement. Réessayez dans un instant.',
    'billing.packPaid': 'Le pack est à vous : vous pouvez le prendre dans votre espace de travail. Merci.',
    'billing.badPack': 'Ce pack n’est ni vendu ni loué, ou vous l’avez déjà.',
    'billing.buyPack': 'Acheter {title} pour {price}',
    'billing.leasePack': 'Louer {title} pour {price} par {period}',
    'billing.month': 'mois',
    'billing.year': 'an',
    'billing.owned': 'À vous',
    'billing.leased': 'Loué',
    'billing.forSale': 'En vente',
    'billing.forLease': 'En location'
};

const ES: BillingTexts = {
    'billing.pageTitle': 'Uso del agente · Magnetic',
    'billing.gift': 'Regalo de Magnetic',
    'billing.firstOnly': 'Esta beta ya tiene sus {people} personas, que recibieron {amount} gratis de uso del agente cada una. Te avisaremos cuando hagamos la próxima prueba beta.',
    'billing.betaLink': 'Los {amount} gratis de uso del agente de esta beta vienen con su enlace de invitación.',
    'billing.addOf': 'Añadir {amount}',
    'billing.payment': 'Pago',
    'billing.refund': 'Reembolso',
    'billing.paid': 'Se han añadido {amount} de uso del agente. Gracias.',
    'billing.pending': 'Gracias. Tu pago se está confirmando: aparecerá aquí en un momento.',
    'billing.cancelled': 'El pago se canceló. No se ha cobrado nada.',
    'billing.badAmount': 'Elige uno de los importes ofrecidos.',
    'billing.failed': 'El proveedor de pagos no pudo iniciar el pago. Inténtalo de nuevo en un momento.',
    'billing.packPaid': 'El paquete es tuyo: puedes llevarlo a tu espacio de trabajo. Gracias.',
    'billing.badPack': 'Ese paquete no se vende ni se alquila, o ya lo tienes.',
    'billing.buyPack': 'Comprar {title} por {price}',
    'billing.leasePack': 'Alquilar {title} por {price} al {period}',
    'billing.month': 'mes',
    'billing.year': 'año',
    'billing.owned': 'Es tuyo',
    'billing.leased': 'Alquilado',
    'billing.forSale': 'En venta',
    'billing.forLease': 'En alquiler'
};

const ALL: Record<Language, BillingTexts> = { en: EN, de: DE, fr: FR, es: ES };

export const billingTextsOf = (language: Language): BillingTexts => ALL[language] ?? EN;

/** What the page says after a change: a key and its values, in the person's language */
export type BillingSaid = { readonly key: BillingTextKey; readonly values?: Readonly<Record<string, string>> };
