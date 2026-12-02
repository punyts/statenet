import { createDeviceKey, createTokenDevice, takeProofText, tokenBodyDigest, tokenProofText } from '@punyts/state-sync';
import type { Change, DeviceKey, HeldToken, TokenBatch, TokenDevice, TokenHeldMessage, TokenNodeMessage, TokenScopeEntry } from '@punyts/state-sync';
import { createMemoryEpochStorage, createMemoryOwnershipStore, generateGrantKey, OwnerNode, readGrant, signGrant } from '@punyts/state-sync/authority';
import type { GrantKey } from '@punyts/state-sync/authority';
import { afterEach, describe, expect, it } from 'vitest';
import { createAggregate, createAggregateStorage } from './Aggregate.js';
import type { AggregateLink } from './Aggregate.js';
import { generateKeyPair } from './certificates.js';
import { createWriteTokens } from './WriteTokens.js';
import type { TokenSession, WriteTokens, WriteTokensOptions } from './WriteTokens.js';

const NOTES = 'alice/apps/notes';
const WHOLE: TokenScopeEntry[] = [{ address: NOTES, pattern: '$' }];
const closers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
});

let counter = 0;
const change = (path: string, value: unknown): Change => ({ id: `w${++counter}`, path, op: 'set', value: value as never, base: 0 });

const settle = async (rounds = 20) => {
    for (let round = 0; round < rounds; round++) await new Promise((done) => setTimeout(done, 0));
};

const until = async (check: () => boolean, ms = 2000) => {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise((done) => setTimeout(done, 5));
    }
};

/** A node with its aggregate, its tokens, Alice's grant key, and devices that connect to it */
const setup = (options: Partial<WriteTokensOptions> = {}) => {
    const storage = createMemoryEpochStorage();
    const aggregate = createAggregate(storage);
    let failing = 0;
    const link: Pick<AggregateLink, 'persistBatch'> = {
        persistBatch: (saves, from) => (failing-- > 0 ? Promise.resolve({ result: 'failed' as const, reason: 'down' }) : aggregate.persistBatch(saves, from))
    };
    const alice = generateGrantKey();
    const directory = new Map<string, GrantKey>([['alice-1', { ownerId: 'alice', publicKey: alice.publicKey }]]);
    const revoked = new Set<string>();
    const context = () => ({ keyOf: (kid: string) => directory.get(kid), now: Date.now(), revoked: (entry: string) => revoked.has(entry) });
    const node = new OwnerNode({ id: 'n1', ownership: createMemoryOwnershipStore(), storage: createAggregateStorage(aggregate, 'n1'), link: () => undefined, initial: () => ({ data: { notes: {} } }), access: () => context() });
    const tokens = createWriteTokens({ nodeId: 'n1', keys: generateKeyPair(), node, aggregate: link, context, recallWaitMs: 200, takeWaitMs: 500, sweepEveryMs: 10, ...options });
    closers.push(() => node.stop(), () => tokens.close());
    const grant = (subject: string, pattern = '$.apps.notes') => signGrant({ kid: 'alice-1', issuer: 'alice', subject, owner: 'alice', pattern, rights: ['read', 'write'], issued: Date.now(), expires: Date.now() + 3_600_000 }, alice.privateKey);
    /** A device of `subject`, connected to the node until `away` */
    const device = async (subject: string) => {
        const made: TokenDevice = createTokenDevice({ key: await createDeviceKey(), heartbeatMs: 20, subject });
        closers.push(() => made.close());
        let session: TokenSession | undefined;
        const connect = () => {
            const opened = tokens.session((message) => queueMicrotask(() => made.receive(message)), subject);
            session = opened;
            made.connect((message) => void opened.receive(message));
        };
        connect();
        return {
            device: made,
            away: () => {
                made.disconnect();
                session?.close();
            },
            back: connect
        };
    };
    return { storage, aggregate, node, tokens, grant, revoked, device, failNext: (count: number) => (failing = count) };
};

