import { randomUUID } from 'node:crypto';
import { EMAIL_PROVIDER } from '../../../accounts/identity.js';
import type { Identity, Profile, User } from '../../../accounts/identity.js';
import type { AccountStore } from '../../../stores/accounts.js';
import { textKey } from '../../layout.js';
import type { AccountRecord, IdentityRecord } from '../../layout.js';
import type { JsonObject } from '../../lookups.js';
import { LookupTaken } from '../../lookups.js';
import { recordAt, set } from '../../records.js';
import type { EdgeRecords, EdgeWrite } from '../../records.js';
import { asJson } from './shared.js';

/** How many times a sign-in starts again after another sign-in of the same identity or email took it first */
const ATTEMPTS = 5;

/** The account of a person's records, or undefined when it has none */
export function accountOf(records: JsonObject): AccountRecord | undefined {
    const account = recordAt(records, 'account');
    return typeof account === 'object' && account !== null && !Array.isArray(account) && typeof account['name'] === 'string' ? (account as unknown as AccountRecord) : undefined;
}

/** A person as the edge answers them */
export function userOf(id: string, account: AccountRecord): User {
    return {
        id,
        name: account.name,
        ...(account.email !== undefined && { email: account.email }),
        ...(account.picture !== undefined && { picture: account.picture }),
        createdAt: account.createdAt
    };
}

/** The key of an identity in a person's `identities` */
const identityKey = (identity: Identity): string => textKey(`${identity.provider}\n${identity.subject}`);

/** The write of an identity of a person */
const identityWrite = (identity: Identity, at: Date, orgId?: string): EdgeWrite =>
    set(asJson({ provider: identity.provider, subject: identity.subject, ...(orgId !== undefined && { orgId }), createdAt: at.toISOString() } satisfies IdentityRecord), 'identities', identityKey(identity));

/**
 * The people and their sign-in identities, each in the person's own records (`account`, `identities`). An identity is
 * not the person: a user id is a UUID that owns everything, and each identity points at one through the unique
 * `identity` lookup, so a second provider can be linked to the same person later
 */
export class Accounts implements AccountStore {
    constructor(
        private readonly records: EdgeRecords,
        private readonly now: () => Date = () => new Date()
    ) {}

    /** The person with this id, if there is one */
    async user(id: string): Promise<User | undefined> {
        const account = accountOf(await this.records.read(id));
        return account === undefined ? undefined : userOf(id, account);
    }

    /** The people with these ids, by id */
    async users(ids: readonly string[]): Promise<Map<string, User>> {
        const found = await Promise.all([...new Set(ids)].map(async (id) => [id, await this.user(id)] as const));
        return new Map(found.filter((entry): entry is readonly [string, User] => entry[1] !== undefined));
    }

    /**
     * The person an identity signs in as. The first sign-in makes the person from the profile; a later one refreshes
     * the name, email and picture the provider gives. Two first sign-ins of one identity at once make one person (the
     * second is refused the identity and starts again). `orgId` marks an identity of an org's own provider
     */
    async signIn(identity: Identity, profile: Profile, orgId?: string): Promise<User> {
        const name = profile.name.slice(0, 200);
        const email = profile.email?.slice(0, 320);
        const picture = profile.picture?.slice(0, 2000);
        const verified = email !== undefined && profile.emailVerified === true;
        return this.retried(async () => {
            const holder = await this.identityHolder(identity);
            if (holder !== undefined) {
                const refreshed = await this.records.change(holder, (records) => {
                    const account = accountOf(records);
                    if (account === undefined) return { writes: [], result: undefined };
                    const next: AccountRecord = { name, ...(email !== undefined && { email }), emailVerified: verified, ...(picture !== undefined && { picture }), createdAt: account.createdAt };
                    return { writes: [set(asJson(next), 'account')], result: userOf(holder, next) };
                });
                if (refreshed !== undefined) return refreshed;
            }
            // A first sign-in whose provider checked the email joins the account that has it verified already, such as
            // one made by an invite: one person, one account (docs/design/magnetic-orgs-and-invites.md)
            const same = verified ? await this.oldestVerified(email) : undefined;
            if (same !== undefined) {
                const joined = await this.records.change(same, (records) => {
                    const account = accountOf(records);
                    if (account === undefined) return { writes: [], result: undefined };
                    return { writes: [identityWrite(identity, this.now(), orgId)], result: userOf(same, account) };
                });
                if (joined !== undefined) return joined;
            }
            return this.create(identity, { name, ...(email !== undefined && { email }), emailVerified: verified, ...(picture !== undefined && { picture }), createdAt: this.now().toISOString() }, orgId);
        });
    }

