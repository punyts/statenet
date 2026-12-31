import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { edgeCrypto } from './index.js';

describe('edgeCrypto', () => {
    it('should HMAC on the edge, where the browser is refused', async () => {
        // Arrange
        const crypto = edgeCrypto();

        // Act
        const mac = await crypto.hmac('sha256', 'secret', 'body');

        // Assert
        expect(crypto.side).toBe('server');
        expect(mac).toBe(createHmac('sha256', 'secret').update('body').digest('hex'));
    });
});