/** A device that speaks the token protocol by hand: every answer is kept */
const byHand = async (tokens: WriteTokens, subject: string, agent?: string) => {
    const key: DeviceKey = await createDeviceKey();
    const answers: TokenNodeMessage[] = [];
    const session = tokens.session((message) => answers.push(message), subject, agent);
    let rid = 0;
    let seq = 0;
    const last = () => answers[answers.length - 1] as TokenNodeMessage;
    const take = async (scope: TokenScopeEntry[], at = Date.now()) => {
        const message = { type: 'token-take' as const, rid: ++rid, scope, key: key.publicKey, at, proof: await key.sign(takeProofText(scope, at, { offline: false, subject })) };
        await session.receive(message);
        return { answer: last(), message };
    };
    const held = async (type: TokenHeldMessage['type'], token: string, batches?: TokenBatch[], keyOf: DeviceKey = key) => {
        const id = JSON.parse(Buffer.from(token.split('.')[0] as string, 'base64url').toString('utf8')).id as string;
        const at = ++seq;
        const proof = await keyOf.sign(tokenProofText(type, id, at, await tokenBodyDigest({ batches })));
        await session.receive({ type, rid: ++rid, token, seq: at, proof, ...(batches === undefined ? {} : { batches }) });
        return last();
    };
    return { key, answers, session, take, held };
};

const tokenOf = (answer: TokenNodeMessage): string => (answer as Extract<TokenNodeMessage, { type: 'token-granted' }>).token;

