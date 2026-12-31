/** The mail primitive on the edge: the server's emails over `MailDelivery`, an app's messages relayed (`mailEffect`), and the SES delivery */
export * from './serverMail.js';
export * from './mailEffect.js';
export { sesDelivery } from './sesDelivery.js';
