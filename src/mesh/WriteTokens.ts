import { createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { report } from '@punyts/core';
import { heldPatterns, holdsWhole, readWriteToken, scopeOf, scopesOverlap, takeProofText, tokenBodyDigest, tokenPatternPath, tokenProofText } from '@punyts/state-sync';
import type { AckMessage, ActedChange, Change, HeldNamespace, JsonValue, RevisedChange, TokenBatch, TokenDeviceMessage, TokenDurable, TokenHeldMessage, TokenNodeMessage, TokenRefusalCode, TokenScope, TokenTakeMessage, WriteTokenClaims } from '@punyts/state-sync';
import { actorOf, checkAccess } from '@punyts/state-sync/authority';
import type { Access, Authority, AuthorityHold, BatchSave, GrantContext, HeldSave, OwnerNode } from '@punyts/state-sync/authority';
import type { AggregateLink } from './Aggregate.js';
import type { KeyPair } from './certificates.js';

/** The category of the write tokens' reports: token ids, addresses, paths, revisions and counts, never values */
const CATEGORY = 'statenet.tokens';

/** How far a take's time may be from the node's: its proof is taken once, and not later than this */
const TAKE_PROOF_MS = 5 * 60 * 1000;

/** The owner's policy for write tokens: whether a device may take one, and the longest offline lease */
export interface WriteTokenPolicy {
    readonly devices?: boolean;
    readonly offlineMs?: number;
}

export interface WriteTokensOptions {
    readonly nodeId: string;
    /** The node's keys: tokens are signed with them */
    readonly keys: KeyPair;
    /** The node that orders the namespaces a token holds */
    readonly node: OwnerNode;
    /** Where a token's changes are saved, as one batch over its namespaces */
    readonly aggregate: Pick<AggregateLink, 'persistBatch'>;
    /** The grant keys and revoked entries; without it only an owner can take a token */
    readonly context?: () => GrantContext;
    /** The owner's policy, read at each take and renewal */
    readonly policy?: (owner: string) => WriteTokenPolicy | undefined | Promise<WriteTokenPolicy | undefined>;
    /** The lease of a token renewed by heartbeat: 5 minutes */
    readonly onlineMs?: number;
    /** The offline lease: 24 hours by default, capped by the entry and the owner's policy */
    readonly offlineMs?: number;
    /** How long a recall waits for a connected device to give the token back before it fences it: 10 seconds */
    readonly recallWaitMs?: number;
    /** How long a take waits for an overlapping token whose device is connected: 30 seconds */
    readonly takeWaitMs?: number;
    /** The most other writers' changes that wait for one token's device: 1,000. Past it the oldest is refused */
    readonly maxWaiting?: number;
    /** How long another writer's change waits for the device before it is refused: an hour */
    readonly waitingMs?: number;
    /**
     * How long a stream waits for the node to save what it folded into a namespace held in part before it answers how
     * far it is durable: 2 seconds. What is not durable by then is answered by a later message
     */
    readonly durableWaitMs?: number;
    /** How often expired leases and waits are looked for: 5 seconds */
    readonly sweepEveryMs?: number;
    readonly now?: () => number;
}

/** A device's connection to the node, as far as its tokens go: the host passes its messages in */
export interface TokenSession {
    receive(message: TokenDeviceMessage): Promise<void>;
    close(): void;
}

/** A token the node knows of, for its owner and tests */
export interface HeldTokenView {
    readonly id: string;
    readonly owner: string;
    readonly scope: TokenScope;
    readonly subject: string;
    /** The agent that took it for the subject, by id */
    readonly agent?: string;
    readonly entry?: string;
    readonly until: number;
    readonly offline: boolean;
    readonly status: 'held' | 'fenced';
    /** Whether the device's session is connected */
    readonly connected: boolean;
    /** Other writers' changes waiting for the device */
    readonly waiting: number;
}

export interface WriteTokens {
    /**
     * A device's session; `subject` is who the host authenticated it as, and `agent` the agent acting for them, by id,
     * when the device is an agent's. The changes it orders under its tokens name the agent, or else the subject, as
     * their actor
     */
    session(send: (message: TokenNodeMessage) => void, subject: string, agent?: string): TokenSession;
    /** Recalls a token: a connected device gives it back, an away one is fenced. Resolves when it is no longer held */
    recall(id: string): Promise<void>;
    /** A permission entry was revoked: every token resting on it is recalled */
    revoked(entry: string): Promise<void>;
    held(): HeldTokenView[];
    /** Stops: every token still held ends fenced, and its namespaces are ordered here again */
    close(): void;
}

interface Forwarded {
    readonly address: string;
    readonly change: Change;
    readonly from: { clientId: string; access?: Access };
    readonly done: Array<(ack: Omit<AckMessage, 'type'>) => void>;
    /** When it began to wait */
    readonly at: number;
}

interface Session {
    readonly send: (message: TokenNodeMessage) => void;
    readonly subject: string;
    readonly agent?: string;
    open: boolean;
}

/** A namespace a token holds in part: how far the device's sequence there is folded in, and at which revisions */
interface Part {
    /** The device's last sequence folded in */
    folded: number;
    /** The sequences folded in and not durable yet, with the revision each took */
    readonly pending: Array<{ readonly seq: number; readonly revision: number }>;
}

interface Record {
    claims: WriteTokenClaims;
    token: string;
    status: 'held' | 'fenced';
    /** When it was fenced: a fenced token is forgotten after the offline lease, and a later return is an unknown one's */
    fencedAt?: number;
    readonly access: Access;
    /** The entries the right rests on: revoking any recalls the token */
    readonly chain: readonly string[];
    /** When the right lapses: the lease is never longer */
    readonly cap: number;
    readonly authorities: Map<string, Authority>;
    /** The hold of each namespace: whole (no patterns) or a part */
    readonly holds: Map<string, AuthorityHold>;
    /** The namespaces held in part */
    readonly parts: Map<string, Part>;
    /** Other writers' changes for the device, oldest first */
    readonly forwarded: Map<string, Forwarded>;
    session?: Session;
    /** The sequence numbers seen, above `floor` */
    readonly seen: Set<number>;
    floor: number;
    /** The token's messages, one at a time */
    chain$: Promise<void>;
    recallTimer?: ReturnType<typeof setTimeout>;
    readonly waiters: Array<() => void>;
}

const encode = (bytes: Uint8Array | string): string => Buffer.from(bytes).toString('base64url');
const decode = (text: string): Buffer => Buffer.from(text, 'base64url');

const errorName = (error: unknown): string => (error instanceof Error ? error.name : typeof error);

/** A device's change without its revision or sequence, and without an actor it may have set */
const plainOf = (change: RevisedChange): Change => {
    const { revision: _revision, ephemeral: _ephemeral, actor: _actor, ...plain } = change;
    return plain as Change;
};

/** A change as by `actor`: whatever actor the device gave it is replaced */
const actedAs = <T extends ActedChange>(change: T, actor: string | undefined): T => {
    const { actor: _given, ...plain } = change;
    return (actor === undefined ? plain : { ...plain, actor }) as T;
};

const isChange = (value: unknown): value is RevisedChange => {
    const change = value as Partial<RevisedChange> | null;
    return typeof change === 'object' && change !== null && typeof change.id === 'string' && typeof change.path === 'string' && typeof change.revision === 'number' && Number.isInteger(change.revision);
};

/** Whether the device ordered exactly the change the node forwarded: its path, op and value */
const sameChange = (forwarded: Change, ordered: RevisedChange): boolean =>
    forwarded.path === ordered.path && forwarded.op === ordered.op && JSON.stringify(forwarded.value ?? null) === JSON.stringify(ordered.value ?? null);

/**
 * A node's write tokens (docs/design/statenet-write-token.md): it issues a token to a device for a scope of an owner
 * (addresses with path patterns, or prefixes of addresses), signed and bound to the device's key and the permission
 * entry it came from. While the token is held the node's authorities stop ordering what it holds: a namespace held whole
 * not at all, one held in part only the changes that touch the part. Others' changes there go to the device when it is
 * connected and wait here when it is not, and what the device ordered comes back in streams: a namespace held whole
 * takes it at the device's revisions, saved as one aggregate batch over the token's namespaces; one held in part folds
 * it in under its next revisions. The token ends when the device returns it, or is fenced when its
 * lease ends or a recall finds the device away; the changes a fenced device sends back become requests
 */
export function createWriteTokens(options: WriteTokensOptions): WriteTokens {
    const now = options.now ?? Date.now;
    const onlineMs = options.onlineMs ?? 5 * 60 * 1000;
    const offlineMs = options.offlineMs ?? 24 * 60 * 60 * 1000;
    const recallWaitMs = options.recallWaitMs ?? 10_000;
    const takeWaitMs = options.takeWaitMs ?? 30_000;
    const maxWaiting = Math.max(1, options.maxWaiting ?? 1000);
    const waitingMs = options.waitingMs ?? 60 * 60 * 1000;
    const durableWaitMs = options.durableWaitMs ?? 2000;
    const context: () => GrantContext = options.context ?? (() => ({ keyOf: () => undefined, now: now() }));
    const privateKey = createPrivateKey({ key: decode(options.keys.privateKey), format: 'der', type: 'pkcs8' });
    const publicKey = createPublicKey({ key: decode(options.keys.publicKey), format: 'der', type: 'spki' });
    const records = new Map<string, Record>();
    /** Each owner's token epoch: it moves on at every take, return and fence */
    const epochs = new Map<string, number>();
    /** Each owner's takes, one at a time, so two takes never both pass the overlap check; gone once none waits */
    const takes = new Map<string, Promise<void>>();
    /** The take proofs used, until they could no longer be taken: a take is never replayed */
    const usedProofs = new Map<string, number>();

    const bump = (owner: string): number => {
        const epoch = (epochs.get(owner) ?? 0) + 1;
        epochs.set(owner, epoch);
        return epoch;
    };

    const signToken = (claims: WriteTokenClaims): string => {
        const body = encode(JSON.stringify(claims));
        return `${body}.${encode(sign(null, Buffer.from(body), privateKey))}`;
    };

    /** The claims of a token this node signed, or undefined */
    const checkToken = (token: unknown): WriteTokenClaims | undefined => {
        if (typeof token !== 'string') return undefined;
        const [body, signature] = token.split('.');
        if (body === undefined || signature === undefined) return undefined;
        try {
            if (!verify(null, Buffer.from(body), publicKey, decode(signature))) return undefined;
        } catch {
            return undefined;
        }
        const claims = readWriteToken(token);
        return claims !== undefined && claims.node === options.nodeId ? claims : undefined;
    };

    const checkDevice = (key: string, text: string, proof: unknown): boolean => {
        if (typeof proof !== 'string') return false;
        try {
            return verify(null, Buffer.from(text), createPublicKey({ key: decode(key), format: 'der', type: 'spki' }), decode(proof));
        } catch {
            return false;
        }
    };

    /** Whether a message about a held token is signed by the token's device, over its type, sequence and body */
    const checkHeldProof = async (claims: WriteTokenClaims, message: TokenHeldMessage): Promise<boolean> =>
        typeof message.seq === 'number' && checkDevice(claims.device, tokenProofText(message.type, claims.id, message.seq, await tokenBodyDigest({ batches: message.batches, grant: message.grant })), message.proof);

    const leaseOf = (offline: boolean, policy: WriteTokenPolicy | undefined, cap: number): number => {
        const span = offline ? Math.min(offlineMs, policy?.offlineMs ?? Number.POSITIVE_INFINITY) : onlineMs;
        return Math.min(now() + span, cap);
    };

    const ended = (record: Record): void => {
        for (const waiter of record.waiters.splice(0)) waiter();
    };

    const answerWrite = (write: Forwarded, ack: Omit<AckMessage, 'type'>): void => {
        for (const done of write.done) done(ack);
    };

    /** Refuses another writer's change that waited for the device too long, or past the most that may wait */
    const refuseWaiting = (record: Record, write: Forwarded, why: string): void => {
        record.forwarded.delete(write.change.id);
        report(CATEGORY, 'Refused a change of %s waiting for the device of token %s: %s', [write.address, record.claims.id, why]);
        answerWrite(write, { id: write.change.id, result: 'rejected', reason: `${write.address} is held by a device: ${why}`, code: 'unavailable' });
    };

    /**
     * The token ends (given back, or fenced): its namespaces are ordered here again, from the last change the device
     * sent, and the changes that waited for the device are ordered here
     */
    const end = (record: Record, status: 'returned' | 'fenced', why: string): void => {
        if (record.status !== 'held') return;
        if (record.recallTimer !== undefined) clearTimeout(record.recallTimer);
        delete record.recallTimer;
        record.status = 'fenced';
        record.fencedAt = now();
        for (const [address, authority] of record.authorities) {
            const hold = record.holds.get(address);
            if (hold !== undefined) {
                authority.release(hold);
            }
            options.node.unpin(address);
        }
        const epoch = bump(record.claims.owner);
        const waiting = [...record.forwarded.values()];
        record.forwarded.clear();
        report(CATEGORY, 'Token %s of %s over %s namespaces ended %s (%s) at token epoch %s; %s waiting changes are ordered here', [record.claims.id, record.claims.owner, record.authorities.size, status, why, epoch, waiting.length]);
        for (const write of waiting) {
            const authority = record.authorities.get(write.address);
            if (authority === undefined) answerWrite(write, { id: write.change.id, result: 'rejected', reason: `${write.address} is not ordered here`, code: 'unavailable' });
            else void authority.order(write.change, write.from).then((ack) => answerWrite(write, ack), (error: unknown) => answerWrite(write, { id: write.change.id, result: 'rejected', reason: errorName(error), code: 'unavailable' }));
        }
        if (status === 'returned') records.delete(record.claims.id);
        ended(record);
    };

    const fence = (record: Record, why: string): void => {
        if (record.status !== 'held') return;
        end(record, 'fenced', why);
        const session = record.session;
        if (session?.open === true) session.send({ type: 'token-fenced', id: record.claims.id, requested: [] });
    };

    const view = (record: Record): HeldTokenView => ({
        id: record.claims.id,
        owner: record.claims.owner,
        scope: record.claims.scope,
        subject: record.claims.subject,
        ...(record.claims.agent === undefined ? {} : { agent: record.claims.agent }),
        ...(record.claims.entry === undefined ? {} : { entry: record.claims.entry }),
        until: record.claims.until,
        offline: record.claims.offline,
        status: record.status,
        connected: record.session?.open === true,
        waiting: record.forwarded.size
    });

    /**
     * Another writer's change of a held namespace, after the authority checked its access and its server logic passed
     * it: to the device, or waiting. Past `maxWaiting` the oldest waiting change is refused
     */
    const divert = (record: Record, address: string, change: Change, from: { clientId: string; access?: Access }): Promise<Omit<AckMessage, 'type'>> =>
        new Promise((done) => {
            const known = record.forwarded.get(change.id);
            if (known !== undefined) {
                known.done.push(done);
                return;
            }
            if (record.forwarded.size >= maxWaiting) {
                const oldest = record.forwarded.values().next().value as Forwarded;
                refuseWaiting(record, oldest, `more than ${maxWaiting} changes wait for it`);
            }
            record.forwarded.set(change.id, { address, change, from, done: [done], at: now() });
            const session = record.session;
            if (session?.open === true) session.send({ type: 'token-forward', id: record.claims.id, address, change });
        });

    /** The device's session for a token: it gets what waited for the device */
    const associate = (record: Record, session: Session): void => {
        if (record.session === session) return;
        record.session = session;
        for (const write of record.forwarded.values()) session.send({ type: 'token-forward', id: record.claims.id, address: write.address, change: write.change });
    };

    /**
     * Applies what the device ordered, whole or not at all: every change of every namespace is checked (it follows the
     * revision or sequence before it, is at a path the device may write, has its parent, and passes server logic, or is
     * exactly a change the node forwarded) before any namespace takes one. A namespace held whole takes the changes at
     * the device's revisions; one held in part folds them in under its next revisions
     */
    const apply = (record: Record, batches: unknown): { ok: true; addresses: string[] } | { ok: false; reason: string } => {
        if (batches !== undefined && !Array.isArray(batches)) return { ok: false, reason: 'batches is not a list' };
        const list = (batches ?? []) as TokenBatch[];
        const fresh = new Map<string, { authority: Authority; hold: AuthorityHold; changes: RevisedChange[]; gated: Set<string> }>();
        for (const batch of list) {
            const authority = typeof batch?.address === 'string' ? record.authorities.get(batch.address) : undefined;
            const hold = authority === undefined ? undefined : record.holds.get(batch.address);
            if (authority === undefined || hold === undefined || fresh.has(batch.address) || !Array.isArray(batch.changes) || !batch.changes.every(isChange)) return { ok: false, reason: 'a batch is not of a namespace the token holds' };
            const part = record.parts.get(batch.address);
            const after = part === undefined ? authority.revision() : part.folded;
            const changes = batch.changes.filter((change) => change.revision > after);
            if (part !== undefined && changes.some((change, index) => change.revision !== after + index + 1)) return { ok: false, reason: `the changes of ${batch.address} do not follow sequence ${after}` };
            const gated = new Set<string>();
            for (const change of changes) {
                const forwarded = record.forwarded.get(change.id);
                if (forwarded === undefined) continue;
                if (forwarded.address !== batch.address || !sameChange(forwarded.change, change)) return { ok: false, reason: `a change of ${batch.address} at ${change.path} is not the change it was forwarded as` };
                gated.add(change.id);
            }
            const refused = part === undefined ? authority.check(changes, gated) : authority.checkFold(hold, changes.map(plainOf), gated);
            if (refused !== undefined) return { ok: false, reason: refused };
            // the node names who acted: the writer of a change it forwarded, else the token's holder; never the device's say
            const acted = changes.map((change) => actedAs(change, actorOf(record.forwarded.get(change.id)?.from.access ?? record.access)));
            fresh.set(batch.address, { authority, hold, changes: acted, gated });
        }
        for (const [address, { authority, hold, changes, gated }] of fresh) {
            if (changes.length === 0) continue;
            const part = record.parts.get(address);
            try {
                if (part === undefined) authority.accept(changes, gated);
                else {
                    const revisions = authority.fold(hold, changes.map((change) => actedAs(plainOf(change), change.actor)), gated);
                    changes.forEach((change, index) => part.pending.push({ seq: change.revision, revision: revisions[index] as number }));
                    part.folded = (changes[changes.length - 1] as RevisedChange).revision;
                }
            } catch (error) {
                report.error('Accepting the changes of %s under token %s failed after they were checked: %s', [address, record.claims.id, errorName(error)]);
                return { ok: false, reason: `the changes of ${address} cannot be applied: ${errorName(error)}` };
            }
            for (const change of changes) {
                const forwarded = record.forwarded.get(change.id);
                if (forwarded === undefined) continue;
                record.forwarded.delete(change.id);
                const revision = part === undefined ? change.revision : part.pending.find((each) => each.seq === change.revision)?.revision;
                answerWrite(forwarded, { id: change.id, result: 'applied', ...(revision === undefined ? {} : { revision }) });
            }
        }
        return { ok: true, addresses: [...fresh.keys()] };
    };

    /**
     * Saves the token's namespaces held whole that hold changes not saved yet (the ones just accepted, and any a failed
     * save left) as one aggregate batch, each fenced by the epoch the node owns it under. A namespace held in part is
     * saved by its authority, as the rest of it is: this waits a little for what was folded in to be durable
     */
    const persist = async (record: Record): Promise<{ ok: true } | { ok: false; fenced: boolean; reason: string }> => {
        const folded = [...record.parts].flatMap(([address, part]) => {
            const last = part.pending[part.pending.length - 1];
            const authority = record.authorities.get(address);
            return last === undefined || authority === undefined || authority.durable() >= last.revision ? [] : [authority.whenDurable(last.revision)];
        });
        if (folded.length > 0) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([Promise.all(folded), new Promise<void>((done) => (timer = setTimeout(done, durableWaitMs)))]);
            clearTimeout(timer);
        }
        const held: Array<{ address: string; save: HeldSave; epoch: number }> = [];
        for (const [address, authority] of record.authorities) {
            if (record.parts.has(address) || authority.durable() >= authority.revision()) continue;
            const epoch = options.node.epochOf(address);
            if (epoch === undefined) return { ok: false, fenced: true, reason: `${address} is no longer ordered here` };
            held.push({ address, save: authority.heldSave(), epoch });
        }
        if (held.length === 0) return { ok: true };
        const saves: BatchSave[] = held.map(({ address, save, epoch }) => ({ address, stored: save.stored, epoch }));
        const outcome = await options.aggregate.persistBatch(saves, options.nodeId).catch((error: unknown) => ({ result: 'failed' as const, reason: errorName(error) }));
        if (outcome.result === 'fenced') return { ok: false, fenced: true, reason: `${outcome.address} moved to epoch ${outcome.current}` };
        if (outcome.result === 'failed') {
            report(CATEGORY, 'Saving the batch of token %s over %s namespaces failed; it is saved again with the next message', [record.claims.id, held.length]);
            return { ok: false, fenced: false, reason: outcome.reason };
        }
        for (const { save } of held) save.landed();
        return { ok: true };
    };

    /** How far each of these namespaces is durable now: a revision of one held whole, the device's sequence in a part */
    const durableOf = (record: Record, addresses: Iterable<string>): TokenDurable[] =>
        [...addresses].flatMap((address) => {
            const authority = record.authorities.get(address);
            if (authority === undefined) return [];
            const part = record.parts.get(address);
            if (part === undefined) return [{ address, revision: authority.durable() }];
            while (part.pending.length > 0 && (part.pending[0] as Part['pending'][number]).revision <= authority.durable()) part.pending.shift();
            const first = part.pending[0];
            return [{ address, revision: first === undefined ? part.folded : first.seq - 1 }];
        });

    const take = async (session: Session, message: TokenTakeMessage): Promise<TokenNodeMessage> => {
        const refuse = (code: TokenRefusalCode, reason: string): TokenNodeMessage => {
            report(CATEGORY, 'Refused a token take by %s: %s', [session.subject, code]);
            return { type: 'token-refused', rid: message.rid, code, reason };
        };
        const scope = scopeOf(message.scope);
        if (scope === undefined || typeof message.key !== 'string' || typeof message.at !== 'number' || (message.grant !== undefined && typeof message.grant !== 'string')) return refuse('invalid', 'the scope, key, time or grant is not valid');
        const terms = { offline: message.offline === true, ...(message.grant === undefined ? {} : { grant: message.grant }), subject: session.subject };
        if (Math.abs(now() - message.at) > TAKE_PROOF_MS || typeof message.proof !== 'string' || usedProofs.has(message.proof) || !checkDevice(message.key, takeProofText(message.scope, message.at, terms), message.proof)) return refuse('proof', 'the proof does not check');
        usedProofs.set(message.proof, message.at + TAKE_PROOF_MS);
        // the owner's system namespaces (its part index) are derived by its node and never handed to a device
        if ([...scope.namespaces.keys()].some((address) => address.startsWith(`${scope.owner}/system/`))) return refuse('access', "a token never covers the owner's system namespaces");
        const policy = await options.policy?.(scope.owner);
        if (policy?.devices === false) return refuse('policy', `${scope.owner} lets no device take a token`);
        // the device orders every change its patterns match, so the person must write every path they can match
        const access: Access = { subject: session.subject, ...(message.grant === undefined ? {} : { grants: [message.grant] }), ...(session.agent === undefined ? {} : { agent: session.agent }) };
        const chain = new Set<string>();
        let cap = Number.POSITIVE_INFINITY;
        for (const [address, patterns] of scope.namespaces) {
            for (const pattern of patterns) {
                const allowed = checkAccess(access, { address, path: tokenPatternPath(pattern), right: 'write' }, context());
                if (!allowed.ok) return refuse('access', allowed.reason);
                for (const entry of allowed.chain) chain.add(entry);
                cap = Math.min(cap, allowed.lasts, allowed.expires);
            }
        }
        // a token that overlaps is waited for while its device is connected, and refuses the take while it is away
        const deadline = now() + takeWaitMs;
        for (;;) {
            const overlapping = [...records.values()].find((record) => record.status === 'held' && scopesOverlap(record.claims.scope, message.scope));
            if (overlapping === undefined) break;
            if (overlapping.session?.open !== true || now() >= deadline) return refuse('held', `token ${overlapping.claims.id} covers part of the scope`);
            await new Promise<void>((done) => {
                const waiter = (): void => {
                    clearTimeout(timer);
                    done();
                };
                const timer = setTimeout(() => {
                    const index = overlapping.waiters.indexOf(waiter);
                    if (index >= 0) overlapping.waiters.splice(index, 1);
                    done();
                }, deadline - now());
                overlapping.waiters.push(waiter);
            });
        }
        const authorities = new Map<string, Authority>();
        for (const address of scope.namespaces.keys()) {
            const placed = await options.node.place(address).catch(() => undefined);
            const authority = placed?.here === true ? await options.node.authorityOf(address) : undefined;
            if (authority === undefined) return refuse('elsewhere', `${address} is not ordered by ${options.nodeId}`);
            if (authority.held()) return refuse('held', `${address} is held`);
            authorities.set(address, authority);
        }
        const id = randomUUID();
        const offline = message.offline === true;
        const entries = [...chain];
        const claims: WriteTokenClaims = {
            id,
            node: options.nodeId,
            owner: scope.owner,
            scope: message.scope,
            device: message.key,
            subject: session.subject,
            ...(session.agent === undefined ? {} : { agent: session.agent }),
            ...(entries[0] === undefined ? {} : { entry: entries[0] }),
            epoch: bump(scope.owner),
            issued: now(),
            until: leaseOf(offline, policy, cap),
            offline
        };
        const record: Record = {
            claims,
            token: signToken(claims),
            status: 'held',
            access,
            chain: entries,
            cap,
            authorities,
            holds: new Map(),
            parts: new Map(),
            forwarded: new Map(),
            seen: new Set(),
            floor: 0,
            chain$: Promise.resolve(),
            waiters: []
        };
        const namespaces: HeldNamespace[] = [];
        for (const [address, authority] of authorities) {
            const patterns = scope.namespaces.get(address) ?? [];
            const whole = holdsWhole(patterns);
            const hold: AuthorityHold = { ...(whole ? {} : { patterns }), divert: (change, from) => divert(record, address, change, from) };
            try {
                authority.hold(hold);
            } catch {
                for (const [held, taken] of record.holds) {
                    authorities.get(held)?.release(taken);
                    options.node.unpin(held);
                }
                return refuse('held', `${address} is held`);
            }
            record.holds.set(address, hold);
            options.node.pin(address);
            if (!whole) {
                record.parts.set(address, { folded: 0, pending: [] });
                namespaces.push({ address });
                continue;
            }
            const { server: _server, ...state } = authority.state() as { [key: string]: JsonValue };
            namespaces.push({ address, revision: authority.revision(), state });
        }
        records.set(id, record);
        record.session = session;
        report(CATEGORY, 'Issued token %s of %s over %s namespaces (%s in part) to %s, %s lease, at token epoch %s', [id, scope.owner, authorities.size, record.parts.size, session.subject, offline ? 'an offline' : 'an online', claims.epoch]);
        return { type: 'token-granted', rid: message.rid, token: record.token, namespaces };
    };

    /**
     * What a device ordered after its token was fenced, kept as requests by the person who held it: never writes. A change
     * the node ordered already (one it forwarded and ordered itself at the fence) or kept as a request is answered as it
     * was the first time
     */
    const asRequests = async (claims: WriteTokenClaims, access: Access, batches: unknown, authorityOf: (address: string) => Authority | undefined | Promise<Authority | undefined>): Promise<string[]> => {
        const requested: string[] = [];
        for (const batch of Array.isArray(batches) ? (batches as TokenBatch[]) : []) {
            if (typeof batch?.address !== 'string' || heldPatterns(claims, batch.address).length === 0 || !Array.isArray(batch.changes)) continue;
            const authority = await authorityOf(batch.address);
            if (authority === undefined) continue;
            for (const change of batch.changes) {
                if (!isChange(change)) continue;
                const { revision: _revision, ...plain } = change;
                const ack = await authority.order(plain as Change, { clientId: `token:${claims.id}`, access }, { asRequest: true });
                if (ack.result === 'requested') requested.push(change.id);
            }
        }
        report(CATEGORY, 'Fenced token %s came back with %s changes kept as requests', [claims.id, requested.length]);
        return requested;
    };

    /**
     * The return of a token this node signed and no longer knows: it restarted, which fenced every token it held, or it
     * answered a fenced return that was lost. Only its holder may return it, with the proof of the device's key
     */
    const unknownReturn = async (session: Session, claims: WriteTokenClaims, message: TokenHeldMessage): Promise<TokenNodeMessage> => {
        if (claims.subject !== session.subject || claims.agent !== session.agent || !(await checkHeldProof(claims, message))) {
            return { type: 'token-refused', rid: message.rid, code: 'proof', reason: 'the proof does not check' };
        }
        const access: Access = { subject: claims.subject, ...(typeof message.grant === 'string' ? { grants: [message.grant] } : {}), ...(claims.agent === undefined ? {} : { agent: claims.agent }) };
        const requested = await asRequests(claims, access, message.batches, async (address) => {
            const placed = await options.node.place(address).catch(() => undefined);
            return placed?.here === true ? options.node.authorityOf(address) : undefined;
        });
        return { type: 'token-fenced', rid: message.rid, id: claims.id, requested };
    };

    /** A message about a held token, after its token and proof checked, one at a time */
    const held = async (record: Record, message: TokenHeldMessage): Promise<TokenNodeMessage> => {
        const id = record.claims.id;
        const refuse = (code: TokenRefusalCode, reason: string): TokenNodeMessage => {
            report(CATEGORY, 'Refused a %s of token %s: %s', [message.type, id, code]);
            return { type: 'token-refused', rid: message.rid, code, reason };
        };
        if (record.status === 'held' && (record.claims.until <= now() || record.chain.some((entry) => context().revoked?.(entry) === true))) {
            fence(record, record.claims.until <= now() ? 'its lease ended' : 'its entry was revoked');
        }
        if (record.status === 'fenced') {
            if (message.type !== 'token-return') return { type: 'token-fenced', rid: message.rid, id, requested: [] };
            const requested = await asRequests(record.claims, record.access, message.batches, (address) => record.authorities.get(address));
            records.delete(id);
            return { type: 'token-fenced', rid: message.rid, id, requested };
        }
        if (message.type === 'token-renew') {
            const claims: WriteTokenClaims = { ...record.claims, until: leaseOf(record.claims.offline, await options.policy?.(record.claims.owner), record.cap) };
            record.claims = claims;
            record.token = signToken(claims);
            return { type: 'token-renewed', rid: message.rid, token: record.token };
        }
        const applied = apply(record, message.batches);
        if (!applied.ok) {
            fence(record, 'it sent changes that are not valid');
            return refuse('invalid', applied.reason);
        }
        const saved = await persist(record);
        if (!saved.ok) {
            if (!saved.fenced) return refuse('failed', saved.reason);
            fence(record, saved.reason);
            return { type: 'token-fenced', rid: message.rid, id, requested: [] };
        }
        if (message.type === 'token-stream') return { type: 'token-accepted', rid: message.rid, durable: durableOf(record, applied.addresses) };
        const durable = durableOf(record, record.authorities.keys());
        end(record, 'returned', 'the device gave it back');
        return { type: 'token-returned', rid: message.rid, durable };
    };

    const sweep = setInterval(() => {
        const at = now();
        for (const [proof, until] of usedProofs) if (until <= at) usedProofs.delete(proof);
        for (const record of [...records.values()]) {
            if (record.status !== 'held') {
                if ((record.fencedAt ?? at) + offlineMs <= at) records.delete(record.claims.id);
                continue;
            }
            for (const write of [...record.forwarded.values()]) if (write.at + waitingMs <= at) refuseWaiting(record, write, `it waited more than ${waitingMs} ms`);
            if (record.claims.until <= at) fence(record, 'its lease ended');
            else if (record.chain.some((entry) => context().revoked?.(entry) === true)) void recall(record.claims.id);
        }
    }, options.sweepEveryMs ?? 5000);
    (sweep as { unref?: () => void }).unref?.();

    const recall = (id: string): Promise<void> => {
        const record = records.get(id);
        if (record === undefined || record.status !== 'held') return Promise.resolve();
        const gone = new Promise<void>((done) => record.waiters.push(done));
        const session = record.session;
        if (session?.open !== true) {
            fence(record, 'a recall found the device away');
            return gone;
        }
        if (record.recallTimer === undefined) {
            report(CATEGORY, 'Recalls token %s', [id]);
            session.send({ type: 'token-recall', id });
            record.recallTimer = setTimeout(() => fence(record, 'the device did not give it back'), recallWaitMs);
            (record.recallTimer as { unref?: () => void }).unref?.();
        }
        return gone;
    };

    /** A take, after the owner's takes before it */
    const queueTake = async (session: Session, message: TokenTakeMessage): Promise<TokenNodeMessage> => {
        const owner = scopeOf(message.scope)?.owner ?? '';
        const turn = (takes.get(owner) ?? Promise.resolve()).then(() => take(session, message));
        const settled = turn.then(
            () => undefined,
            () => undefined
        );
        takes.set(owner, settled);
        try {
            return await turn;
        } finally {
            if (takes.get(owner) === settled) takes.delete(owner);
        }
    };

    return {
        session: (send, subject, agent) => {
            const session: Session = { send, subject, ...(agent === undefined ? {} : { agent }), open: true };
            return {
                receive: async (message) => {
                    if (!session.open || typeof message !== 'object' || message === null) return;
                    const rid = typeof message.rid === 'number' ? message.rid : 0;
                    try {
                        if (message.type === 'token-take') {
                            send(await queueTake(session, message));
                            return;
                        }
                        if (message.type !== 'token-renew' && message.type !== 'token-stream' && message.type !== 'token-return') return;
                        const claims = checkToken(message.token);
                        const record = claims === undefined ? undefined : records.get(claims.id);
                        if (claims !== undefined && record === undefined && message.type === 'token-return') {
                            send(await unknownReturn(session, claims, message));
                            return;
                        }
                        if (claims === undefined || record === undefined) {
                            send({ type: 'token-refused', rid, code: 'unknown', reason: 'the node knows no such token' });
                            return;
                        }
                        const seq = message.seq;
                        if (claims.subject !== session.subject || claims.agent !== session.agent || typeof seq !== 'number' || seq <= record.floor || record.seen.has(seq) || !(await checkHeldProof(record.claims, message))) {
                            send({ type: 'token-refused', rid, code: 'proof', reason: 'the proof does not check' });
                            return;
                        }
                        record.seen.add(seq);
                        if (record.seen.size > 64) {
                            const lowest = Math.min(...record.seen);
                            record.seen.delete(lowest);
                            record.floor = lowest;
                        }
                        if (record.status === 'held') associate(record, session);
                        const turn = record.chain$.then(() => held(record, message));
                        record.chain$ = turn.then(
                            () => undefined,
                            () => undefined
                        );
                        send(await turn);
                    } catch (error) {
                        report.error('A token message failed: %s', [errorName(error)]);
                        send({ type: 'token-refused', rid, code: 'failed', reason: errorName(error) });
                    }
                },
                close: () => {
                    session.open = false;
                    for (const record of records.values()) if (record.session === session) delete record.session;
                }
            };
        },
        recall,
        revoked: async (entry) => {
            await Promise.all([...records.values()].filter((record) => record.status === 'held' && record.chain.includes(entry)).map((record) => recall(record.claims.id)));
        },
        held: () => [...records.values()].map(view),
        close: () => {
            clearInterval(sweep);
            for (const record of records.values()) {
                if (record.recallTimer !== undefined) clearTimeout(record.recallTimer);
                end(record, 'fenced', 'the node stopped');
            }
            records.clear();
            takes.clear();
            usedProofs.clear();
        }
    };
}