describe('write tokens', () => {
    it('should hand a namespace to a device, take back what it ordered as one batch, and order it again when it is returned', async () => {
        // Arrange
        const { node, tokens, storage, device } = setup();
        await node.write(NOTES, change('$.data.notes.n0', 'Before'), 'n1', { subject: 'alice' });
        const phone = await device('alice');
        const held = await phone.device.take({ scope: WHOLE });
        const authority = await node.authorityOf(NOTES);

        // Act
        held.order(NOTES, { id: 'c1', path: '$.data.notes.n1', op: 'set', value: 'On the phone' });
        await until(() => held.durable(NOTES) === 2);
        const whileHeld = { held: authority?.held(), saved: (await storage.load(NOTES))?.revision };
        const end = await held.return();
        const after = await node.write(NOTES, change('$.data.notes.n2', 'After'), 'n1', { subject: 'alice' });

        // Assert
        expect(held.claims()).toMatchObject({ owner: 'alice', scope: WHOLE, subject: 'alice', offline: false });
        expect(held.claims()).not.toHaveProperty('entry');
        expect(whileHeld).toEqual({ held: true, saved: 2 });
        expect(end).toEqual({ result: 'returned' });
        expect(after).toMatchObject({ result: 'applied', revision: 3 });
        expect(authority?.get('$.data.notes')).toEqual({ n0: 'Before', n1: 'On the phone', n2: 'After' });
        expect(tokens.held()).toEqual([]);
    });

    it('should hold others\' writes for a device that is away and send them when it is back', async () => {
        // Arrange: the device took the token and went offline
        const { node, device, tokens } = setup();
        const phone = await device('alice');
        const held = await phone.device.take({ scope: WHOLE, offline: true });
        phone.away();

        // Act
        held.order(NOTES, { id: 'mine', path: '$.data.notes.n1', op: 'set', value: 'Offline' });
        let answered = false;
        const other = node.write(NOTES, change('$.data.notes.n2', 'From the web'), 'n1', { subject: 'alice' }).then((outcome) => {
            answered = true;
            return outcome;
        });
        await settle();
        const waiting = { answered, waiting: tokens.held()[0]?.waiting };
        phone.back();
        const outcome = await other;
        await until(() => held.durable(NOTES) === 2);

        // Assert
        expect(held.claims().offline).toBe(true);
        expect(waiting).toEqual({ answered: false, waiting: 1 });
        expect(outcome).toMatchObject({ result: 'applied', revision: 2 });
        expect((await node.authorityOf(NOTES))?.get('$.data.notes')).toEqual({ n1: 'Offline', n2: 'From the web' });
    });

    it('should fence a token whose lease ended, order its namespace again, and keep what the device sends after as requests', async () => {
        // Arrange: a short lease, and a device away past it
        const { node, device, tokens } = setup({ onlineMs: 60 });
        const phone = await device('alice');
        const held = await phone.device.take({ scope: WHOLE });
        phone.away();
        held.order(NOTES, { id: 'late', path: '$.data.notes.n1', op: 'set', value: 'After the fence' });

        // Act
        await until(() => tokens.held()[0]?.status === 'fenced');
        const meanwhile = await node.write(NOTES, change('$.data.notes.n2', 'At the node'), 'n1', { subject: 'alice' });
        phone.back();
        const end = await held.ended();
        const authority = await node.authorityOf(NOTES);

        // Assert
        expect(meanwhile).toMatchObject({ result: 'applied', revision: 1 });
        expect(end).toEqual({ result: 'fenced', requested: ['late'] });
        expect(authority?.held()).toBe(false);
        expect(authority?.get('$.data.notes')).toEqual({ n2: 'At the node' });
        expect(authority?.requests()).toEqual([expect.objectContaining({ by: 'alice', status: 'pending', change: expect.objectContaining({ id: 'late' }) })]);
        expect(tokens.held()).toEqual([]);
    });

    it('should keep a fenced return as requests once, when the node no longer knows the token and it is sent again', async () => {
        // Arrange: a device speaking the protocol by hand, whose lease ends
        const { node, tokens } = setup({ onlineMs: 60 });
        const hand = await byHand(tokens, 'alice');
        const token = tokenOf((await hand.take(WHOLE)).answer);
        const id = tokens.held()[0]?.id as string;
        await until(() => tokens.held()[0]?.status === 'fenced');
        const batches = [{ address: NOTES, changes: [{ id: 'late', path: '$.data.notes.n1', op: 'set' as const, value: 'Late', base: 0, revision: 1 }] }];

        // Act: the first answer is lost, and the device sends the return again
        const first = await hand.held('token-return', token, batches);
        const again = await hand.held('token-return', token, batches);

        // Assert
        expect(hand.answers[1]).toEqual({ type: 'token-fenced', id, requested: [] });
        expect(first).toEqual({ type: 'token-fenced', rid: 2, id, requested: ['late'] });
        expect(again).toEqual({ type: 'token-fenced', rid: 3, id, requested: ['late'] });
        expect((await node.authorityOf(NOTES))?.requests()).toHaveLength(1);
        expect(tokens.held()).toEqual([]);
    });

    it('should recall a token from a connected device, and fence one resting on a revoked entry when its device is away', async () => {
        // Arrange: Alice's phone, and Bob's laptop with a grant from her
        const { device, tokens, grant, node } = setup();
        const phone = await device('alice');
        const mine = await phone.device.take({ scope: [{ address: NOTES, pattern: '$.data.notes.n1' }] });
        const bobs = grant('bob', '$.apps.drafts');
        const laptop = await device('bob');
        const lent = await laptop.device.take({ scope: [{ address: 'alice/apps/drafts', pattern: '$' }], grant: bobs });
        laptop.away();

        // Act
        await tokens.recall(mine.id);
        const recalled = await mine.ended();
        await tokens.revoked(readGrant(bobs)?.entry as string);
        const views = tokens.held();

        // Assert
        expect(recalled).toEqual({ result: 'returned' });
        expect(lent.claims()).toMatchObject({ subject: 'bob', entry: readGrant(bobs)?.entry });
        expect(views).toEqual([expect.objectContaining({ id: lent.id, status: 'fenced', connected: false })]);
        expect((await node.authorityOf('alice/apps/drafts'))?.held()).toBe(false);
    });

    it('should refuse a take that overlaps a token whose device is away, and wait for one whose device is connected', async () => {
        // Arrange
        const { device, grant } = setup();
        const phone = await device('alice');
        const held = await phone.device.take({ scope: [{ address: NOTES, pattern: '$.data' }] });
        phone.away();
        const laptop = await device('bob');
        const bobs = grant('bob');

        // Act
        const refused = await laptop.device.take({ scope: WHOLE, grant: bobs }).catch((error: unknown) => error);
        phone.back();
        await settle();
        const waiting = laptop.device.take({ scope: [{ address: NOTES, pattern: '$.data.notes.*' }], grant: bobs });
        await settle();
        await held.return();
        const granted: HeldToken = await waiting;

        // Assert
        expect(refused).toMatchObject({ code: 'held' });
        expect(granted.claims()).toMatchObject({ subject: 'bob', scope: [{ address: NOTES, pattern: '$.data.notes.*' }] });
    });

    it('should refuse a take the person may not write, and one whose proof does not check', async () => {
        // Arrange
        const { tokens, device } = setup();
        const answers: unknown[] = [];
        const session = tokens.session((message) => answers.push(message), 'alice');
        const stranger = await device('mallory');

        // Act
        const denied = await stranger.device.take({ scope: WHOLE }).catch((error: unknown) => error);
        await session.receive({ type: 'token-take', rid: 1, scope: WHOLE, key: (await createDeviceKey()).publicKey, at: Date.now(), proof: 'forged' });

        // Assert
        expect(denied).toMatchObject({ code: 'access' });
        expect(answers).toEqual([expect.objectContaining({ type: 'token-refused', code: 'proof' })]);
    });

    it("should refuse a take whose scope reaches the owner's system namespaces, even by the owner", async () => {
        // Arrange
        const { device } = setup();
        const owner = await device('alice');

        // Act
        const refused = await owner.device.take({ scope: [{ address: 'alice/system/parts', pattern: '$' }] }).catch((error: unknown) => error);
        const prefixed = await owner.device.take({ scope: [{ prefix: 'alice/', pattern: '$', addresses: [NOTES, 'alice/system/parts'] }] }).catch((error: unknown) => error);

        // Assert
        expect(refused).toMatchObject({ code: 'access' });
        expect(prefixed).toMatchObject({ code: 'access' });
    });

    it('should save what a device ordered in several namespaces of a prefix as one batch', async () => {
        // Arrange
        const { device, aggregate, storage, node } = setup();
        const phone = await device('alice');
        const addresses = ['alice/component/a', 'alice/component/b'];
        const scope: TokenScopeEntry[] = [{ prefix: 'alice/component/', pattern: '$', addresses }];
        const held = await phone.device.take({ scope });
        phone.away();
        held.order(addresses[0] as string, { id: 'a1', path: '$.data.x', op: 'set', value: 1 });
        held.order(addresses[1] as string, { id: 'b1', path: '$.data.y', op: 'set', value: 2 });
        const before = aggregate.stats().saves;

        // Act
        phone.back();
        await held.return();

        // Assert
        expect(held.claims()).toMatchObject({ scope });
        expect(aggregate.stats().saves - before).toBe(1);
        expect((await storage.load('alice/component/a'))?.state).toMatchObject({ data: { x: 1 } });
        expect((await storage.load('alice/component/b'))?.state).toMatchObject({ data: { y: 2 } });
        expect(storage.epochOf('alice/component/a')).toBe(node.epochOf('alice/component/a'));
    });

    it('should answer a stream sent again with how far its namespace is durable, though nothing new was saved', async () => {
        // Arrange
        const { tokens } = setup();
        const hand = await byHand(tokens, 'alice');
        const token = tokenOf((await hand.take(WHOLE)).answer);
        const batches = [{ address: NOTES, changes: [{ id: 'c1', path: '$.data.notes.n1', op: 'set' as const, value: 'One', base: 0, revision: 1 }] }];

        // Act
        const first = await hand.held('token-stream', token, batches);
        const again = await hand.held('token-stream', token, batches);

        // Assert
        expect(first).toMatchObject({ type: 'token-accepted', durable: [{ address: NOTES, revision: 1 }] });
        expect(again).toMatchObject({ type: 'token-accepted', durable: [{ address: NOTES, revision: 1 }] });
    });

    it('should save on the return what a failed save left, and answer it durable', async () => {
        // Arrange: the aggregate fails the stream's save
        const { tokens, storage, failNext } = setup();
        const hand = await byHand(tokens, 'alice');
        const token = tokenOf((await hand.take(WHOLE)).answer);
        failNext(1);
        const refused = await hand.held('token-stream', token, [{ address: NOTES, changes: [{ id: 'c1', path: '$.data.notes.n1', op: 'set', value: 'One', base: 0, revision: 1 }] }]);

        // Act
        const returned = await hand.held('token-return', token);

        // Assert
        expect(refused).toMatchObject({ type: 'token-refused', code: 'failed' });
        expect(returned).toMatchObject({ type: 'token-returned', durable: [{ address: NOTES, revision: 1 }] });
        expect((await storage.load(NOTES))?.state).toMatchObject({ data: { notes: { n1: 'One' } } });
    });

    it('should refuse a change that has a forwarded change\'s id but not its content', async () => {
        // Arrange: another writer's change is forwarded to the device
        const { node, tokens } = setup();
        const hand = await byHand(tokens, 'alice');
        const token = tokenOf((await hand.take(WHOLE)).answer);
        const write = change('$.data.notes.n2', 'From the web');
        const outcome = node.write(NOTES, write, 'n1', { subject: 'alice' });
        await hand.held('token-renew', token);
        await until(() => hand.answers.some((answer) => answer.type === 'token-forward'));

        // Act
        const answer = await hand.held('token-stream', token, [{ address: NOTES, changes: [{ id: write.id, path: '$.data.secretly', op: 'set', value: 'Tampered', base: 0, revision: 1 }] }]);

        // Assert
        expect(answer).toMatchObject({ type: 'token-refused', code: 'invalid' });
        expect(await outcome).toMatchObject({ result: 'applied' });
        expect((await node.authorityOf(NOTES))?.get('$.data')).toEqual({ notes: { n2: 'From the web' } });
    });

    it('should land nothing of a batch over several namespaces when a change of one of them cannot be applied', async () => {
        // Arrange
        const { tokens, node } = setup();
        const hand = await byHand(tokens, 'alice');
        const token = tokenOf((await hand.take([{ prefix: 'alice/component/', pattern: '$', addresses: ['alice/component/a', 'alice/component/b'] }])).answer);

        // Act
        const answer = await hand.held('token-stream', token, [
            { address: 'alice/component/a', changes: [{ id: 'a1', path: '$.data.x', op: 'set', value: 1, base: 0, revision: 1 }] },
            { address: 'alice/component/b', changes: [{ id: 'b1', path: '$.server.y', op: 'set', value: 2, base: 0, revision: 1 }] }
        ]);
        const a = await node.authorityOf('alice/component/a');

        // Assert
        expect(answer).toMatchObject({ type: 'token-refused', code: 'invalid' });
        expect(a?.revision()).toBe(0);
        expect(a?.get('$.data.x')).toBeUndefined();
    });

    it('should refuse the oldest waiting change past the most that may wait, and one that waited too long', async () => {
        // Arrange: a device that took the token and went away
        const { node, tokens } = setup({ maxWaiting: 2, waitingMs: 150 });
        const hand = await byHand(tokens, 'alice');
        await hand.take(WHOLE);
        hand.session.close();

        // Act
        const writes = [1, 2, 3].map((n) => node.write(NOTES, change(`$.data.notes.n${n}`, n), 'n1', { subject: 'alice' }));
        const oldest = await writes[0];
        const timedOut = await Promise.all(writes.slice(1));

        // Assert
        expect(oldest).toMatchObject({ result: 'rejected', code: 'unavailable' });
        expect(timedOut).toEqual([expect.objectContaining({ result: 'rejected', code: 'unavailable' }), expect.objectContaining({ result: 'rejected', code: 'unavailable' })]);
        expect(tokens.held()[0]?.waiting).toBe(0);
    });

    it('should refuse a take whose proof was used, and a message about a token from someone else\'s session', async () => {
        // Arrange
        const { tokens } = setup();
        const hand = await byHand(tokens, 'alice');
        const { answer, message } = await hand.take(WHOLE);
        const bob = await byHand(tokens, 'bob');

        // Act
        await hand.session.receive({ ...message, rid: 9 });
        const replay = hand.answers[hand.answers.length - 1];
        const stolen = await bob.held('token-renew', tokenOf(answer), undefined, hand.key);

        // Assert
        expect(answer).toMatchObject({ type: 'token-granted' });
        expect(replay).toMatchObject({ type: 'token-refused', code: 'proof' });
        expect(stolen).toMatchObject({ type: 'token-refused', code: 'proof' });
    });

    it('should take only a scope every path of whose patterns the person may write', async () => {
        // Arrange: Bob may write the fields of the notes only
        const { tokens, grant } = setup();
        const bobs = grant('bob', '$.apps.notes.data.notes.*');
        const bob = await byHand(tokens, 'bob');
        const takeWith = async (pattern: string) => {
            const scope = [{ address: NOTES, pattern }];
            const at = Date.now();
            await bob.session.receive({ type: 'token-take', rid: 1, scope, key: bob.key.publicKey, at, grant: bobs, proof: await bob.key.sign(takeProofText(scope, at, { offline: false, grant: bobs, subject: 'bob' })) });
            const answer = bob.answers[bob.answers.length - 1] as TokenNodeMessage;
            if (answer.type === 'token-granted') await tokens.recall(tokens.held()[0]?.id as string);
            return answer.type === 'token-refused' ? answer.code : answer.type;
        };

        // Act
        const outcomes = [await takeWith('$.data.notes.*.title'), await takeWith('$.data.notes.n1.**'), await takeWith('$.data.notes'), await takeWith('$.data.**'), await takeWith('$')];

        // Assert
        expect(outcomes).toEqual(['token-granted', 'token-granted', 'access', 'access', 'access']);
    });

    it('should let the node and a device holding part of a namespace both write paths apart, and land both', async () => {
        // Arrange: the phone holds the drafts; the node keeps ordering the notes
        const { node, tokens, device } = setup();
        const phone = await device('alice');
        const held = await phone.device.take({ scope: [{ address: NOTES, pattern: '$.data.drafts' }] });
        const authority = await node.authorityOf(NOTES);

        // Act
        const atNode = await node.write(NOTES, change('$.data.notes.n1', 'At the node'), 'n1', { subject: 'alice' });
        held.order(NOTES, { id: 'd0', path: '$.data.drafts', op: 'set', value: {} });
        held.order(NOTES, { id: 'd1', path: '$.data.drafts.d1', op: 'set', value: 'On the phone' });
        await until(() => held.durable(NOTES) === 2);
        const outside = (() => {
            try {
                held.order(NOTES, { id: 'x', path: '$.data.notes.n2', op: 'set', value: 'No' });
                return 'ordered';
            } catch {
                return 'refused';
            }
        })();

        // Assert
        expect(atNode).toMatchObject({ result: 'applied', revision: 1 });
        expect(held.state(NOTES)).toBeUndefined();
        expect(outside).toBe('refused');
        expect(authority?.held()).toBe(false);
        expect(authority?.revision()).toBe(3);
        expect(authority?.get('$.data')).toEqual({ notes: { n1: 'At the node' }, drafts: { d1: 'On the phone' } });
        expect(tokens.held()).toEqual([expect.objectContaining({ status: 'held', waiting: 0 })]);
    });

    it('should send a change that replaces an ancestor of a held part to its device, and wait while the device is away', async () => {
        // Arrange: the phone holds the drafts and is away
        const { node, tokens, device } = setup();
        const phone = await device('alice');
        const held = await phone.device.take({ scope: [{ address: NOTES, pattern: '$.data.drafts' }], offline: true });
        phone.away();

        // Act
        let answered = false;
        const replace = node.write(NOTES, change('$.data', { notes: {}, drafts: { d9: 'Replaced' } }), 'n1', { subject: 'alice' }).then((outcome) => {
            answered = true;
            return outcome;
        });
        const beside = await node.write(NOTES, change('$.title', 'Notes'), 'n1', { subject: 'alice' });
        await settle();
        const waiting = { answered, waiting: tokens.held()[0]?.waiting };
        phone.back();
        const outcome = await replace;
        await until(() => held.durable(NOTES) === 1);

        // Assert
        expect(beside).toMatchObject({ result: 'applied', revision: 1 });
        expect(waiting).toEqual({ answered: false, waiting: 1 });
        expect(outcome).toMatchObject({ result: 'applied', revision: 2 });
        expect((await node.authorityOf(NOTES))?.get('$.data')).toEqual({ notes: {}, drafts: { d9: 'Replaced' } });
    });

    it('should fence a part hold, order its paths at the node again, and keep what the device sends after as requests', async () => {
        // Arrange: a short lease over the drafts, and a device away past it
        const { node, tokens, device } = setup({ onlineMs: 60 });
        const phone = await device('alice');
        const held = await phone.device.take({ scope: [{ address: NOTES, pattern: '$.data.notes.n1' }] });
        phone.away();
        held.order(NOTES, { id: 'late', path: '$.data.notes.n1', op: 'set', value: 'After the fence' });

        // Act
        await until(() => tokens.held()[0]?.status === 'fenced');
        const meanwhile = await node.write(NOTES, change('$.data.notes.n1', 'At the node'), 'n1', { subject: 'alice' });
        phone.back();
        const end = await held.ended();
        const authority = await node.authorityOf(NOTES);

        // Assert
        expect(meanwhile).toMatchObject({ result: 'applied', revision: 1 });
        expect(end).toEqual({ result: 'fenced', requested: ['late'] });
        expect(authority?.get('$.data.notes')).toEqual({ n1: 'At the node' });
        expect(authority?.requests()).toEqual([expect.objectContaining({ status: 'pending', change: expect.objectContaining({ id: 'late' }) })]);
    });

    it('should give every held namespace back to its node when the tokens close', async () => {
        // Arrange
        const { tokens, node, device } = setup();
        const phone = await device('alice');
        await phone.device.take({ scope: WHOLE });
        const authority = await node.authorityOf(NOTES);
        const before = authority?.held();

        // Act
        tokens.close();

        // Assert
        expect(before).toBe(true);
        expect(authority?.held()).toBe(false);
        expect(tokens.held()).toEqual([]);
    });
});

