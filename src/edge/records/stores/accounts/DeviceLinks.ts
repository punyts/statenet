import { randomBytes } from 'node:crypto';
import { DEVICE_LINK_MINUTES } from '../../../stores/accounts.js';
import type { DeviceLinkStore } from '../../../stores/accounts.js';
import { tokenKey } from '../../layout.js';
import { collection, expiredIn, remove, set } from '../../records.js';
import type { EdgeRecords } from '../../records.js';
import { TOKEN } from './shared.js';

const DEVICE_LINK_MS = DEVICE_LINK_MINUTES * 60 * 1000;

/**
 * Sign-in links for another device, in the person's records (`deviceLinks.<tokenKey>`; docs/design/statenet-network.md,
 * S10): a signed-in person makes one, and opening it on another device and confirming signs that device in as them.
 * Each works once and for `DEVICE_LINK_MINUTES`; only the token's hash is kept, and the person's expired links are
 * deleted as they make a new one
 */
export class DeviceLinks implements DeviceLinkStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** Makes a link for a user and returns its token */
    async make(userId: string): Promise<string> {
        const token = randomBytes(32).toString('base64url');
        const now = this.now();
        await this.records.change(userId, (records) => ({
            writes: [...expiredIn(records, 'expiresAt', now, 'deviceLinks'), set({ createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + DEVICE_LINK_MS).toISOString() }, 'deviceLinks', tokenKey(token))],
            result: undefined
        }));
        return token;
    }

    /** The user a live link signs in as, without using it: for the page that asks to confirm */
    async peek(token: string | undefined): Promise<string | undefined> {
        if (token === undefined || !TOKEN.test(token)) return undefined;
        const key = tokenKey(token);
        const hit = (await this.records.find('device-link', key))[0];
        if (hit === undefined) return undefined;
        return this.liveIn(await this.records.read(hit.owner), key) ? hit.owner : undefined;
    }

    /** Uses a live link: the user it signs in as, once; `undefined` for one malformed, unknown, used or expired */
    async use(token: string | undefined): Promise<string | undefined> {
        if (token === undefined || !TOKEN.test(token)) return undefined;
        const key = tokenKey(token);
        const hit = (await this.records.find('device-link', key))[0];
        if (hit === undefined) return undefined;
        return this.records.change(hit.owner, (records) => (this.liveIn(records, key) ? { writes: [remove('deviceLinks', key)], result: hit.owner } : { writes: [], result: undefined }));
    }

    /** Whether the person's records hold a link that is live now */
    private liveIn(records: Parameters<typeof collection>[0], key: string): boolean {
        const expiresAt = collection(records, 'deviceLinks')[key]?.['expiresAt'];
        return typeof expiresAt === 'string' && expiresAt > this.now().toISOString();
    }
}
