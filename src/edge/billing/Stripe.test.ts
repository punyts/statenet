import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Stripe } from './Stripe.js';

const INPUT = { userId: 'u1', dollars: 10, productName: 'Agent use', success: 'https://magnetic.example/ok', cancel: 'https://magnetic.example/back' };

describe('Stripe', () => {
    it('should start a checkout at a stand-in Stripe over http on a loopback address', async () => {
        // Arrange
        const server = createServer((_request, response) => {
            response.setHeader('Content-Type', 'application/json');
            response.end(JSON.stringify({ id: 'cs_1', url: 'http://127.0.0.1/pay/cs_1' }));
        });
        await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address() as AddressInfo;
        const stripe = new Stripe({ secretKey: 'sk_test_x', webhookSecret: 'whsec_x', api: `http://127.0.0.1:${port}` });

        try {
            // Act
            const checkout = await stripe.checkout(INPUT);

            // Assert
            expect(checkout).toEqual({ id: 'cs_1', url: 'http://127.0.0.1/pay/cs_1' });
        } finally {
            server.close();
        }
    });

    it('should refuse an http address that is not on this machine', async () => {
        // Arrange
        const stripe = new Stripe({ secretKey: 'sk_test_x', webhookSecret: 'whsec_x', api: 'http://stripe.example' });

        // Act and Assert
        await expect(stripe.checkout(INPUT)).rejects.toThrow(/only https addresses/);
    });
});