describe('the aggregate\'s batch', () => {
    it('should fence a batch whose epoch is behind for one of its namespaces, and write none of it', async () => {
        // Arrange: b moved on to epoch 2
        const storage = createMemoryEpochStorage();
        const aggregate = createAggregate(storage);
        await aggregate.persist('alice/b', { state: { v: 0 }, revision: 1, log: [], applied: [] }, 2);
        const saves = [
            { address: 'alice/a', stored: { state: { v: 1 }, revision: 1, log: [], applied: [] }, epoch: 1 },
            { address: 'alice/b', stored: { state: { v: 1 }, revision: 2, log: [], applied: [] }, epoch: 1 }
        ];

        // Act
        const fenced = await aggregate.persistBatch(saves);
        const mixed = await aggregate.persistBatch([saves[0] as never, { address: 'bob/c', stored: saves[0]?.stored as never, epoch: 1 }]);
        const saved = await aggregate.persistBatch([saves[0] as never, { ...(saves[1] as never as object), epoch: 2 } as never]);

        // Assert
        expect(fenced).toEqual({ result: 'fenced', address: 'alice/b', epoch: 1, current: 2 });
        expect(mixed).toMatchObject({ result: 'failed' });
        expect(saved).toEqual({ result: 'saved' });
        expect((await storage.load('alice/a'))?.state).toEqual({ v: 1 });
        expect((await storage.load('alice/b'))?.revision).toBe(2);
    });

    describe('actor', () => {
        it('should log what a device ordered as by the token holder, whatever actor the device sent', async () => {
            // Arrange
            const { tokens, node, storage } = setup();
            const hand = await byHand(tokens, 'alice');
            const token = tokenOf((await hand.take(WHOLE)).answer);

            // Act
            const answer = await hand.held('token-stream', token, [{ address: NOTES, changes: [{ id: 'c1', path: '$.data.notes.n1', op: 'set', value: 'One', base: 0, revision: 1, actor: 'forged' }] }]);

            // Assert
            expect(answer).toMatchObject({ type: 'token-accepted' });
            expect((await node.authorityOf(NOTES))?.changesSince(0)).toEqual([expect.objectContaining({ id: 'c1', actor: 'alice' })]);
            expect((await storage.load(NOTES))?.log).toEqual([expect.objectContaining({ id: 'c1', actor: 'alice' })]);
        });

        it('should log a change the node forwarded to the device as by its writer, not the holder', async () => {
            // Arrange
            const { tokens, node } = setup();
            const hand = await byHand(tokens, 'alice');
            const token = tokenOf((await hand.take(WHOLE)).answer);
            const written = node.write(NOTES, change('$.data.notes.n2', 'From the web'), 'n1', { subject: 'alice', agent: 'agent-3' });
            await until(() => hand.answers.some((message) => message.type === 'token-forward'));
            const forwarded = hand.answers.find((message): message is Extract<TokenNodeMessage, { type: 'token-forward' }> => message.type === 'token-forward')!.change;

            // Act
            await hand.held('token-stream', token, [{ address: NOTES, changes: [
                { id: 'c1', path: '$.data.notes.n1', op: 'set', value: 'Mine', base: 0, revision: 1 },
                { ...forwarded, base: 1, revision: 2, actor: 'alice' }
            ] }]);

            // Assert
            expect(await written).toMatchObject({ result: 'applied', revision: 2 });
            expect((await node.authorityOf(NOTES))?.changesSince(0)?.map((logged) => logged.actor)).toEqual(['alice', 'agent-3']);
        });

        it('should name the agent of an agent token on its claims and on what it ordered, in part too', async () => {
            // Arrange
            const { tokens, node } = setup();
            await node.write(NOTES, change('$.data.notes.n0', 'Before'), 'n1', { subject: 'alice' });
            const hand = await byHand(tokens, 'alice', 'agent-3');
            const token = tokenOf((await hand.take([{ address: NOTES, pattern: '$.data.notes.n1' }])).answer);

            // Act
            await hand.held('token-stream', token, [{ address: NOTES, changes: [{ id: 'c1', path: '$.data.notes.n1', op: 'set', value: 'Drafted', base: 0, revision: 1, actor: 'alice' }] }]);

            // Assert
            expect(tokens.held()).toEqual([expect.objectContaining({ subject: 'alice', agent: 'agent-3' })]);
            expect((await node.authorityOf(NOTES))?.changesSince(0)?.map((logged) => logged.actor)).toEqual(['alice', 'agent-3']);
        });
    });
});
