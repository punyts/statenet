import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import type { MailDelivery } from '@punyts/stateui-app/core';
import { transportHandler } from '../http/sdkHandler.js';
import { pinnedTransport } from '../http/transport.js';

/**
 * The mail primitive's edge adapter over Amazon SES (v2), with the credentials of the machine (the instance role on the
 * host). The sender must be a verified identity. The account must be out of the SES sandbox to send to anyone; in it,
 * only to verified addresses. Its requests go out through the http primitive's pinned transport (`transportHandler`)
 */
export function sesDelivery(options: { readonly region: string }): MailDelivery {
    const client = new SESv2Client({ region: options.region, requestHandler: transportHandler(pinnedTransport()) });
    return {
        async send(message) {
            await client.send(
                new SendEmailCommand({
                    FromEmailAddress: message.from,
                    Destination: { ToAddresses: [...message.to] },
                    ...(message.replyTo !== undefined && { ReplyToAddresses: [...message.replyTo] }),
                    Content: {
                        Simple: {
                            Subject: { Data: message.subject, Charset: 'UTF-8' },
                            Body: { Text: { Data: message.text, Charset: 'UTF-8' }, ...(message.html !== undefined && { Html: { Data: message.html, Charset: 'UTF-8' } }) }
                        }
                    }
                })
            );
        }
    };
}
