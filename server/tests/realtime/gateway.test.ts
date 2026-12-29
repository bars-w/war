import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';
import { WebSocket, type ClientOptions } from 'ws';

import type { KernelSnapshot } from '../../../src/features/battle/kernel/match-kernel';
import { applySnapshotDelta, type SnapshotDelta } from '../../../src/features/online/snapshot-delta';
import { AuthService, type IssuedGuestAccount } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { generateOpaqueToken } from '../../src/auth/tokens';
import { createHttpServer } from '../../src/http';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import {
  DEFAULT_RECONNECT_GRACE_MS,
  createRealtimeGateway,
  type RealtimeGateway,
  type RealtimeGatewayOptions,
} from '../../src/realtime/gateway';
import {
  InMemoryMatchTicketStore,
  MatchTicketService,
  type MatchTicketRequest,
} from '../../src/realtime/match-tickets';
import { WsTestClient, type JsonObject } from '../helpers/ws-test-client';

const START = new Date('2026-01-01T00:00:00.000Z');
const DUEL_KEYBOARD: MatchTicketRequest = {
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'keyboard_mouse',
};
const DUEL_TOUCH: MatchTicketRequest = {
  mode: 'duel',
  rulesetVersion: '1',
  inputClass: 'touch',
};
const SIEGE_TOUCH: MatchTicketRequest = {
  mode: 'siege',
  rulesetVersion: '1',
  inputClass: 'touch',
};

type GatewayOverrides = Partial<
  Omit<RealtimeGatewayOptions, 'server' | 'authService' | 'matchTicketService' | 'ratingRepository'>
>;

interface RealtimeTestApp {
  readonly baseUrl: string;
  readonly wsUrl: string;
  readonly authService: AuthService;
  readonly ratings: InMemoryRatingRepository;
  readonly gateway: RealtimeGateway;
  now(): Date;
  advance(seconds: number): void;
  advanceMatches(deltaMs: number): Promise<void>;
  createGuest(): Promise<IssuedGuestAccount>;
  issueTicket(sessionToken: string, request: MatchTicketRequest): Promise<string>;
  connect(options?: ClientOptions): Promise<WsTestClient>;
  connectGuest(
    guest: IssuedGuestAccount,
    request?: MatchTicketRequest,
    options?: ClientOptions,
  ): Promise<{ client: WsTestClient; ticket: string; welcome: JsonObject }>;
  close(): Promise<void>;
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function readJson(response: Response): Promise<unknown> {
  return response.json();
}

function asRecord(value: unknown): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a JSON object');
  }
  return value as JsonObject;
}

function stringField(record: JsonObject, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`expected string field ${key}`);
  return value;
}

function participantsOf(message: JsonObject): JsonObject[] {
  const value = message.participants;
  if (!Array.isArray(value)) throw new Error('expected participants array');
  return value.map((entry) => asRecord(entry));
}

