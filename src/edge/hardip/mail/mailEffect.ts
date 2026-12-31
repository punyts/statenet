import { CallRefused, MAX_MAIL_RECIPIENTS, normalMailAddress } from '@punyts/stateui-app/core';
import type { CallLimits, LogicEffectFunction, MailMessage } from '@punyts/stateui-app/core';
import type { CallReport } from '../../connections/httpEffect.js';
import type { ServerMail } from './serverMail.js';

/** How many messages each app may send a minute */
export const MAILS_PER_MINUTE = 10;

/** What an app sends: the addresses, a subject, a text body and optionally an HTML one. It comes from the server's address */
export interface AppMailRequest {
    readonly to: readonly string[];
    readonly replyTo?: readonly string[];
    readonly subject: string;
    readonly text: string;
    readonly html?: string;
}

/** Options of the mail primitive as one app runs it on the edge */
export interface MailEffectOptions {
    readonly mailer: Pick<ServerMail, 'forApp'>;
    /**
     * Whether the edge mails an address for a workspace: the edge's own rule, the verified email of an account that is
     * a member of the workspace now (its owner, or a member of its org), as notices reach them
     */
    readonly reaches: (workspaceId: string, address: string) => Promise<boolean>;
    readonly workspaceId: string;
    readonly appId: string;
    readonly limits: CallLimits;
    /** One line a send: workspace, app, the number of addresses, outcome and time; never an address, subject or body */
    readonly report: CallReport;
}

/**
 * The mail primitive of one app on the edge: the request is a message without `from`, sent from the server's address
 * through `ServerMail`. Refused before it is sent: a request that is not a message, an address the edge does not mail
 * for the workspace (`reaches`), or an app over its messages for the minute. The message itself is checked by the mail
 * core (`mailMessageProblem`) when it is sent
 */
export function mailEffect(options: MailEffectOptions): LogicEffectFunction {
    const { workspaceId, appId } = options;
    return async (request) => {
        const asked = (request ?? {}) as Partial<AppMailRequest>;
        const list = (value: unknown): string[] | undefined => (Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : undefined);
        const to = list(asked.to);
        const replyTo = asked.replyTo === undefined ? [] : list(asked.replyTo);
        if (to === undefined || replyTo === undefined || typeof asked.subject !== 'string' || typeof asked.text !== 'string' || (asked.html !== undefined && typeof asked.html !== 'string'))
            throw new CallRefused('A mail request is a message: { to, subject, text, html?, replyTo? }.');
        const addresses = [...to, ...replyTo];
        if (addresses.length > MAX_MAIL_RECIPIENTS) throw new CallRefused(`A message names at most ${MAX_MAIL_RECIPIENTS} addresses.`);
        for (const address of addresses) {
            const normal = normalMailAddress(address);
            if (normal === undefined || !(await options.reaches(workspaceId, normal))) throw new CallRefused('The edge mails only the verified addresses of the workspace\'s members.');
        }
        if (!options.limits.take(`${workspaceId}/${appId}`)) throw new CallRefused(`The app has sent ${MAILS_PER_MINUTE} messages this minute; try again in a moment.`);
        const started = Date.now();
        let outcome = 'failed';
        try {
            const message: Omit<MailMessage, 'from'> = { to, ...(replyTo.length > 0 && { replyTo }), subject: asked.subject, text: asked.text, ...(asked.html !== undefined && { html: asked.html }) };
            try {
                await options.mailer.forApp(message);
            } catch {
                throw new CallRefused('The message was not sent.');
            }
            outcome = 'sent';
            return { value: { sent: to.length } };
        } finally {
            options.report('Mail sent', { workspace: workspaceId, app: appId, addresses: addresses.length, outcome, ms: Date.now() - started });
        }
    };
}