    /**
     * The account an email address signs in as, once the person proved they hold the address (an invite or sign-in link
     * that came to it): the account of its `email` identity; else the oldest account that has the address verified,
     * which gets that identity; else a new account with the address verified. Never one that has it unverified
     * (docs/design/magnetic-orgs-and-invites.md). `name` names a new account, and renames one when given
     */
    async signInByEmail(email: string, name?: string): Promise<User> {
        const address = email.trim().toLowerCase().slice(0, 320);
        const given = name?.trim().slice(0, 200) ?? '';
        const identity: Identity = { provider: EMAIL_PROVIDER, subject: address };
        return this.retried(async () => {
            const userId = (await this.identityHolder(identity)) ?? (await this.oldestVerified(address));
            if (userId !== undefined) {
                const signed = await this.records.change(userId, (records) => {
                    const account = accountOf(records);
                    if (account === undefined) return { writes: [], result: undefined };
                    const next: AccountRecord = { ...account, email: address, emailVerified: true, name: given === '' ? account.name : given };
                    const writes = [set(asJson(next), 'account')];
                    if (recordAt(records, 'identities', identityKey(identity)) === undefined) writes.push(identityWrite(identity, this.now()));
                    return { writes, result: userOf(userId, next) };
                });
                if (signed !== undefined) return signed;
            }
            return this.create(identity, { name: given === '' ? (address.split('@')[0] as string) : given, email: address, emailVerified: true, createdAt: this.now().toISOString() });
        });
    }

    /** The account whose verified email this is, for a sign-in link; the same account `signInByEmail` would find */
    async byVerifiedEmail(email: string): Promise<User | undefined> {
        const address = email.trim().toLowerCase();
        const userId = (await this.identityHolder({ provider: EMAIL_PROVIDER, subject: address })) ?? (await this.oldestVerified(address));
        return userId === undefined ? undefined : this.user(userId);
    }

    /** The person an identity points at */
    private async identityHolder(identity: Identity): Promise<string | undefined> {
        return (await this.records.find('identity', `${identity.provider}\n${identity.subject}`))[0]?.owner;
    }

    /** The oldest person who has an email verified (by when they were made, then id) */
    private async oldestVerified(email: string | undefined): Promise<string | undefined> {
        if (email === undefined || email === '') return undefined;
        const hits = await this.records.find('user-email', email);
        const sorted = [...hits].sort((a, b) => {
            const at = String(a.value['createdAt'] ?? '').localeCompare(String(b.value['createdAt'] ?? ''));
            return at !== 0 ? at : a.owner.localeCompare(b.owner);
        });
        return sorted[0]?.owner;
    }

    /** Makes a person with their first identity */
    private async create(identity: Identity, account: AccountRecord, orgId?: string): Promise<User> {
        const id = randomUUID();
        await this.records.register('user', id, id);
        return this.records.change(id, () => ({ writes: [set(asJson(account), 'account'), identityWrite(identity, this.now(), orgId)], result: userOf(id, account) }));
    }

    /** Runs a sign-in again when another took its identity first, so it finds the person that one made */
    private async retried(work: () => Promise<User>): Promise<User> {
        for (let attempt = 1; ; attempt++) {
            try {
                return await work();
            } catch (error) {
                if (!(error instanceof LookupTaken) || attempt >= ATTEMPTS) throw error;
            }
        }
    }
}
