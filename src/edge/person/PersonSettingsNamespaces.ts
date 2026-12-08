import { randomUUID } from 'node:crypto';
import { createAuthority } from '@punyts/state-sync/authority';
import type { Authority, EpochStorage } from '@punyts/state-sync/authority';
import type { JsonValue } from '@punyts/state-sync';
import type { ServerNamespaces } from '../../node/StatenetNode.js';
import { changedSettings, isSettingsAddress, NO_SETTINGS, personSettingsOf, settingsAddress, settingsProblem, settingsState } from './settings.js';
import type { PersonSettings, SettingsChange } from './settings.js';
import type { ModelPart } from '@punyts/stateui-app/core';

/** A person's settings keep a short catch-up log: they change seldom, and no device syncs them */
const SETTINGS_LOG_LENGTH = 50;

/** The client id the edge's own writes come from */
const EDGE_CLIENT = 'edge';

/**
 * The namespaces of people's settings, `<person>/settings`, which the server's owner node orders like an instance and
 * the aggregate saves in the person's own workspace (docs/design/person-settings.md). Every change goes through one
 * check: it must replace the whole state with one the `personSettings` model takes (`settingsProblem`), so a value
 * outside the closed list is refused at the authority
 */
export class PersonSettingsNamespaces implements ServerNamespaces {
    private readonly authorities = new Map<string, Promise<Authority>>();
    private closed = false;

    /**
     * `storage` is where an address's namespace is saved: the person's workspace, through the aggregate; `model` is the
     * system seed's `personSettings` model the settings are checked against
     */
    constructor(
        private readonly storage: (address: string) => Promise<EpochStorage>,
        private readonly model: ModelPart
    ) {}

    holds(address: string): boolean {
        return isSettingsAddress(address);
    }

    hosted(address: string, epoch: number): Promise<Authority> {
        let authority = this.authorities.get(address);
        if (authority === undefined) {
            if (this.closed) return Promise.reject(new Error('The settings are closed'));
            const made = (async () => {
                const store = await this.storage(address);
                const opened = await createAuthority({
                    namespace: address.replaceAll('/', '.'),
                    createParents: true,
                    logLength: SETTINGS_LOG_LENGTH,
                    storage: { load: () => store.load(address), save: (_namespace, stored) => store.save(address, stored, epoch) }
                });
                opened.onChange('$', ({ change }) => {
                    if (change.path !== '$' || change.op !== 'replace') return { result: 'reject', reason: 'The settings are replaced whole' };
                    const problem = settingsProblem(change.value, this.model);
                    return problem === undefined ? undefined : { result: 'reject', reason: problem };
                });
                return opened;
            })();
            made.catch(() => {
                if (this.authorities.get(address) === made) this.authorities.delete(address);
            });
            this.authorities.set(address, made);
            authority = made;
        }
        return authority;
    }

    async release(address: string): Promise<void> {
        const authority = this.authorities.get(address);
        if (authority === undefined) return;
        this.authorities.delete(address);
        await closeOne(authority);
    }

    /** Closes every authority once its saves are done */
    async close(): Promise<void> {
        this.closed = true;
        const open = [...this.authorities.values()];
        this.authorities.clear();
        await Promise.all(open.map(closeOne));
    }
}

async function closeOne(opening: Promise<Authority>): Promise<void> {
    const authority = await opening.catch(() => undefined);
    if (authority === undefined) return;
    await authority.flush().catch(() => undefined);
    authority.close();
}

/** A refused change to a person's settings, with why (keys, never values) */
export class SettingsRefused extends Error {}

/**
 * How the edge reads, writes and hears a person's settings: through the authority of `<person>/settings` its owner
 * node orders (`authorityOf`), the person named by their number
 */
export class PersonSettingsStore {
    constructor(private readonly authorityOf: (address: string) => Promise<Authority | undefined>) {}

    /** The person's settings; none when the namespace cannot be reached now */
    async read(person: string): Promise<PersonSettings> {
        const authority = await this.authorityOf(settingsAddress(person));
        return authority === undefined ? NO_SETTINGS : personSettingsOf(authority.state());
    }

    /** Writes a change and answers the settings now; throws `SettingsRefused` when the model refuses the outcome */
    async write(person: string, change: SettingsChange): Promise<PersonSettings> {
        const authority = await this.authorityOf(settingsAddress(person));
        if (authority === undefined) throw new Error('The settings cannot be reached now');
        const next = changedSettings(personSettingsOf(authority.state()), change);
        const value = settingsState(next) as JsonValue;
        const ack = authority.submit({ id: randomUUID(), path: '$', op: 'replace', value, base: authority.revision() }, { clientId: EDGE_CLIENT });
        if (ack.result !== 'applied' && ack.result !== 'passed') throw new SettingsRefused(ack.reason ?? 'The settings were refused');
        await authority.whenDurable();
        return personSettingsOf(authority.state());
    }

    /**
     * Calls `listener` with the settings after each change of them, until the function it returns is called or the
     * namespace is let go here, when `ended` is called; undefined when the namespace cannot be reached now
     */
    async listen(person: string, listener: (settings: PersonSettings) => void, ended: () => void = () => undefined): Promise<(() => void) | undefined> {
        const authority = await this.authorityOf(settingsAddress(person));
        if (authority === undefined) return undefined;
        const stopChanges = authority.onChanges(() => listener(personSettingsOf(authority.state())));
        const stopClose = authority.onClose(() => {
            stopChanges();
            ended();
        });
        return () => {
            stopChanges();
            stopClose();
        };
    }
}
