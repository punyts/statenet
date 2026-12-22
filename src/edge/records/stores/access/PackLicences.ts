import type { PackLicence, PackLicenceStore } from '../../../stores/billing.js';
import { textKey, type PackRecord } from '../../layout.js';
import { LookupTaken, type JsonObject } from '../../lookups.js';
import { collection, set, type EdgeRecords, type EdgeWrite } from '../../records.js';
import { asJson, UUID } from './shared.js';

/** An owner's pack licences, by key */
const packsOf = (records: JsonObject): Array<[string, PackRecord]> => Object.entries(collection(records, 'packs')) as unknown as Array<[string, PackRecord]>;

/** The provider's reference a lease's end that came before its checkout is kept under */
const endedRef = (subscription: string): string => `ended:${subscription}`;

/**
 * The packs each owner bought or leases (docs/design/packs.md, "Sold and leased packs"), in the records of the
 * workspace's owner (`packs.<textKey(providerRef)>`): one per paid checkout session, unique across owners by the
 * `pack-ref` lookup, so the same news from the provider twice adds nothing. A lease ends with its subscription (found
 * by `pack-subscription`), a sale when its payment is refunded (`pack-intent`). A lease's end that comes before its
 * checkout is kept as a licence of its own (`ended:<subscription>`), so the lease is recorded ended
 */
export class PackLicences implements PackLicenceStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    async granted(input: { readonly owner: string; readonly pack: string; readonly licence: PackLicence; readonly provider: string; readonly session: string; readonly subscription?: string; readonly paymentIntent?: string; readonly by: string }): Promise<boolean> {
        if (!UUID.test(input.owner)) return false;
        if ((await this.records.find('pack-ref', input.session)).length > 0) return false;
        let endedAt: string | undefined;
        if (input.subscription !== undefined) {
            for (const hit of await this.records.find('pack-ref', endedRef(input.subscription))) {
                const ended = packsOf(await this.records.read(hit.owner)).find(([, pack]) => pack.provider === input.provider && pack.providerRef === endedRef(input.subscription as string))?.[1].endedAt;
                if (ended !== undefined && (endedAt === undefined || ended < endedAt)) endedAt = ended;
            }
        }
        const at = this.now().toISOString();
        const licence: PackRecord = {
            pack: input.pack,
            licence: input.licence,
            provider: input.provider,
            providerRef: input.session,
            ...(input.subscription !== undefined && { subscription: input.subscription }),
            ...(input.paymentIntent !== undefined && { paymentIntent: input.paymentIntent }),
            ...(UUID.test(input.by) && { boughtBy: input.by }),
            at,
            ...(endedAt !== undefined && { endedAt })
        };
        try {
            return await this.records.change(input.owner, (records) => {
                if (collection(records, 'packs')[textKey(input.session)] !== undefined) return { writes: [], result: false };
                return { writes: [set(asJson(licence), 'packs', textKey(input.session))], result: true };
            });
        } catch (error) {
            if (error instanceof LookupTaken) return false;
            throw error;
        }
    }

    async ended(input: { readonly owner: string; readonly pack: string; readonly provider: string; readonly subscription: string }): Promise<void> {
        const at = this.now().toISOString();
        const owners = new Set((await this.records.find('pack-subscription', input.subscription)).map((hit) => hit.owner));
        for (const owner of owners) {
            await this.records.change(owner, (records) => ({
                writes: packsOf(records)
                    .filter(([, pack]) => pack.provider === input.provider && pack.subscription === input.subscription && pack.licence === 'lease' && pack.endedAt === undefined)
                    .map(([key]): EdgeWrite => set(at, 'packs', key, 'endedAt')),
                result: undefined
            }));
        }
        if (!UUID.test(input.owner)) return;
        const ref = endedRef(input.subscription);
        const end: PackRecord = { pack: input.pack, licence: 'lease', provider: input.provider, providerRef: ref, subscription: input.subscription, at, endedAt: at };
        try {
            await this.records.change(input.owner, (records) => ({
                writes: collection(records, 'packs')[textKey(ref)] === undefined ? [set(asJson(end), 'packs', textKey(ref))] : [],
                result: undefined
            }));
        } catch (error) {
            if (!(error instanceof LookupTaken)) throw error;
        }
    }

    async refunded(input: { readonly provider: string; readonly paymentIntent: string }): Promise<boolean> {
        const at = this.now().toISOString();
        let found = false;
        for (const owner of new Set((await this.records.find('pack-intent', input.paymentIntent)).map((hit) => hit.owner))) {
            const changed = await this.records.change(owner, (records) => {
                const matching = packsOf(records).filter(([, pack]) => pack.provider === input.provider && pack.paymentIntent === input.paymentIntent);
                return { writes: matching.filter(([, pack]) => pack.endedAt === undefined).map(([key]): EdgeWrite => set(at, 'packs', key, 'endedAt')), result: matching.length > 0 };
            });
            found ||= changed;
        }
        return found;
    }

    async held(owner: string, pack: string): Promise<PackLicence | undefined> {
        if (!UUID.test(owner)) return undefined;
        const live = packsOf(await this.records.read(owner)).filter(([, each]) => each.pack === pack && each.endedAt === undefined);
        if (live.some(([, each]) => each.licence === 'sale')) return 'sale';
        return live.length > 0 ? 'lease' : undefined;
    }

    async hasSession(owner: string, session: string): Promise<boolean> {
        if (!UUID.test(owner)) return false;
        return collection(await this.records.read(owner), 'packs')[textKey(session)] !== undefined;
    }
}
