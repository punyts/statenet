import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import type { Language } from '../person/settings.js';
import type { OrgRole } from '../stores/orgs.js';
import { mailTextsOf } from './mailTexts.js';

/** An invite to an org, as an email says it */
export interface InviteMail {
    readonly to: string;
    readonly orgName: string;
    readonly inviterName: string;
    /** The role the invite gives */
    readonly role: OrgRole;
    readonly link: string;
    readonly expiresAt: string;
    /** The language the email is written in: the inviter's */
    readonly language: Language;
}

/** A one-time sign-in link, asked for on the sign-in page */
export interface SignInMail {
    readonly to: string;
    readonly link: string;
    /** How long the link works */
    readonly minutes: number;
    /** The language the email is written in: the one the sign-in page spoke */
    readonly language: Language;
}

/** A bug, comment or feature request someone sent from the editor, as the operator gets it */
export interface FeedbackMail {
    /** The operator's contact address */
    readonly to: string;
    readonly kind: 'bug' | 'comment' | 'feature';
    readonly text: string;
    readonly fromName: string;
    /** The sender's address, for a reply; when they have one */
    readonly fromEmail?: string;
    readonly appName?: string;
    /** Where it was sent from: the frame size, the screen, the browser */
    readonly context: Readonly<Record<string, string>>;
}

/** One notice in a notice email: its app, title, optional body, and the link that opens it */
export interface NoticeMailItem {
    readonly app: string;
    readonly title: string;
    readonly body?: string;
    readonly link: string;
}

/**
 * Notices for a member of a workspace (docs/design/stateui-hard-ip-gaps.md, G5): one notice as it came, or with
 * `digest` the unread ones of a day in one email
 */
export interface NoticeMail {
    readonly to: string;
    readonly notices: readonly NoticeMailItem[];
    readonly digest: boolean;
    /** The language the email is written in: the person's */
    readonly language: Language;
}

/** Sends the server's emails: invites, sign-in links, feedback to the operator, and notices */
export interface Mailer {
    /** Sends an invite; throws when the mail service refused it */
    invite(mail: InviteMail): Promise<void>;
    /** Sends a sign-in link; throws when the mail service refused it */
    signInLink(mail: SignInMail): Promise<void>;
    /** Sends feedback to the operator; throws when the mail service refused it */
    feedback?(mail: FeedbackMail): Promise<void>;
    /** Sends notices to a member; throws when the mail service refused it. Without it, notices are not mailed */
    notice?(mail: NoticeMail): Promise<void>;
}

const KIND_WORDS = { bug: 'Bug', comment: 'Comment', feature: 'Feature request' } as const;

/** The words of a feedback email under the name of the service that sends it, as plain text */
export function feedbackMessage(mail: FeedbackMail, service: string): { readonly subject: string; readonly text: string } {
    const first = mail.text.split(/\r?\n/)[0]?.trim() ?? '';
    const subject = `${service} ${KIND_WORDS[mail.kind].toLowerCase()}: ${first.length > 60 ? `${first.slice(0, 59)}…` : first}`;
    const text = [
        `${KIND_WORDS[mail.kind]} from ${mail.fromName}${mail.fromEmail === undefined ? '' : ` <${mail.fromEmail}>`}${mail.appName === undefined ? '' : `, in the app ${mail.appName}`}:`,
        '',
        mail.text,
        '',
        ...Object.entries(mail.context).map(([key, value]) => `${key}: ${value}`)
    ].join('\n');
    return { subject, text };
}

/** A text with its `{name}` marks filled; a mark with no value stays as it is */
function filled(text: string, values: Readonly<Record<string, string | number>>): string {
    return text.replace(/\{(\w+)\}/g, (mark, name: string) => (values[name] === undefined ? mark : String(values[name])));
}

/** A text made safe to put in HTML */
function escaped(value: string): string {
    return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The words of a sign-in link email under the name of the service that sends it, in the mail's language, as plain text and as simple HTML */
export function signInMessage(mail: SignInMail, service: string): { readonly subject: string; readonly text: string; readonly html: string } {
    const t = mailTextsOf(mail.language);
    const said = filled(t['signIn.said'], { minutes: mail.minutes });
    const text = [filled(t['signIn.lead'], { service }), '', mail.link, '', said].join('\n');
    const html = [`<p><a href="${escaped(mail.link)}">${escaped(filled(t['signIn.subject'], { service }))}</a></p>`, `<p>${escaped(said)}</p>`].join('\n');
    return { subject: filled(t['signIn.subject'], { service }), text, html };
}

/** The words of an invite email under the name of the service that sends it, in the mail's language, as plain text and as simple HTML */
export function inviteMessage(mail: InviteMail, service: string): { readonly subject: string; readonly text: string; readonly html: string } {
    const t = mailTextsOf(mail.language);
    const until = new Intl.DateTimeFormat(mail.language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(mail.expiresAt));
    const role = t[`role.${mail.role}`];
    const values = { inviter: mail.inviterName, org: mail.orgName, service, role, until, email: mail.to };
    const text = [filled(t['invite.lead'], values), '', `${filled(t['invite.join'], values)}: ${mail.link}`, '', filled(t['invite.until'], values), '', t['invite.ignore']].join('\n');
    // Each text is escaped before the escaped values go in, so nothing a person typed becomes markup
    const safe = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, escaped(value)]));
    const html = [
        `<p>${filled(escaped(t['invite.lead']), { ...safe, org: `<strong>${safe.org}</strong>` })}</p>`,
        `<p><a href="${escaped(mail.link)}">${filled(escaped(t['invite.join']), safe)}</a></p>`,
        `<p>${filled(escaped(t['invite.until']), safe)}</p>`,
        `<p>${escaped(t['invite.ignore'])}</p>`
    ].join('\n');
    return { subject: filled(t['invite.subject'], values), text, html };
}

