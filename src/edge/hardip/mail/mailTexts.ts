import type { Language } from '../../person/settings.js';

/**
 * The words of the emails people get, in each language Magnetic speaks. English is the source; every other language must
 * have every key (the type checks it). `{name}` marks a value filled in where the text is used. Feedback goes to the
 * operator and stays English, as the admin pages do
 */
const EN = {
    'signIn.subject': 'Sign in to {service}',
    'signIn.lead': 'Sign in to {service} with this link:',
    'signIn.said': 'It works once, for {minutes} minutes. If you did not ask for it, you can ignore this email: nobody is signed in until the link is opened and confirmed.',
    'invite.subject': '{inviter} invited you to {org} on {service}',
    'invite.lead': '{inviter} invited you to join {org} on {service} as {role}.',
    'invite.join': 'Join {org}',
    'invite.until': 'The link works once, until {until}. Opening it confirms this email address ({email}); you need no account first. If you already use {service}, the invite also waits on Your apps.',
    'invite.ignore': 'If you did not expect this, you can ignore it.',
    'role.owner': 'an owner',
    'role.admin': 'an admin',
    'role.builder': 'a builder',
    'role.member': 'a member',
    'notice.subject': '{app}: {title}',
    'notice.open': 'Open it in {service}',
    'notice.why': 'You get this email because your notices from {service} come by email. You can change that on Your apps, under Notices.',
    'digest.subject': '{count} unread notices on {service}',
    'digest.lead': 'Your unread notices on {service}:'
} as const;

export type MailTextKey = keyof typeof EN;
export type MailTexts = Readonly<Record<MailTextKey, string>>;

const DE: MailTexts = {
    'signIn.subject': 'Bei {service} anmelden',
    'signIn.lead': 'Mit diesem Link meldest du dich bei {service} an:',
    'signIn.said': 'Er funktioniert einmal, {minutes} Minuten lang. Wenn du ihn nicht angefordert hast, kannst du diese E-Mail ignorieren: Niemand ist angemeldet, bevor der Link geöffnet und bestätigt wird.',
    'invite.subject': '{inviter} hat dich zu {org} auf {service} eingeladen',
    'invite.lead': '{inviter} hat dich eingeladen, {org} auf {service} als {role} beizutreten.',
    'invite.join': '{org} beitreten',
    'invite.until': 'Der Link funktioniert einmal, bis {until}. Wenn du ihn öffnest, ist diese E-Mail-Adresse ({email}) bestätigt; du brauchst vorher kein Konto. Wenn du {service} schon nutzt, wartet die Einladung auch unter Deine Apps.',
    'invite.ignore': 'Wenn du das nicht erwartet hast, kannst du es ignorieren.',
    'role.owner': 'Inhaber',
    'role.admin': 'Admin',
    'role.builder': 'Builder',
    'role.member': 'Mitglied',
    'notice.subject': '{app}: {title}',
    'notice.open': 'In {service} öffnen',
    'notice.why': 'Du bekommst diese E-Mail, weil deine Mitteilungen von {service} per E-Mail kommen. Das kannst du unter Deine Apps bei Mitteilungen ändern.',
    'digest.subject': '{count} ungelesene Mitteilungen in {service}',
    'digest.lead': 'Deine ungelesenen Mitteilungen in {service}:'
};

const FR: MailTexts = {
    'signIn.subject': 'Se connecter à {service}',
    'signIn.lead': 'Connectez-vous à {service} avec ce lien :',
    'signIn.said': 'Il fonctionne une fois, pendant {minutes} minutes. Si vous ne l’avez pas demandé, vous pouvez ignorer cet e-mail : personne n’est connecté tant que le lien n’est pas ouvert et confirmé.',
    'invite.subject': '{inviter} vous invite dans {org} sur {service}',
    'invite.lead': '{inviter} vous invite à rejoindre {org} sur {service} en tant que {role}.',
    'invite.join': 'Rejoindre {org}',
    'invite.until': 'Le lien fonctionne une fois, jusqu’au {until}. L’ouvrir confirme cette adresse e-mail ({email}) ; aucun compte n’est nécessaire avant. Si vous utilisez déjà {service}, l’invitation vous attend aussi dans Vos applications.',
    'invite.ignore': 'Si vous ne vous y attendiez pas, vous pouvez l’ignorer.',
    'role.owner': 'propriétaire',
    'role.admin': 'administrateur',
    'role.builder': 'créateur',
    'role.member': 'membre',
    'notice.subject': '{app} : {title}',
    'notice.open': 'Ouvrir dans {service}',
    'notice.why': 'Vous recevez cet e-mail parce que vos notifications de {service} arrivent par e-mail. Vous pouvez changer cela dans Vos applications, sous Notifications.',
    'digest.subject': '{count} notifications non lues sur {service}',
    'digest.lead': 'Vos notifications non lues sur {service} :'
};

const ES: MailTexts = {
    'signIn.subject': 'Inicia sesión en {service}',
    'signIn.lead': 'Inicia sesión en {service} con este enlace:',
    'signIn.said': 'Funciona una vez, durante {minutes} minutos. Si no lo pediste, puedes ignorar este correo: nadie inicia sesión hasta que el enlace se abre y se confirma.',
    'invite.subject': '{inviter} te invitó a {org} en {service}',
    'invite.lead': '{inviter} te invitó a unirte a {org} en {service} como {role}.',
    'invite.join': 'Unirse a {org}',
    'invite.until': 'El enlace funciona una vez, hasta el {until}. Al abrirlo se confirma esta dirección de correo ({email}); no necesitas una cuenta antes. Si ya usas {service}, la invitación también te espera en Tus aplicaciones.',
    'invite.ignore': 'Si no lo esperabas, puedes ignorarlo.',
    'role.owner': 'propietario',
    'role.admin': 'administrador',
    'role.builder': 'creador',
    'role.member': 'miembro',
    'notice.subject': '{app}: {title}',
    'notice.open': 'Abrir en {service}',
    'notice.why': 'Recibes este correo porque tus avisos de {service} llegan por correo. Puedes cambiarlo en Tus aplicaciones, en Avisos.',
    'digest.subject': '{count} avisos sin leer en {service}',
    'digest.lead': 'Tus avisos sin leer en {service}:'
};

const ALL: Readonly<Record<Language, MailTexts>> = { en: EN, de: DE, fr: FR, es: ES };

/** Every email text of a language */
export function mailTextsOf(language: Language): MailTexts {
    return ALL[language];
}
