import { createCrypto } from '@punyts/stateui-app/core';
import type { CryptoCore } from '@punyts/stateui-app/core';
import { webCrypto } from '@punyts/stateui-app/hardip/crypto';

/** The edge's crypto: the same WebCrypto adapter the browser uses, on the server side, where secret and private keys are allowed */
export function edgeCrypto(source: globalThis.Crypto = globalThis.crypto): CryptoCore {
    return createCrypto(webCrypto(source), 'server');
}