/**
 * The words of a notice email under the name of the service that sends it, in the mail's language: one generic template
 * for every app's notices, as plain text and as simple HTML with every value escaped
 */
export function noticeMessage(mail: NoticeMail, service: string): { readonly subject: string; readonly text: string; readonly html: string } {
    const t = mailTextsOf(mail.language);
    const first = mail.notices[0];
    const subject = mail.digest || first === undefined ? filled(t['digest.subject'], { count: mail.notices.length, service }) : filled(t['notice.subject'], { app: first.app, title: first.title });
    const open = filled(t['notice.open'], { service });
    const why = filled(t['notice.why'], { service });
    const lines = (item: NoticeMailItem): string[] => [mail.digest ? `${item.app}: ${item.title}` : item.title, ...(item.body === undefined ? [] : [item.body]), `${open}: ${item.link}`];
    const text = [...(mail.digest ? [filled(t['digest.lead'], { service }), ''] : []), ...mail.notices.flatMap((item) => [...lines(item), '']), why].join('\n');
    const block = (item: NoticeMailItem): string =>
        [`<p><strong>${escaped(mail.digest ? `${item.app}: ${item.title}` : item.title)}</strong></p>`, ...(item.body === undefined ? [] : [`<p>${escaped(item.body)}</p>`]), `<p><a href="${escaped(item.link)}">${escaped(open)}</a></p>`].join('\n');
    const html = [...(mail.digest ? [`<p>${escaped(filled(t['digest.lead'], { service }))}</p>`] : []), ...mail.notices.map(block), `<p>${escaped(why)}</p>`].join('\n');
    return { subject, text, html };
}

/**
 * Sends through Amazon SES (v2), from a verified identity, with the credentials of the machine (the instance role on
 * the host). The account must be out of the SES sandbox to send to anyone; in it, only to verified addresses. `service` is
 * the name the emails give the service, such as "Sign in to <service>"
 */
export function sesMailer(options: { readonly from: string; readonly region: string; readonly service: string }): Mailer {
    const client = new SESv2Client({ region: options.region });
    return {
        async invite(mail) {
            const message = inviteMessage(mail, options.service);
            await client.send(
                new SendEmailCommand({
                    FromEmailAddress: options.from,
                    Destination: { ToAddresses: [mail.to] },
                    Content: {
                        Simple: {
                            Subject: { Data: message.subject, Charset: 'UTF-8' },
                            Body: { Text: { Data: message.text, Charset: 'UTF-8' }, Html: { Data: message.html, Charset: 'UTF-8' } }
                        }
                    }
                })
            );
        },
        async signInLink(mail) {
            const message = signInMessage(mail, options.service);
            await client.send(
                new SendEmailCommand({
                    FromEmailAddress: options.from,
                    Destination: { ToAddresses: [mail.to] },
                    Content: {
                        Simple: {
                            Subject: { Data: message.subject, Charset: 'UTF-8' },
                            Body: { Text: { Data: message.text, Charset: 'UTF-8' }, Html: { Data: message.html, Charset: 'UTF-8' } }
                        }
                    }
                })
            );
        },
        async notice(mail) {
            const message = noticeMessage(mail, options.service);
            await client.send(
                new SendEmailCommand({
                    FromEmailAddress: options.from,
                    Destination: { ToAddresses: [mail.to] },
                    Content: {
                        Simple: {
                            Subject: { Data: message.subject, Charset: 'UTF-8' },
                            Body: { Text: { Data: message.text, Charset: 'UTF-8' }, Html: { Data: message.html, Charset: 'UTF-8' } }
                        }
                    }
                })
            );
        },
        async feedback(mail) {
            const message = feedbackMessage(mail, options.service);
            await client.send(
                new SendEmailCommand({
                    FromEmailAddress: options.from,
                    Destination: { ToAddresses: [mail.to] },
                    ...(mail.fromEmail !== undefined && { ReplyToAddresses: [mail.fromEmail] }),
                    Content: { Simple: { Subject: { Data: message.subject, Charset: 'UTF-8' }, Body: { Text: { Data: message.text, Charset: 'UTF-8' } } } }
                })
            );
        }
    };
}

/** A mailer that keeps what it was given, for tests */
export function memoryMailer(): Mailer & { readonly sent: InviteMail[]; readonly signInSent: SignInMail[]; readonly feedbackSent: FeedbackMail[]; readonly noticeSent: NoticeMail[] } {
    const noticeSent: NoticeMail[] = [];
    const sent: InviteMail[] = [];
    const signInSent: SignInMail[] = [];
    const feedbackSent: FeedbackMail[] = [];
    return {
        sent,
        signInSent,
        feedbackSent,
        noticeSent,
        async notice(mail) {
            noticeSent.push(mail);
        },
        async invite(mail) {
            sent.push(mail);
        },
        async signInLink(mail) {
            signInSent.push(mail);
        },
        async feedback(mail) {
            feedbackSent.push(mail);
        }
    };
}