async function createTestApp(
  options: {
    sessionTtlSeconds?: number;
    ticketTtlSeconds?: number;
    gateway?: GatewayOverrides;
  } = {},
): Promise<RealtimeTestApp> {
  let nowMs = START.getTime();
  const ratings = new InMemoryRatingRepository();
  const authRepo = new InMemoryAuthRepository(ratings);
  const authService = new AuthService(authRepo, ratings, {
    sessionTtlSeconds: options.sessionTtlSeconds ?? 3600,
    now: () => new Date(nowMs),
  });
  const ticketService = new MatchTicketService(new InMemoryMatchTicketStore(), authService, {
    ttlSeconds: options.ticketTtlSeconds ?? 30,
    now: () => new Date(nowMs),
  });
  let gatewayRef: RealtimeGateway | null = null;
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    auth: { authService },
    matchTickets: ticketService,
    activeMatchLookup: (playerId) => gatewayRef?.getActiveMatchForPlayer(playerId) ?? null,
  });
  const baseUrl = await listen(server);
  const gateway = createRealtimeGateway({
    server,
    authService,
    matchTicketService: ticketService,
    ratingRepository: ratings,
    ...(options.gateway ?? {}),
  });
  gatewayRef = gateway;
  const wsUrl = `ws://127.0.0.1:${new URL(baseUrl).port}${gateway.path}`;
  const clients: WsTestClient[] = [];

  const connect = async (clientOptions?: ClientOptions): Promise<WsTestClient> => {
    const client = await WsTestClient.connect(wsUrl, clientOptions);
    clients.push(client);
    return client;
  };

  const issueTicket = async (sessionToken: string, request: MatchTicketRequest): Promise<string> => {
    const response = await fetch(`${baseUrl}/matches/tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
    });
    if (response.status !== 201) {
      throw new Error(`ticket issuance failed with HTTP ${response.status}: ${await response.text()}`);
    }
    return stringField(asRecord(await readJson(response)), 'ticket');
  };

  const connectGuest = async (
    guest: IssuedGuestAccount,
    request: MatchTicketRequest = DUEL_KEYBOARD,
    clientOptions?: ClientOptions,
  ): Promise<{ client: WsTestClient; ticket: string; welcome: JsonObject }> => {
    const ticket = await issueTicket(guest.token, request);
    const client = await connect(clientOptions);
    client.sendJson({ type: 'auth', ticket });
    const welcome = await client.nextType('welcome');
    if (welcome.playerId !== guest.playerId) throw new Error('welcome carried the wrong player');
    return { client, ticket, welcome };
  };

  return {
    baseUrl,
    wsUrl,
    authService,
    ratings,
    gateway,
    now: () => new Date(nowMs),
    advanceMatches: (deltaMs: number) => gateway.advanceMatches(deltaMs),
    advance(seconds: number) {
      nowMs += seconds * 1000;
    },
    createGuest: () => authService.registerAndroidGuest(),
    issueTicket,
    connect,
    connectGuest,
    async close(): Promise<void> {
      await gateway.close();
      await closeServer(server);
    },
  };
}

async function withRealtimeApp(
  run: (app: RealtimeTestApp) => Promise<void>,
  options: {
    sessionTtlSeconds?: number;
    ticketTtlSeconds?: number;
    gateway?: GatewayOverrides;
  } = {},
): Promise<void> {
  const app = await createTestApp(options);
  try {
    await run(app);
  } finally {
    await app.close();
  }
}

describe('WebSocket gateway: authentication', () => {
  it('exchanges an HTTP-issued ticket for a clean welcome and answers application ping/pong', async () => {
    await withRealtimeApp(async (app) => {
      const guest = await app.createGuest();
      const client = await app.connect();
      const ticket = await app.issueTicket(guest.token, DUEL_KEYBOARD);
      client.sendJson({ type: 'auth', ticket });

      const welcome = await client.nextType('welcome');

      expect(Object.keys(welcome).sort()).toEqual(['connectionId', 'playerId', 'type']);
      expect(welcome.playerId).toBe(guest.playerId);
      expect(stringField(welcome, 'connectionId').length).toBeGreaterThan(0);
      expect(JSON.stringify(welcome)).not.toContain(ticket);
      expect(JSON.stringify(welcome)).not.toContain(guest.token);

      client.sendJson({ type: 'ping' });
      expect(await client.nextType('pong')).toEqual({ type: 'pong' });
    });
  });

  it('rejects replayed, unknown, tampered, foreign-store, expired and revoked-session tickets', async () => {
    await withRealtimeApp(async (app) => {
      const guest = await app.createGuest();
      const ticket = await app.issueTicket(guest.token, DUEL_KEYBOARD);
      const first = await app.connect();
      first.sendJson({ type: 'auth', ticket });
      await first.nextType('welcome');

      const expectAuthFailed = async (badTicket: string): Promise<void> => {
        const client = await app.connect();
        client.sendJson({ type: 'auth', ticket: badTicket });
        expect(await client.nextType('error')).toEqual({ type: 'error', code: 'auth_failed' });
        expect((await client.waitClose()).code).toBe(1008);
      };

      await expectAuthFailed(ticket);
      await expectAuthFailed(generateOpaqueToken());
      const lastCharacter = ticket.at(-1) === 'A' ? 'B' : 'A';
      await expectAuthFailed(`${ticket.slice(0, -1)}${lastCharacter}`);

      const foreignService = new MatchTicketService(new InMemoryMatchTicketStore(), app.authService, {
        now: () => app.now(),
      });
      const foreign = await foreignService.issueForSession(guest.token, DUEL_KEYBOARD);
      if (foreign === null) throw new Error('expected foreign ticket');
      await expectAuthFailed(foreign.ticket);

      const expiringGuest = await app.createGuest();
      const expiringTicket = await app.issueTicket(expiringGuest.token, DUEL_KEYBOARD);
      app.advance(30);
      await expectAuthFailed(expiringTicket);

      const revokedGuest = await app.createGuest();
      const revokedTicket = await app.issueTicket(revokedGuest.token, DUEL_KEYBOARD);
      expect(await app.authService.revokeSession(revokedGuest.token)).toBe(true);
      await expectAuthFailed(revokedTicket);

      first.sendJson({ type: 'ping' });
      expect(await first.nextType('pong')).toEqual({ type: 'pong' });
    });
  });

  it('closes unauthenticated or malformed handshakes with typed errors and policy codes', async () => {
    await withRealtimeApp(
      async (app) => {
        const silent = await app.connect();
        expect(await silent.nextType('error')).toEqual({ type: 'error', code: 'auth_timeout' });
        expect((await silent.waitClose()).code).toBe(1008);

        const notAuth = await app.connect();
        notAuth.sendJson({ type: 'ping' });
        expect(await notAuth.nextType('error')).toEqual({
          type: 'error',
          code: 'authentication_required',
        });
        expect((await notAuth.waitClose()).code).toBe(1008);

        const malformed = await app.connect();
        malformed.sendRaw('{not-json');
        expect(await malformed.nextType('error')).toEqual({ type: 'error', code: 'invalid_json' });
        expect((await malformed.waitClose()).code).toBe(1008);

        const extraField = await app.connect();
        extraField.sendJson({
          type: 'auth',
          ticket: generateOpaqueToken(),
          playerId: 'attacker-chosen',
        });
        expect(await extraField.nextType('error')).toEqual({
          type: 'error',
          code: 'invalid_message',
        });
        expect((await extraField.waitClose()).code).toBe(1008);

        const binary = await app.connect();
        binary.sendRaw(Buffer.from([1, 2, 3]));
        expect(await binary.nextType('error')).toEqual({
          type: 'error',
          code: 'binary_not_supported',
        });
        expect((await binary.waitClose()).code).toBe(1003);
      },
      { gateway: { authTimeoutMs: 400, heartbeatIntervalMs: 5000 } },
    );
  });

  it('closes protocol violators, rejects oversized frames with 1009 and keeps serving other clients', async () => {
    await withRealtimeApp(async (app) => {
      const guest = await app.createGuest();

      const invalidJson = await app.connectGuest(guest);
      invalidJson.client.sendRaw('{broken');
      expect(await invalidJson.client.nextType('error')).toEqual({
        type: 'error',
        code: 'invalid_json',
      });
      expect((await invalidJson.client.waitClose()).code).toBe(1008);

      const unknownType = await app.connectGuest(guest);
      unknownType.client.sendJson({ type: 'dance' });
      expect(await unknownType.client.nextType('error')).toEqual({
        type: 'error',
        code: 'unknown_message_type',
      });
      expect((await unknownType.client.waitClose()).code).toBe(1008);

      const extraField = await app.connectGuest(guest);
      extraField.client.sendJson({ type: 'ping', extra: true });
      expect(await extraField.client.nextType('error')).toEqual({
        type: 'error',
        code: 'invalid_message',
      });
      expect((await extraField.client.waitClose()).code).toBe(1008);

      const oversized = await app.connectGuest(guest);
      oversized.client.sendRaw(JSON.stringify({ type: 'ping', pad: 'x'.repeat(9000) }));
      expect((await oversized.client.waitClose()).code).toBe(1009);

      const survivor = await app.connectGuest(guest);
      survivor.client.sendJson({ type: 'ping' });
      expect(await survivor.client.nextType('pong')).toEqual({ type: 'pong' });
    });
  });
});

describe('WebSocket gateway: lobby rooms', () => {
  it('creates and fills a duel room with max 2, rejects a third player, and enforces scope/criteria', async () => {
    await withRealtimeApp(async (app) => {
      const guestA = await app.createGuest();
      const guestB = await app.createGuest();
      const guestC = await app.createGuest();
      const guestD = await app.createGuest();
      const guestE = await app.createGuest();
      const { client: alice } = await app.connectGuest(guestA, DUEL_KEYBOARD);
      const { client: bob } = await app.connectGuest(guestB, DUEL_KEYBOARD);
      const { client: carol } = await app.connectGuest(guestC, DUEL_KEYBOARD);
      const { client: dave } = await app.connectGuest(guestD, DUEL_TOUCH);
      const { client: erin } = await app.connectGuest(guestE, DUEL_KEYBOARD);

      alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
      const firstState = await alice.nextType('room_state');
      const roomId = stringField(firstState, 'roomId');
      expect(roomId.length).toBeGreaterThan(0);
      expect(firstState).toMatchObject({
        type: 'room_state',
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
        maxPlayers: 2,
        status: 'waiting',
      });
      expect(firstState.participants).toEqual([{ playerId: guestA.playerId, ready: false, leader: true }]);
      await alice.expectNoType('match_ready', 50);

      bob.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      const [aliceState, bobState] = await Promise.all([
        alice.nextType('room_state'),
        bob.nextType('room_state'),
      ]);
      expect(aliceState).toEqual(bobState);
      expect(aliceState.participants).toEqual([
        { playerId: guestA.playerId, ready: false, leader: true },
        { playerId: guestB.playerId, ready: false, leader: false },
      ]);
      const [aliceReady, bobReady] = await Promise.all([
        alice.nextType('match_ready'),
        bob.nextType('match_ready'),
      ]);
      expect(aliceReady).toEqual({
        type: 'match_ready',
        roomId,
        mode: 'duel',
        rulesetVersion: '1',
        inputClass: 'keyboard_mouse',
        participants: [
          { playerId: guestA.playerId, ready: false, leader: true },
          { playerId: guestB.playerId, ready: false, leader: false },
        ],
      });
      expect(bobReady).toEqual(aliceReady);

      carol.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      expect(await carol.nextType('error')).toEqual({ type: 'error', code: 'room_full' });
      await alice.expectNoType('room_state', 50);
      await bob.expectNoType('match_ready', 10);
      carol.sendJson({ type: 'ping' });
      expect(await carol.nextType('pong')).toEqual({ type: 'pong' });

      carol.sendJson({ type: 'join', ...DUEL_KEYBOARD });
      const carolOwnRoom = await carol.nextType('room_state');
      expect(stringField(carolOwnRoom, 'roomId')).not.toBe(roomId);
      carol.sendJson({ type: 'join', ...DUEL_KEYBOARD });
      expect(await carol.nextType('error')).toEqual({ type: 'error', code: 'already_in_room' });

      dave.sendJson({ type: 'join', roomId, ...DUEL_TOUCH });
      expect(await dave.nextType('error')).toEqual({
        type: 'error',
        code: 'criteria_mismatch',
      });
      dave.sendJson({ type: 'ping' });
      expect(await dave.nextType('pong')).toEqual({ type: 'pong' });

      erin.sendJson({ type: 'join', mode: 'siege', rulesetVersion: '1', inputClass: 'touch' });
      expect(await erin.nextType('error')).toEqual({
        type: 'error',
        code: 'ticket_scope_mismatch',
      });
      erin.sendJson({ type: 'join', roomId: 'room-does-not-exist', ...DUEL_KEYBOARD });
      expect(await erin.nextType('error')).toEqual({ type: 'error', code: 'room_not_found' });
    });
  });

  it('fills a siege room with max 4 and rejects a fifth player', async () => {
    await withRealtimeApp(async (app) => {
      const guests: IssuedGuestAccount[] = [];
      for (let index = 0; index < 5; index += 1) guests.push(await app.createGuest());
      const clients: WsTestClient[] = [];
      let roomId = '';

      for (let index = 0; index < 4; index += 1) {
        const guest = guests[index];
        if (guest === undefined) throw new Error('missing guest');
        const { client } = await app.connectGuest(guest, SIEGE_TOUCH);
        clients.push(client);
        client.sendJson(
          index === 0 ? { type: 'join', ...SIEGE_TOUCH } : { type: 'join', roomId, ...SIEGE_TOUCH },
        );
        for (let memberIndex = 0; memberIndex <= index; memberIndex += 1) {
          const member = clients[memberIndex];
          if (member === undefined) throw new Error('missing client');
          const state = await member.nextType('room_state');
          expect(state.maxPlayers).toBe(4);
          expect(participantsOf(state)).toHaveLength(index + 1);
          if (memberIndex === 0) roomId = stringField(state, 'roomId');
        }
        if (index < 3) {
          const first = clients[0];
          if (first === undefined) throw new Error('missing first client');
          await first.expectNoType('match_ready', 40);
        }
      }

      for (const client of clients) {
        const ready = await client.nextType('match_ready');
        expect(ready).toMatchObject({
          type: 'match_ready',
          roomId,
          mode: 'siege',
          rulesetVersion: '1',
          inputClass: 'touch',
        });
        expect(participantsOf(ready)).toHaveLength(4);
        expect(ready.participants).toEqual(
          guests.slice(0, 4).map((guest, index) => ({
            playerId: guest.playerId,
            ready: false,
            leader: index === 0,
          })),
        );
      }

      const fifthGuest = guests[4];
      if (fifthGuest === undefined) throw new Error('missing fifth guest');
      const { client: fifth } = await app.connectGuest(fifthGuest, SIEGE_TOUCH);
      fifth.sendJson({ type: 'join', roomId, ...SIEGE_TOUCH });
      expect(await fifth.nextType('error')).toEqual({ type: 'error', code: 'room_full' });
    });
  });

  it('starts only a full room when every participant is ready, emitting no fake match result', async () => {
    await withRealtimeApp(async (app) => {
      const guestA = await app.createGuest();
      const guestB = await app.createGuest();
      const guestC = await app.createGuest();
      const { client: alice } = await app.connectGuest(guestA, DUEL_KEYBOARD);
      const { client: bob } = await app.connectGuest(guestB, DUEL_KEYBOARD);
      const { client: carol } = await app.connectGuest(guestC, DUEL_KEYBOARD);

      alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
      const roomId = stringField(await alice.nextType('room_state'), 'roomId');
      alice.sendJson({ type: 'set_ready', ready: true });
      const soloReady = await alice.nextType('room_state');
      expect(soloReady.participants).toEqual([{ playerId: guestA.playerId, ready: true, leader: true }]);
      await alice.expectNoType('match_start', 60);

      bob.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      await alice.nextType('room_state');
      await bob.nextType('room_state');
      await alice.nextType('match_ready');
      await bob.nextType('match_ready');
      await alice.expectNoType('match_start', 40);

      alice.sendJson({ type: 'set_ready', ready: true });
      const repeatedReady = await alice.nextType('room_state');
      await bob.nextType('room_state');
      expect(participantsOf(repeatedReady)).toHaveLength(2);
      await alice.expectNoType('match_start', 40);

      bob.sendJson({ type: 'set_ready', ready: true });
      for (const client of [alice, bob]) {
        const first = await client.next(
          (message) => message.type === 'room_state' || message.type === 'match_start',
        );
        expect(first.type).toBe('room_state');
        expect(first.status).toBe('waiting');
        expect(participantsOf(first).map((participant) => participant.ready)).toEqual([true, true]);
        const second = await client.next(
          (message) => message.type === 'match_start' || message.type === 'room_state',
        );
        expect(second).toMatchObject({
          type: 'match_start',
          roomId,
          mode: 'duel',
          rulesetVersion: '1',
          inputClass: 'keyboard_mouse',
          tickRate: 180,
          seats: [
            { playerId: guestA.playerId, seat: 0 },
            { playerId: guestB.playerId, seat: 1 },
          ],
          participants: [
            { playerId: guestA.playerId, ready: true, leader: true },
            { playerId: guestB.playerId, ready: true, leader: false },
          ],
        });
        expect(stringField(second, 'matchId')).toMatch(/^match-/);
        expect(second).not.toHaveProperty('seed');
        expect(second).not.toHaveProperty('result');
        expect(second).not.toHaveProperty('winner');
        expect(second).not.toHaveProperty('outcome');
        expect(second).not.toHaveProperty('rating');
        expect(second).not.toHaveProperty('snapshot');
      }

      alice.sendJson({ type: 'set_ready', ready: false });
      expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'room_started' });
      carol.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      expect(await carol.nextType('error')).toEqual({ type: 'error', code: 'room_started' });
      await bob.expectNoType('match_start', 50);
    });
  });

  it('broadcasts room events only to that room, never to another room', async () => {
    await withRealtimeApp(async (app) => {
      const guests = await Promise.all([
        app.createGuest(),
        app.createGuest(),
        app.createGuest(),
        app.createGuest(),
      ]);
      const [guestA, guestB, guestC, guestD] = guests;
      if (guestA === undefined || guestB === undefined || guestC === undefined || guestD === undefined) {
        throw new Error('missing guests');
      }
      const { client: alice } = await app.connectGuest(guestA, DUEL_KEYBOARD);
      const { client: bob } = await app.connectGuest(guestB, DUEL_KEYBOARD);
      const { client: carol } = await app.connectGuest(guestC, DUEL_TOUCH);
      const { client: dave } = await app.connectGuest(guestD, DUEL_TOUCH);

      alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
      const roomOne = stringField(await alice.nextType('room_state'), 'roomId');
      bob.sendJson({ type: 'join', roomId: roomOne, ...DUEL_KEYBOARD });
      await alice.nextType('room_state');
      await bob.nextType('room_state');
      await alice.nextType('match_ready');
      await bob.nextType('match_ready');

      carol.sendJson({ type: 'join', ...DUEL_TOUCH });
      const roomTwo = stringField(await carol.nextType('room_state'), 'roomId');
      dave.sendJson({ type: 'join', roomId: roomTwo, ...DUEL_TOUCH });
      await carol.nextType('room_state');
      await dave.nextType('room_state');
      await carol.nextType('match_ready');
      await dave.nextType('match_ready');
      expect(roomTwo).not.toBe(roomOne);

      alice.sendJson({ type: 'set_ready', ready: true });
      await alice.nextType('room_state');
      await bob.nextType('room_state');
      bob.sendJson({ type: 'set_ready', ready: true });
      await alice.nextType('room_state');
      await bob.nextType('room_state');
      await alice.nextType('match_start');
      await bob.nextType('match_start');

      await carol.expectNoType('match_start', 80);
      await dave.expectNoType('match_start', 10);
      await carol.expectNoType('room_state', 10);
      await dave.expectNoType('room_state', 10);

      carol.sendJson({ type: 'set_ready', ready: true });
      await carol.nextType('room_state');
      await dave.nextType('room_state');
      dave.sendJson({ type: 'set_ready', ready: true });
      await carol.nextType('room_state');
      await dave.nextType('room_state');
      const carolStart = await carol.nextType('match_start');
      const daveStart = await dave.nextType('match_start');
      expect(carolStart.roomId).toBe(roomTwo);
      expect(daveStart.roomId).toBe(roomTwo);
      await alice.expectNoType('room_state', 50);
      await bob.expectNoType('match_start', 10);
    });
  });

  it('enforces the configured maximum number of rooms without closing the rejected client', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { client: alice } = await app.connectGuest(guestA, DUEL_KEYBOARD);
        const { client: bob } = await app.connectGuest(guestB, DUEL_KEYBOARD);
        alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
        const roomId = stringField(await alice.nextType('room_state'), 'roomId');

        bob.sendJson({ type: 'join', ...DUEL_KEYBOARD });
        expect(await bob.nextType('error')).toEqual({
          type: 'error',
          code: 'room_limit_reached',
        });
        bob.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
        expect(stringField(await bob.nextType('room_state'), 'roomId')).toBe(roomId);
      },
      { gateway: { maxRooms: 1 } },
    );
  });
});

describe('WebSocket gateway: leave, disconnect, heartbeat and limits', () => {
  it('removes a disconnected waiting-room participant, notifies the room, and deletes an empty room', async () => {
    await withRealtimeApp(async (app) => {
      const guestA = await app.createGuest();
      const guestB = await app.createGuest();
      const guestC = await app.createGuest();
      const { client: alice } = await app.connectGuest(guestA, DUEL_KEYBOARD);
      const { client: bob } = await app.connectGuest(guestB, DUEL_KEYBOARD);
      const { client: carol } = await app.connectGuest(guestC, DUEL_KEYBOARD);

      alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
      const roomId = stringField(await alice.nextType('room_state'), 'roomId');
      bob.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      await alice.nextType('room_state');
      await bob.nextType('room_state');
      await alice.nextType('match_ready');
      await bob.nextType('match_ready');

      bob.terminate();
      const remaining = await alice.nextType('room_state');
      expect(remaining.participants).toEqual([{ playerId: guestA.playerId, ready: false, leader: true }]);

      alice.terminate();
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
      carol.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      expect(await carol.nextType('error')).toEqual({ type: 'error', code: 'room_not_found' });
      carol.sendJson({ type: 'ping' });
      expect(await carol.nextType('pong')).toEqual({ type: 'pong' });
    });
  });

  it('handles explicit leave acknowledgements, leader promotion and empty-room cleanup', async () => {
    await withRealtimeApp(async (app) => {
      const guestA = await app.createGuest();
      const guestB = await app.createGuest();
      const guestC = await app.createGuest();
      const { client: alice } = await app.connectGuest(guestA, DUEL_KEYBOARD);
      const { client: bob } = await app.connectGuest(guestB, DUEL_KEYBOARD);
      const { client: carol } = await app.connectGuest(guestC, DUEL_KEYBOARD);

      alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
      const roomId = stringField(await alice.nextType('room_state'), 'roomId');
      bob.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      await alice.nextType('room_state');
      await bob.nextType('room_state');
      await alice.nextType('match_ready');
      await bob.nextType('match_ready');

      alice.sendJson({ type: 'leave' });
      expect(await alice.nextType('room_left')).toEqual({ type: 'room_left', roomId });
      const promoted = await bob.nextType('room_state');
      expect(promoted.participants).toEqual([{ playerId: guestB.playerId, ready: false, leader: true }]);
      alice.sendJson({ type: 'set_ready', ready: true });
      expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'not_in_room' });

      bob.sendJson({ type: 'leave' });
      expect(await bob.nextType('room_left')).toEqual({ type: 'room_left', roomId });
      carol.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      expect(await carol.nextType('error')).toEqual({ type: 'error', code: 'room_not_found' });
    });
  });

  it('awards a duel forfeit to the remaining player with one rating update when the opponent disconnects', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const guestC = await app.createGuest();
        const { client: alice } = await app.connectGuest(guestA, DUEL_KEYBOARD);
        const { client: bob } = await app.connectGuest(guestB, DUEL_KEYBOARD);
        const { client: carol } = await app.connectGuest(guestC, DUEL_KEYBOARD);

        alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
        const roomId = stringField(await alice.nextType('room_state'), 'roomId');
        bob.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        await alice.nextType('match_ready');
        await bob.nextType('match_ready');
        alice.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        bob.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        await alice.nextType('match_start');
        await bob.nextType('match_start');

        bob.terminate();
        const ended = await alice.nextType('match_end');
        expect(ended).toMatchObject({
          type: 'match_end',
          roomId,
          mode: 'duel',
          rulesetVersion: '1',
          reason: 'forfeit',
          outcome: 'A',
          winnerPlayerIds: [guestA.playerId],
        });
        expect(ended).not.toHaveProperty('tickRate');
        expect(asRecord(ended.finalSnapshot)).toMatchObject({ finished: false });
        expect(ended.rating).toMatchObject({
          status: 'applied',
          deltas: [
            {
              playerId: guestA.playerId,
              ratingBefore: 1000,
              ratingAfter: 1016,
              delta: 16,
              matchesPlayedBefore: 0,
              matchesPlayedAfter: 1,
            },
            {
              playerId: guestB.playerId,
              ratingBefore: 1000,
              ratingAfter: 984,
              delta: -16,
              matchesPlayedBefore: 0,
              matchesPlayedAfter: 1,
            },
          ],
        });
        expect(await app.gateway.advanceMatches(100)).toBeUndefined();
        expect(stringField(ended, 'matchId')).toMatch(/^match-/);

        carol.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
        expect(await carol.nextType('error')).toEqual({ type: 'error', code: 'room_not_found' });
      },
      { gateway: { reconnectGraceMs: 0 } },
    );
  });

  it('uses WebSocket ping/pong heartbeat to terminate silent clients and clean their rooms', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { client: alive } = await app.connectGuest(guestA, DUEL_KEYBOARD);
        const { client: silent } = await app.connectGuest(guestB, DUEL_KEYBOARD, {
          autoPong: false,
        });

        alive.sendJson({ type: 'join', ...DUEL_KEYBOARD });
        const roomId = stringField(await alive.nextType('room_state'), 'roomId');
        silent.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
        await alive.nextType('room_state');
        await silent.nextType('room_state');
        await alive.nextType('match_ready');
        await silent.nextType('match_ready');

        const closed = await silent.waitClose(1500);
        expect(closed.code).not.toBe(1000);
        const remaining = await alive.nextType('room_state', 1500);
        expect(remaining.participants).toEqual([{ playerId: guestA.playerId, ready: false, leader: true }]);
        alive.sendJson({ type: 'ping' });
        expect(await alive.nextType('pong')).toEqual({ type: 'pong' });
      },
      { gateway: { heartbeatIntervalMs: 40, authTimeoutMs: 1000 } },
    );
  });

  it('caps concurrent connections with a typed error and 1013 close', async () => {
    await withRealtimeApp(
      async (app) => {
        const first = await app.connect();
        const second = await app.connect();
        expect(await second.nextType('error')).toEqual({
          type: 'error',
          code: 'too_many_connections',
        });
        expect((await second.waitClose()).code).toBe(1013);
        first.terminate();
      },
      { gateway: { maxConnections: 1, authTimeoutMs: 1000 } },
    );
  });
});

function fightersOf(snapshotMessage: JsonObject): JsonObject[] {
  const snapshot = asRecord(snapshotMessage.snapshot);
  const fighters = snapshot.fighters;
  if (!Array.isArray(fighters)) throw new Error('expected fighters array');
  return fighters.map((fighter) => asRecord(fighter));
}

async function collectUntil(
  client: WsTestClient,
  terminalType: string,
  timeoutMs = 4000,
): Promise<JsonObject[]> {
  const messages: JsonObject[] = [];
  for (;;) {
    const message = await client.next(() => true, timeoutMs);
    messages.push(message);
    if (message.type === terminalType) return messages;
  }
}

interface StartedDuel {
  readonly alice: WsTestClient;
  readonly bob: WsTestClient;
  readonly roomId: string;
  readonly matchId: string;
  readonly aliceStart: JsonObject;
  readonly bobStart: JsonObject;
}

async function startTwoPlayerDuel(
  app: RealtimeTestApp,
  guestA: IssuedGuestAccount,
  guestB: IssuedGuestAccount,
): Promise<StartedDuel> {
  const { client: alice } = await app.connectGuest(guestA, DUEL_KEYBOARD);
  const { client: bob } = await app.connectGuest(guestB, DUEL_KEYBOARD);
  alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
  const roomId = stringField(await alice.nextType('room_state'), 'roomId');
  bob.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
  await alice.nextType('room_state');
  await bob.nextType('room_state');
  await alice.nextType('match_ready');
  await bob.nextType('match_ready');
  alice.sendJson({ type: 'set_ready', ready: true });
  await alice.nextType('room_state');
  await bob.nextType('room_state');
  bob.sendJson({ type: 'set_ready', ready: true });
  await alice.nextType('room_state');
  await bob.nextType('room_state');
  const aliceStart = await alice.nextType('match_start');
  const bobStart = await bob.nextType('match_start');
  const matchId = stringField(aliceStart, 'matchId');
  expect(aliceStart).toEqual(bobStart);
  expect(aliceStart).toMatchObject({
    type: 'match_start',
    protocolVersion: 1,
    roomId,
    matchId,
    mode: 'duel',
    rulesetVersion: '1',
    inputClass: 'keyboard_mouse',
    tickRate: 180,
    seats: [
      { playerId: guestA.playerId, seat: 0 },
      { playerId: guestB.playerId, seat: 1 },
    ],
  });
  expect(aliceStart).not.toHaveProperty('seed');
  return { alice, bob, roomId, matchId, aliceStart, bobStart };
}

describe('WebSocket gateway: authoritative match runtime', () => {
  it('runs a full duel: input -> plain snapshots -> draw -> single ledger record -> room freed', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const outsiderGuest = await app.createGuest();
        const { alice, bob, roomId, matchId } = await startTwoPlayerDuel(app, guestA, guestB);
        const { client: outsider } = await app.connectGuest(outsiderGuest, DUEL_TOUCH);

        alice.sendJson({ type: 'input', seq: 1, input: { move: 1 } });
        bob.sendJson({ type: 'input', seq: 1, input: { move: -1 } });
        alice.sendJson({ type: 'ping' });
        bob.sendJson({ type: 'ping' });
        await alice.nextType('pong');
        await bob.nextType('pong');
        await app.advanceMatches(100);

        const firstSnapshot = await alice.nextType('snapshot');
        expect(await bob.nextType('snapshot')).toEqual(firstSnapshot);
        expect(firstSnapshot).toMatchObject({
          type: 'snapshot',
          protocolVersion: 1,
          roomId,
          matchId,
          seq: 1,
          tick: 12,
          serverTimeMs: 67,
        });
        const firstFighters = fightersOf(firstSnapshot);
        expect(firstFighters).toHaveLength(2);
        expect(Number(firstFighters[0]?.vx)).toBeGreaterThan(0);
        expect(Number(firstFighters[1]?.vx)).toBeLessThan(0);
        const firstPlain = JSON.parse(JSON.stringify(firstSnapshot.snapshot)) as unknown;
        expect(firstPlain).toEqual(firstSnapshot.snapshot);
        expect(Object.getPrototypeOf(asRecord(firstSnapshot.snapshot))).toBe(Object.prototype);
        const duelSnapshotBytes = Buffer.byteLength(JSON.stringify(firstSnapshot));
        expect(duelSnapshotBytes).toBeLessThan(8 * 1024);

        await app.advanceMatches(1000);
        const aliceMessages = await collectUntil(alice, 'match_end');
        const bobMessages = await collectUntil(bob, 'match_end');
        expect(aliceMessages).toEqual(bobMessages);
        const snapshots = aliceMessages.filter((message) => message.type === 'snapshot');
        expect(snapshots.map((message) => message.seq)).toEqual([
          2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
        ]);
        expect(snapshots.map((message) => message.tick)).toEqual([
          24, 36, 48, 60, 72, 84, 96, 108, 120, 132, 144, 156, 168, 180,
        ]);
        const lastSnapshot = asRecord(snapshots.at(-1)?.snapshot);
        expect(lastSnapshot).toMatchObject({ tick: 180, finished: true, score: [0, 0] });

        const end = aliceMessages.at(-1);
        if (end === undefined) throw new Error('missing match_end');
        expect(end).toMatchObject({
          type: 'match_end',
          protocolVersion: 1,
          roomId,
          matchId,
          mode: 'duel',
          rulesetVersion: '1',
          reason: 'completed',
          outcome: 'draw',
          winnerPlayerIds: [],
          score: [0, 0],
          tick: 180,
          rating: {
            status: 'applied',
            deltas: [
              {
                playerId: guestA.playerId,
                ratingBefore: 1000,
                ratingAfter: 1000,
                delta: 0,
                matchesPlayedBefore: 0,
                matchesPlayedAfter: 0,
                tierId: 'operator',
                tierName: 'Оператор',
              },
              {
                playerId: guestB.playerId,
                ratingBefore: 1000,
                ratingAfter: 1000,
                delta: 0,
                matchesPlayedBefore: 0,
                matchesPlayedAfter: 0,
                tierId: 'operator',
                tierName: 'Оператор',
              },
            ],
          },
        });
        expect(asRecord(end.finalSnapshot)).toMatchObject({
          tick: 180,
          finished: true,
          score: [0, 0],
        });
        expect(end.finalSnapshot).toEqual(snapshots.at(-1)?.snapshot);

        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        const record = await app.ratings.getMatch(matchId);
        expect(record).toMatchObject({
          matchId,
          rulesetVersion: '1',
          playerA: guestA.playerId,
          playerB: guestB.playerId,
          outcome: 'draw',
          ratingApplied: false,
        });
        expect(typeof record?.rulesetVersion).toBe('string');

        await outsider.expectNoType('snapshot', 20);
        await outsider.expectNoType('match_end', 10);
        outsider.sendJson({ type: 'join', roomId, ...DUEL_TOUCH });
        expect(await outsider.nextType('error')).toEqual({ type: 'error', code: 'room_not_found' });

        alice.sendJson({ type: 'input', seq: 99, input: { fire: true } });
        expect(await alice.nextType('error')).toEqual({
          type: 'error',
          code: 'match_not_active',
        });
        alice.sendJson({ type: 'leave' });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'not_in_room' });
        alice.sendJson({ type: 'ping' });
        expect(await alice.nextType('pong')).toEqual({ type: 'pong' });
        await app.advanceMatches(100);
        await alice.expectNoType('snapshot', 30);
        await alice.expectNoType('match_end', 10);
        expect(await app.ratings.getMatch(matchId)).toEqual(record);
      },
      { gateway: { autoAdvanceMatches: false, matchModifiers: { seconds: 1 }, seedFactory: () => 7 } },
    );
  });

  it('starts a one-human siege after the bot-fill window, cancels on unready, and never rates siege', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const { client: alice } = await app.connectGuest(guestA, SIEGE_TOUCH);
        alice.sendJson({ type: 'join', ...SIEGE_TOUCH });
        const roomId = stringField(await alice.nextType('room_state'), 'roomId');
        alice.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await alice.expectNoType('match_start', 10);
        alice.sendJson({ type: 'set_ready', ready: false });
        await alice.nextType('room_state');
        await alice.expectNoType('match_start', 65);
        alice.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        const start = await alice.nextType('match_start', 500);
        const matchId = stringField(start, 'matchId');
        expect(start).toMatchObject({
          type: 'match_start',
          roomId,
          matchId,
          mode: 'siege',
          rulesetVersion: '1',
          inputClass: 'touch',
          tickRate: 180,
          seats: [{ playerId: guestA.playerId, seat: 0 }],
        });
        expect(start).not.toHaveProperty('seed');

        await app.advanceMatches(70);
        const snapshot = await alice.nextType('snapshot');
        expect(snapshot).toMatchObject({ type: 'snapshot', roomId, matchId, seq: 1, tick: 12 });
        const fighters = fightersOf(snapshot);
        expect(fighters.map((fighter) => fighter.isHuman)).toEqual([
          true,
          false,
          false,
          false,
          false,
          false,
          false,
          false,
        ]);
        expect(fighters.map((fighter) => fighter.team)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
        expect(fighters.slice(1, 4).every((fighter) => fighter.team === 0 && fighter.isHuman === false)).toBe(
          true,
        );
        expect(
          fighters.slice(4).every((fighter) => fighter.team === 1 && typeof fighter.bot === 'string'),
        ).toBe(true);
        const siegeSnapshotBytes = Buffer.byteLength(JSON.stringify(snapshot));
        expect(siegeSnapshotBytes).toBeLessThan(8 * 1024);

        await app.advanceMatches(1100);
        const messages = await collectUntil(alice, 'match_end');
        const end = messages.at(-1);
        if (end === undefined) throw new Error('missing siege match_end');
        expect(end).toMatchObject({
          type: 'match_end',
          roomId,
          matchId,
          mode: 'siege',
          rulesetVersion: '1',
          reason: 'completed',
          outcome: 'B',
          winnerPlayerIds: [],
          rating: { status: 'not_applicable' },
        });
        expect(asRecord(end.rating)).not.toHaveProperty('deltas');
        expect(asRecord(end.finalSnapshot)).toMatchObject({ finished: true, tick: 180 });
        expect(await app.ratings.getMatch(matchId)).toBeNull();
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          siegeBotFillDelayMs: 35,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 11,
        },
      },
    );
  });

  it('starts a two-human siege after the same window with bots on seats 2..7 and no rating', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { client: alice } = await app.connectGuest(guestA, SIEGE_TOUCH);
        const { client: bob } = await app.connectGuest(guestB, SIEGE_TOUCH);
        alice.sendJson({ type: 'join', ...SIEGE_TOUCH });
        const roomId = stringField(await alice.nextType('room_state'), 'roomId');
        bob.sendJson({ type: 'join', roomId, ...SIEGE_TOUCH });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        alice.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        await alice.expectNoType('match_start', 10);
        bob.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        await alice.expectNoType('match_start', 10);
        const [aliceStart, bobStart] = await Promise.all([
          alice.nextType('match_start', 500),
          bob.nextType('match_start', 500),
        ]);
        expect(aliceStart).toEqual(bobStart);
        const matchId = stringField(aliceStart, 'matchId');
        expect(aliceStart.seats).toEqual([
          { playerId: guestA.playerId, seat: 0 },
          { playerId: guestB.playerId, seat: 1 },
        ]);

        await app.advanceMatches(70);
        const snapshot = await alice.nextType('snapshot');
        const fighters = fightersOf(snapshot);
        expect(fighters.map((fighter) => fighter.isHuman)).toEqual([
          true,
          true,
          false,
          false,
          false,
          false,
          false,
          false,
        ]);
        expect(fighters.slice(2, 4).every((fighter) => fighter.team === 0)).toBe(true);
        expect(fighters.slice(4).every((fighter) => fighter.team === 1 && fighter.bot !== null)).toBe(true);

        await app.advanceMatches(1100);
        const messages = await collectUntil(bob, 'match_end');
        const end = messages.at(-1);
        if (end === undefined) throw new Error('missing siege match_end');
        expect(end).toMatchObject({
          mode: 'siege',
          matchId,
          outcome: 'B',
          rating: { status: 'not_applicable' },
        });
        expect(await app.ratings.getMatch(matchId)).toBeNull();
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          siegeBotFillDelayMs: 35,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 12,
        },
      },
    );
  });

  it('starts a full four-human siege immediately when all are ready without waiting for the bot window', async () => {
    await withRealtimeApp(
      async (app) => {
        const guests = await Promise.all([
          app.createGuest(),
          app.createGuest(),
          app.createGuest(),
          app.createGuest(),
        ]);
        const clients: WsTestClient[] = [];
        let roomId = '';
        for (let index = 0; index < 4; index += 1) {
          const guest = guests[index];
          if (guest === undefined) throw new Error('missing guest');
          const { client } = await app.connectGuest(guest, SIEGE_TOUCH);
          clients.push(client);
          client.sendJson(
            index === 0 ? { type: 'join', ...SIEGE_TOUCH } : { type: 'join', roomId, ...SIEGE_TOUCH },
          );
          for (let memberIndex = 0; memberIndex <= index; memberIndex += 1) {
            const member = clients[memberIndex];
            if (member === undefined) throw new Error('missing client');
            const state = await member.nextType('room_state');
            if (memberIndex === 0) roomId = stringField(state, 'roomId');
          }
        }
        for (const client of clients) await client.nextType('match_ready');
        for (const client of clients) client.sendJson({ type: 'set_ready', ready: true });
        const starts = await Promise.all(clients.map((client) => client.nextType('match_start', 500)));
        for (const start of starts) {
          expect(start).toEqual(starts[0]);
          expect(start.tickRate).toBe(180);
          expect(start.seats).toEqual(guests.map((guest, seat) => ({ playerId: guest.playerId, seat })));
        }
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          siegeBotFillDelayMs: 5000,
          matchModifiers: { seconds: 1 },
        },
      },
    );
  });

  it('rejects malformed/stale/rate-limited input with typed non-fatal errors without affecting other players', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob } = await startTwoPlayerDuel(app, guestA, guestB);

        alice.sendJson({ type: 'input', seq: 1, input: { move: 1 }, seat: 0 });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'invalid_input' });
        alice.sendJson({ type: 'ping' });
        expect(await alice.nextType('pong')).toEqual({ type: 'pong' });

        alice.sendJson({ type: 'input', seq: 1, input: { move: 2 } });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'invalid_input' });
        alice.sendJson({ type: 'input', seq: 1, input: { aimX: 100_000_000 } });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'invalid_input' });
        alice.sendJson({ type: 'input', seq: 1, input: { fire: 'yes' } });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'invalid_input' });
        alice.sendJson({ type: 'input', seq: 1, input: { move: 1 }, extra: true });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'invalid_input' });

        alice.sendJson({ type: 'input', seq: 5, input: { move: 1 } });
        bob.sendJson({ type: 'input', seq: 5, input: { move: -1 } });
        alice.sendJson({ type: 'ping' });
        bob.sendJson({ type: 'ping' });
        await alice.nextType('pong');
        await bob.nextType('pong');
        await app.advanceMatches(70);
        const snapshot = await alice.nextType('snapshot');
        const fighters = fightersOf(snapshot);
        expect(Number(fighters[0]?.vx)).toBeGreaterThan(0);
        expect(Number(fighters[1]?.vx)).toBeLessThan(0);

        alice.sendJson({ type: 'input', seq: 5, input: { move: -1 } });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'stale_input_seq' });
        alice.sendJson({ type: 'input', seq: 4, input: { move: -1 } });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'stale_input_seq' });
        alice.sendJson({ type: 'input', seq: 6, input: { move: 0.5 } });

        for (let seq = 100; seq < 165; seq += 1) {
          alice.sendJson({ type: 'input', seq, input: { move: 0.5 } });
        }
        expect(
          await alice.next((message) => message.type === 'error' && message.code === 'rate_limited', 1500),
        ).toEqual({ type: 'error', code: 'rate_limited' });
        alice.sendJson({ type: 'ping' });
        expect(await alice.nextType('pong')).toEqual({ type: 'pong' });
        expect(alice.closed).toBe(false);
        expect(bob.closed).toBe(false);
        await bob.expectNoType('error', 30);
        bob.sendJson({ type: 'ping' });
        expect(await bob.nextType('pong')).toEqual({ type: 'pong' });
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
        },
      },
    );
  });

  it('ticks and finishes a duel from the real-time scheduler, cleaning timers after match_end', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, matchId } = await startTwoPlayerDuel(app, guestA, guestB);

        const aliceMessages = await collectUntil(alice, 'match_end', 5000);
        const bobMessages = await collectUntil(bob, 'match_end', 5000);
        expect(aliceMessages).toEqual(bobMessages);
        const snapshots = aliceMessages.filter((message) => message.type === 'snapshot');
        expect(snapshots.length).toBeGreaterThanOrEqual(10);
        for (let index = 1; index < snapshots.length; index += 1) {
          const previous = snapshots[index - 1];
          const current = snapshots[index];
          expect(Number(current?.seq)).toBeGreaterThan(Number(previous?.seq));
          expect(Number(current?.tick)).toBeGreaterThan(Number(previous?.tick));
        }
        const end = aliceMessages.at(-1);
        expect(end).toMatchObject({
          type: 'match_end',
          matchId,
          outcome: 'draw',
          reason: 'completed',
          rating: { status: 'applied' },
        });
        expect((await app.ratings.getMatch(matchId))?.outcome).toBe('draw');
        await alice.expectNoType('match_end', 60);
        alice.sendJson({ type: 'ping' });
        expect(await alice.nextType('pong')).toEqual({ type: 'pong' });
      },
      {
        gateway: {
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
          matchLoopIntervalMs: 5,
        },
      },
    );
  });

  it('forfeits an active duel on explicit leave to the remaining player with one rating update', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, roomId, matchId } = await startTwoPlayerDuel(app, guestA, guestB);

        bob.sendJson({ type: 'leave' });
        expect(await bob.nextType('room_left')).toEqual({ type: 'room_left', roomId });
        const end = await alice.nextType('match_end');
        expect(end).toMatchObject({
          type: 'match_end',
          roomId,
          matchId,
          mode: 'duel',
          reason: 'forfeit',
          outcome: 'A',
          winnerPlayerIds: [guestA.playerId],
          rating: {
            status: 'applied',
            deltas: [
              { playerId: guestA.playerId, ratingBefore: 1000, ratingAfter: 1016, delta: 16 },
              { playerId: guestB.playerId, ratingBefore: 1000, ratingAfter: 984, delta: -16 },
            ],
          },
        });
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1016, matchesPlayed: 1 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 984, matchesPlayed: 1 });
        expect(await app.ratings.getMatch(matchId)).toMatchObject({
          outcome: 'A',
          ratingApplied: true,
        });
        await bob.expectNoType('match_end', 20);
        await bob.expectNoType('snapshot', 10);
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
        },
      },
    );
  });

  it('aborts an active siege without rating when a human leaves', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const guestC = await app.createGuest();
        const { client: alice } = await app.connectGuest(guestA, SIEGE_TOUCH);
        const { client: bob } = await app.connectGuest(guestB, SIEGE_TOUCH);
        const { client: carol } = await app.connectGuest(guestC, SIEGE_TOUCH);
        alice.sendJson({ type: 'join', ...SIEGE_TOUCH });
        const roomId = stringField(await alice.nextType('room_state'), 'roomId');
        bob.sendJson({ type: 'join', roomId, ...SIEGE_TOUCH });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        alice.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        bob.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        await alice.nextType('match_start', 500);
        const start = await bob.nextType('match_start', 500);
        const matchId = stringField(start, 'matchId');
        await app.advanceMatches(70);
        await alice.nextType('snapshot');
        await bob.nextType('snapshot');

        alice.sendJson({ type: 'leave' });
        expect(await alice.nextType('room_left')).toEqual({ type: 'room_left', roomId });
        expect(await bob.nextType('match_aborted')).toEqual({
          type: 'match_aborted',
          roomId,
          reason: 'participant_left',
        });
        await alice.expectNoType('match_end', 20);
        await bob.expectNoType('match_end', 10);
        expect(await app.ratings.getMatch(matchId)).toBeNull();
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });

        carol.sendJson({ type: 'join', roomId, ...SIEGE_TOUCH });
        expect(await carol.nextType('error')).toEqual({ type: 'error', code: 'room_not_found' });
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          siegeBotFillDelayMs: 30,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
        },
      },
    );
  });
});

async function rejectedUpgradeStatus(wsUrl: string, options: ClientOptions): Promise<number> {
  const socket = new WebSocket(wsUrl, options);
  socket.on('error', () => {
    // Expected for a rejected handshake; the HTTP status is observed below.
  });
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('timed out waiting for rejected upgrade'));
    }, 2000);
    socket.once('unexpected-response', (_request, response) => {
      clearTimeout(timer);
      const status = response.statusCode ?? 0;
      response.resume();
      resolve(status);
    });
    socket.once('open', () => {
      clearTimeout(timer);
      socket.terminate();
      reject(new Error('upgrade unexpectedly opened'));
    });
  });
}

describe('WebSocket gateway: Origin allowlist', () => {
  const originAllowlist = ['http://127.0.0.1:4173', 'https://game.example.test'];

  it('accepts exact allowed Origin values, Origin via headers, and no-Origin clients', async () => {
    await withRealtimeApp(
      async (app) => {
        const viaOrigin = await app.createGuest();
        const first = await app.connectGuest(viaOrigin, DUEL_KEYBOARD, {
          origin: 'http://127.0.0.1:4173',
        });
        first.client.sendJson({ type: 'ping' });
        expect(await first.client.nextType('pong')).toEqual({ type: 'pong' });

        const viaHeaders = await app.createGuest();
        const second = await app.connectGuest(viaHeaders, DUEL_KEYBOARD, {
          headers: { Origin: 'https://game.example.test' },
        });
        second.client.sendJson({ type: 'ping' });
        expect(await second.client.nextType('pong')).toEqual({ type: 'pong' });

        const noOrigin = await app.createGuest();
        const third = await app.connectGuest(noOrigin, DUEL_KEYBOARD);
        third.client.sendJson({ type: 'ping' });
        expect(await third.client.nextType('pong')).toEqual({ type: 'pong' });
      },
      { gateway: { allowedOrigins: originAllowlist } },
    );
  });

  it('rejects disallowed Origin on upgrade with HTTP 403 before auth and does not consume the ticket', async () => {
    await withRealtimeApp(
      async (app) => {
        const guest = await app.createGuest();
        const ticket = await app.issueTicket(guest.token, DUEL_KEYBOARD);

        expect(await rejectedUpgradeStatus(app.wsUrl, { origin: 'https://evil.example.test' })).toBe(403);
        expect(
          await rejectedUpgradeStatus(app.wsUrl, { headers: { Origin: 'https://evil.example.test' } }),
        ).toBe(403);
        expect(await rejectedUpgradeStatus(app.wsUrl, { origin: 'http://localhost:4173' })).toBe(403);
        expect(await rejectedUpgradeStatus(app.wsUrl, { origin: 'http://127.0.0.1:4173.evil.test' })).toBe(
          403,
        );
        // The rejected attempt never opened a WebSocket, so the ticket is still unredeemed.
        const client = await app.connect();
        client.sendJson({ type: 'auth', ticket });
        expect((await client.nextType('welcome')).playerId).toBe(guest.playerId);
      },
      { gateway: { allowedOrigins: originAllowlist } },
    );
  });

  it('keeps legacy behavior when allowedOrigins is omitted, and rejects every Origin when given an empty list', async () => {
    await withRealtimeApp(async (app) => {
      const guest = await app.createGuest();
      const legacy = await app.connectGuest(guest, DUEL_KEYBOARD, {
        origin: 'https://any.example.test',
      });
      legacy.client.sendJson({ type: 'ping' });
      expect(await legacy.client.nextType('pong')).toEqual({ type: 'pong' });
    });

    await withRealtimeApp(
      async (app) => {
        const guest = await app.createGuest();
        const ticket = await app.issueTicket(guest.token, DUEL_KEYBOARD);
        expect(await rejectedUpgradeStatus(app.wsUrl, { origin: 'http://127.0.0.1:4173' })).toBe(403);
        const noOrigin = await app.connect();
        noOrigin.sendJson({ type: 'auth', ticket });
        expect((await noOrigin.nextType('welcome')).playerId).toBe(guest.playerId);
      },
      { gateway: { allowedOrigins: [] } },
    );
  });
});

async function postResumeTicket(
  app: RealtimeTestApp,
  sessionToken: string,
): Promise<{ readonly status: number; readonly body: JsonObject }> {
  const response = await fetch(`${app.baseUrl}/matches/resume-tickets`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  return { status: response.status, body: asRecord(await readJson(response)) };
}

async function openResumeSocket(
  app: RealtimeTestApp,
  ticket: string,
): Promise<{ readonly client: WsTestClient; readonly resumed: JsonObject }> {
  const client = await app.connect();
  client.sendJson({ type: 'auth', ticket });
  const resumed = await client.nextType('match_resumed');
  return { client, resumed };
}

describe('WebSocket gateway: reconnect grace and resume', () => {
  it('uses a 10 second reconnect grace by default', () => {
    expect(DEFAULT_RECONNECT_GRACE_MS).toBe(10_000);
  });

  it('keeps a duel alive across disconnect, resumes the same seat with match_resumed, resets seq to 1 and rates once', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, roomId, matchId } = await startTwoPlayerDuel(app, guestA, guestB);

        alice.sendJson({ type: 'input', seq: 5, input: { move: 1, fire: true, aimX: 1000, aimY: 500 } });
        alice.sendJson({ type: 'ping' });
        await alice.nextType('pong');
        await app.advanceMatches(70);
        const beforeDisconnect = await bob.nextType('snapshot');
        await alice.nextType('snapshot');
        expect(beforeDisconnect.tick).toBe(12);

        const beforeDisconnectAt = Date.now();
        alice.terminate();
        const disconnected = await bob.nextType('participant_disconnected', 1500);
        expect(disconnected).toMatchObject({
          type: 'participant_disconnected',
          playerId: guestA.playerId,
          seat: 0,
          graceMs: 500,
        });
        const deadline = disconnected.reconnectDeadlineMs;
        if (typeof deadline !== 'number') throw new Error('expected numeric reconnectDeadlineMs');
        expect(deadline).toBeGreaterThanOrEqual(beforeDisconnectAt + 450);
        expect(deadline).toBeLessThanOrEqual(Date.now() + 550);
        await bob.expectNoType('match_end', 30);
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getMatch(matchId)).toBeNull();

        // The authoritative match keeps ticking during grace while the seat gets neutral input.
        await app.advanceMatches(70);
        const duringGrace = await bob.nextType('snapshot');
        expect(Number(duringGrace.tick)).toBeGreaterThanOrEqual(24);
        await bob.expectNoType('match_end', 20);
        expect(await app.ratings.getMatch(matchId)).toBeNull();

        const issued = await postResumeTicket(app, guestA.token);
        expect(issued.status).toBe(201);
        expect(issued.body).toMatchObject({ matchId, seat: 0 });
        const ticket = stringField(issued.body, 'ticket');

        const { client: resumedClient, resumed } = await openResumeSocket(app, ticket);
        expect(resumed).toMatchObject({
          type: 'match_resumed',
          protocolVersion: 1,
          matchId,
          roomId,
          mode: 'duel',
          seat: 0,
          rulesetVersion: '1',
          inputClass: 'keyboard_mouse',
          tickRate: 180,
          seats: [
            { playerId: guestA.playerId, seat: 0 },
            { playerId: guestB.playerId, seat: 1 },
          ],
          reconnected: true,
          nextSeq: 1,
        });
        expect(JSON.stringify(resumed)).not.toContain(ticket);
        expect(JSON.stringify(resumed)).not.toContain(guestA.token);
        expect(resumed).not.toHaveProperty('seed');
        expect(resumed).not.toHaveProperty('ticket');
        const resumedSnapshot = asRecord(resumed.snapshot);
        expect(resumedSnapshot.finished).toBe(false);
        expect(Number(resumedSnapshot.tick)).toBeGreaterThanOrEqual(24);
        expect(resumedSnapshot.fighters).toHaveLength(2);
        expect(JSON.parse(JSON.stringify(resumed.snapshot)) as unknown).toEqual(resumed.snapshot);
        expect(await bob.nextType('participant_reconnected')).toEqual({
          type: 'participant_reconnected',
          playerId: guestA.playerId,
          seat: 0,
        });
        await bob.expectNoType('match_end', 20);

        // A new socket starts again at seq=1 even though the old socket had reached seq=5.
        resumedClient.sendJson({ type: 'input', seq: 1, input: { move: -1 } });
        resumedClient.sendJson({ type: 'ping' });
        expect(await resumedClient.nextType('pong')).toEqual({ type: 'pong' });
        await resumedClient.expectNoType('error', 20);
        resumedClient.sendJson({ type: 'input', seq: 1, input: { move: 1 } });
        expect(await resumedClient.nextType('error')).toEqual({
          type: 'error',
          code: 'stale_input_seq',
        });
        resumedClient.sendJson({ type: 'input', seq: 2, input: { move: 0 } });
        resumedClient.sendJson({ type: 'ping' });
        expect(await resumedClient.nextType('pong')).toEqual({ type: 'pong' });
        await resumedClient.expectNoType('error', 20);

        await app.advanceMatches(70);
        const afterResume = await resumedClient.nextType('snapshot');
        await bob.nextType('snapshot');
        expect(Number(afterResume.tick)).toBeGreaterThanOrEqual(36);

        await app.advanceMatches(1000);
        const aliceMessages = await collectUntil(resumedClient, 'match_end');
        const bobMessages = await collectUntil(bob, 'match_end');
        const end = aliceMessages.at(-1);
        if (end === undefined) throw new Error('missing reconciled match_end');
        expect(end).toMatchObject({
          type: 'match_end',
          protocolVersion: 1,
          matchId,
          roomId,
          mode: 'duel',
          reason: 'completed',
          outcome: 'draw',
          rating: { status: 'applied' },
        });
        expect(bobMessages.at(-1)).toEqual(end);
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        const record = await app.ratings.getMatch(matchId);
        expect(record).toMatchObject({ outcome: 'draw', ratingApplied: false });
        expect(await app.ratings.getMatch(matchId)).toEqual(record);

        await app.advanceMatches(100);
        await resumedClient.expectNoType('match_end', 30);
        expect((await postResumeTicket(app, guestA.token)).status).toBe(404);
        expect((await postResumeTicket(app, guestB.token)).status).toBe(404);
        // The resumed socket is authenticated for the match only, not as a lobby ticket.
        resumedClient.sendJson({ type: 'join', ...DUEL_KEYBOARD });
        expect(await resumedClient.nextType('error')).toEqual({
          type: 'error',
          code: 'ticket_scope_mismatch',
        });
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
          reconnectGraceMs: 500,
        },
      },
    );
  });

  it('forfeits to the remaining duel player and rates once when the reconnect deadline expires', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, matchId } = await startTwoPlayerDuel(app, guestA, guestB);
        const issued = await postResumeTicket(app, guestA.token);
        expect(issued.status).toBe(201);
        const unusedResumeTicket = stringField(issued.body, 'ticket');

        alice.terminate();
        const disconnected = await bob.nextType('participant_disconnected', 1500);
        expect(disconnected).toMatchObject({
          type: 'participant_disconnected',
          playerId: guestA.playerId,
          seat: 0,
          graceMs: 60,
        });
        await bob.expectNoType('match_end', 20);

        const end = await bob.nextType('match_end', 2000);
        expect(end).toMatchObject({
          type: 'match_end',
          matchId,
          mode: 'duel',
          reason: 'forfeit',
          outcome: 'B',
          winnerPlayerIds: [guestB.playerId],
          rating: { status: 'applied' },
        });
        expect(asRecord(end.rating)).toMatchObject({
          deltas: [
            { playerId: guestA.playerId, ratingBefore: 1000, ratingAfter: 984, delta: -16 },
            { playerId: guestB.playerId, ratingBefore: 1000, ratingAfter: 1016, delta: 16 },
          ],
        });
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 984, matchesPlayed: 1 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1016, matchesPlayed: 1 });
        expect(await app.ratings.getMatch(matchId)).toMatchObject({
          outcome: 'B',
          ratingApplied: true,
        });
        await bob.expectNoType('match_end', 20);
        await app.advanceMatches(100);
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1016, matchesPlayed: 1 });

        // A resume ticket issued before expiry is spent, then rejected as an auth failure.
        expect((await postResumeTicket(app, guestA.token)).status).toBe(404);
        const lateSocket = await app.connect();
        lateSocket.sendJson({ type: 'auth', ticket: unusedResumeTicket });
        expect(await lateSocket.nextType('error')).toEqual({ type: 'error', code: 'auth_failed' });
        expect((await lateSocket.waitClose(1000)).code).toBe(1008);
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
          reconnectGraceMs: 60,
        },
      },
    );
  });

  it('annuls a duel without rating when both seats stay disconnected beyond grace', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, matchId } = await startTwoPlayerDuel(app, guestA, guestB);
        alice.terminate();
        expect(await bob.nextType('participant_disconnected', 1500)).toMatchObject({
          type: 'participant_disconnected',
          playerId: guestA.playerId,
          seat: 0,
        });
        bob.terminate();
        await new Promise((resolve) => setTimeout(resolve, 150));

        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getMatch(matchId)).toBeNull();
        expect((await postResumeTicket(app, guestA.token)).status).toBe(404);
        expect((await postResumeTicket(app, guestB.token)).status).toBe(404);
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
          reconnectGraceMs: 60,
        },
      },
    );
  });

  it('continues a two-seat-disconnected duel when one player returns, then forfeits the absent seat on expiry', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, matchId } = await startTwoPlayerDuel(app, guestA, guestB);
        alice.terminate();
        bob.terminate();
        await new Promise((resolve) => setTimeout(resolve, 30));

        const issued = await postResumeTicket(app, guestA.token);
        expect(issued.status).toBe(201);
        const { client: resumedA } = await openResumeSocket(app, stringField(issued.body, 'ticket'));
        const end = await resumedA.nextType('match_end', 2000);
        expect(end).toMatchObject({
          type: 'match_end',
          matchId,
          reason: 'forfeit',
          outcome: 'A',
          winnerPlayerIds: [guestA.playerId],
          rating: { status: 'applied' },
        });
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1016, matchesPlayed: 1 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 984, matchesPlayed: 1 });
        expect(await app.ratings.getMatch(matchId)).toMatchObject({ outcome: 'A', ratingApplied: true });
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
          reconnectGraceMs: 300,
        },
      },
    );
  });

  it('keeps a siege seat in neutral grace, resumes it before the deadline and finishes without rating', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { client: alice } = await app.connectGuest(guestA, SIEGE_TOUCH);
        const { client: bob } = await app.connectGuest(guestB, SIEGE_TOUCH);
        alice.sendJson({ type: 'join', ...SIEGE_TOUCH });
        const roomId = stringField(await alice.nextType('room_state'), 'roomId');
        bob.sendJson({ type: 'join', roomId, ...SIEGE_TOUCH });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        alice.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        bob.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        const aliceStart = await alice.nextType('match_start', 500);
        await bob.nextType('match_start', 500);
        const matchId = stringField(aliceStart, 'matchId');

        alice.sendJson({ type: 'input', seq: 7, input: { move: 1 } });
        alice.sendJson({ type: 'ping' });
        await alice.nextType('pong');
        await app.advanceMatches(70);
        await alice.nextType('snapshot');
        await bob.nextType('snapshot');

        alice.terminate();
        expect(await bob.nextType('participant_disconnected', 1500)).toMatchObject({
          type: 'participant_disconnected',
          playerId: guestA.playerId,
          seat: 0,
          graceMs: 500,
        });
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        await bob.expectNoType('match_aborted', 25);
        await app.advanceMatches(70);
        const duringGrace = await bob.nextType('snapshot');
        expect(Number(duringGrace.tick)).toBeGreaterThanOrEqual(24);

        const issued = await postResumeTicket(app, guestA.token);
        expect(issued.status).toBe(201);
        expect(issued.body).toMatchObject({ matchId, seat: 0 });
        const { client: resumedA, resumed } = await openResumeSocket(app, stringField(issued.body, 'ticket'));
        expect(resumed).toMatchObject({
          type: 'match_resumed',
          protocolVersion: 1,
          matchId,
          roomId,
          mode: 'siege',
          seat: 0,
          rulesetVersion: '1',
          inputClass: 'touch',
          tickRate: 180,
          seats: [
            { playerId: guestA.playerId, seat: 0 },
            { playerId: guestB.playerId, seat: 1 },
          ],
          reconnected: true,
          nextSeq: 1,
        });
        expect(asRecord(resumed.snapshot).finished).toBe(false);
        expect(await bob.nextType('participant_reconnected')).toEqual({
          type: 'participant_reconnected',
          playerId: guestA.playerId,
          seat: 0,
        });
        resumedA.sendJson({ type: 'input', seq: 1, input: { move: -1 } });
        resumedA.sendJson({ type: 'ping' });
        expect(await resumedA.nextType('pong')).toEqual({ type: 'pong' });
        await resumedA.expectNoType('error', 20);
        await bob.expectNoType('match_aborted', 20);

        await app.advanceMatches(1100);
        const messages = await collectUntil(resumedA, 'match_end');
        const end = messages.at(-1);
        if (end === undefined) throw new Error('missing siege match_end');
        expect(end).toMatchObject({
          type: 'match_end',
          matchId,
          mode: 'siege',
          reason: 'completed',
          outcome: 'B',
          rating: { status: 'not_applicable' },
        });
        expect(asRecord(end.rating)).not.toHaveProperty('deltas');
        expect(await app.ratings.getMatch(matchId)).toBeNull();
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 11,
          siegeBotFillDelayMs: 25,
          reconnectGraceMs: 500,
        },
      },
    );
  });

  it('aborts a siege without rating when a disconnected seat misses its grace deadline', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { client: alice } = await app.connectGuest(guestA, SIEGE_TOUCH);
        const { client: bob } = await app.connectGuest(guestB, SIEGE_TOUCH);
        alice.sendJson({ type: 'join', ...SIEGE_TOUCH });
        const roomId = stringField(await alice.nextType('room_state'), 'roomId');
        bob.sendJson({ type: 'join', roomId, ...SIEGE_TOUCH });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        alice.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        bob.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        const start = await bob.nextType('match_start', 500);
        await alice.nextType('match_start', 500);
        const matchId = stringField(start, 'matchId');

        alice.terminate();
        expect(await bob.nextType('participant_disconnected', 1500)).toMatchObject({
          type: 'participant_disconnected',
          playerId: guestA.playerId,
          seat: 0,
          graceMs: 60,
        });
        expect(await bob.nextType('match_aborted', 2000)).toEqual({
          type: 'match_aborted',
          roomId,
          reason: 'participant_left',
        });
        await bob.expectNoType('match_end', 30);
        expect(await app.ratings.getMatch(matchId)).toBeNull();
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect((await postResumeTicket(app, guestA.token)).status).toBe(404);
        expect((await postResumeTicket(app, guestB.token)).status).toBe(404);
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 11,
          siegeBotFillDelayMs: 25,
          reconnectGraceMs: 60,
        },
      },
    );
  });

  it('rejects replay, unknown, expired and post-match resume tickets; replaces a live socket and keeps resume auth out of the lobby', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, matchId } = await startTwoPlayerDuel(app, guestA, guestB);

        const firstIssued = await postResumeTicket(app, guestA.token);
        expect(firstIssued.status).toBe(201);
        const firstTicket = stringField(firstIssued.body, 'ticket');
        const { client: replacement } = await openResumeSocket(app, firstTicket);
        expect((await alice.waitClose(1000)).code).toBe(4001);
        await bob.nextType('participant_reconnected');
        replacement.sendJson({ type: 'ping' });
        expect(await replacement.nextType('pong')).toEqual({ type: 'pong' });

        const replaySocket = await app.connect();
        replaySocket.sendJson({ type: 'auth', ticket: firstTicket });
        expect(await replaySocket.nextType('error')).toEqual({ type: 'error', code: 'auth_failed' });
        expect((await replaySocket.waitClose(1000)).code).toBe(1008);

        const unknownSocket = await app.connect();
        unknownSocket.sendJson({ type: 'auth', ticket: generateOpaqueToken() });
        expect(await unknownSocket.nextType('error')).toEqual({ type: 'error', code: 'auth_failed' });
        expect((await unknownSocket.waitClose(1000)).code).toBe(1008);

        const expiring = await postResumeTicket(app, guestA.token);
        expect(expiring.status).toBe(201);
        const expiredTicket = stringField(expiring.body, 'ticket');
        app.advance(31);
        const expiredSocket = await app.connect();
        expiredSocket.sendJson({ type: 'auth', ticket: expiredTicket });
        expect(await expiredSocket.nextType('error')).toEqual({ type: 'error', code: 'auth_failed' });
        expect((await expiredSocket.waitClose(1000)).code).toBe(1008);

        const lateIssued = await postResumeTicket(app, guestA.token);
        expect(lateIssued.status).toBe(201);
        const lateTicket = stringField(lateIssued.body, 'ticket');
        await app.advanceMatches(1000);
        const end = await replacement.nextType('match_end', 2000);
        expect(end).toMatchObject({
          type: 'match_end',
          matchId,
          outcome: 'draw',
          rating: { status: 'applied' },
        });
        await collectUntil(bob, 'match_end');

        expect((await postResumeTicket(app, guestA.token)).status).toBe(404);
        const postMatchSocket = await app.connect();
        postMatchSocket.sendJson({ type: 'auth', ticket: lateTicket });
        expect(await postMatchSocket.nextType('error')).toEqual({ type: 'error', code: 'auth_failed' });
        expect((await postMatchSocket.waitClose(1000)).code).toBe(1008);

        replacement.sendJson({ type: 'join', ...DUEL_KEYBOARD });
        expect(await replacement.nextType('error')).toEqual({
          type: 'error',
          code: 'ticket_scope_mismatch',
        });
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
          reconnectGraceMs: 500,
        },
      },
    );
  });

  it('clears pending reconnect grace timers on gateway close without awarding a forfeit', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, matchId } = await startTwoPlayerDuel(app, guestA, guestB);
        alice.terminate();
        expect(await bob.nextType('participant_disconnected', 1500)).toMatchObject({
          type: 'participant_disconnected',
          playerId: guestA.playerId,
          seat: 0,
          graceMs: 60,
        });
        await app.gateway.close();
        await new Promise((resolve) => setTimeout(resolve, 140));
        expect(await app.ratings.getPlayer(guestA.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getPlayer(guestB.playerId)).toEqual({ rating: 1000, matchesPlayed: 0 });
        expect(await app.ratings.getMatch(matchId)).toBeNull();
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 1 },
          seedFactory: () => 7,
          reconnectGraceMs: 60,
        },
      },
    );
  });
});

const isSnapshotLike = (message: JsonObject): boolean =>
  message.type === 'snapshot' || message.type === 'snapshot_delta';

async function enableSnapshotDelta(client: WsTestClient): Promise<void> {
  client.sendJson({ type: 'enable_snapshot_delta' });
  client.sendJson({ type: 'ping' });
  expect(await client.nextType('pong')).toEqual({ type: 'pong' });
}

describe('WebSocket gateway: opt-in compact snapshot deltas', () => {
  it('serves deltas with periodic keyframes to an opted-in duel client while a legacy client gets full snapshots', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, roomId, matchId } = await startTwoPlayerDuel(app, guestA, guestB);
        await enableSnapshotDelta(alice);

        await app.advanceMatches(3000);
        const aliceMessages = await collectUntil(alice, 'match_end', 6000);
        const bobMessages = await collectUntil(bob, 'match_end', 6000);
        const aliceSnapshots = aliceMessages.filter(isSnapshotLike);
        const bobSnapshots = bobMessages.filter((message) => message.type === 'snapshot');
        expect(aliceSnapshots).toHaveLength(45);
        expect(bobSnapshots).toHaveLength(45);
        expect(aliceSnapshots.map((message) => message.seq)).toEqual(
          bobSnapshots.map((message) => message.seq),
        );

        let reconstructed: KernelSnapshot | null = null;
        const keyframeSeqs: number[] = [];
        const deltaSeqs: number[] = [];
        for (let index = 0; index < aliceSnapshots.length; index += 1) {
          const message = aliceSnapshots[index];
          const reference = bobSnapshots[index];
          if (message === undefined || reference === undefined) throw new Error('missing snapshot pair');
          expect(message).toMatchObject({
            protocolVersion: 1,
            roomId,
            matchId,
            seq: reference.seq,
            tick: reference.tick,
            serverTimeMs: reference.serverTimeMs,
          });
          if (message.type === 'snapshot') {
            keyframeSeqs.push(Number(message.seq));
            reconstructed = message.snapshot as KernelSnapshot;
          } else {
            deltaSeqs.push(Number(message.seq));
            if (reconstructed === null) throw new Error('delta before first keyframe');
            expect(message.baseSeq).toBe(Number(message.seq) - 1);
            const applied = applySnapshotDelta(reconstructed, message.patch as SnapshotDelta);
            expect(applied).not.toBeNull();
            reconstructed = applied;
          }
          expect(reconstructed).toEqual(reference.snapshot);
        }
        expect(keyframeSeqs).toEqual([1, 16, 31]);
        expect(deltaSeqs).toContain(2);
        expect(deltaSeqs).toContain(30);
        expect(deltaSeqs).toContain(45);
        expect(deltaSeqs).not.toContain(1);
        const aliceEnd = aliceMessages.at(-1);
        const bobEnd = bobMessages.at(-1);
        if (aliceEnd === undefined || bobEnd === undefined) throw new Error('missing match_end');
        expect(aliceEnd).toEqual(bobEnd);
        expect(aliceEnd).toMatchObject({
          type: 'match_end',
          outcome: 'draw',
          rating: { status: 'applied' },
        });
        expect(aliceEnd.finalSnapshot).toEqual(reconstructed);
        expect(await app.ratings.getMatch(matchId)).not.toBeNull();
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 3 },
          seedFactory: () => 7,
          snapshotDelta: true,
        },
      },
    );
  });

  it('advertises capability, starts per-connection opt-in with a full baseline and handles late opt-in', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { client: alice, welcome: aliceWelcome } = await app.connectGuest(guestA, DUEL_KEYBOARD);
        const { client: bob, welcome: bobWelcome } = await app.connectGuest(guestB, DUEL_KEYBOARD);
        expect(aliceWelcome).toMatchObject({ type: 'welcome', snapshotDelta: true });
        expect(bobWelcome).toMatchObject({ type: 'welcome', snapshotDelta: true });
        alice.sendJson({ type: 'join', ...DUEL_KEYBOARD });
        const roomId = stringField(await alice.nextType('room_state'), 'roomId');
        bob.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        await alice.nextType('match_ready');
        await bob.nextType('match_ready');
        alice.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        bob.sendJson({ type: 'set_ready', ready: true });
        await alice.nextType('room_state');
        await bob.nextType('room_state');
        await alice.nextType('match_start');
        await bob.nextType('match_start');

        // Only Alice opted in; Bob still receives full snapshots.
        await enableSnapshotDelta(alice);
        await app.advanceMatches(70);
        const a1 = await alice.next((message) => message.seq === 1 && isSnapshotLike(message));
        const b1 = await bob.next((message) => message.seq === 1 && isSnapshotLike(message));
        expect(a1.type).toBe('snapshot');
        expect(b1.type).toBe('snapshot');
        expect(a1.snapshot).toEqual(b1.snapshot);

        await app.advanceMatches(70);
        const a2 = await alice.next((message) => message.seq === 2 && isSnapshotLike(message));
        const b2 = await bob.next((message) => message.seq === 2 && isSnapshotLike(message));
        expect(a2).toMatchObject({ type: 'snapshot_delta', baseSeq: 1 });
        expect(b2.type).toBe('snapshot');
        const afterSeq2 = applySnapshotDelta(b1.snapshot as KernelSnapshot, a2.patch as SnapshotDelta);
        expect(afterSeq2).toEqual(b2.snapshot);

        // Bob opts in late: his next frame must be a fresh full baseline, not a delta.
        await enableSnapshotDelta(bob);
        await app.advanceMatches(70);
        const a3 = await alice.next((message) => message.seq === 3 && isSnapshotLike(message));
        const b3 = await bob.next((message) => message.seq === 3 && isSnapshotLike(message));
        expect(a3).toMatchObject({ type: 'snapshot_delta', baseSeq: 2 });
        expect(b3.type).toBe('snapshot');
        if (afterSeq2 === null || b3.snapshot === undefined) throw new Error('missing seq3 data');
        expect(applySnapshotDelta(afterSeq2, a3.patch as SnapshotDelta)).toEqual(b3.snapshot);

        await app.advanceMatches(70);
        const a4 = await alice.next((message) => message.seq === 4 && isSnapshotLike(message));
        const b4 = await bob.next((message) => message.seq === 4 && isSnapshotLike(message));
        expect(a4).toMatchObject({ type: 'snapshot_delta', baseSeq: 3, seq: 4 });
        expect(b4).toMatchObject({ type: 'snapshot_delta', baseSeq: 3, seq: 4 });
        const afterSeq3 = applySnapshotDelta(afterSeq2, a3.patch as SnapshotDelta);
        if (afterSeq3 === null) throw new Error('seq3 reconstruction failed');
        const aliceSeq4 = applySnapshotDelta(afterSeq3, a4.patch as SnapshotDelta);
        const bobSeq4 = applySnapshotDelta(b3.snapshot as KernelSnapshot, b4.patch as SnapshotDelta);
        expect(aliceSeq4).toEqual(bobSeq4);
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 3 },
          seedFactory: () => 7,
          snapshotDelta: true,
        },
      },
    );
  });

  it('forces a full baseline after resume and resumes deltas on the following snapshot', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, roomId, matchId } = await startTwoPlayerDuel(app, guestA, guestB);
        await enableSnapshotDelta(alice);
        await enableSnapshotDelta(bob);

        await app.advanceMatches(70);
        const a1 = await alice.next((message) => message.seq === 1 && isSnapshotLike(message));
        const b1 = await bob.next((message) => message.seq === 1 && isSnapshotLike(message));
        expect(a1.type).toBe('snapshot');
        expect(b1.type).toBe('snapshot');
        await app.advanceMatches(70);
        const a2 = await alice.next((message) => message.seq === 2 && isSnapshotLike(message));
        const b2 = await bob.next((message) => message.seq === 2 && isSnapshotLike(message));
        expect(a2).toMatchObject({ type: 'snapshot_delta', baseSeq: 1 });
        expect(b2).toMatchObject({ type: 'snapshot_delta', baseSeq: 1 });
        const seq2 = applySnapshotDelta(b1.snapshot as KernelSnapshot, b2.patch as SnapshotDelta);
        if (seq2 === null) throw new Error('seq2 reconstruction failed');

        bob.terminate();
        expect(await alice.nextType('participant_disconnected', 1500)).toMatchObject({
          type: 'participant_disconnected',
          playerId: guestB.playerId,
          seat: 1,
          graceMs: 500,
        });
        await app.advanceMatches(70);
        const a3 = await alice.next((message) => message.seq === 3 && isSnapshotLike(message));
        expect(a3).toMatchObject({ type: 'snapshot_delta', baseSeq: 2 });
        const seq3 = applySnapshotDelta(seq2, a3.patch as SnapshotDelta);
        if (seq3 === null) throw new Error('seq3 reconstruction failed');

        const issued = await postResumeTicket(app, guestB.token);
        expect(issued.status).toBe(201);
        const ticket = stringField(issued.body, 'ticket');
        const { client: resumed, resumed: resumedMessage } = await openResumeSocket(app, ticket);
        expect(resumedMessage).toMatchObject({
          type: 'match_resumed',
          matchId,
          roomId,
          seat: 1,
          snapshotDelta: true,
        });
        await enableSnapshotDelta(resumed);

        await app.advanceMatches(70);
        const a4 = await alice.next((message) => message.seq === 4 && isSnapshotLike(message));
        const b4 = await resumed.next((message) => message.seq === 4 && isSnapshotLike(message));
        expect(a4).toMatchObject({ type: 'snapshot_delta', baseSeq: 3 });
        expect(b4.type).toBe('snapshot');
        expect(b4.baseSeq).toBeUndefined();
        const seq4 = applySnapshotDelta(seq3, a4.patch as SnapshotDelta);
        expect(seq4).toEqual(b4.snapshot);

        await app.advanceMatches(70);
        const a5 = await alice.next((message) => message.seq === 5 && isSnapshotLike(message));
        const b5 = await resumed.next((message) => message.seq === 5 && isSnapshotLike(message));
        expect(a5).toMatchObject({ type: 'snapshot_delta', baseSeq: 4, seq: 5 });
        expect(b5).toEqual(a5);
        if (seq4 === null) throw new Error('seq4 reconstruction failed');
        expect(applySnapshotDelta(seq4, b5.patch as SnapshotDelta)).not.toBeNull();

        await app.advanceMatches(3000);
        const aliceEnd = (await collectUntil(alice, 'match_end', 6000)).at(-1);
        const resumedEnd = (await collectUntil(resumed, 'match_end', 6000)).at(-1);
        expect(resumedEnd).toEqual(aliceEnd);
        expect(aliceEnd).toMatchObject({
          type: 'match_end',
          rating: { status: 'applied' },
        });
        expect(await app.ratings.getMatch(matchId)).not.toBeNull();
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          reconnectGraceMs: 500,
          matchModifiers: { seconds: 3 },
          seedFactory: () => 7,
          snapshotDelta: true,
        },
      },
    );
  });
});

describe('WebSocket gateway: prediction metadata contract', () => {
  it('emits the actual simulation config and ack maps on full and delta snapshots', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, aliceStart, bobStart } = await startTwoPlayerDuel(app, guestA, guestB);
        const expectedSimulation = {
          seed: 0x12345678,
          matchId: 1,
          hero: 0,
          mode: 'duel',
          levelId: 'ridge',
          humans: [{ index: 0 }, { index: 1 }],
          modifiers: { seconds: 3 },
        };
        expect(aliceStart.simulation).toEqual(expectedSimulation);
        expect(bobStart.simulation).toEqual(expectedSimulation);
        expect(aliceStart).not.toHaveProperty('seed');
        await enableSnapshotDelta(alice);

        alice.sendJson({ type: 'input', seq: 1, input: { move: 1 } });
        bob.sendJson({ type: 'input', seq: 1, input: { move: -1 } });
        alice.sendJson({ type: 'ping' });
        bob.sendJson({ type: 'ping' });
        await alice.nextType('pong');
        await bob.nextType('pong');
        await app.advanceMatches(70);
        const a1 = await alice.next((message) => message.seq === 1 && isSnapshotLike(message));
        const b1 = await bob.next((message) => message.seq === 1 && isSnapshotLike(message));
        expect(a1).toMatchObject({ type: 'snapshot', ackedInputSeq: { '0': 1, '1': 1 } });
        expect(b1).toMatchObject({ type: 'snapshot', ackedInputSeq: { '0': 1, '1': 1 } });

        // Repeated/invalid frames produce errors but never advance the ack map.
        alice.sendJson({ type: 'input', seq: 1, input: { move: -1 } });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'stale_input_seq' });
        alice.sendJson({ type: 'input', seq: 2, input: { move: 5 } });
        expect(await alice.nextType('error')).toEqual({ type: 'error', code: 'invalid_input' });
        alice.sendJson({ type: 'ping' });
        await alice.nextType('pong');
        await app.advanceMatches(70);
        const a2 = await alice.next((message) => message.seq === 2 && isSnapshotLike(message));
        const b2 = await bob.next((message) => message.seq === 2 && isSnapshotLike(message));
        expect(a2).toMatchObject({
          type: 'snapshot_delta',
          baseSeq: 1,
          seq: 2,
          ackedInputSeq: { '0': 1, '1': 1 },
        });
        expect(b2).toMatchObject({ type: 'snapshot', seq: 2, ackedInputSeq: { '0': 1, '1': 1 } });
        const seq2 = applySnapshotDelta(b1.snapshot as KernelSnapshot, a2.patch as SnapshotDelta);
        expect(seq2).toEqual(b2.snapshot);

        alice.sendJson({ type: 'input', seq: 2, input: { move: 0.5 } });
        alice.sendJson({ type: 'ping' });
        await alice.nextType('pong');
        await app.advanceMatches(70);
        const a3 = await alice.next((message) => message.seq === 3 && isSnapshotLike(message));
        const b3 = await bob.next((message) => message.seq === 3 && isSnapshotLike(message));
        expect(a3).toMatchObject({
          type: 'snapshot_delta',
          baseSeq: 2,
          seq: 3,
          ackedInputSeq: { '0': 2, '1': 1 },
        });
        expect(b3).toMatchObject({ type: 'snapshot', seq: 3, ackedInputSeq: { '0': 2, '1': 1 } });
        if (seq2 === null) throw new Error('seq2 reconstruction failed');
        expect(applySnapshotDelta(seq2, a3.patch as SnapshotDelta)).toEqual(b3.snapshot);
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          matchModifiers: { seconds: 3 },
          seedFactory: () => 0x12345678,
          snapshotDelta: true,
        },
      },
    );
  });

  it('carries authoritative ack state through resume full baseline and following deltas', async () => {
    await withRealtimeApp(
      async (app) => {
        const guestA = await app.createGuest();
        const guestB = await app.createGuest();
        const { alice, bob, roomId, matchId } = await startTwoPlayerDuel(app, guestA, guestB);
        await enableSnapshotDelta(alice);
        await enableSnapshotDelta(bob);

        alice.sendJson({ type: 'input', seq: 5, input: { move: 1 } });
        bob.sendJson({ type: 'input', seq: 2, input: { move: -1 } });
        alice.sendJson({ type: 'ping' });
        bob.sendJson({ type: 'ping' });
        await alice.nextType('pong');
        await bob.nextType('pong');
        await app.advanceMatches(70);
        const a1 = await alice.next((message) => message.seq === 1 && isSnapshotLike(message));
        const b1 = await bob.next((message) => message.seq === 1 && isSnapshotLike(message));
        expect(a1).toMatchObject({ type: 'snapshot', ackedInputSeq: { '0': 5, '1': 2 } });
        expect(b1).toMatchObject({ type: 'snapshot', ackedInputSeq: { '0': 5, '1': 2 } });

        alice.terminate();
        expect(await bob.nextType('participant_disconnected', 1500)).toMatchObject({
          type: 'participant_disconnected',
          playerId: guestA.playerId,
          seat: 0,
          graceMs: 500,
        });
        await app.advanceMatches(70);
        const b2 = await bob.next((message) => message.seq === 2 && isSnapshotLike(message));
        expect(b2).toMatchObject({
          type: 'snapshot_delta',
          baseSeq: 1,
          seq: 2,
          ackedInputSeq: { '0': 5, '1': 2 },
        });
        const seq2 = applySnapshotDelta(b1.snapshot as KernelSnapshot, b2.patch as SnapshotDelta);
        if (seq2 === null) throw new Error('seq2 reconstruction failed');

        const issued = await postResumeTicket(app, guestA.token);
        expect(issued.status).toBe(201);
        const ticket = stringField(issued.body, 'ticket');
        const { client: resumed, resumed: resumedMessage } = await openResumeSocket(app, ticket);
        expect(resumedMessage).toMatchObject({
          type: 'match_resumed',
          matchId,
          roomId,
          seat: 0,
          nextSeq: 1,
          snapshotDelta: true,
          // Resumed seat 0 was reset to nextSeq=1: absent means no accepted seq yet.
          ackedInputSeq: { '1': 2 },
        });
        expect(resumedMessage.ackedInputSeq).not.toHaveProperty('0');
        await enableSnapshotDelta(resumed);

        // seq=0 is stale after resume and must not alter the ack map.
        resumed.sendJson({ type: 'input', seq: 0, input: { move: 1 } });
        expect(await resumed.nextType('error')).toEqual({ type: 'error', code: 'stale_input_seq' });
        resumed.sendJson({ type: 'ping' });
        await resumed.nextType('pong');
        await app.advanceMatches(70);
        const r3 = await resumed.next((message) => message.seq === 3 && isSnapshotLike(message));
        const b3 = await bob.next((message) => message.seq === 3 && isSnapshotLike(message));
        expect(r3).toMatchObject({
          type: 'snapshot',
          seq: 3,
          ackedInputSeq: { '1': 2 },
        });
        expect(r3.ackedInputSeq).not.toHaveProperty('0');
        expect(b3).toMatchObject({
          type: 'snapshot_delta',
          baseSeq: 2,
          seq: 3,
          ackedInputSeq: { '1': 2 },
        });
        expect(applySnapshotDelta(seq2, b3.patch as SnapshotDelta)).toEqual(r3.snapshot);

        resumed.sendJson({ type: 'input', seq: 1, input: { move: 1 } });
        resumed.sendJson({ type: 'ping' });
        await resumed.nextType('pong');
        await app.advanceMatches(70);
        const r4 = await resumed.next((message) => message.seq === 4 && isSnapshotLike(message));
        const b4 = await bob.next((message) => message.seq === 4 && isSnapshotLike(message));
        expect(r4).toMatchObject({
          type: 'snapshot_delta',
          baseSeq: 3,
          seq: 4,
          ackedInputSeq: { '0': 1, '1': 2 },
        });
        expect(b4).toEqual(r4);
        if (r3.snapshot === undefined) throw new Error('missing resumed snapshot');
        expect(applySnapshotDelta(r3.snapshot as KernelSnapshot, r4.patch as SnapshotDelta)).not.toBeNull();
      },
      {
        gateway: {
          autoAdvanceMatches: false,
          reconnectGraceMs: 500,
          matchModifiers: { seconds: 3 },
          seedFactory: () => 7,
          snapshotDelta: true,
        },
      },
    );
  });
});
