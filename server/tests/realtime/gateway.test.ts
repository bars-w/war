import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';
import type { ClientOptions } from 'ws';

import { AuthService, type IssuedGuestAccount } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { generateOpaqueToken } from '../../src/auth/tokens';
import { createHttpServer } from '../../src/http';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import { createRealtimeGateway, type RealtimeGatewayOptions } from '../../src/realtime/gateway';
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
  Pick<
    RealtimeGatewayOptions,
    'authTimeoutMs' | 'heartbeatIntervalMs' | 'maxFrameBytes' | 'maxRooms' | 'maxConnections'
  >
>;

interface RealtimeTestApp {
  readonly baseUrl: string;
  readonly wsUrl: string;
  readonly authService: AuthService;
  now(): Date;
  advance(seconds: number): void;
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
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    auth: { authService },
    matchTickets: ticketService,
  });
  const baseUrl = await listen(server);
  const gateway = createRealtimeGateway({
    server,
    authService,
    matchTicketService: ticketService,
    ...(options.gateway ?? {}),
  });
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
    now: () => new Date(nowMs),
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
      { gateway: { authTimeoutMs: 60, heartbeatIntervalMs: 5000 } },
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
        expect(second).toEqual({
          type: 'match_start',
          roomId,
          mode: 'duel',
          rulesetVersion: '1',
          inputClass: 'keyboard_mouse',
          participants: [
            { playerId: guestA.playerId, ready: true, leader: true },
            { playerId: guestB.playerId, ready: true, leader: false },
          ],
        });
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

  it('aborts a started room without inventing a result when a participant disconnects', async () => {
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
      alice.sendJson({ type: 'set_ready', ready: true });
      await alice.nextType('room_state');
      await bob.nextType('room_state');
      bob.sendJson({ type: 'set_ready', ready: true });
      await alice.nextType('room_state');
      await bob.nextType('room_state');
      await alice.nextType('match_start');
      await bob.nextType('match_start');

      bob.terminate();
      const aborted = await alice.nextType('match_aborted');
      expect(aborted).toEqual({
        type: 'match_aborted',
        roomId,
        reason: 'participant_left',
      });
      expect(aborted).not.toHaveProperty('winner');
      expect(aborted).not.toHaveProperty('result');

      carol.sendJson({ type: 'join', roomId, ...DUEL_KEYBOARD });
      expect(await carol.nextType('error')).toEqual({ type: 'error', code: 'room_not_found' });
    });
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
