import { CallLimits, CallRefused, memoryDelivery } from '@punyts/stateui-app/core';
import { mailEffect } from './mailEffect.js';
import { ServerMail } from './serverMail.js';

const signal = new AbortController().signal;

function setup(members: readonly string[] = ['ann@example.test']) {
    const delivery = memoryDelivery();
    const reports: Array<[string, Record<string, unknown>]> = [];
    const send = mailEffect({
        mailer: new ServerMail({ delivery, from: 'hello@example.test', service: 'Example' }),
        reaches: async (_workspaceId, address) => members.includes(address),
        workspaceId: 'w1',
        appId: 'app1',
        limits: new CallLimits(2),
        report: (message, fields) => reports.push([message, fields])
    });
    return { delivery, reports, send };
}

describe('mailEffect', () => {
    it('should send a message to a member from the server address and report it without the address', async () => {
        // Arrange
        const { delivery, reports, send } = setup();

        // Act
        const answer = await send({ to: ['Ann@Example.test'], subject: 'Hello', text: 'Hi' }, { signal });

        // Assert
        expect(answer).toEqual({ value: { sent: 1 } });
        expect(delivery.sent).toEqual([{ from: 'hello@example.test', to: ['Ann@Example.test'], subject: 'Hello', text: 'Hi' }]);
        expect(reports).toEqual([['Mail sent', { workspace: 'w1', app: 'app1', addresses: 1, outcome: 'sent', ms: expect.any(Number) }]]);
    });

    it('should refuse an address the edge does not mail for the workspace, a request that is not a message, and an app over its minute', async () => {
        // Arrange
        const { delivery, send } = setup();
        const message = { to: ['ann@example.test'], subject: 'Hello', text: 'Hi' };

        // Act
        const stranger = send({ ...message, to: ['eve@example.test'] }, { signal });
        const replyTo = send({ ...message, replyTo: ['eve@example.test'] }, { signal });
        const shapeless = send({ to: 'ann@example.test' }, { signal });
        await send(message, { signal });
        await send(message, { signal });
        const over = send(message, { signal });

        // Assert
        await expect(stranger).rejects.toBeInstanceOf(CallRefused);
        await expect(replyTo).rejects.toBeInstanceOf(CallRefused);
        await expect(shapeless).rejects.toBeInstanceOf(CallRefused);
        await expect(over).rejects.toBeInstanceOf(CallRefused);
        expect(delivery.sent).toHaveLength(2);
    });
});
